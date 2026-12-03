"use strict";
const $=id=>document.getElementById(id),palette=['#58a4d0','#e4b643','#af78b3','#65b39b','#e88a44','#d36c88','#6582cf','#74b65f','#b08a60','#8099ae'];
const typeNames={B:'B细胞',CD4T:'CD4 T细胞',CD8T:'CD8 T细胞',NK:'NK细胞',Plasma:'浆细胞',Macrophage:'巨噬细胞',DC:'树突状细胞',Fibroblast:'成纤维细胞',Endothelial:'内皮细胞',Cancer:'癌细胞',Unknown:'未确认'};
let mapIndices=[],slideGridIndices=[];
let language='zh',source=null,result=null,center=0,selected='',nearby=null,localIndices=[],slideIndices=[],slideLocal=true,tissue=null,health=null,polling=null,history=[],agentReady=false,loadRequest=0,selectionRequest=0,slideRequest=0;
const valuesCache=new Map(),imageCache=new Map();
let authorPlotInfo=null;
const t=(zh,en)=>language==='en'?en:zh;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const typeLabel=value=>language==='en'?value:typeNames[value]||value;
const state=()=>({dataset:$('dataset').value,mode:$('analysisView').value||'spatial',radius:50});
const query=extra=>new URLSearchParams({...state(),...extra});
async function api(url,body){const response=await fetch(url,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'NicheLab'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok||data.error)throw new Error(data.error||t('请求失败','Request failed'));return data;}
function status(message){$('status').textContent=message;}
const nicheLabel=name=>name?.startsWith('NewSE')?t('区域','Region ')+name.slice(5):name;
function labelAt(index){return result?.ready?result.labels[index]:t('待计算','Pending');}
function nicheColor(label){if(result?.colors?.[label])return result.colors[label];const index=result?.niches.indexOf(label)??-1;return index>=0?palette[index%palette.length]:'#59616c';}
const mainPlot=new Scatter($('nicheMap'),$('nicheTooltip'),i=>selectCenter(mapIndices[i]));
const detailPlot=new Scatter($('detailMap'),$('detailTooltip'),i=>selectCenter(localIndices[i]));
function clear(message){for(const plot of [mainPlot,detailPlot])plot.clear(message);$('authorStainContent').hidden=true;}
function methodInfo(){
  const recover=state().mode==='recover';$('run').textContent=recover?t('读取参考SE1–SE9','Load reference SE1–SE9'):t('读取空间区域','Load spatial regions');
  if(recover){$('methodInfo').textContent=t('作者预训练模型 · 参考SE1–SE9／NonSE，与空间区域分别展示。','Author pretrained model · reference SE1–SE9 / NonSE, shown separately from spatial regions.');return;}
  $('methodInfo').textContent=t('作者空间建模：细胞类型邻域表达 → SNF网络融合 → 区域聚类；50 μm半径，100 μm网格。','Author spatial model: cell-type neighborhood expression → SNF fusion → region clustering; radius 50 μm, grid 100 μm.');
}
async function checkHealth(refresh=false){try{health=await api('/api/official/health'+(refresh?'?refresh=1':''));$('healthInfo').textContent=health.message;$('healthInfo').parentElement.classList.toggle('error',!health.ready);$('run').disabled=!health.ready||Boolean(polling);}catch(error){$('healthInfo').textContent=error.message;$('run').disabled=true;}}
async function samples(selectedId){const rows=await api('/api/official/samples');$('dataset').innerHTML=rows.map(row=>`<option value="${esc(row.id)}">${esc(row.name)}</option>`).join('');if(selectedId&&rows.some(row=>row.id===selectedId))$('dataset').value=selectedId;else if(rows.length)$('dataset').value=rows.at(-1).id;}
async function load(){
  if(!$('dataset').value){source=null;result=null;clear(t('上传空间数据后开始分析','Upload spatial data to begin'));status(t('请选择或上传空间数据','Select or upload spatial data'));return;}
  const request=++loadRequest;result=null;source=null;nearby=null;center=0;selected='';slideLocal=true;valuesCache.clear();imageCache.clear();history=[];$('agentMessages').replaceChildren();$('agentSend').disabled=true;clear(t('读取数据…','Loading data…'));methodInfo();status(t('读取表达、坐标和细胞类型…','Loading expression, coordinates and cell types…'));
  try{const dataset=$('dataset').value;const [data,saved,context]=await Promise.all([api('/api/official/source?'+query()),api('/api/official/result?'+query()),api('/api/official/tissue?'+query())]);if(request!==loadRequest)return;
    source=data;result=saved.ready?saved:null;tissue=context.available?context:null;const candidates=data.cell_types.map((type,i)=>type==='Macrophage'?i:-1).filter(i=>i>=0);if(candidates.length){const xs=data.coords.map(p=>p[0]).sort((a,b)=>a-b),ys=data.coords.map(p=>p[1]).sort((a,b)=>a-b),cx=xs[Math.floor(xs.length/2)],cy=ys[Math.floor(ys.length/2)];center=candidates.reduce((best,i)=>Math.hypot(data.coords[i][0]-cx,data.coords[i][1]-cy)<Math.hypot(data.coords[best][0]-cx,data.coords[best][1]-cy)?i:best,candidates[0]);}
    $('dataInfo').textContent=`${data.name} · ${data.cells.toLocaleString()}${t('个分析细胞',' analyzed cells')} · ${data.genes.length}${t('个基因',' genes')} · ${data.type_source}`;
    $('scopeInfo').textContent=data.scope+(tissue?` · ${t('组织背景含','Tissue context: ')}${tissue.cells.toLocaleString()}${t('个细胞',' cells')}`:'');
    $('analysisProgress').value=result?100:0;$('agentSend').disabled=!agentReady||!result;
    status(result?t('已载入官方计算结果','Loaded official analysis result'):t('数据已准备，等待官方模型计算','Data ready; waiting for official analysis'));if(saved.running&&!polling)trackJob(state(),saved);
    drawMap();await Promise.all([selectCenter(center),drawSlides()]);
  }catch(error){if(request===loadRequest){clear(error.message);status(error.message);}}
}
function localBounds(){if(!source)return null;const [x,y]=source.coords[center],half=Number($('windowSize').value)/2;return [x-half,x+half,y-half,y+half];}
function localBox(){const bounds=localBounds();if(!bounds)return [];const [x0,x1,y0,y1]=bounds;return [{boundary:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]],color:'#e9c940',dashed:true}];}
function spatialColors(labels,abundances,names){
  if(result?.mode==='spatial')return labels.map(nicheColor);
  const column=names?.indexOf(selected)??-1;
  return labels.map((label,i)=>column>=0?`rgb(${Math.round(25+230*abundances[i][column])},${Math.round(45+140*abundances[i][column])},${Math.round(65+40*abundances[i][column])})`:nicheColor(label));
}
function drawMap(){
  if(!source)return;
  const grid=result?.grid;mapIndices=grid?grid.center_indices:source.cell_ids.map((_,i)=>i);
  const positions=grid?grid.coords:source.coords,labels=grid?grid.labels:source.cell_ids.map((_,i)=>labelAt(i));
  mainPlot.set(positions,spatialColors(labels,grid?.abundances,grid?.names),{spatial:true,background:'#000',showAxes:false,padding:12,pointRadius:grid?2:1,boundaries:localBox(),opacity:i=>(grid&&result?.mode!=='spatial')||!selected||labels[i]===selected?1:.18,tooltip:i=>grid?`${t('空间邻域','Spatial neighborhood')} · ${nicheLabel(labels[i])}${selected&&result?.mode!=='spatial'&&grid.names.includes(selected)?' · '+selected+': '+(100*grid.abundances[i][grid.names.indexOf(selected)]).toFixed(1)+'%':''}`:`${source.cell_ids[i]} · ${labelAt(i)}`});
  $('modelInfo').textContent=result?`${result.method} · ${result.niches.length}${result.mode==='spatial'?t('个空间区域',' spatial regions'):t('类生态位',' niche types')} · ${result.assigned_cells.toLocaleString()}${t('个已分配细胞',' assigned cells')}`+(grid?` · ${grid.coords.length.toLocaleString()}${t('个空间邻域',' spatial neighborhoods')}`:''):t('空间区域结果待生成','Spatial region results pending');
  const groups=result?[...result.niches,...['NonSE','未纳入','未分配','未覆盖','质控未纳入'].filter(name=>result.sizes[name])]:[];
  $('nicheLegend').innerHTML=result?['',...groups].map(name=>`<button class="${selected===name?'active':''}" data-niche="${esc(name)}"><i style="background:${name?nicheColor(name):'#8099ae'}"></i>${esc(nicheLabel(name)||t('全部','All'))}${name?' · '+result.sizes[name].toLocaleString():''}</button>`).join(''):'';
  $('nicheLegend').querySelectorAll('button').forEach(button=>button.onclick=()=>{selected=button.dataset.niche;drawMap();drawSlides();});
}
async function selectCenter(index){
  if(!source||index<0||index>=source.cells)return;center=index;$('cellId').value=source.cell_ids[index];const request=++selectionRequest,dataset=source.id;
  try{const data=await api('/api/official/neighbors?'+query({cell:index}));if(request!==selectionRequest||source?.id!==dataset)return;nearby=data;
    const bounds=localBounds();localIndices=source.cell_ids.map((_,i)=>i).filter(i=>{const [x,y]=source.coords[i];return x>=bounds[0]&&x<=bounds[1]&&y>=bounds[2]&&y<=bounds[3];});
    const types=new Map([...new Set(source.cell_types)].sort().map((type,i)=>[type,palette[i%palette.length]])),[cx,cy]=source.coords[center],circle=Array.from({length:64},(_,i)=>[cx+data.radius*Math.cos(i*Math.PI/32),cy+data.radius*Math.sin(i*Math.PI/32)]);
    const background=await picture('tissue');if(request!==selectionRequest||source?.id!==dataset)return;
    detailPlot.set(localIndices.map(i=>source.coords[i]),localIndices.map(i=>result?nicheColor(labelAt(i)):types.get(source.cell_types[i])),{spatial:true,background:'#000',showAxes:false,padding:12,pointRadius:1.4,center:localIndices.indexOf(center),reset:true,bounds,exactBounds:true,raster:background?{image:background,bounds:tissueBounds()}:undefined,boundaries:[{boundary:circle,color:'#e9c940',dashed:true}],tooltip:j=>`${source.cell_ids[localIndices[j]]} · ${typeLabel(source.cell_types[localIndices[j]])} · ${labelAt(localIndices[j])}`});
    $('neighborhoodInfo').textContent=`${t('中心','Center')} ${data.cell_id} · ${t('圈内半径','Circle radius')} ${data.radius} · ${data.indices.length}${t('个分析细胞（含中心）',' analyzed cells including center')} · ${t('视野内','In field: ')}${localIndices.length}`;
    const counts=new Map();data.indices.forEach(i=>counts.set(source.cell_types[i],(counts.get(source.cell_types[i])||0)+1));$('localComposition').innerHTML=[...counts].sort((a,b)=>b[1]-a[1]).map(([type,count])=>`<span><i style="background:${types.get(type)}"></i>${esc(typeLabel(type))} · ${count}</span>`).join('');
    drawMap();
    if(slideLocal)drawSlides();
  }catch(error){$('neighborhoodInfo').textContent=error.message;}
}
function boundsOf(points){let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;for(const [x,y] of points){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}const pad=Math.max(x1-x0,y1-y0)*.04||1;return [x0-pad,x1+pad,y0-pad,y1+pad];}
function tissueViewBounds(){const [x0,y0,x1,y1]=tissue.bounds,pad=Math.max(x1-x0,y1-y0)*.03;return [x0-pad,x1+pad,y0-pad,y1+pad];}
function tissueBounds(){const [x0,y0,x1,y1]=tissue.bounds,span=Math.max(x1-x0,y1-y0)*1200/1150,cx=(x0+x1)/2,cy=(y0+y1)/2;return [cx-span/2,cx+span/2,cy-span/2,cy+span/2];}
async function picture(gene){
  if(!tissue||!['PKM','FOS','CD68','tissue'].includes(gene))return null;
  const key=source.id+'|'+gene;
  if(!imageCache.has(key))imageCache.set(key,new Promise(resolve=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>resolve(null);image.src=tissue.images?.[gene]||('/api/official/tissue?'+new URLSearchParams({dataset:source.id,image:gene}));}));
  return imageCache.get(key);
}
function drawCorrespondence(info,followMain=true){
  const rows=info.correspondence||[];$('regionReference').hidden=info.mode!=='spatial'||!rows.length;
  if(!rows.length)return;
  const choice=$('correspondenceRegion').value,preferred=followMain&&rows.some(row=>row.region===selected)?selected:choice;
  $('correspondenceRegion').innerHTML=rows.map(row=>`<option value="${esc(row.region)}">${esc(nicheLabel(row.region))}</option>`).join('');
  if(rows.some(row=>row.region===preferred))$('correspondenceRegion').value=preferred;
  const row=rows.find(row=>row.region===$('correspondenceRegion').value)||rows[0];
  const values=Object.entries(row.fractions).filter(([,v])=>v>0).sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true}));
  $('regionReferenceBar').innerHTML=values.map(([name,value])=>`<span title="${esc(name)} ${(value*100).toFixed(1)}%" style="width:${value*100}%;background:${esc(info.reference_colors?.[name]||'#7a858e')}"></span>`).join('');
  $('regionReferenceLabels').textContent=[...values].sort((a,b)=>b[1]-a[1]).map(([name,value])=>`${name} ${(value*100).toFixed(1)}%`).join(' · ');
  $('correspondenceRegion').onchange=()=>drawCorrespondence(info,false);
}
const selectedHeatmapSEs={};
function drawSEHeatmaps(info){
  const method=info.abundance_method,names=method?.se_names||[],available=names.length>0;
  $('seHeatmaps').hidden=!available;$('authorAbundance').hidden=available;
  if(!available)return;
  const mode=info.mode||state().mode,relative=$('seHeatmapScale').value==='relative';
  $('seScaleHigh').textContent=relative?t('高','High'):'1';
  $('seScaleCaption').textContent=relative?t('每种SE按全片最大丰度缩放','Each SE scaled to its tissue-wide maximum'):t('实际丰度：共用0–1色阶','Absolute abundance: shared 0–1 scale');
  const defaults=mode==='recover'?['SE1','SE7','SE9']:names.slice(0,3);
  const selected=selectedHeatmapSEs[mode]||defaults;selectedHeatmapSEs[mode]=selected;
  for(let i=0;i<3;i++){
    const control=$('seHeatmapSelect'+i),name=names.includes(selected[i])?selected[i]:names[i%names.length];selected[i]=name;
    control.innerHTML=names.map(se=>`<option value="${esc(se)}">${esc(nicheLabel(se))}</option>`).join('');control.value=name;
    $('seHeatmapImage'+i).src=(relative?info.relative_panel_urls:info.panel_urls)?.[name]||('/api/official/staining?'+new URLSearchParams({dataset:source.id,mode,key:info.key,image:'abundance_'+(relative?'relative_':'')+name+'.png'}));
    $('seHeatmapImage'+i).title=name+' · '+t('全片最高丰度','Tissue-wide maximum abundance')+' '+Number(method.relative_maxima?.[name]||0).toFixed(3);
    control.onchange=()=>{selected[i]=control.value;drawSEHeatmaps(info);};
  }
  $('seHeatmapMethod').textContent=`${info.width} × ${info.width} μm · ${method.roi_spots} ${t('个有效空间点','valid spatial spots')} · ${t('仅纳入已分配细胞；50 μm邻域；自身与6个近邻平均','Assigned cells only; 50 μm radius; mean of self and 6 nearest spots')}`;
}
function showAuthorStaining(info){
  authorPlotInfo=info;if(info.ready)$('stainWindowSize').value=String(info.width);
  $('authorStainContent').hidden=!info.ready;$('authorStainPdf').hidden=!info.ready;
  if(!info.ready){$('authorStainStatus').textContent=info.message;return;}
  const q=image=>new URLSearchParams({dataset:source.id,key:info.key,image,mode:info.mode||state().mode});
  const recover=(info.mode||state().mode)==='recover';
  $('authorStainTitle').textContent=recover?t('参考生态型全景与局部对照','Reference ecotype architecture'):t('空间区域全景与局部对照','Spatial-region architecture');
  $('authorStainCaption').textContent=recover?t('左上为全景定位；右上为选区参考SE，左下为距推断肿瘤边界的距离，右下为细胞类型。','Top left: tissue overview; top right: reference SEs; bottom left: inferred margin distance; bottom right: cell types.'):t('左上为全景定位；右上为选区空间区域，左下为距推断肿瘤边界的距离，右下为细胞类型。','Top left: tissue overview; top right: spatial regions; bottom left: inferred margin distance; bottom right: cell types.');
  $('authorAbundanceTitle').textContent=recover?t('局部SE丰度对照','Local SE abundance'):t('局部空间区域丰度对照','Local spatial-region abundance');
  $('authorAbundanceCaption').textContent=t('每列可选择一种类型；三图显示同一选区，可切换相对富集与实际丰度。','Select a type in each column; all three panels share one ROI. Switch between relative enrichment and absolute abundance.');
  $('authorArchitecture').src=info.architecture_url||('/api/official/staining?'+q('architecture.png'));
  if(!info.abundance_method)$('authorAbundance').src=info.abundance_url||('/api/official/staining?'+q('abundance.png'));
  drawSEHeatmaps(info);
  $('authorStainPdf').href=info.pdf_url||('/api/official/staining?'+q('architecture.pdf'));
  $('renderAuthorStain').hidden=Boolean(info.precomputed);$('authorAnnotation').textContent=info.annotation;drawCorrespondence(info);
  $('authorColorLegend').innerHTML=['SE','CellType'].map(category=>`<strong>${category==='SE'?t('空间区域','Spatial regions'):t('细胞类型','Cell types')}</strong>`+(info.colors||[]).filter(row=>row.category===category).map(row=>`<span><i style="background:${esc(row.color)}"></i>${esc(category==='SE'?nicheLabel(row.label):typeLabel(row.label))}</span>`).join('')).join('<span style="flex-basis:100%"></span>');
  $('authorStainStatus').textContent=`${info.renderer} · ${t('示例选区中心','Example ROI center')} ${info.cell_id} · ${info.width} × ${info.width} μm`;
}
async function drawSlides(){
  const request=++slideRequest;if(!source)return;const context=state(),dataset=source.id;
  try{const info=await api('/api/official/staining?'+new URLSearchParams(context));if(request!==slideRequest||source?.id!==dataset||state().mode!==context.mode)return;showAuthorStaining(info);}catch(error){if(request===slideRequest)$('authorStainStatus').textContent=error.message;}
}
$('renderAuthorStain').onclick=async()=>{
  if(!source)return;const context=state(),dataset=source.id;$('renderAuthorStain').disabled=true;$('authorStainStatus').textContent=t('作者绘图函数计算中…','Running the author plotting function…');
  try{const info=await api('/api/official/staining',{...context,center,width:Number($('stainWindowSize').value)});if(source?.id===dataset&&state().mode===context.mode)showAuthorStaining(info);}catch(error){$('authorStainStatus').textContent=error.message;}finally{$('renderAuthorStain').disabled=false;}
};
$('seHeatmapScale').onchange=()=>{if(authorPlotInfo)drawSEHeatmaps(authorPlotInfo);};
$('stainWindowSize').onchange=()=>{if(source)$('renderAuthorStain').onclick();};
function trackJob(context,job){
  const matches=()=>{const current=state();return current.dataset===context.dataset&&current.mode===context.mode&&current.radius===context.radius;};
  if(matches()){$('analysisProgress').value=job.progress;status(job.message);}else status(t('后台任务正在计算，可查看现有结果','Analysis is running in the background; existing results remain available'));
  $('uploadButton').disabled=true;$('run').disabled=true;
  polling=setInterval(async()=>{try{const current=await api('/api/official/status?'+new URLSearchParams(context));if(matches()){$('analysisProgress').value=current.progress;status(current.message);}if(!current.running){clearInterval(polling);polling=null;$('uploadButton').disabled=false;$('run').disabled=!health?.ready;if(matches()&&!current.error)await load();else if(current.error&&matches())status(current.error);}}catch(error){clearInterval(polling);polling=null;$('uploadButton').disabled=false;status(error.message);$('run').disabled=!health?.ready;}},1500);
}
async function run(){
  try{const context=state();$('run').disabled=true;const job=await api('/api/official/run',context);trackJob(context,job);}catch(error){status(error.message);$('run').disabled=!health?.ready;}
}
$('run').onclick=run;$('refreshHealth').onclick=()=>checkHealth(true);$('dataset').onchange=load;$('analysisView').onchange=load;
$('windowSize').onchange=()=>selectCenter(center);$('resetMap').onclick=()=>{selected='';mainPlot.reset();drawMap();};
$('locate').onclick=()=>{if(!source)return;const index=source.cell_ids.indexOf($('cellId').value.trim());if(index<0){$('neighborhoodInfo').textContent=t('当前分析数据中没有此 ID','Cell ID not found in analyzed data');return;}selectCenter(index);};$('cellId').onkeydown=event=>{if(event.key==='Enter')$('locate').click();};
$('exportLabels').onclick=()=>{if(!result)return;const rows=[['cell_id','x','y','cell_type','niche','prediction_score'],...source.cell_ids.map((id,i)=>[id,...source.coords[i],source.cell_types[i],result.labels[i],result.scores?.[i]??''])];const url=URL.createObjectURL(new Blob([rows.map(row=>row.join('\t')).join('\n')],{type:'text/tab-separated-values;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='official_spatial_niches.tsv';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
function uploadFile(id,role,file,completed,total){return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('POST',`/api/uploads/${id}/${role}`);xhr.setRequestHeader('X-Requested-With','NicheLab');xhr.upload.onprogress=event=>$('uploadProgress').value=100*(completed+event.loaded)/total;xhr.onerror=()=>reject(new Error('Upload failed'));xhr.onload=()=>{try{const data=JSON.parse(xhr.responseText);if(xhr.status>=400||data.error)throw new Error(data.error||'Upload failed');resolve(data);}catch(error){reject(error);}};xhr.send(file);});}
$('uploadForm').onsubmit=async event=>{event.preventDefault();const counts=$('countsFile').files[0],coords=$('coordsFile').files[0];if(!counts||!coords)return;$('uploadButton').disabled=true;$('uploadProgress').hidden=false;try{$('uploadStatus').textContent=t('上传中…','Uploading…');const created=await api('/api/uploads',{name:counts.name.replace(/\.csv$/i,'').slice(0,80),modality:'spatial',format:'vizgen'});const total=counts.size+coords.size;await uploadFile(created.id,'counts',counts,0,total);await uploadFile(created.id,'cells',coords,counts.size,total);$('uploadStatus').textContent=t('校验中…','Validating…');await api('/api/uploads/'+created.id+'/complete',{});$('uploadStatus').textContent=t('数据已准备','Data ready');await samples('upload_'+created.id);await load();}catch(error){$('uploadStatus').textContent=error.message;}finally{$('uploadButton').disabled=false;}};
function bubble(role,text){const element=document.createElement('div');element.className='agent-message '+role;const heading=document.createElement('strong');heading.textContent=role==='user'?t('你','You'):t('ImmuNiche 智能体','ImmuNiche agent');const content=document.createElement('div');content.className='agent-text';if(role==='user')content.textContent=text;else content.innerHTML=renderAgentMarkdown(text);element.append(heading,content);$('agentMessages').append(element);}
$('agentPrompts').querySelectorAll('button').forEach(button=>button.onclick=()=>{$('agentQuestion').value=button.textContent;$('agentQuestion').focus();});
$('agentForm').onsubmit=async event=>{event.preventDefault();if(!result){$('agentNotice').textContent=t('请先完成生态位计算','Complete niche analysis first');return;}const message=$('agentQuestion').value.trim();if(!message)return;bubble('user',message);$('agentQuestion').value='';$('agentSend').disabled=true;$('agentNotice').textContent=t('查询结果并解读…','Querying results…');try{const response=await api('/api/official/chat',{message,history,language,context:{...state(),cell:center,niche:selected||labelAt(center),gene:''}});bubble('assistant',response.answer);history=[...history,{role:'user',content:message},{role:'assistant',content:response.answer}].slice(-8);$('agentNotice').textContent=t('已根据当前计算结果解读','Interpreted using current analysis results');}catch(error){$('agentNotice').textContent=error.message;}finally{$('agentSend').disabled=!agentReady||!result;}};
$('language').onchange=()=>{language=$('language').value;document.documentElement.lang=language==='en'?'en':'zh-CN';document.querySelectorAll('[data-zh]').forEach(el=>el.textContent=el.dataset[language]);$('analysisView').options[0].textContent=t('空间区域','Spatial regions');$('analysisView').options[1].textContent=t('参考生态型 SE1–SE9','Reference SE1–SE9');methodInfo();drawMap();if(source){selectCenter(center);drawSlides();}};
api('/api/agent/status').then(state=>{agentReady=state.configured;$('agentState').textContent=agentReady?t('已就绪','Ready'):t('待启用','Not configured');$('agentSend').disabled=!agentReady||!result;}).catch(error=>$('agentNotice').textContent=error.message);
clear(t('读取空间数据…','Loading spatial data…'));checkHealth();samples().then(load).catch(error=>status(error.message));
