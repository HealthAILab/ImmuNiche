'use strict';
let conditionQueryKey='';
function nicheQueryKey(){return [spatial.id,$('spatialMethod').value,$('spatialMethod').value==='multiscale'?$('spatialLayers').value:$('neighbors').value,$('clusters').value].join('|');}
function nicheQuery(){return new URLSearchParams({dataset:spatial.id,method:$('spatialMethod').value,depth:$('spatialMethod').value==='multiscale'?$('spatialLayers').value:$('neighbors').value,clusters:$('clusters').value});}
function researchNicheName(row){const target=$('nicheTarget').value;if(target==='all'||!row.composition[target])return row.name;const neighbors=Object.entries(row.target_neighbors[target]||{}).filter(([t])=>t!==target).sort((a,b)=>b[1]-a[1]);return typeName(target)+(row.enrichment[target]>=1.2?'富集':'相关')+' · '+(neighbors.length?typeName(neighbors[0][0])+'邻域':row.name);}
function nicheDisplayName(n){const row=nicheSummaryKey===nicheQueryKey()?nicheSummary?.rows.find(row=>row.niche===n):null;return row?`${researchNicheName(row)} · 生态位${n+1}`:`生态位${n+1}`;}
async function loadNicheExplorer(){
  const key=nicheQueryKey();
  if(preferredResearchTarget&&nicheSummary&&nicheSummaryKey===key){if(!nicheSummary.targets.some(t=>t.key===preferredResearchTarget))$('nicheTarget').insertAdjacentHTML('beforeend',`<option value="${esc(preferredResearchTarget)}">${esc(typeName(preferredResearchTarget))} · 0</option>`);$('nicheTarget').value=preferredResearchTarget;preferredResearchTarget=null;}
  if(nicheSummaryKey===key){if(nicheSummary)renderNicheCandidates();return;}
  const request=++nicheRequest;nicheSummaryKey=key;nicheSummary=null;regionFocus=null;regionCache=null;regionKey='';
  $('nicheExplorerStatus').textContent='计算组成、邻接富集与候选基因…';$('nicheCandidates').replaceChildren();$('nicheEvidence').hidden=true;resetResearchEvidence();
  try{
    const result=await getJSON('/api/niches?'+nicheQuery());if(request!==nicheRequest)return;if(result.error)throw new Error(result.error);
    nicheSummary=result;
    const previous=preferredResearchTarget||$('nicheTarget').value;preferredResearchTarget=null;
    for(const target of result.targets){data.type_names[target.key]=target.name;if(!typeColors[target.key])typeColors[target.key]='#e2a14e';}
    const missing=previous&&previous!=='all'&&!result.targets.some(t=>t.key===previous);
    const options='<option value="all">全部细胞</option>'+result.targets.map(t=>`<option value="${esc(t.key)}">${esc(t.name)}</option>`).join('')+(missing?`<option value="${esc(previous)}">${esc(typeName(previous))} · 0</option>`:'');
    $('nicheTarget').innerHTML=options;$('nicheNeighbor').innerHTML=options.replace('全部细胞','不限');
    $('nicheTarget').value=(missing||result.targets.some(t=>t.key===previous))?previous:result.targets.some(t=>t.key==='Macrophages')?'Macrophages':'all';
    if(previous==='all'&&nicheTargetInitialized)$('nicheTarget').value='all';nicheTargetInitialized=true;
    const candidates=visibleNiches();if(nicheFilter<0&&candidates.length)nicheFilter=candidates[0].niche;
    renderNicheCandidates();renderSpatial();
  }catch(error){if(request===nicheRequest){$('nicheExplorerStatus').textContent=error.message;nicheSummaryKey='';}}
}
function visibleNiches(){
  if(!nicheSummary)return [];
  const target=$('nicheTarget').value,neighbor=$('nicheNeighbor').value;
  const count=row=>target==='all'?row.cells:row.composition[target]||0;
  const fraction=row=>count(row)/Math.max(1,row.cells),enrichment=row=>target==='all'?1:row.enrichment[target]||0;
  return nicheSummary.rows.filter(row=>count(row)>=Number($('nicheTargetCount').value)&&fraction(row)>=Number($('nicheTargetFraction').value))
    .filter(row=>{if(neighbor==='all')return true;const composition=target==='all'?row.neighborhood:row.target_neighbors[target]||{};const total=Object.values(composition).reduce((a,b)=>a+b,0);return (composition[neighbor]||0)/Math.max(1,total)>=.1;})
    .sort((a,b)=>$('nicheSort').value==='count'?count(b)-count(a):$('nicheSort').value==='fraction'?fraction(b)-fraction(a):enrichment(b)-enrichment(a));
}
function renderNicheCandidates(){
  const rows=visibleNiches(),target=$('nicheTarget').value;
  $('nicheExplorerStatus').textContent=`${rows.length} / ${nicheSummary.rows.length} 个生态位符合条件 · ${target==='all'?'全部细胞':typeName(target)}`;
  $('nicheCriteriaSummary').textContent=`筛选条件：至少${$('nicheTargetCount').value}个目标细胞，占比≥${percent(Number($('nicheTargetFraction').value))}`;
  $('exportNiches').disabled=!rows.length;if(!rows.length)nicheFilter=-1;
  $('nicheCandidates').innerHTML=rows.length?rows.map(row=>{
    const number=target==='all'?row.cells:row.composition[target]||0,fold=target==='all'?1:row.enrichment[target]||0;
    return `<button class="niche-candidate ${nicheFilter===row.niche?'active':''}" data-candidate-niche="${row.niche}"><span class="niche-card-number" style="background:${palette[row.niche]}">${row.niche+1}</span><strong>${esc(researchNicheName(row))}</strong><small>${target==='all'?`这个环境有${number}个细胞`:`这里有${number}个${esc(typeName(target))}，占环境内细胞的${percent(number/row.cells)}`}</small><small>${target==='all'?'':`目标细胞占比为全样本平均的${fold.toFixed(1)}倍 · `}点击查看位置和候选基因</small></button>`;
  }).join(''):'<p class="screen-empty">当前条件下没有生态位，可调整比例、数量或邻近细胞。</p>';
  $('nicheCandidates').querySelectorAll('[data-candidate-niche]').forEach(button=>button.onclick=()=>{nicheFilter=Number(button.dataset.candidateNiche);regionFocus=null;regionCache=null;regionKey='';renderSpatial();});
  if(rows.length&&nicheFilter>=0&&!rows.some(row=>row.niche===nicheFilter))nicheFilter=rows[0].niche;
  $('nicheEvidence').hidden=!rows.length||nicheFilter<0;
  const row=rows.find(row=>row.niche===nicheFilter);if(row)renderNicheEvidence(row);else resetResearchEvidence();
}
function markerChips(rows,empty){return rows.length?rows.map(g=>`<button class="marker-chip" data-niche-gene="${esc(g.gene)}"><strong>${esc(g.gene)}</strong><span>差 ${g.delta.toFixed(2)} · ${percent(g.positive)}</span></button>`).join(''):`<p class="screen-caption">${empty}</p>`;}
function renderNicheEvidence(row){
  const target=$('nicheTarget').value,composition=target==='all'?row.neighborhood:row.target_neighbors[target]||{};
  $('nicheNeighborTitle').textContent=target==='all'?'区域细胞的一阶邻近组成':typeName(target)+'的一阶邻近组成';
  barList(composition,$('targetNeighborhood'));
  $('nicheSampleDistribution').innerHTML=row.samples.map(sample=>`<div class="screen-patient"><div><strong>${esc(sample.name)}</strong><span>${sample.cells} · ${percent(sample.fraction)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${100*sample.fraction}%;background:${palette[row.niche]}"></div></div></div>`).join('');
  const neighbors=nicheSummary.rows.filter(other=>other.niche!==row.niche).map(other=>({row:other,effect:nicheSummary.adjacency[row.niche][other.niche],q:nicheSummary.qvalues[row.niche][other.niche]})).sort((a,b)=>b.effect-a.effect);
  $('nicheAdjacency').innerHTML=neighbors.map(n=>`<div class="adjacency-row"><strong>${esc(n.row.name)} · ${n.row.niche+1}</strong><span>${n.effect>=0?'+':''}${n.effect.toFixed(3)} · q=${n.q.toFixed(3)}</span></div>`).join('')+`<small class="screen-caption">观测邻接比例－置换期望 · ${nicheSummary.permutations}次置换 · BH校正</small>`;
  const mapping=data.fine_mapping;
  $('nicheMappingInfo').textContent=mapping?'巨噬/树突状细胞：单细胞原注释映射，分类支持度≥'+mapping.threshold+'。按患者留出平衡准确率：'+mapping.validation.map(v=>`${v.patient} ${percent(v.balanced_accuracy)}`).join('；'):'细胞类别来自当前空间映射结果。';
  $('nicheConditionDetails').hidden=!data.datasets.filter(d=>d.modality==='spatial').every(d=>d.condition&&d.biological_sample_id);
  if($('nicheConditionDetails').open&&!$('nicheConditionDetails').hidden)loadConditionComparison();
  loadResearchEvidence(row);
  if($('nicheShapeDetails').open)loadNicheRegions();
}
async function loadNicheRegions(){
  if(!nicheSummary||nicheFilter<0)return;
  const key=nicheQueryKey()+'|'+nicheFilter;
  if(regionKey===key&&regionCache){renderNicheRegions();return;}
  if(regionKey===key)return;
  const request=++regionRequest;regionKey=key;regionCache=null;$('nicheRegions').textContent='计算连通区域、边界与骨架形态…';
  const params=nicheQuery();params.set('niche',nicheFilter);
  try{const result=await getJSON('/api/niche-shapes?'+params);if(request!==regionRequest||key!==nicheQueryKey()+'|'+nicheFilter)return;if(result.error)throw new Error(result.error);regionCache=result;$('regionMethod').textContent=result.method;renderNicheRegions();}
  catch(error){if(request===regionRequest){$('nicheRegions').textContent=error.message;regionKey='';}}
}
function renderNicheRegions(){
  if(!regionCache)return;
  const kind=$('regionShape').value,purity=Number($('regionPurity').value);
  const regions=regionCache.regions.filter(r=>r.purity>=purity&&(kind==='all'||kind==='elongated'&&r.elongation>=.6||kind==='curved'&&r.curl>=.3||kind==='linear'&&r.linearity>=.7));
  $('nicheRegions').innerHTML=regions.length?regions.map((r,i)=>`<button class="region-card" data-region-index="${i}"><strong>连通区域 ${i+1} · ${r.cells}细胞</strong><span>纯度 ${percent(r.purity)} · 细长度 ${r.elongation.toFixed(2)} · 弯曲度 ${r.curl.toFixed(2)} · 线性度 ${r.linearity===null?'未计算':r.linearity.toFixed(2)}</span></button>`).join(''):'<p class="screen-caption">没有满足形态条件且至少含10个细胞的连通区域。</p>';
  $('nicheRegions').querySelectorAll('[data-region-index]').forEach(button=>button.onclick=()=>{regionFocus=new Set(regions[Number(button.dataset.regionIndex)].indices);renderSpatial();$('spatialCanvas').scrollIntoView({behavior:'smooth',block:'center'});});
}
async function loadConditionComparison(){
  const key=nicheQueryKey();if(key===conditionQueryKey)return;conditionQueryKey=key;$('nicheConditionResults').textContent='按独立生物样本进行置换比较…';
  try{const result=await getJSON('/api/niche-conditions?'+nicheQuery());if(key!==nicheQueryKey())return;if(result.error)throw new Error(result.error);
    const rows=[];for(let i=0;i<result.difference.length;i++)for(let j=0;j<result.difference.length;j++)if(i!==j)rows.push({i,j,effect:result.difference[i][j],q:result.qvalues[i][j]});rows.sort((a,b)=>a.q-b.q||Math.abs(b.effect)-Math.abs(a.effect));
    $('nicheConditionResults').innerHTML=`<p>${esc(result.groups[1])} − ${esc(result.groups[0])} · 独立样本 ${Object.values(result.samples).join(' / ')}</p>`+rows.slice(0,20).map(r=>`<div class="adjacency-row"><strong>${esc(nicheDisplayName(r.i))} → ${esc(nicheDisplayName(r.j))}</strong><span>差 ${r.effect.toFixed(3)} · q=${r.q.toFixed(3)}</span></div>`).join('');
  }catch(error){$('nicheConditionResults').textContent=error.message;conditionQueryKey='';}
}
function initNicheExplorer(){
  for(const id of ['nicheTarget','nicheTargetFraction','nicheTargetCount','nicheNeighbor','nicheSort'])$(id).onchange=()=>{regionFocus=null;if(id==='nicheTarget')spatialFocus=null;renderSpatial();};
  for(const id of ['regionPurity','regionShape'])$(id).onchange=renderNicheRegions;
  $('nicheConditionDetails').ontoggle=()=>{if($('nicheConditionDetails').open)loadConditionComparison();};
  $('nicheShapeDetails').ontoggle=()=>{if($('nicheShapeDetails').open)loadNicheRegions();};
  $('exportNiches').onclick=()=>{const target=$('nicheTarget').value,rows=[['niche','name','region_cells','target','target_cells','target_fraction','target_enrichment'],...visibleNiches().map(row=>[row.niche+1,row.name,row.cells,target,target==='all'?row.cells:row.composition[target]||0,target==='all'?1:(row.composition[target]||0)/row.cells,target==='all'?1:row.enrichment[target]||0])];const url=URL.createObjectURL(new Blob([rows.map(r=>r.join('\t')).join('\n')],{type:'text/tab-separated-values;charset=utf-8'}));download(url,'niche_candidates.tsv');setTimeout(()=>URL.revokeObjectURL(url),1000);};
}
