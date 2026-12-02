"use strict";
const $=id=>document.getElementById(id),palette=['#58a4d0','#e4b643','#af78b3','#65b39b','#e88a44','#d36c88','#6582cf','#74b65f','#b08a60','#8099ae'];
const typeNames={B:'B细胞',CD4T:'CD4 T细胞',CD8T:'CD8 T细胞',NK:'NK细胞',Plasma:'浆细胞',Macrophage:'巨噬细胞',DC:'树突状细胞',Fibroblast:'成纤维细胞',Endothelial:'内皮细胞',Cancer:'癌细胞',Unknown:'未确认'};
let mapIndices=[],slideGridIndices=[];
let language='zh',source=null,result=null,center=0,selected='',nearby=null,localIndices=[],slideIndices=[],slideLocal=false,tissue=null,health=null,polling=null,history=[],agentReady=false,loadRequest=0,selectionRequest=0,slideRequest=0;
const valuesCache=new Map(),imageCache=new Map();
const t=(zh,en)=>language==='en'?en:zh;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const typeLabel=value=>language==='en'?value:typeNames[value]||value;
const state=()=>({dataset:$('dataset').value,mode:'recover',radius:50});
const query=extra=>new URLSearchParams({...state(),...extra});
async function api(url,body){const response=await fetch(url,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'NicheLab'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok||data.error)throw new Error(data.error||t('请求失败','Request failed'));return data;}
function status(message){$('status').textContent=message;}
function labelAt(index){return result?.ready?result.labels[index]:t('待计算','Pending');}
function nicheColor(label){const index=result?.niches.indexOf(label)??-1;return index>=0?palette[index%palette.length]:'#59616c';}
const mainPlot=new Scatter($('nicheMap'),$('nicheTooltip'),i=>selectCenter(mapIndices[i]));
const detailPlot=new Scatter($('detailMap'),$('detailTooltip'),i=>selectCenter(localIndices[i]));
const typePlot=new Scatter($('typeMap'),$('typeTooltip'),i=>selectCenter(slideIndices[i]));
const genePlot=new Scatter($('geneMap'),$('geneTooltip'),i=>selectCenter(slideIndices[i]));
const slidePlot=new Scatter($('slideNicheMap'),$('slideNicheTooltip'),i=>selectCenter(result?.grid?result.grid.center_indices[slideGridIndices[i]]:slideIndices[i]));
const secondPlot=new Scatter($('secondMap'),$('secondTooltip'),i=>selectCenter(slideIndices[i]));
function clear(message){for(const plot of [mainPlot,detailPlot,typePlot,genePlot,slidePlot,secondPlot])plot.clear(message);}
function methodInfo(){
  $('methodInfo').textContent=t('作者预训练模型 · SE1–SE9／NonSE。空间邻域用于展示各生态型的局部丰度。','Author pretrained model · SE1–SE9 / NonSE. Spatial neighborhoods show local ecotype abundance.');
}
async function checkHealth(refresh=false){try{health=await api('/api/official/health'+(refresh?'?refresh=1':''));$('healthInfo').textContent=health.message;$('healthInfo').parentElement.classList.toggle('error',!health.ready);$('run').disabled=!health.ready||Boolean(polling);}catch(error){$('healthInfo').textContent=error.message;$('run').disabled=true;}}
async function samples(selectedId){const rows=await api('/api/official/samples');$('dataset').innerHTML=rows.map(row=>`<option value="${esc(row.id)}">${esc(row.name)}</option>`).join('');if(selectedId&&rows.some(row=>row.id===selectedId))$('dataset').value=selectedId;else if(rows.length)$('dataset').value=rows.at(-1).id;}
async function load(){
  if(!$('dataset').value){source=null;result=null;clear(t('上传空间数据后开始分析','Upload spatial data to begin'));status(t('请选择或上传空间数据','Select or upload spatial data'));return;}
  const request=++loadRequest;result=null;source=null;nearby=null;center=0;selected='';slideLocal=false;valuesCache.clear();imageCache.clear();history=[];$('agentMessages').replaceChildren();$('agentSend').disabled=true;clear(t('读取数据…','Loading data…'));methodInfo();status(t('读取表达、坐标和细胞类型…','Loading expression, coordinates and cell types…'));
  try{const dataset=$('dataset').value;const [data,saved,context]=await Promise.all([api('/api/official/source?'+query()),api('/api/official/result?'+query()),api('/api/official/tissue?'+query())]);if(request!==loadRequest)return;
    source=data;result=saved.ready?saved:null;tissue=context.available?context:null;const candidates=data.cell_types.map((type,i)=>type==='Macrophage'?i:-1).filter(i=>i>=0);if(candidates.length){const xs=data.coords.map(p=>p[0]).sort((a,b)=>a-b),ys=data.coords.map(p=>p[1]).sort((a,b)=>a-b),cx=xs[Math.floor(xs.length/2)],cy=ys[Math.floor(ys.length/2)];center=candidates.reduce((best,i)=>Math.hypot(data.coords[i][0]-cx,data.coords[i][1]-cy)<Math.hypot(data.coords[best][0]-cx,data.coords[best][1]-cy)?i:best,candidates[0]);}
    const genes=[...data.genes].sort();for(const id of ['gene','geneSecond'])$(id).innerHTML=genes.map(g=>`<option value="${esc(g)}">${esc(g)}</option>`).join('');
    $('gene').value=genes.includes('PKM')?'PKM':genes[0];$('geneSecond').value=genes.includes('FOS')?'FOS':genes.at(-1);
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
  const column=names?.indexOf(selected)??-1;
  return labels.map((label,i)=>column>=0?`rgb(${Math.round(25+230*abundances[i][column])},${Math.round(45+140*abundances[i][column])},${Math.round(65+40*abundances[i][column])})`:nicheColor(label));
}
function drawMap(){
  if(!source)return;
  const grid=result?.grid;mapIndices=grid?grid.center_indices:source.cell_ids.map((_,i)=>i);
  const positions=grid?grid.coords:source.coords,labels=grid?grid.labels:source.cell_ids.map((_,i)=>labelAt(i));
  mainPlot.set(positions,spatialColors(labels,grid?.abundances,grid?.names),{spatial:true,background:'#000',showAxes:false,padding:12,pointRadius:grid?2:1,boundaries:localBox(),opacity:i=>grid||!selected||labels[i]===selected?1:.18,tooltip:i=>grid?`${t('空间邻域','Spatial neighborhood')} · ${labels[i]}${selected?' · '+selected+': '+(100*grid.abundances[i][grid.names.indexOf(selected)]).toFixed(1)+'%':''}`:`${source.cell_ids[i]} · ${labelAt(i)}`});
  $('modelInfo').textContent=result?`${result.method} · ${result.niches.length}${t('类生态位',' niche types')} · ${result.assigned_cells.toLocaleString()}${t('个已分配细胞',' assigned cells')}`+(grid?` · ${grid.coords.length.toLocaleString()}${t('个空间邻域',' spatial neighborhoods')}`:''):t('尚无参考模型结果','No reference model results yet');
  const groups=result?[...result.niches,...['NonSE','未纳入','未分配'].filter(name=>result.sizes[name])]:[];
  $('nicheLegend').innerHTML=result?['',...groups].map(name=>`<button class="${selected===name?'active':''}" data-niche="${esc(name)}"><i style="background:${name?nicheColor(name):'#8099ae'}"></i>${esc(name||t('全部','All'))}${name?' · '+result.sizes[name].toLocaleString():''}</button>`).join(''):'';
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
async function expression(gene){const key=source.id+'|'+gene;if(!valuesCache.has(key)){if(valuesCache.size>=6)valuesCache.delete(valuesCache.keys().next().value);const promise=api('/api/official/expression?'+query({gene}));valuesCache.set(key,promise);promise.catch(()=>valuesCache.delete(key));}return valuesCache.get(key);}
function geneColors(values,hue){const positive=values.filter(v=>v>0).sort((a,b)=>a-b),max=positive[Math.floor((positive.length-1)*.99)]||1;return {max,colors:values.map(v=>{const q=Math.min(1,v/max)**.6;return hue==='red'?`rgb(${255*q},${43*q},${62*q})`:`rgb(${24*q},${207*q},${224*q})`;})};}
async function drawSlides(){
  const request=++slideRequest;if(!source)return;const current=source,gene=$('gene').value,second=$('geneSecond').value;
  try{const [a,b,context,firstRaster,secondRaster]=await Promise.all([expression(gene),expression(second),picture('tissue'),picture(gene),picture(second)]);if(request!==slideRequest||source!==current)return;
    const bounds=slideLocal&&nearby?localBounds():tissue?tissueViewBounds():boundsOf(source.coords);
    slideIndices=source.cell_ids.map((_,i)=>i).filter(i=>{const [x,y]=source.coords[i];return x>=bounds[0]&&x<=bounds[1]&&y>=bounds[2]&&y<=bounds[3];});const coords=slideIndices.map(i=>source.coords[i]);
    const types=[...new Set(source.cell_types)].sort(),colors=new Map(types.map((type,i)=>[type,palette[i%palette.length]]));const raster=context?{image:context,bounds:tissueBounds()}:undefined;
    const options={spatial:true,background:'#000',showAxes:false,padding:12,pointRadius:slideLocal?1.8:.8,reset:true,bounds,exactBounds:slideLocal,raster,opacity:()=>1,tooltip:j=>`${source.cell_ids[slideIndices[j]]} · ${typeLabel(source.cell_types[slideIndices[j]])}`};
    typePlot.set(coords,slideIndices.map(i=>colors.get(source.cell_types[i])),options);
    if(result?.grid){
      const grid=result.grid;slideGridIndices=grid.coords.map((_,i)=>i).filter(i=>{const [x,y]=grid.coords[i];return x>=bounds[0]&&x<=bounds[1]&&y>=bounds[2]&&y<=bounds[3];});
      const colors=spatialColors(grid.labels,grid.abundances,grid.names);
      slidePlot.set(slideGridIndices.map(i=>grid.coords[i]),slideGridIndices.map(i=>colors[i]),{...options,pointRadius:slideLocal?3:2,tooltip:j=>t('空间邻域','Spatial neighborhood')+' · '+grid.labels[slideGridIndices[j]]});
    }else slidePlot.set(coords,slideIndices.map(i=>nicheColor(labelAt(i))),{...options,opacity:i=>!selected||labelAt(slideIndices[i])===selected?1:.15,tooltip:j=>`${source.cell_ids[slideIndices[j]]} · ${labelAt(slideIndices[j])}`});
    for(const [plot,values,hue,name,image,titleId,infoId] of [[genePlot,a.values,'red',gene,firstRaster,'geneTitle','geneInfo'],[secondPlot,b.values,'cyan',second,secondRaster,'secondTitle','secondInfo']]){
      const scale=geneColors(values,hue);plot.set(coords,slideIndices.map(i=>scale.colors[i]),{...options,raster:image?{image,bounds:tissueBounds()}:undefined,skipPoints:Boolean(image),tooltip:j=>`${source.cell_ids[slideIndices[j]]} · ${name}: ${values[slideIndices[j]].toFixed(2)} log1p`});
      $(titleId).textContent=name;$(titleId).style.color=hue==='red'?'#d74752':'#168898';$(infoId).textContent=`log1p ${t('原始计数','raw counts')} · 0–${(image?tissue.expression[name].ceiling:scale.max).toFixed(2)} · ${image?tissue.cells.toLocaleString()+t('个组织细胞',' tissue cells'):source.cells.toLocaleString()+t('个分析细胞',' analyzed cells')}`;
    }
    $('typeLegend').innerHTML=types.map(type=>`<span><i style="background:${colors.get(type)}"></i>${esc(typeLabel(type))}</span>`).join('');
    $('slideNicheInfo').textContent=result?t('全部：按邻域主导类别着色；选择一个 SE：显示其邻域相对丰度。','All: dominant neighborhood class; select an SE to show its relative neighborhood abundance.'):t('等待当前官方模型计算；灰色仅表示细胞位置。','Waiting for official analysis; gray shows cell locations only.');
    $('slideInfo').textContent=(slideLocal?t('选中区域','Selected area'):t('组织全景','Tissue overview'))+' · '+t('细胞类型和生态位按分析细胞显示；灰色组织背景表示其他细胞。','Cell types and niches refer to analyzed cells; gray tissue context represents other cells.');
  }catch(error){if(request===slideRequest)$('slideInfo').textContent=error.message;}
}
function trackJob(context,job){
  const matches=()=>{const current=state();return current.dataset===context.dataset&&current.mode===context.mode&&current.radius===context.radius;};
  if(matches()){$('analysisProgress').value=job.progress;status(job.message);}else status(t('后台任务正在计算，可查看现有结果','Analysis is running in the background; existing results remain available'));
  $('uploadButton').disabled=true;$('run').disabled=true;
  polling=setInterval(async()=>{try{const current=await api('/api/official/status?'+new URLSearchParams(context));if(matches()){$('analysisProgress').value=current.progress;status(current.message);}if(!current.running){clearInterval(polling);polling=null;$('uploadButton').disabled=false;$('run').disabled=!health?.ready;if(matches()&&!current.error)await load();else if(current.error&&matches())status(current.error);}}catch(error){clearInterval(polling);polling=null;$('uploadButton').disabled=false;status(error.message);$('run').disabled=!health?.ready;}},1500);
}
async function run(){
  try{const context=state();$('run').disabled=true;const job=await api('/api/official/run',context);trackJob(context,job);}catch(error){status(error.message);$('run').disabled=!health?.ready;}
}
$('run').onclick=run;$('refreshHealth').onclick=()=>checkHealth(true);$('dataset').onchange=load;
$('windowSize').onchange=()=>selectCenter(center);$('gene').onchange=drawSlides;$('geneSecond').onchange=drawSlides;$('slideOverview').onclick=()=>{slideLocal=false;return drawSlides();};$('slideLocal').onclick=()=>{slideLocal=true;return drawSlides();};$('resetMap').onclick=()=>{selected='';mainPlot.reset();drawMap();};
$('locate').onclick=()=>{if(!source)return;const index=source.cell_ids.indexOf($('cellId').value.trim());if(index<0){$('neighborhoodInfo').textContent=t('当前分析数据中没有此 ID','Cell ID not found in analyzed data');return;}selectCenter(index);};$('cellId').onkeydown=event=>{if(event.key==='Enter')$('locate').click();};
$('exportLabels').onclick=()=>{if(!result)return;const rows=[['cell_id','x','y','cell_type','niche','prediction_score'],...source.cell_ids.map((id,i)=>[id,...source.coords[i],source.cell_types[i],result.labels[i],result.scores[i]])];const url=URL.createObjectURL(new Blob([rows.map(row=>row.join('\t')).join('\n')],{type:'text/tab-separated-values;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='official_spatial_niches.tsv';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
$('saveSlide').onclick=()=>{if(!source)return;const plots=[typePlot,genePlot,slidePlot,secondPlot];if(plots.some(plot=>!plot.points))return;const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=880;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,1200,880);ctx.font='18px sans-serif';plots.forEach((plot,i)=>{const x=i%2*600,y=Math.floor(i/2)*440;ctx.fillStyle='#193b50';ctx.fillText([t('细胞类型','Cell types'),$('gene').value,t('生态位','Niches'),$('geneSecond').value][i],x+12,y+28);ctx.drawImage(plot.canvas,x,y+40,600,400);});const link=document.createElement('a');link.href=canvas.toDataURL('image/png');link.download='virtual_slide.png';link.click();};
function uploadFile(id,role,file,completed,total){return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('POST',`/api/uploads/${id}/${role}`);xhr.setRequestHeader('X-Requested-With','NicheLab');xhr.upload.onprogress=event=>$('uploadProgress').value=100*(completed+event.loaded)/total;xhr.onerror=()=>reject(new Error('Upload failed'));xhr.onload=()=>{try{const data=JSON.parse(xhr.responseText);if(xhr.status>=400||data.error)throw new Error(data.error||'Upload failed');resolve(data);}catch(error){reject(error);}};xhr.send(file);});}
$('uploadForm').onsubmit=async event=>{event.preventDefault();const counts=$('countsFile').files[0],coords=$('coordsFile').files[0];if(!counts||!coords)return;$('uploadButton').disabled=true;$('uploadProgress').hidden=false;try{$('uploadStatus').textContent=t('上传中…','Uploading…');const created=await api('/api/uploads',{name:counts.name.replace(/\.csv$/i,'').slice(0,80),modality:'spatial',format:'vizgen'});const total=counts.size+coords.size;await uploadFile(created.id,'counts',counts,0,total);await uploadFile(created.id,'cells',coords,counts.size,total);$('uploadStatus').textContent=t('校验中…','Validating…');await api('/api/uploads/'+created.id+'/complete',{});$('uploadStatus').textContent=t('数据已准备','Data ready');await samples('upload_'+created.id);await load();}catch(error){$('uploadStatus').textContent=error.message;}finally{$('uploadButton').disabled=false;}};
function bubble(role,text){const element=document.createElement('div');element.className='agent-message '+role;const heading=document.createElement('strong');heading.textContent=role==='user'?t('你','You'):t('ImmuNiche 智能体','ImmuNiche agent');const content=document.createElement('div');content.className='agent-text';if(role==='user')content.textContent=text;else content.innerHTML=renderAgentMarkdown(text);element.append(heading,content);$('agentMessages').append(element);}
$('agentPrompts').querySelectorAll('button').forEach(button=>button.onclick=()=>{$('agentQuestion').value=button.textContent;$('agentQuestion').focus();});
$('agentForm').onsubmit=async event=>{event.preventDefault();if(!result){$('agentNotice').textContent=t('请先完成生态位计算','Complete niche analysis first');return;}const message=$('agentQuestion').value.trim();if(!message)return;bubble('user',message);$('agentQuestion').value='';$('agentSend').disabled=true;$('agentNotice').textContent=t('查询结果并解读…','Querying results…');try{const response=await api('/api/official/chat',{message,history,language,context:{...state(),cell:center,niche:labelAt(center),gene:$('gene').value}});bubble('assistant',response.answer);history=[...history,{role:'user',content:message},{role:'assistant',content:response.answer}].slice(-8);$('agentNotice').textContent=t('已根据当前计算结果解读','Interpreted using current analysis results');}catch(error){$('agentNotice').textContent=error.message;}finally{$('agentSend').disabled=!agentReady||!result;}};
$('language').onchange=()=>{language=$('language').value;document.documentElement.lang=language==='en'?'en':'zh-CN';document.querySelectorAll('[data-zh]').forEach(el=>el.textContent=el.dataset[language]);methodInfo();drawMap();if(source){selectCenter(center);drawSlides();}};
api('/api/agent/status').then(state=>{agentReady=state.configured;$('agentState').textContent=agentReady?t('已就绪','Ready'):t('待启用','Not configured');$('agentSend').disabled=!agentReady||!result;}).catch(error=>$('agentNotice').textContent=error.message);
clear(t('读取空间数据…','Loading spatial data…'));checkHealth();samples().then(load).catch(error=>status(error.message));