'use strict';
const $ = id => document.getElementById(id);
const palette = ['#0a8e82','#5984c2','#e2a14e','#ad70ad','#6eac6a','#d57676','#9aa8b0','#b69161','#789eae','#bd7993'];
const typeColors = {'Epithelial cells':'#5984c2','T cells':'#0a8e82','Myeloids':'#e2a14e','B cells':'#ad70ad','Stromal cells':'#6eac6a','Mast cells':'#d57676','Uncertain':'#aab6be'};
let data, reference, spatial, statePlot, spatialPlot, activePage = 'overview', nicheFilter = -1;
let spatialInitialized=false,preferredResearchTarget=null;
let nicheTargetInitialized=false;
let nicheSummary=null,nicheSummaryKey='',nicheRequest=0,regionCache=null,regionKey='',regionRequest=0,regionFocus=null;
let screenTaxonomy=[];
let selectedCellType=null, selectedProgram='all', screenResult=null, screeningRequest=0, spatialFocus=null;
let stateGeneResult = null, spatialGeneResult = null, expressionRequest = 0, geneListRequest = 0, polling = null;
const nf = new Intl.NumberFormat('zh-CN');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const percent = value => `${(value*100).toFixed(1)}%`;
const typeName = key => data.type_names[key] || key;
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => $('toast').hidden = true, 3600); }
async function getJSON(url, options) { const response = await fetch(url, options); if (!response.ok) { let detail; try { detail=await response.json(); } catch {} throw new Error(detail?.error || `请求失败 (${response.status})`); } return response.json(); }
async function download(url, filename) { const result=await fetch(url);if(!result.ok){toast('下载失败');return;}const objectUrl=URL.createObjectURL(await result.blob());const a=document.createElement('a');a.href=objectUrl;if(filename)a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000); }
function continuous(value, min, max) { const t = Math.max(0, Math.min(1, (value-min)/(max-min || 1))); const a=[219,239,234], b=[0,119,112]; return `rgb(${a.map((v,i)=>Math.round(v+(b[i]-v)*t)).join(',')})`; }

class Scatter {
  constructor(canvas, tooltip, select) {
    this.canvas = canvas; this.tooltip = tooltip; this.select = select; this.zoom = 1; this.pan = [0,0]; this.selected = -1; this.positions=[];
    canvas.tabIndex = 0;
    new ResizeObserver(() => this.draw()).observe(canvas.parentElement);
    canvas.addEventListener('wheel', event => { if(!this.points)return; event.preventDefault(); this.zoom=Math.max(1,Math.min(15,this.zoom*(event.deltaY<0?1.15:1/1.15))); this.draw(); }, {passive:false});
    canvas.addEventListener('pointerdown', event=>{this.down=[event.clientX,event.clientY];this.last=this.down;this.dragged=0;canvas.setPointerCapture(event.pointerId);});
    canvas.addEventListener('pointermove', event=>{
      const rect=canvas.getBoundingClientRect(), x=event.clientX-rect.left,y=event.clientY-rect.top;
      if(this.down){const dx=event.clientX-this.last[0],dy=event.clientY-this.last[1];this.pan[0]+=dx;this.pan[1]+=dy;this.last=[event.clientX,event.clientY];this.dragged+=Math.abs(dx)+Math.abs(dy);this.tooltip.hidden=true;this.draw();return;}
      const nearest=this.nearest(x,y); if(nearest<0){this.tooltip.hidden=true;return;}
      this.tooltip.textContent=this.tooltipText(nearest);this.tooltip.style.left=`${Math.min(x+12,Math.max(0,rect.width-240))}px`;this.tooltip.style.top=`${Math.max(0,y-40)}px`;this.tooltip.hidden=false;
    });
    canvas.addEventListener('pointerup', event=>{if(!this.down)return;const rect=canvas.getBoundingClientRect();if(this.dragged<5){const i=this.nearest(event.clientX-rect.left,event.clientY-rect.top);if(i>=0)this.choose(i);}this.down=null;});
    canvas.addEventListener('pointerleave',()=>this.tooltip.hidden=true);
    canvas.addEventListener('pointercancel',()=>this.down=null);
    canvas.addEventListener('keydown',event=>{if(!this.points)return;if(['ArrowRight','ArrowLeft'].includes(event.key)){event.preventDefault();this.choose((Math.max(0,this.selected)+(event.key==='ArrowRight'?1:this.points.length-1))%this.points.length);}if(event.key==='Home'){event.preventDefault();this.reset();}});
  }
  focusIndices(indices){
    if(!this.points||!indices.length)return;const xs=this.points.map(p=>p[0]),ys=this.points.map(p=>p[1]),xmin=Math.min(...xs),ymin=Math.min(...ys),dx=Math.max(...xs)-xmin||1,dy=Math.max(...ys)-ymin||1;
    const x=indices.map(i=>(this.points[i][0]-xmin)/dx),y=indices.map(i=>(this.points[i][1]-ymin)/dy),cx=(Math.min(...x)+Math.max(...x))/2,cy=(Math.min(...y)+Math.max(...y))/2;
    this.zoom=Math.max(1,Math.min(15,.75/Math.max(Math.max(...x)-Math.min(...x),Math.max(...y)-Math.min(...y),.02)));
    this.pan=[-(cx-.5)*(this.canvas.clientWidth-72)*this.zoom,-(cy-.5)*(this.canvas.clientHeight-57)*this.zoom];this.draw();
  }
  choose(i){this.selected=i;this.select(i);this.draw();}
  clear(message){this.points=null;this.positions=[];this.selected=-1;this.tooltip.hidden=true;const ctx=this.canvas.getContext('2d'),dpr=window.devicePixelRatio||1;ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,this.canvas.width,this.canvas.height);ctx.scale(dpr,dpr);ctx.fillStyle='#6c828f';ctx.font='15px "Microsoft YaHei",sans-serif';ctx.textAlign='center';ctx.fillText(message,this.canvas.clientWidth/2,this.canvas.clientHeight/2);}
  reset(){this.zoom=1;this.pan=[0,0];this.draw();}
  set(points, colors, options={}){this.points=points;this.colors=colors;this.options=options;this.selected=-1;this.tooltip.hidden=true;this.tooltipText=options.tooltip || (i=>`细胞 ${i+1}`);if(options.reset)this.reset();else this.draw();}
  nearest(x,y){let idx=-1,best=90;for(let i=0;i<this.positions.length;i++){const p=this.positions[i];if(!p)continue;const d=(p[0]-x)**2+(p[1]-y)**2;if(d<best){best=d;idx=i;}}return idx;}
  draw(){
    if(!this.points || this.canvas.clientWidth<10)return;
    const width=this.canvas.clientWidth,height=this.canvas.clientHeight,dpr=window.devicePixelRatio||1;
    this.canvas.width=width*dpr;this.canvas.height=height*dpr;const ctx=this.canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
    const pad={left:54,right:18,top:15,bottom:42},pw=width-pad.left-pad.right,ph=height-pad.top-pad.bottom;
    let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
    for(const [x,y] of this.points){xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);}
    const dx=xmax-xmin||1,dy=ymax-ymin||1;
    ctx.font='11px "Segoe UI",sans-serif';ctx.strokeStyle='#edf2f5';ctx.lineWidth=1;ctx.fillStyle='#92a1ad';
    for(let j=0;j<=4;j++){const x=pad.left+pw*j/4,y=pad.top+ph*j/4;ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,pad.top+ph);ctx.stroke();ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(pad.left+pw,y);ctx.stroke();if(this.zoom===1&&Math.abs(this.pan[0])+Math.abs(this.pan[1])<1){ctx.textAlign='center';ctx.fillText((xmin+dx*j/4).toFixed(this.options.spatial?0:1),x,height-22);ctx.textAlign='right';ctx.fillText((this.options.spatial?ymin+dy*j/4:ymax-dy*j/4).toFixed(this.options.spatial?0:1),pad.left-9,y+4);}}
    ctx.save();ctx.beginPath();ctx.rect(pad.left,pad.top,pw,ph);ctx.clip();this.positions=[];
    if(this.options.spatial&&this.options.links?.length){ctx.strokeStyle='#aebdca';ctx.lineWidth=.7;ctx.globalAlpha=.65;ctx.beginPath();for(const [a,b] of this.options.links){for(const [position,index] of [[0,a],[1,b]]){const point=this.points[index],px=pad.left+pw/2+((point[0]-xmin)/dx-.5)*pw*this.zoom+this.pan[0],py=pad.top+ph/2+((point[1]-ymin)/dy-.5)*ph*this.zoom+this.pan[1];position?ctx.lineTo(px,py):ctx.moveTo(px,py);}}ctx.stroke();ctx.globalAlpha=1;}
    for(let i=0;i<this.points.length;i++){
      const point=this.points[i],nx=(point[0]-xmin)/dx,ny=(point[1]-ymin)/dy;
      const px=pad.left+pw/2+(nx-.5)*pw*this.zoom+this.pan[0],py=pad.top+ph/2+((this.options.spatial?ny:1-ny)-.5)*ph*this.zoom+this.pan[1];
      this.positions.push([px,py]);ctx.globalAlpha=this.options.opacity?this.options.opacity(i):.83;ctx.fillStyle=this.colors[i];ctx.beginPath();ctx.arc(px,py,this.options.center===i?6:this.options.spatial?Math.min(3.5,1.8*Math.sqrt(this.zoom)):2.1,0,Math.PI*2);ctx.fill();
    }
    ctx.globalAlpha=1;if(this.selected>=0){const p=this.positions[this.selected];ctx.strokeStyle='#12374b';ctx.lineWidth=2;ctx.beginPath();ctx.arc(p[0],p[1],6,0,Math.PI*2);ctx.stroke();}if(this.options.spatial&&this.options.boundaries?.length){ctx.strokeStyle='#344f79';ctx.lineWidth=1.5;for(const region of this.options.boundaries)for(const ring of [region.boundary,...(region.holes||[])]){ctx.beginPath();ring.forEach(([x,y],i)=>{const px=pad.left+pw/2+((x-xmin)/dx-.5)*pw*this.zoom+this.pan[0],py=pad.top+ph/2+((y-ymin)/dy-.5)*ph*this.zoom+this.pan[1];i?ctx.lineTo(px,py):ctx.moveTo(px,py);});ctx.closePath();ctx.stroke();}}
    ctx.restore();
    ctx.fillStyle='#8a9ba7';ctx.textAlign='right';ctx.font='11px "Microsoft YaHei",sans-serif';ctx.fillText(this.options.spatial?'来源坐标 x':'PC 1',width-pad.right,height-3);
  }
  save(name){const a=document.createElement('a');a.href=this.canvas.toDataURL('image/png');a.download=name;a.click();}
}

