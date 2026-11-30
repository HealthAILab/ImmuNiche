'use strict';
let researchKey='',researchRequest=0,researchData=null,researchRow=null,selectedResearchGene=null,researchShortlist=[];
const shortlistStorage='immuniche.researchShortlist.v1';
function currentResearchKey(){return [nicheQueryKey(),nicheFilter,$('nicheTarget').value].join('|');}
function resetResearchEvidence(message='选择目标细胞和生态位，查看候选线索。'){
  ++researchRequest;researchKey='';researchData=null;selectedResearchGene=null;$('researchContext').textContent=message;$('researchStates').replaceChildren();$('researchStatus').textContent='';$('nicheTargetMarkers').replaceChildren();$('researchEvidenceCard').innerHTML='<p>点击候选基因，查看完整证据。</p>';
}
async function loadResearchEvidence(row){
  if($('nicheTarget').value==='all'){resetResearchEvidence('选择具体目标细胞，比较其在不同生态位中的表达。');return;}
  const key=currentResearchKey();if(key===researchKey){if(researchData)renderResearchCandidates();return;}
  const request=++researchRequest;researchKey=key;researchRow=row;researchData=null;selectedResearchGene=null;
  $('researchContext').textContent=`${typeName($('nicheTarget').value)} · ${researchNicheName(row)} · 生态位${row.niche+1}`;
  $('researchStatus').textContent='计算同类细胞表达差、细胞特异性与样本支持…';$('nicheTargetMarkers').replaceChildren();$('researchEvidenceCard').innerHTML='<p>正在整理研究证据…</p>';
  const params=nicheQuery();params.set('niche',row.niche);params.set('target',$('nicheTarget').value);
  try{const result=await getJSON('/api/research-candidates?'+params);if(request!==researchRequest||key!==currentResearchKey())return;if(result.error)throw new Error(result.error);researchData=result;renderResearchCandidates();}
  catch(error){if(request===researchRequest){$('researchStatus').textContent=error.message;$('researchEvidenceCard').innerHTML='<p>当前候选证据未生成。</p>';researchKey='';}}
}
function filteredResearchGenes(){
  if(!researchData)return [];
  const term=$('candidateSearch').value.trim().toUpperCase(),direction=$('candidateDirection').value||'up';
  return researchData.genes.filter(g=>Math.max(g.positive,g.other_positive)>=Number($('candidatePositive').value)&&Math.abs(g.delta)>=Number($('candidateDelta').value)&&(direction==='both'||direction==='up'&&g.delta>0||direction==='down'&&g.delta<0))
    .filter(g=>!Number($('candidateConsistency').value)||(g.spatial_eligible>=2&&g.spatial_agreements===g.spatial_eligible))
    .filter(g=>!Number($('candidateSpecificity').value)||(g.specificity!==null&&g.specificity>0))
    .filter(g=>!term||g.gene.toUpperCase().includes(term))
    .sort((a,b)=>$('candidateSort').value==='consistency'?b.spatial_agreements-a.spatial_agreements||b.spatial_eligible-a.spatial_eligible||Math.abs(b.delta)-Math.abs(a.delta):$('candidateSort').value==='specificity'?(b.specificity??-Infinity)-(a.specificity??-Infinity)||Math.abs(b.delta)-Math.abs(a.delta):Math.abs(b.delta)-Math.abs(a.delta));
}
function renderResearchCandidates(){
  if(!researchData)return;
  const genes=filteredResearchGenes(),d=researchData;
  $('targetMarkersTitle').textContent='3. 筛选'+typeName(d.target)+'相关候选基因';
  $('researchStatus').textContent=d.message||`${genes.length} 个基因符合条件 · 当前${d.selected}个细胞 vs 其他生态位${d.comparison}个同类细胞 · 显示前20个`;
  $('researchStates').innerHTML=d.states.slice(0,3).map(state=>`<div><strong>${esc(state.name)}</strong><span>表达评分差 ${state.delta>=0?'+':''}${state.delta.toFixed(2)}</span><small>覆盖 ${state.covered}/${state.total} 基因</small></div>`).join('');
  if(!genes.some(g=>g.gene===selectedResearchGene))selectedResearchGene=genes[0]?.gene||null;
  $('nicheTargetMarkers').innerHTML=genes.length?genes.slice(0,20).map(g=>`<button class="research-gene ${selectedResearchGene===g.gene?'active':''}" data-research-gene="${esc(g.gene)}"><strong>${esc(g.gene)}</strong><span>表达差 ${g.delta.toFixed(2)} · 阳性 ${percent(g.positive)}</span><small>${esc(d.spatial_unit)}同向 ${g.spatial_agreements}/${g.spatial_eligible} · 单细胞类别表达支持 ${g.reference_agreements}/${g.reference_eligible}</small></button>`).join(''):'<p class="screen-empty">当前条件下没有候选基因，可调整条件或选择其他生态位。</p>';
  $('nicheTargetMarkers').querySelectorAll('[data-research-gene]').forEach(button=>button.onclick=()=>{selectedResearchGene=button.dataset.researchGene;renderResearchCandidates();});
  const gene=genes.find(g=>g.gene===selectedResearchGene);if(gene)renderResearchEvidence(gene);else $('researchEvidenceCard').innerHTML='<p>当前没有选中的候选基因。</p>';
}
function researchSnapshot(gene){
  const d=researchData,row=researchRow,target=d.target;
  const neighbors=Object.entries(row.target_neighbors[target]||{}).sort((a,b)=>b[1]-a[1]);
  const snapshot={id:[d.dataset,$('spatialMethod').value,$('spatialMethod').value==='multiscale'?$('spatialLayers').value:$('neighbors').value,$('clusters').value,d.niche,target,gene.gene].join('|'),
    question:$('researchQuestion').value.trim(),gene:{...gene},target,target_name:typeName(target),dataset:d.dataset,dataset_name:spatial.name,
    niche:d.niche+1,niche_name:researchNicheName(row),model:{method:$('spatialMethod').value,depth:$('spatialMethod').value==='multiscale'?Number($('spatialLayers').value):Number($('neighbors').value),clusters:Number($('clusters').value)},
    selected_cells:d.selected,comparison_cells:d.comparison,target_fraction:(row.composition[target]||0)/row.cells,target_enrichment:row.enrichment[target]||0,
    neighbors:neighbors.map(([type,count])=>({type,name:typeName(type),count})),states:d.states,spatial_unit:d.spatial_unit,reference_source:d.reference_source,
    effect_unit:'mean_log1p_cp10k_difference',selection:{direction:$('candidateDirection').value||'up',minimum_detection:Number($('candidatePositive').value),minimum_expression_difference:Number($('candidateDelta').value),consistency:Number($('candidateConsistency').value),consistency_rule:Number($('candidateConsistency').value)?'all_evaluable_same_direction_min_2':'unrestricted',specificity:Number($('candidateSpecificity').value),sort:$('candidateSort').value},saved_at:new Date().toISOString()};
  snapshot.validation_question=evidenceQuestion(snapshot);return snapshot;
}
function evidenceQuestion(item){const neighbor=item.neighbors.find(n=>n.type!==item.target)?.name||'邻近细胞';return item.validation_question||`${item.gene.gene}的表达变化是否伴随${item.target_name}状态及其与${neighbor}相互作用的改变？`;}
function renderResearchEvidence(gene){
  const item=researchSnapshot(gene),already=researchShortlist.some(saved=>saved.id===item.id);
  const spec=gene.specificity===null?'当前生态位其他类别细胞不足5个':`${gene.specificity>=0?'+':''}${gene.specificity.toFixed(2)}（相对生态位内其他细胞类别）`;
  $('researchEvidenceCard').innerHTML=`<div class="evidence-card-heading"><div><span class="eyebrow">RESEARCH EVIDENCE</span><h3>${esc(gene.gene)}</h3></div><button id="addResearchCandidate" class="button primary">${already?'更新清单':'加入候选清单'}</button></div><p class="evidence-context">${esc(item.target_name)} · ${esc(item.niche_name)} · 生态位${esc(item.niche)}</p>
    <div class="evidence-fact"><strong>空间状态差异</strong><p>当前 ${item.selected_cells} 个细胞，与其他生态位 ${item.comparison_cells} 个同类细胞比较：平均表达差 ${gene.delta>=0?'+':''}${gene.delta.toFixed(2)}，表达比例 ${percent(gene.positive)} / ${percent(gene.other_positive)}。</p><small>表达差基于每细胞总计数归一化至10000后的 log1p 均值。</small></div>
    <div class="evidence-fact"><strong>细胞特异性</strong><p>平均表达差 ${esc(spec)}</p></div>
    <div class="evidence-fact"><strong>${esc(item.spatial_unit)}同向性</strong><p>${gene.spatial_agreements}/${gene.spatial_eligible} 个可评估单位同向。</p>${gene.spatial_effects.map(effect=>`<small>${esc(effect.sample)}：${effect.delta>=0?'+':''}${effect.delta.toFixed(2)}</small>`).join('')}</div>
    <div class="evidence-fact"><strong>单细胞表达支持</strong><p>${gene.reference_positive===null?'该参考中暂无可评估的目标类别表达统计':`目标类别表达比例 ${percent(gene.reference_positive)}，与其他类别表达差 ${gene.reference_delta>=0?'+':''}${gene.reference_delta.toFixed(2)}；${gene.reference_agreements}/${gene.reference_eligible} 位参考患者中高于其他细胞类别。`}</p><small>${esc(item.reference_source||'')} · 目标类别与其他类别比较</small></div>
    <div class="evidence-fact"><strong>空间环境</strong><p>目标细胞比例 ${percent(item.target_fraction)}，相对本样本富集 ${item.target_enrichment.toFixed(2)} 倍。</p><small>一阶邻居：${esc(item.neighbors.slice(0,3).map(n=>`${n.name} ${n.count}`).join(' · '))}</small></div>
    <div class="evidence-question"><strong>待验证的问题</strong><p>${esc(evidenceQuestion(item))}</p></div><div class="plot-buttons"><button id="researchGenePlot" class="button secondary">查看表达位置</button><button id="researchAskAgent" class="button secondary">请智能体解读</button></div>`;
  $('addResearchCandidate').onclick=()=>{const index=researchShortlist.findIndex(saved=>saved.id===item.id);if(index>=0)researchShortlist[index]=item;else researchShortlist.push(item);saveResearchShortlist();renderResearchShortlist();renderResearchEvidence(gene);};
  $('researchGenePlot').onclick=()=>{$('spatialGene').value=gene.gene;expression('spatial');$('spatialCanvas').scrollIntoView({behavior:'smooth',block:'center'});};
  $('researchAskAgent').onclick=()=>{$('agentQuestion').value=`请解读${item.target_name}在${item.niche_name}中的候选基因${gene.gene}。研究备注：${item.question||evidenceQuestion(item)}。请区分空间状态差异、单细胞表达支持和实验验证问题。`;showPage('agent');$('agentQuestion').focus();};
}
function saveResearchShortlist(){try{localStorage.setItem(shortlistStorage,JSON.stringify(researchShortlist));}catch{toast('当前清单保留在本次页面中，可导出保存。');}}
function renderResearchShortlist(){
  $('shortlistCount').textContent=String(researchShortlist.length);$('exportShortlist').disabled=!researchShortlist.length;
  $('shortlistItems').innerHTML=researchShortlist.length?researchShortlist.map((item,i)=>`<details class="saved-candidate"><summary><strong>${esc(item.gene.gene)}</strong><span>${esc(item.target_name)} · ${esc(item.niche_name)}</span><small>${esc(item.dataset_name)} · 生态位${esc(item.niche)}</small></summary><div>${item.question?`<p>${esc(item.question)}</p>`:''}<p>表达差 ${item.gene.delta>=0?'+':''}${item.gene.delta.toFixed(2)} · 阳性 ${percent(item.gene.positive)} · ${esc(item.spatial_unit)}同向 ${item.gene.spatial_agreements}/${item.gene.spatial_eligible} · 单细胞类别表达支持 ${item.gene.reference_agreements}/${item.gene.reference_eligible}</p><p>${esc(evidenceQuestion(item))}</p><small>建模：${esc(item.model.depth)}层/近邻 · K=${esc(item.model.clusters)} · 选中 ${esc(item.selected_cells)} 个细胞 · 比较 ${esc(item.comparison_cells)} 个同类细胞</small><button class="icon-button" data-remove-candidate="${i}">移出清单</button></div></details>`).join(''):'<p class="screen-caption">查看候选证据后，加入研究清单。</p>';
  $('shortlistItems').querySelectorAll('[data-remove-candidate]').forEach(button=>button.onclick=()=>{researchShortlist.splice(Number(button.dataset.removeCandidate),1);saveResearchShortlist();renderResearchShortlist();if(researchData)renderResearchCandidates();});
}
function initResearchWorkspace(){
  try{const saved=JSON.parse(localStorage.getItem(shortlistStorage)||'[]');if(Array.isArray(saved))researchShortlist=saved.filter(item=>item&&typeof item.id==='string'&&item.gene&&typeof item.gene.delta==='number'&&item.model&&Array.isArray(item.neighbors));$('researchQuestion').value=localStorage.getItem('immuniche.researchQuestion')||'';}catch{}
  document.querySelectorAll('.research-steps a').forEach(link=>link.onclick=event=>{event.preventDefault();document.querySelector(link.getAttribute('href')).scrollIntoView({behavior:'smooth',block:'start'});});
  for(const id of ['candidateDirection','candidatePositive','candidateDelta','candidateConsistency','candidateSpecificity','candidateSort'])$(id).onchange=renderResearchCandidates;
  $('candidateSearch').oninput=renderResearchCandidates;
  $('researchQuestion').onchange=()=>{try{localStorage.setItem('immuniche.researchQuestion',$('researchQuestion').value);}catch{}if(researchData)renderResearchCandidates();};
  $('exportShortlist').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({format:'immuniche-research-evidence-v1',items:researchShortlist},null,2)],{type:'application/json;charset=utf-8'}));download(url,'immuniche_research_evidence.json');setTimeout(()=>URL.revokeObjectURL(url),1000);};
  renderResearchShortlist();
}
