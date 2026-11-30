"""Gene evidence for a selected cell type within a selected spatial niche."""
from functools import lru_cache
import json
import numpy as np
import pandas as pd
from analysis import INPUT, load_input, normalize
from screening import MYELOID_GROUPS, TYPE_PROGRAMS, SIGNATURES


@lru_cache(maxsize=1)
def single_cell_reference():
    manifest = json.loads((INPUT/'manifest.json').read_text(encoding='utf8'))
    item = next((item for item in manifest['datasets'] if item['modality'] == 'scrna'), None)
    if item is None:
        return None
    counts, genes, obs = load_input(item)
    labels = obs['cell_type_reference'].astype(str).to_numpy(dtype=object)
    for key, (_, states) in MYELOID_GROUPS.items():
        if 'Cell_subtype' in obs:
            labels[(obs['cell_type_reference'] == 'Myeloids') & obs['Cell_subtype'].isin(states)] = key
    return dict(expression=normalize(counts), genes=pd.Index(genes), labels=labels,
                patients=obs['patient_id'].astype(str).to_numpy(), source=item['dataset_id'])


def gene_evidence(explorer, dataset_id, depth, k, niche, target, method='multiscale'):
    dataset = explorer.spatial[dataset_id]
    model = dataset['cellcharter_models' if method == 'multiscale' else 'niche_models'][f'{depth}_{k}']
    types = np.asarray(dataset.get('fine_labels', dataset['labels']))
    labels = np.asarray(model['labels'])
    if target == 'all' or target not in set(types):
        raise ValueError('请选择具体研究细胞类别')
    selected = (types == target) & (labels == niche)
    comparison = (types == target) & (labels != niche)
    result = dict(dataset=dataset_id, niche=niche, target=target, selected=int(selected.sum()),
                  comparison=int(comparison.sum()), comparison_name='其他生态位中的同类细胞',
                  genes=[], states=[], spatial_unit='空间样本', reference_source=None)
    if selected.sum() < 5 or comparison.sum() < 5:
        result['message'] = '当前区域或其他区域的同类细胞不足5个，可选择其他生态位或样本。'
        return result
    x, genes = explorer.expression[dataset_id], explorer.genes[dataset_id]
    mean = np.asarray(x[selected].mean(axis=0)).ravel()
    positive = np.asarray((x[selected] > 0).mean(axis=0)).ravel()
    other_mean = np.asarray(x[comparison].mean(axis=0)).ravel()
    other_positive = np.asarray((x[comparison] > 0).mean(axis=0)).ravel()
    delta = mean-other_mean
    other_types = (types != target) & (labels == niche)
    specificity = mean-np.asarray(x[other_types].mean(axis=0)).ravel() if other_types.sum() >= 5 else np.full(len(genes), np.nan)

    # Independent biological-sample IDs, when supplied, prevent counting multiple sections as replication.
    biological = all(d.get('biological_sample_id') for d in explorer.spatial.values())
    result['spatial_unit'] = '独立生物样本' if biological else '空间样本'
    blocks = {}
    for other in explorer.spatial.values():
        other_model = other.get('cellcharter_models' if method == 'multiscale' else 'niche_models', {}).get(f'{depth}_{k}')
        if other_model is None:
            continue
        other_labels = np.asarray(other_model['labels'])
        other_types = np.asarray(other.get('fine_labels', other['labels']))
        a, b = (other_types == target) & (other_labels == niche), (other_types == target) & (other_labels != niche)
        positions = pd.Index(explorer.genes[other['id']]).get_indexer(genes)
        valid = positions >= 0
        key = other['biological_sample_id'] if biological else other['id']
        block = blocks.setdefault(key, [np.zeros(len(genes)) for _ in range(4)])
        expression = explorer.expression[other['id']]
        for mask, total_index, number_index in [(a, 0, 1), (b, 2, 3)]:
            if mask.any():
                block[total_index][valid] += np.asarray(expression[mask][:, positions[valid]].sum(axis=0)).ravel()
                block[number_index][valid] += int(mask.sum())
    agreements, eligible = np.zeros(len(genes), dtype=int), np.zeros(len(genes), dtype=int)
    effects = {}
    for name, (total_a, n_a, total_b, n_b) in blocks.items():
        valid = (n_a >= 5) & (n_b >= 5)
        effect = np.divide(total_a, n_a, out=np.zeros(len(genes)), where=n_a > 0)-np.divide(total_b, n_b, out=np.zeros(len(genes)), where=n_b > 0)
        eligible += valid; agreements += valid & (effect*delta > 0)
        effects[name] = (effect, valid)

    reference = single_cell_reference()
    ref_available = np.zeros(len(genes), dtype=bool)
    ref_positive, ref_delta = np.full(len(genes), np.nan), np.full(len(genes), np.nan)
    ref_agree, ref_eligible = np.zeros(len(genes), dtype=int), np.zeros(len(genes), dtype=int)
    if reference:
        result['reference_source'] = reference['source']
        positions = reference['genes'].get_indexer(genes)
        ref_available = positions >= 0
        a, b = reference['labels'] == target, reference['labels'] != target
        if a.sum() >= 5 and b.sum() >= 5:
            rx = reference['expression'][:, positions[ref_available]]
            ref_positive[ref_available] = np.asarray((rx[a] > 0).mean(axis=0)).ravel()
            ref_delta[ref_available] = np.asarray(rx[a].mean(axis=0)-rx[b].mean(axis=0)).ravel()
            for patient in sorted(set(reference['patients'])):
                pa, pb = a & (reference['patients'] == patient), b & (reference['patients'] == patient)
                if pa.sum() >= 5 and pb.sum() >= 5:
                    values = np.asarray(rx[pa].mean(axis=0)-rx[pb].mean(axis=0)).ravel()
                    ref_eligible[ref_available] += 1; ref_agree[ref_available] += values > 0

    for key in TYPE_PROGRAMS.get(target, TYPE_PROGRAMS.get('Myeloids', [])):
        name, members = SIGNATURES[key]
        positions = pd.Index(genes).get_indexer(members); positions = positions[positions >= 0]
        if len(positions) >= 3 and len(positions) >= .5*len(members):
            result['states'].append(dict(name=name, delta=round(float(delta[positions].mean()), 3),
                                         selected=round(float(mean[positions].mean()), 3), covered=len(positions), total=len(members)))
    result['states'].sort(key=lambda state: -state['delta'])
    # Return measured genes; display thresholds and ranking are explicit user choices.
    for i in np.flatnonzero((delta != 0) & ((positive > 0) | (other_positive > 0))):
        result['genes'].append(dict(gene=str(genes[i]), delta=round(float(delta[i]), 4), positive=round(float(positive[i]), 4),
                                   other_positive=round(float(other_positive[i]), 4), specificity=round(float(specificity[i]), 4) if np.isfinite(specificity[i]) else None,
                                   spatial_agreements=int(agreements[i]), spatial_eligible=int(eligible[i]),
                                   spatial_effects=[dict(sample=name, delta=round(float(values[i]), 4)) for name, (values, valid) in effects.items() if valid[i]],
                                   reference_positive=round(float(ref_positive[i]), 4) if np.isfinite(ref_positive[i]) else None,
                                   reference_delta=round(float(ref_delta[i]), 4) if np.isfinite(ref_delta[i]) else None,
                                   reference_agreements=int(ref_agree[i]), reference_eligible=int(ref_eligible[i])))
    result['genes'].sort(key=lambda row: -row['delta'])
    return result