function showPage(page){
  activePage=page;document.querySelectorAll('.page').forEach(el=>el.classList.toggle('active',el.id===`page-${page}`));
  document.querySelectorAll('.nav').forEach(el=>el.classList.toggle('active',el.dataset.page===page));
  $('pageCrumb').textContent={overview:'数据概览',states:'细胞状态与筛选',spatial:'空间生态位',agent:'智能体'}[page];
  history.replaceState(null,'',`#${page}`);requestAnimationFrame(()=>{if(page==='states')renderState();if(page==='spatial')renderSpatial();});
}
function barList(counts, element, denominator){
  const rows=Object.entries(counts).sort((a,b)=>b[1]-a[1]),total=denominator ?? rows.reduce((s,[,n])=>s+n,0);
  const clickable=element.id==='referenceComposition';
  element.innerHTML=rows.map(([name,n])=>`${clickable?`<button type="button" class="bar-row composition-button ${name===selectedCellType?'selected':''}" data-cell-type="${esc(name)}">`:'<div class="bar-row">' }<div class="bar-head"><strong>${esc(typeName(name))}</strong><span>${nf.format(n)} · ${percent(n/(total||1))}</span></div><div class="bar-track"><div class="bar-fill" style="width:${n/(total||1)*100}%;background:${typeColors[name]||'#678a9e'}"></div></div>${clickable?'</button>':'</div>'}`).join('');
  if(clickable){
    element.querySelectorAll('[data-cell-type]').forEach(button=>{
      const children=screenTaxonomy.filter(item=>item.parent===button.dataset.cellType);
      if(children.length)button.insertAdjacentHTML('afterend','<div class="composition-children">'+children.map(item=>`<button type="button" class="composition-child ${selectedCellType===item.key?'selected':''}" data-cell-type="${esc(item.key)}"><span>${esc(item.name)}</span><small>${nf.format(item.count)}</small><span class="child-chevron">›</span></button>`).join('')+'</div>');
    });
  }
  if(clickable)element.querySelectorAll('[data-cell-type]').forEach(button=>button.onclick=()=>selectCellType(button.dataset.cellType));
}
function legend(element, entries){element.innerHTML=entries.map(([name,color])=>`<span><i style="background:${color}"></i>${esc(name)}</span>`).join('');}
function continuousLegend(element,min,max,label){element.innerHTML=`<span>${esc(label)}</span><span>${min.toFixed(2)}<i class="continuous-legend"></i>${max.toFixed(2)}</span>`;}
let runStatus = {stage:5,running:false,error:null};
function pipeline(element){
  const steps=['输入校验','参考映射与验证','空间注释与建图','生态位基线','结果输出'];
  const stage=Math.max(0,Math.min(steps.length,runStatus.stage ?? (runStatus.running?0:5)));
  element.innerHTML=`<div class="progress-heading"><strong>${stage} / ${steps.length}</strong><span>阶段已完成</span><span class="progress-state">${runStatus.error?'计算失败':runStatus.running?'分析中':'分析完成'}</span></div><progress class="analysis-progress" max="5" value="${stage}" aria-label="分析阶段进度"></progress><div class="progress-stages">${steps.map((title,i)=>`<div class="progress-stage ${i<stage?'done':i===stage&&runStatus.running?'active':''}"><span>${i<stage?'✓':i+1}</span><small>${title}</small></div>`).join('')}</div>`;
}
function updatePipelines(status){runStatus=status;pipeline($('pipelineCompact'));pipeline($('pipelineFull'));}
function renderOverview(){
  const total=data.datasets.reduce((s,d)=>s+d.cells,0);
  $('overviewMetrics').innerHTML=[['输入细胞',nf.format(total),'单细胞与两份空间裁剪区域'],['空间样本','2','每份约4,000个细胞'],['共有基因',nf.format(data.shared_genes),'用于跨平台细胞类型映射'],['单细胞患者','2','按患者留出验证']].map(([label,value,note])=>`<article class="metric"><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-note">${note}</div></article>`).join('');
  $('updatedAt').textContent=`计算于 ${new Date(data.created_at).toLocaleString('zh-CN')}`;
  $('datasetCards').innerHTML=data.datasets.map(d=>`<div class="dataset-card"><div class="dataset-icon">${d.modality==='scrna'?'◉':'⌘'}</div><div><h3>${esc(d.name)}</h3><p>${nf.format(d.cells)} 个细胞 · ${nf.format(d.genes)} 个基因</p><small>${d.modality==='scrna'?'表达与原作者注释':'细胞表达与空间坐标'}</small></div><button class="icon-button dataset-open" data-id="${esc(d.id)}">查看</button></div>`).join('');
  document.querySelectorAll('.dataset-open').forEach(button=>button.onclick=()=>{const d=data.datasets.find(v=>v.id===button.dataset.id);if(d.modality==='scrna')showPage('states');else{$('spatialSample').value=d.id;spatial=d;nicheFilter=-1;spatialGeneResult=null;showPage('spatial');}});
  pipeline($('pipelineCompact'));
}
function renderState(){
  const mode=$('stateColor').value;let colors;
  if(mode==='type'){colors=reference.labels.map(v=>typeColors[v]);legend($('stateLegend'),Object.keys(reference.type_counts).map(t=>[typeName(t),typeColors[t]]));}
  else if(mode==='patient'){const patients=[...new Set(reference.patients)];colors=reference.patients.map(v=>palette[patients.indexOf(v)]);legend($('stateLegend'),patients.map((v,i)=>[v,palette[i]]));}
  else{
    let values,label;
    if(mode==='gene'){
      if(!stateGeneResult?.measured){$('stateStatus').textContent=stateGeneResult?'该基因未列于此矩阵':'输入基因并点击显示';statePlot.clear($('stateStatus').textContent);$('stateLegend').textContent='';return;}
      values=stateGeneResult.values.map(Math.log1p);label=`${stateGeneResult.gene} · log1p原始计数`;
    }else{const p=mode.split(':')[1];values=reference.program_scores[p];label=data.programs[p];}
    if(!values){toast('该程序的可测基因覆盖不足');return;}
    const min=Math.min(...values),max=Math.max(...values);colors=values.map(v=>continuous(v,min,max));continuousLegend($('stateLegend'),min,max,label);
  }
  $('stateStatus').textContent=mode==='gene'?`检测到 ${percent(stateGeneResult.positive/stateGeneResult.cells)} 的细胞`:'2,709个细胞 · 所有细胞类型保留';
  if(screenResult)$('stateStatus').textContent=`已高亮 ${nf.format(screenResult.selected)} / ${nf.format(reference.cells)} 个细胞`;
  const selected=screenResult?new Set(screenResult.indices):null;
  statePlot.set(reference.coords,colors,{opacity:i=>selected?(selected.has(i)?.95:.08):.83,tooltip:i=>`${reference.cell_ids[i]} · ${typeName(reference.labels[i])}`});
}
function stateDetail(i){
  const rows=[['细胞ID',reference.cell_ids[i]],['细胞类型',typeName(reference.labels[i])],['患者',reference.patients[i]]];
  for(const [p,values] of Object.entries(reference.program_scores).filter(([p])=>!['proline','sulfur'].includes(p)))rows.push([data.programs[p],values[i].toFixed(3)]);
  if(stateGeneResult?.measured)rows.push([`${stateGeneResult.gene}计数`,stateGeneResult.values[i]]);
  $('stateDetail').classList.remove('empty');$('stateDetail').innerHTML=`<dl>${rows.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}
function nicheModel(){
  return $('spatialMethod').value==='multiscale'?spatial.cellcharter_models?.[`${$('spatialLayers').value}_${$('clusters').value}`]:spatial.niche_models[`${$('neighbors').value}_${$('clusters').value}`];
}
function renderSpatialMethod(){
  const cc=$('spatialMethod').value==='multiscale';$('neighborsControl').hidden=cc;$('layersControl').hidden=!cc;$('spatialModelInfo').hidden=false;$('spatialStability').hidden=!cc;
  const allowed=cc&&data.cellcharter?data.cellcharter.stability[$('spatialLayers').value].scores.map(row=>row.k):[3,4,5,6];for(const option of $('clusters').options)option.disabled=!allowed.includes(Number(option.value));
  $('spatialMethodTag').textContent=cc?'多尺度空间建模':'邻域组成基线 · GMM';
  if(!cc){$('spatialModelRecord').textContent='邻域细胞组成与已覆盖程序表达；样本1拟合GMM，固定后预测样本2。';return;}if(!data.cellcharter)return;
  const meta=data.cellcharter,record=meta.stability[$('spatialLayers').value],graph=meta.graphs.find(g=>g.dataset_id===spatial.id);
  $('spatialModelRecord').textContent=`${typeof meta.representation==='object'?meta.representation.backend:'PCA'} ${meta.latent_dimensions}维 · 自身＋${$('spatialLayers').value}层邻域 · Delaunay图 ${nf.format(graph.edges)}条边 · 按99%边长阈值裁剪 · 全协方差GMM · 每个K重复${meta.repeats}次`;
  $('spatialStability').innerHTML=record.scores.map(row=>`<button class="stability-option ${row.k===Number($('clusters').value)?'active':''}" data-stable-k="${row.k}"><strong>K=${row.k}${row.k===record.recommended_k?' · 稳定性推荐':''}</strong><span>FMI ${row.score.toFixed(3)}</span><i style="width:${Math.max(0,Math.min(100,row.score*100))}%"></i></button>`).join('')+'<small>比较相邻K在重复聚类中的一致性；推荐稳定性局部峰中FMI最高的已收敛模型。</small>';
  $('spatialStability').querySelectorAll('[data-stable-k]').forEach(button=>button.onclick=()=>{$('clusters').value=button.dataset.stableK;nicheFilter=-1;renderSpatial();});
}
function renderSpatial(){
  renderSpatialMethod();updateNeighborhoodGuide();
  $('spatialGeneControl').hidden=$('spatialColor').value!=='gene';
  const mode=$('spatialColor').value,model=nicheModel(),k=Number($('clusters').value);let colors;
  if(!model){$('spatialStatus').textContent='当前模型结果正在准备';return;}
  loadNicheExplorer();
  if(mode==='niche'){colors=model.labels.map(v=>palette[v]);legend($('spatialLegend'),Array.from({length:k},(_,i)=>[nicheDisplayName(i),palette[i]]));}
  else if(mode==='layers'){const levels=neighborhoodLevels();colors=spatial.coords.map((_,i)=>levels.has(i)?neighborhoodColors[levels.get(i)]:'#dce3e8');legend($('spatialLegend'),['中心细胞','1层邻居','2层邻居','3层邻居'].slice(0,Number($('spatialLayers').value)+1).map((name,i)=>[name,neighborhoodColors[i]]));}
  else if(mode==='type'){const labels=spatial.fine_labels||spatial.labels;colors=labels.map(v=>typeColors[v]||'#9aa8b0');legend($('spatialLegend'),[...new Set(labels)].map(t=>[typeName(t),typeColors[t]||'#9aa8b0']));}
  else{
    let values,label;
    if(mode==='gene'){
      if(!spatialGeneResult?.measured){$('spatialStatus').textContent=spatialGeneResult?'该基因未列于此面板':'输入基因并点击显示';spatialPlot.clear($('spatialStatus').textContent);$('spatialLegend').textContent='';$('spatialPlotTitle').textContent=spatial.name;return;}
      values=spatialGeneResult.values.map(Math.log1p);label=`${spatialGeneResult.gene} · log1p原始计数`;
    }else{values=spatial.fine_support||spatial.support;label='细胞类型映射支持度';}
    const min=Math.min(...values),max=Math.max(...values);colors=values.map(v=>continuous(v,min,max));continuousLegend($('spatialLegend'),min,max,label);
  }
  $('spatialPlotTitle').textContent=spatial.name;
  const unknown=spatial.type_counts.Uncertain||0;
  $('spatialStatus').textContent=`${nf.format(spatial.cells)}个细胞 · 待确认 ${percent(unknown/spatial.cells)} · ${model.converged?'模型已收敛':'模型未收敛'}`;
  const qualified=nicheSummary&&nicheSummaryKey===nicheQueryKey()?new Set(visibleNiches().map(row=>row.niche)):null;
  const layerLevels=mode==='layers'?neighborhoodLevels():null;
  spatialPlot.set(spatial.coords,colors,{spatial:true,center:neighborhoodResult?.dataset===spatial.id?neighborhoodResult.center:null,links:mode==='layers'&&neighborhoodResult?.dataset===spatial.id?neighborhoodResult.edges.filter(([a,b])=>layerLevels.has(a)&&layerLevels.has(b)):[],boundaries:regionFocus&&regionCache?regionCache.regions.filter(region=>region.indices.some(i=>regionFocus.has(i))):[],opacity:i=>mode==='layers'?(layerLevels.has(i)?1:.05):neighborhoodResult?.dataset===spatial.id&&neighborhoodResult.center===i?1:((!qualified||qualified.has(model.labels[i]))&&(nicheFilter<0||model.labels[i]===nicheFilter)&&(!spatialFocus||(spatial.fine_labels||spatial.labels)[i]===spatialFocus)&&(!regionFocus||regionFocus.has(i))) ? .9 : .08,tooltip:i=>`${spatial.cell_ids[i]} · ${typeName((spatial.fine_labels||spatial.labels)[i])} · ${nicheDisplayName(model.labels[i])}`});
  $('spatialSelectionTitle').textContent=nicheFilter<0?'全部生态位':nicheDisplayName(nicheFilter);
  const counts={};for(let i=0;i<spatial.cells;i++)if(nicheFilter<0||model.labels[i]===nicheFilter){const t=(spatial.fine_labels||spatial.labels)[i];counts[t]=(counts[t]||0)+1;}
  barList(counts,$('nicheComposition'));
  $('coverageList').innerHTML=Object.entries(spatial.coverage).map(([p,c])=>`<div class="coverage-item"><strong>${esc(c.name)}</strong><span class="${c.available?'available':'unavailable'}">${c.available?'可显示表达评分':'本面板覆盖不足'}</span><small>${c.present.length} / ${c.total} 个程序基因</small><small>${esc(c.present.join('、')||'该程序基因未覆盖')}</small></div>`).join('');
}
function spatialDetail(i,fetchNeighborhood=true){
  if(fetchNeighborhood)inspectNeighborhood(i,false);
  const model=nicheModel(),rows=[['细胞ID',spatial.cell_ids[i]],['映射类型',typeName((spatial.fine_labels||spatial.labels)[i])],['映射支持度',percent((spatial.fine_support||spatial.support)[i])],['生态位',nicheDisplayName(model.labels[i])],['归属概率',percent(model.support[i])],['空间坐标',spatial.coords[i].join(', ')]];
  if(spatialGeneResult?.measured)rows.push([`${spatialGeneResult.gene}计数`,spatialGeneResult.values[i]]);
  $('spatialDetail').classList.remove('empty');$('spatialDetail').innerHTML=`<dl>${rows.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}
function renderMethods(){
  pipeline($('pipelineFull'),true);
  $('validationCards').innerHTML=data.validation.map(v=>`<div class="validation-card"><h3>留出患者 ${esc(v.patient)} <span class="pill">${nf.format(v.cells)} 个细胞</span></h3><div class="validation-metrics"><span>准确率<strong>${percent(v.accuracy)}</strong></span><span>Macro-F1<strong>${v.macro_f1.toFixed(3)}</strong></span></div></div>`).join('');
  const titles={mapping:'细胞类型映射',scores:'程序表达评分',niche:'生态位基线',confidence:'归属结果',cellcharter:'多尺度空间建模',sample_scope:'示例范围'};
  $('methodList').innerHTML=Object.entries(data.methods).map(([k,v])=>`<dt>${titles[k]||esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}
async function expression(kind){
  const request=++expressionRequest,dataset=kind==='state'?reference:spatial,input=$(kind==='state'?'stateGene':'spatialGene'),gene=input.value.trim();
  if(!gene)return;input.disabled=true;
  try{
    const result=await getJSON(`/api/expression?dataset=${encodeURIComponent(dataset.id)}&gene=${encodeURIComponent(gene)}`);
    if(request!==expressionRequest)return;
    if(kind==='state'){stateGeneResult=result;$('stateColor').value='gene';renderState();}else{spatialGeneResult=result;$('spatialColor').value='gene';renderSpatial();}
    if(!result.measured)toast(`${gene} 未列于当前数据的基因清单`);
  }catch(error){toast(error.message);}finally{input.disabled=false;}
}
async function suggest(kind,term){
  const request=++geneListRequest,dataset=kind==='state'?reference:spatial,input=$(kind==='state'?'stateGene':'spatialGene'),list=$(kind==='state'?'stateGeneList':'spatialGeneList');
  try{const genes=await getJSON(`/api/genes?dataset=${encodeURIComponent(dataset.id)}&q=${encodeURIComponent(term??input.value)}`);if(request===geneListRequest){
    if(kind==='spatial'){
      const choices=$('spatialGeneOptions');choices.hidden=false;input.setAttribute('aria-expanded','true');
      choices.innerHTML=genes.length?genes.map(g=>`<button type="button" data-gene="${esc(g)}">${esc(g)}</button>`).join(''):'<span>当前样本没有匹配基因</span>';
      choices.querySelectorAll('[data-gene]').forEach(button=>button.onclick=()=>{input.value=button.dataset.gene;closeSpatialGenes();expression('spatial');});
    }else list.innerHTML=genes.map(g=>`<option value="${esc(g)}"></option>`).join('');
  }}catch(error){toast(error.message);}
}
async function checkJob(){
  try{const status=await getJSON('/api/status');updatePipelines(status);$('jobStatus').hidden=false;$('jobStatus').textContent=status.message;$('rebuild').disabled=status.running;if(!status.running){clearInterval(polling);polling=null;if(status.error)toast(status.error);else{await load();toast('已重新计算并更新全部结果');}}}catch(error){clearInterval(polling);polling=null;$('rebuild').disabled=false;$('jobStatus').textContent=error.message;}
}
async function load(){
  data=await getJSON('/api/analysis');reference=data.datasets.find(d=>d.modality==='scrna');const allSpatial=data.datasets.filter(d=>d.modality==='spatial');const chosen=$('spatialSample').value;
  $('spatialMethod').querySelector('[value="multiscale"]').disabled=!data.cellcharter;if(!data.cellcharter)$('spatialMethod').value='baseline';
  const meta=data.cellcharter;if(meta){const current=spatialInitialized?$('clusters').value:String(meta.stability[$('spatialLayers').value].recommended_k);spatialInitialized=true;const ks=meta.stability[$('spatialLayers').value].scores.map(row=>row.k);$('clusters').innerHTML=ks.map(k=>`<option value="${k}">${k}</option>`).join('');$('clusters').value=ks.includes(Number(current))?current:String(meta.stability[$('spatialLayers').value].recommended_k);}
  spatial=allSpatial.find(d=>d.id===chosen)||[...allSpatial].sort((a,b)=>(b.fine_labels||[]).filter(t=>t==='Macrophages').length-(a.fine_labels||[]).filter(t=>t==='Macrophages').length)[0];$('spatialSample').innerHTML=allSpatial.map(d=>`<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('');$('spatialSample').value=spatial.id;
  if(!statePlot){statePlot=new Scatter($('stateCanvas'),$('stateTooltip'),stateDetail);spatialPlot=new Scatter($('spatialCanvas'),$('spatialTooltip'),spatialDetail);}
  stateGeneResult=null;spatialGeneResult=null;if($('stateColor').value==='gene')$('stateColor').value='type';if($('spatialColor').value==='gene')$('spatialColor').value='niche';
  try{screenTaxonomy=await getJSON('/api/cell-types');for(const item of screenTaxonomy){data.type_names[item.key]=item.name;typeColors[item.key]=typeColors[item.parent];}}catch{screenTaxonomy=[];}
  renderOverview();barList(reference.type_counts,$('referenceComposition'));renderMethods();
  try{$('manifestText').textContent=JSON.stringify(await getJSON('/api/manifest'),null,2);}catch(error){$('manifestText').textContent=error.message;}
  try{updatePipelines(await getJSON('/api/status'));if(runStatus.running&&!polling)polling=setInterval(checkJob,1200);}catch{}
  refreshUploads();
  $('screenPatient').innerHTML='<option value="all">全部患者</option>'+[...new Set(reference.patients)].map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join('');
  if(selectedCellType)await refreshCellScreen();
  $('loading').hidden=true;$('app').hidden=false;showPage(activePage);
}
document.querySelectorAll('[data-page]').forEach(button=>button.onclick=()=>showPage(button.dataset.page));
document.querySelector('.brand').onclick=event=>{event.preventDefault();showPage('overview');};
$('openSpatial').onclick=()=>showPage('spatial');
$('downloadManifest').onclick=()=>download('/api/manifest','manifest.json');
$('downloadJson').onclick=()=>download('/api/analysis','analysis.json');
document.querySelectorAll('.export').forEach(button=>button.onclick=()=>{const params=new URLSearchParams({dataset:button.dataset.export==='reference'?reference.id:spatial.id});if(button.dataset.export==='spatial'){params.set('method',$('spatialMethod').value);params.set('layers',$('spatialLayers').value);params.set('neighbors',$('neighbors').value);params.set('clusters',$('clusters').value);}download('/api/export?'+params,'annotations.tsv');});
$('stateColor').onchange=()=>{$('stateColor').value==='gene'?expression('state'):renderState();};
$('spatialColor').onchange=()=>{if($('spatialColor').value==='layers'){inspectNeighborhood(currentNeighborhoodCell(),true);return;}$('spatialColor').value==='gene'?expression('spatial'):renderSpatial();};
$('spatialSample').onchange=()=>{++expressionRequest;spatial=data.datasets.find(d=>d.id===$('spatialSample').value);spatialGeneResult=null;nicheFilter=-1;spatialPlot.reset();regionFocus=null;$('spatialDetail').classList.add('empty');$('spatialDetail').textContent='点击空间图中的细胞，查看结果。';if($('spatialColor').value==='gene')expression('spatial');else renderSpatial();};
for(const id of ['neighbors','clusters','spatialMethod','spatialLayers'])$(id).onchange=()=>{nicheFilter=-1;regionFocus=null;if($('spatialMethod').value==='baseline'&&Number($('clusters').value)>6)$('clusters').value='4';renderSpatial();$('spatialDetail').classList.add('empty');$('spatialDetail').textContent='参数已更新，点击细胞查看当前结果。';};
for(const kind of ['state','spatial']){const input=$(kind==='state'?'stateGene':'spatialGene');input.oninput=()=>{clearTimeout(input.timer);input.timer=setTimeout(()=>suggest(kind),180);};input.onkeydown=e=>{if(e.key==='Enter')expression(kind);};}
function closeSpatialGenes(){++geneListRequest;$('spatialGeneOptions').hidden=true;$('spatialGene').setAttribute('aria-expanded','false');}
$('spatialGene').onfocus=()=>{ $('spatialGene').select();suggest('spatial',''); };
$('spatialGene').addEventListener('keydown',event=>{if(event.key==='Escape'||event.key==='Enter')closeSpatialGenes();});
document.addEventListener('click',event=>{if(!event.target.closest('.spatial-view-controls label:last-child'))closeSpatialGenes();});
$('showStateGene').onclick=()=>expression('state');
$('saveState').onclick=()=>statePlot.save('cell_state.png');$('saveSpatial').onclick=()=>spatialPlot.save('spatial_niche.png');$('resetSpatial').onclick=()=>{spatialFocus=null;spatialPlot.reset();renderSpatial();};
$('rebuild').onclick=async()=>{try{const status=await getJSON('/api/rebuild',{method:'POST',headers:{'X-Requested-With':'NicheLab'}});updatePipelines(status);$('jobStatus').hidden=false;$('jobStatus').textContent=status.message;$('rebuild').disabled=true;if(!polling)polling=setInterval(checkJob,1200);}catch(error){toast(error.message);}};
let agentHistory=[],agentReady=false;
function agentStatus(status){agentReady=status.configured;$('agentStatus').textContent=agentReady?'已就绪':'待启用';$('agentSend').disabled=!agentReady;if(!agentReady)$('agentNotice').textContent='服务配置完成后即可开始分析。';}
async function agentPost(route,body={}){const result=await getJSON(`/api/agent/${route}`,{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'NicheLab'},body:JSON.stringify({...body,language:window.NicheI18n?.language||'zh'})});if(result.error)throw new Error(result.error);return result;}
function renderAgentMarkdown(text){
  const inline=value=>{
    const codes=[];
    let escaped=esc(value).replace(/`([^`]+)`/g,(_,code)=>`\u0000${codes.push(`<code>${code}</code>`)-1}\u0000`);
    escaped=escaped.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
    return escaped.replace(/\u0000(\d+)\u0000/g,(_,index)=>codes[Number(index)]);
  };
  const html=[];let paragraph=[],list=null,code=null;
  const flush=()=>{if(paragraph.length){html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);paragraph=[];}};
  const closeList=()=>{if(list){html.push(`</${list}>`);list=null;}};
  for(const line of String(text).replace(/\r\n?/g,'\n').split('\n')){
    if(/^\s*```/.test(line)){
      flush();closeList();
      if(code===null)code=[];else{html.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);code=null;}
      continue;
    }
    if(code!==null){code.push(line);continue;}
    if(!line.trim()){flush();closeList();continue;}
    const heading=line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/);
    if(heading){flush();closeList();const level=heading[1].length;html.push(`<h${level}>${inline(heading[2])}</h${level}>`);continue;}
    const item=line.match(/^\s*(?:([-+*])\s+|(\d+)[.)]\s+)(.+)$/);
    if(item){flush();const kind=item[1]?'ul':'ol';if(list!==kind){closeList();list=kind;html.push(kind==='ol'?`<ol start="${Number(item[2])}">`:'<ul>');}html.push(`<li>${inline(item[3])}</li>`);continue;}
    closeList();
    if(/^\s*>\s?/.test(line)){flush();html.push(`<blockquote>${inline(line.replace(/^\s*>\s?/,''))}</blockquote>`);continue;}
    paragraph.push(line);
  }
  flush();closeList();if(code!==null)html.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
  return html.join('');
}
function agentBubble(role,text,trace=[]){const el=document.createElement('div');el.className=`agent-message ${role}`;const heading=document.createElement('strong');heading.textContent=role==='user'?'你':'ImmuNiche 智能体';const content=document.createElement('div');content.className='agent-text';if(role==='assistant')content.innerHTML=renderAgentMarkdown(text);else content.textContent=text;el.append(heading,content);if(trace.length){const details=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');summary.textContent=`查询记录 · ${trace.length} 次`;pre.textContent=JSON.stringify(trace,null,2);details.append(summary,pre);el.append(details);}$('agentMessages').append(el);el.scrollIntoView({block:'nearest'});}
$('agentNew').onclick=()=>{agentHistory=[];$('agentMessages').replaceChildren();};
$('agentChat').onsubmit=async event=>{event.preventDefault();if(!agentReady)return;const question=$('agentQuestion').value.trim();if(!question)return;const historySnapshot=agentHistory.slice();agentBubble('user',question);$('agentQuestion').value='';$('agentSend').disabled=true;$('agentNotice').textContent='正在查询与分析…';try{const result=await agentPost('chat',{message:question,history:historySnapshot,context:{dataset_id:spatial.id,gene:selectedResearchGene||'',target:$('nicheTarget').value,niche:nicheFilter+1,method:$('spatialMethod').value,layers:Number($('spatialLayers').value),neighbors:Number($('neighbors').value),clusters:Number($('clusters').value)}});agentBubble('assistant',result.answer,result.trace);agentHistory=[...historySnapshot,{role:'user',content:question},{role:'assistant',content:result.answer}].slice(-8);$('agentNotice').textContent=`已完成 · ${result.trace.length} 次工具查询`;}catch(error){agentBubble('assistant',error.message);$('agentNotice').textContent=error.message;}finally{$('agentSend').disabled=!agentReady;}};
$('agentPrompts').querySelectorAll('button').forEach(button=>button.onclick=()=>{$('agentQuestion').value=button.textContent;$('agentQuestion').focus();});
async function refreshUploads(){
  try{const items=await getJSON('/api/uploads');$('uploadedDatasets').innerHTML=items.filter(item=>item.status==='ready').map(item=>`<div class="uploaded-row"><strong>${esc(item.name)}</strong><small>${nf.format(item.cells)} <span>个细胞</span> · ${nf.format(item.genes)} <span>个基因</span></small><span class="pill">已校验 · 待建模</span></div>`).join('');}catch(error){$('uploadStatus').textContent=error.message;}
}
async function uploadRequest(url,body){
  const result=await getJSON(url,{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'NicheLab'},body:JSON.stringify(body)});
  if(result.error)throw new Error(result.error);return result;
}
async function sendUpload(key,role,file,completed,total){
  for(let offset=0;offset<file.size;offset+=524288){
    const bytes=new Uint8Array(await file.slice(offset,offset+524288).arrayBuffer());
    let binary='';for(let start=0;start<bytes.length;start+=16384)binary+=String.fromCharCode(...bytes.subarray(start,start+16384));
    await uploadRequest(`/api/uploads/${key}/${role}`,{chunk:btoa(binary),offset,total:file.size});
    $('uploadProgress').value=100*(completed+offset+bytes.length)/total;
  }
}
function configureUpload(){
  const spatial=$('uploadModality').value==='spatial',kind=$('uploadFormat').value,tenx=!spatial&&kind==='tenx';
  $('singleCellOptions').hidden=spatial;$('uploadOrientationField').hidden=spatial||kind!=='csv';$('uploadMetadataField').hidden=spatial;
  $('uploadFiles').classList.toggle('spatial-upload',spatial);$('uploadFiles').classList.toggle('single-upload',!spatial&&!tenx);
  $('uploadGenesField').hidden=!tenx;$('uploadGenes').required=tenx;$('uploadCellsField').hidden=!spatial&&!tenx;$('uploadCells').required=spatial||tenx;
  $('uploadCounts').accept=spatial||kind==='csv'?'.csv':kind==='h5ad'?'.h5ad':'.mtx,.gz';
  $('uploadGenes').accept='.tsv,.gz';$('uploadCells').accept=spatial?'.csv':'.tsv,.gz';
  $('uploadCountsLabel').innerHTML=`<span>${spatial||kind==='csv'?'计数矩阵':kind==='h5ad'?'单细胞数据文件':'矩阵文件'}</span> <b class="required">*</b>`;
  $('uploadGenesLabel').innerHTML='<span>基因文件</span> <b class="required">*</b>';$('uploadCellsLabel').innerHTML=`<span>${spatial?'细胞信息':'细胞条码'}</span> <b class="required">*</b>`;
  $('uploadCountsHint').textContent=spatial?'cell_by_gene.csv · 包含基因名与原始计数':kind==='h5ad'?'一个 .h5ad · 包含表达计数、基因名和细胞 ID':kind==='tenx'?'matrix.mtx / matrix.mtx.gz':'表达矩阵 CSV · 首行与首列包含基因名和细胞 ID';
  $('uploadGenesHint').textContent='features.tsv / features.tsv.gz（或 genes.tsv）';
  $('uploadCellsHint').textContent=spatial?'cell_metadata.csv · 包含细胞 ID 与空间坐标':'barcodes.tsv / barcodes.tsv.gz';
  for(const id of ['uploadCounts','uploadGenes','uploadCells','uploadMetadata'])$(id).value='';
}
$('uploadModality').onchange=configureUpload;$('uploadFormat').onchange=configureUpload;
$('uploadCounts').onchange=()=>{if(!$('uploadName').value.trim()&&$('uploadCounts').files[0])$('uploadName').value=$('uploadCounts').files[0].name.replace(/(?:_?cell_by_gene)?\.(csv|h5ad|mtx|mtx\.gz)$/i,'').slice(0,80)||'数据集';};
$('uploadForm').onsubmit=async event=>{
  event.preventDefault();const spatial=$('uploadModality').value==='spatial';const kind=$('uploadFormat').value;const roles=spatial?['counts','cells']:kind==='tenx'?['counts','genes','cells']:['counts'];const files=roles.map(role=>[role,$({counts:'uploadCounts',genes:'uploadGenes',cells:'uploadCells'}[role]).files[0]]);
  if(files.some(([,file])=>!file||file.size>8*1024**3||!file.size)){$('uploadStatus').textContent='请补齐必需文件，每个不超过8 GB';return;}
  if(!spatial&&$('uploadMetadata').files[0]){const file=$('uploadMetadata').files[0];if(!file.size||file.size>8*1024**3){$('uploadStatus').textContent='细胞信息文件为空或超过8 GB';return;}files.push(['metadata',file]);}
  $('uploadSubmit').disabled=true;$('uploadProgress').hidden=false;$('uploadProgress').value=0;$('uploadStatus').textContent='正在上传…';
  try{
    const item=await uploadRequest('/api/uploads',{name:$('uploadName').value.trim()||files[0][1].name.slice(0,80),modality:$('uploadModality').value,format:spatial?'vizgen':kind,orientation:$('uploadOrientation').value});const total=files.reduce((sum,[,file])=>sum+file.size,0);let completed=0;
    for(const [role,file] of files){await sendUpload(item.id,role,file,completed,total);completed+=file.size;}
    $('uploadProgress').value=100;$('uploadStatus').textContent='正在校验文件…';await uploadRequest(`/api/uploads/${item.id}/complete`,{});
    $('uploadStatus').textContent='已保存并通过校验，待建模';$('uploadForm').reset();$('uploadModality').onchange();await refreshUploads();
  }catch(error){$('uploadStatus').textContent=error.message;}finally{$('uploadSubmit').disabled=false;}
};
async function selectCellType(cellType){
  selectedCellType=cellType;selectedProgram='all';screenResult=null;$('screenPatient').value='all';$('screenConsistent').checked=false;
  $('cellScreenPanel').hidden=false;$('screenTitle').textContent=typeName(cellType)+' · 研究对象筛选';
  barList(reference.type_counts,$('referenceComposition'));await refreshCellScreen();
  if(selectedCellType===cellType)$('cellScreenPanel').scrollIntoView({behavior:'smooth',block:'start'});
}
async function refreshCellScreen(){
  if(!selectedCellType)return;const request=++screeningRequest;
  $('screenMessage').textContent='正在计算筛选结果…';$('screenCandidates').replaceChildren();$('screenExport').disabled=true;
  const params=new URLSearchParams({type:selectedCellType,program:selectedProgram,patient:$('screenPatient').value,positive:$('screenPositive').value,delta:$('screenDelta').value,consistent:$('screenConsistent').checked?'1':'0'});
  try{
    const result=await getJSON('/api/screen?'+params);if(request!==screeningRequest)return;if(result.error)throw new Error(result.error);
    screenResult=result;renderCellScreen();renderState();
  }catch(error){if(request===screeningRequest){$('screenMessage').textContent=error.message;screenResult=null;renderState();}}
}
function renderCellScreen(){
  const r=screenResult;$('screenSubtitle').textContent=Object.keys(r.annotations||{}).length?Object.entries(r.annotations).map(([name,n])=>`${name} · ${n}`).join(' / '):selectedProgram==='all'?'从功能状态与候选基因逐层筛选':'按当前类别内功能评分的前30%筛选，散点图同步高亮';
  $('screenMessage').textContent=r.message||'';
  $('screenPrograms').innerHTML=`<button class="screen-program ${selectedProgram==='all'?'active':''}" data-program="all"><strong>全部细胞</strong><small>${nf.format(r.total)} <span>个细胞</span></small></button>`+r.programs.map(p=>`<button class="screen-program ${p.key===selectedProgram?'active':''}" data-program="${esc(p.key)}" ${p.available?'':'disabled'} title="${esc(p.genes.join(', '))}"><strong>${esc(p.name)}</strong><small>${p.available?'平均评分 '+p.mean?.toFixed(2):'基因覆盖不足'}</small><small>${p.genes.length} / ${p.total} <span>个基因</span></small></button>`).join('');
  $('screenPrograms').querySelectorAll('[data-program]').forEach(button=>button.onclick=()=>{selectedProgram=button.dataset.program;refreshCellScreen();});
  $('screenGenes').textContent=r.excluded.length?'状态定义基因：'+r.excluded.join(' · '):'';
  $('screenMetrics').innerHTML=[['选中细胞',nf.format(r.selected)],['比较组细胞',nf.format(r.comparator)],['满足条件的基因',nf.format(r.candidate_count)]].map(([name,value])=>`<div><small>${name}</small><strong>${value}</strong></div>`).join('');
  $('screenComparison').textContent=`比较：选中细胞 vs ${r.comparison} · 按平均表达差排序 · 显示前30个`;
  $('screenCandidates').innerHTML=r.candidates.length?`<table class="candidate-table"><thead><tr><th>基因</th><th>平均表达差</th><th>选中 / 比较组表达比例</th><th>患者同向数 / 可评估数</th></tr></thead><tbody>${r.candidates.map(g=>`<tr><td><button class="gene-link" data-screen-gene="${esc(g.gene)}">${esc(g.gene)}</button></td><td><div class="delta-cell"><i style="width:${Math.max(2,g.delta/r.candidates[0].delta*70)}px"></i><span>${g.delta.toFixed(2)}</span></div></td><td>${percent(g.positive)} / ${percent(g.other_positive)}</td><td>${g.agreements} / ${g.eligible}</td></tr>`).join('')}</tbody></table>`:'<div class="screen-empty">当前条件下没有候选基因，可调整筛选条件或功能状态。</div>';
  $('screenCandidates').querySelectorAll('[data-screen-gene]').forEach(button=>button.onclick=()=>{$('stateGene').value=button.dataset.screenGene;expression('state');$('stateCanvas').scrollIntoView({behavior:'smooth',block:'center'});});
  $('screenPatients').innerHTML=r.patients.map(p=>`<div class="screen-patient"><div><strong>${esc(p.patient)}</strong><span>${p.selected} / ${p.total}</span></div><div class="bar-track"><div class="bar-fill" style="width:${p.total?100*p.selected/p.total:0}%;background:${typeColors[selectedCellType]}"></div></div></div>`).join('');
  $('screenExport').disabled=!r.candidates.length;
}
for(const id of ['screenPatient','screenPositive','screenDelta','screenConsistent'])$(id).onchange=refreshCellScreen;
$('screenClear').onclick=()=>{++screeningRequest;selectedCellType=null;selectedProgram='all';screenResult=null;$('cellScreenPanel').hidden=true;barList(reference.type_counts,$('referenceComposition'));renderState();};
$('screenSpatial').onclick=()=>{spatialFocus=spatial.fine_labels?.includes(selectedCellType)?selectedCellType:screenTaxonomy.find(item=>item.key===selectedCellType)?.parent||selectedCellType;preferredResearchTarget=spatialFocus;$('spatialColor').value='type';showPage('spatial');toast(spatialFocus!==selectedCellType?'已显示髓系细胞的空间分布':'已高亮映射为该细胞类别的空间细胞');};
$('screenExport').onclick=()=>{
  if(!screenResult?.candidates.length)return;
  const rows=[['gene','mean_difference_log_normalized','selected_positive_fraction','comparison_positive_fraction','patients_same_direction','patients_evaluable'],...screenResult.candidates.map(g=>[g.gene,g.delta,g.positive,g.other_positive,g.agreements,g.eligible])];
  const url=URL.createObjectURL(new Blob([rows.map(row=>row.join('\t')).join('\n')],{type:'text/tab-separated-values;charset=utf-8'}));download(url,'candidate_genes.tsv');setTimeout(()=>URL.revokeObjectURL(url),1000);
};
initNeighborhoodGuide();
initResearchWorkspace();
initNicheExplorer();
getJSON('/api/agent/status').then(agentStatus).catch(error=>{$('agentNotice').textContent=error.message;});
const initial=location.hash.slice(1);if(initial==='methods'){$('analysisRecords').open=true;activePage='overview';}else if(['overview','states','spatial','agent'].includes(initial))activePage=initial;
load().catch(error=>{$('loading').hidden=true;$('error').hidden=false;$('error').textContent=`页面暂时无法读取分析结果：${error.message}\n请确认本地服务正在运行。`;});
