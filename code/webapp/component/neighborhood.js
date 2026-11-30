'use strict';
let neighborhoodResult=null,neighborhoodRequest=0,neighborhoodAutoKey="",neighborhoodCellDataset="",neighborhoodCellOrder=[];
const neighborhoodColors=['#ad70ad','#5984c2','#e2a14e','#0a8e82'];
function neighborhoodLevels(){
  const levels=new Map();if(neighborhoodResult?.dataset===spatial.id)for(const shell of neighborhoodResult.shells)if(shell.layer<=Number($('spatialLayers').value))for(const index of shell.indices)levels.set(index,shell.layer);
  return levels;
}
function updateNeighborhoodCells(){
  if(neighborhoodCellDataset!==spatial.id){
    neighborhoodCellDataset=spatial.id;
    neighborhoodCellOrder=spatial.cell_ids.map((id,index)=>({id:String(id),index})).sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true})||a.index-b.index);
    $('neighborhoodCellOptions').hidden=true;
  }
  const current=neighborhoodResult?.dataset===spatial.id?neighborhoodResult.center:-1;
  if($('neighborhoodCellOptions').hidden)$('neighborhoodCellSearch').value=current<0?'':`${spatial.cell_ids[current]} · ${typeName((spatial.fine_labels||spatial.labels)[current])}`;
  const position=neighborhoodCellOrder.findIndex(row=>row.index===current);
  $('previousNeighborhoodCell').disabled=position<=0;
  $('nextNeighborhoodCell').disabled=position<0||position>=neighborhoodCellOrder.length-1;
  $('neighborhoodCellTotal').textContent=position<0?'':`${position+1} / ${neighborhoodCellOrder.length}`;
}
function filterNeighborhoodCells(query=''){
  query=query.trim().toLowerCase();
  const rows=neighborhoodCellOrder.filter(row=>row.id.toLowerCase().includes(query)||typeName((spatial.fine_labels||spatial.labels)[row.index]).toLowerCase().includes(query));
  const options=$('neighborhoodCellOptions');options.hidden=false;$('neighborhoodCellSearch').setAttribute('aria-expanded','true');
  options.innerHTML=rows.length?rows.slice(0,60).map(row=>`<button type="button" data-cell-index="${row.index}">${esc(row.id)} · ${esc(typeName((spatial.fine_labels||spatial.labels)[row.index]))}</button>`).join(''):'<span>没有匹配的细胞</span>';
  options.querySelectorAll('[data-cell-index]').forEach(button=>button.onclick=()=>{closeNeighborhoodCells();chooseNeighborhoodCell(Number(button.dataset.cellIndex));});
}
function closeNeighborhoodCells(){
  if(!spatial)return;
  $('neighborhoodCellOptions').hidden=true;$('neighborhoodCellSearch').setAttribute('aria-expanded','false');updateNeighborhoodCells();
}
function chooseNeighborhoodCell(index){if(index>=0)inspectNeighborhood(index,true);}
function currentNeighborhoodCell(){
  if(neighborhoodResult?.dataset===spatial.id)return neighborhoodResult.center;
  const labels=spatial.fine_labels||spatial.labels,model=nicheModel();
  const center=labels.findIndex((type,i)=>($('nicheTarget').value==='all'||type===$('nicheTarget').value)&&(nicheFilter<0||model.labels[i]===nicheFilter));
  return Math.max(0,center);
}
function updateNeighborhoodGuide(){
  updateNeighborhoodCells();
  const active=$('spatialMethod').value==='multiscale',depth=Number($('spatialLayers').value);
  $('neighborhoodGuide').hidden=!active;$('spatialColor').querySelector('[value="layers"]').disabled=!active;
  if(!active&&$('spatialColor').value==='layers')$('spatialColor').value='niche';
  $('layerCalculation').textContent=['10维自身',...Array.from({length:depth},(_,i)=>`10维第${i+1}层均值`)].join(' ＋ ')+` → ${(depth+1)*10}维聚类特征`;
  $('neighborhoodDetails').hidden=!active||$('spatialColor').value!=='layers';
  if(neighborhoodResult?.dataset===spatial.id){
    $('neighborhoodCenter').textContent=`中心细胞 ${neighborhoodResult.cell_id} · ${depth}层邻域 · ${(depth+1)*10}维特征`;
    $('neighborhoodCounts').innerHTML=neighborhoodResult.shells.map(shell=>`<div class="neighborhood-count ${shell.layer<=depth?'':'unused'}"><i style="background:${neighborhoodColors[shell.layer]}"></i><strong>${shell.layer}层</strong><span>${shell.count} 个细胞</span></div>`).join('');
  }else{$('neighborhoodCenter').textContent='读取邻域分层…';$('neighborhoodCounts').replaceChildren();}
  const key=[spatial.id,$('spatialMethod').value,$('nicheTarget').value,nicheFilter].join(':');
  if(key!==neighborhoodAutoKey){neighborhoodAutoKey=key;neighborhoodResult=null;inspectNeighborhood(currentNeighborhoodCell(),false);}
}
async function inspectNeighborhood(index,focus=true){
  if(index<0||index>=spatial.cell_ids.length)return;
  if($('spatialMethod').value!=='multiscale'){
    neighborhoodResult={dataset:spatial.id,center:index,cell_id:spatial.cell_ids[index],shells:[],edges:[]};
    updateNeighborhoodCells();renderSpatial();spatialDetail(index,false);spatialPlot.selected=index;if(focus)spatialPlot.focusIndices([index]);else spatialPlot.draw();return;
  }
  const request=++neighborhoodRequest,dataset=spatial.id,depth=Number($('spatialLayers').value);
  $('neighborhoodCenter').textContent='读取邻域分层…';
  try{
    const result=await getJSON('/api/spatial-neighborhood?'+new URLSearchParams({dataset,cell:index,depth}));
    if(request!==neighborhoodRequest||dataset!==spatial.id||$('spatialMethod').value!=='multiscale')return;if(result.error)throw new Error(result.error);
    neighborhoodResult=result;renderSpatial();spatialDetail(index,false);spatialPlot.selected=index;
    if(focus)spatialPlot.focusIndices([...neighborhoodLevels().keys()]);else spatialPlot.draw();
  }catch(error){if(request===neighborhoodRequest)toast(error.message);}
}
function initNeighborhoodGuide(){
  $('spatialLayers').addEventListener('change',()=>inspectNeighborhood(currentNeighborhoodCell(),$('spatialColor').value==='layers'));
  $('neighborhoodCellSearch').onfocus=()=>{$('neighborhoodCellSearch').select();filterNeighborhoodCells();};
  $('neighborhoodCellSearch').oninput=()=>filterNeighborhoodCells($('neighborhoodCellSearch').value);
  $('openNeighborhoodCells').onclick=()=>{if($('neighborhoodCellOptions').hidden){$('neighborhoodCellSearch').focus();filterNeighborhoodCells();}else closeNeighborhoodCells();};
  $('neighborhoodCellSearch').onkeydown=event=>{
    if(event.key==='Escape'){closeNeighborhoodCells();return;}
    if(event.key==='Enter'){
      const query=$('neighborhoodCellSearch').value.trim(),index=spatial.cell_ids.findIndex(value=>String(value)===query);
      if(index>=0){closeNeighborhoodCells();chooseNeighborhoodCell(index);}else toast('从列表中选择细胞，或输入完整 ID');
    }
  };
  document.addEventListener('click',event=>{if(!event.target.closest('.cell-picker'))closeNeighborhoodCells();});
  for(const [id,offset] of [['previousNeighborhoodCell',-1],['nextNeighborhoodCell',1]])$(id).onclick=()=>{
    const position=neighborhoodCellOrder.findIndex(row=>row.index===currentNeighborhoodCell())+offset;
    if(position>=0&&position<neighborhoodCellOrder.length){closeNeighborhoodCells();chooseNeighborhoodCell(neighborhoodCellOrder[position].index);}
  };
}
