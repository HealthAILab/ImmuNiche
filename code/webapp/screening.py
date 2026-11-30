"""Exploratory cell-type screening from real counts, without inferred subtype labels."""
import numpy as np
import pandas as pd
from scipy import sparse

from analysis import normalize, PROGRAMS

SIGNATURES = {
    'macrophage': ('巨噬细胞标志表达', ['C1QA', 'C1QB', 'C1QC', 'APOE', 'CD68', 'CSF1R']),
    'phagocytosis': ('吞噬与溶酶体', ['CTSB', 'CTSD', 'CTSL', 'LAMP1', 'LAMP2', 'FCGR1A']),
    'monocyte': ('单核细胞标志表达', ['FCN1', 'VCAN', 'S100A8', 'S100A9', 'CD14', 'LYZ']),
    'activation': ('T细胞活化', ['CD69', 'IL2RA', 'ICOS', 'TNFRSF4', 'TNFRSF9']),
    'exhaustion': ('抑制受体表达', ['PDCD1', 'LAG3', 'TIGIT', 'HAVCR2', 'CTLA4']),
    'bcell': ('B细胞受体相关表达', ['CD79A', 'CD79B', 'MS4A1', 'CD19', 'CD22']),
    'plasma': ('抗体分泌相关表达', ['MZB1', 'JCHAIN', 'XBP1', 'SDC1', 'DERL3']),
    'cycling': ('增殖相关表达', ['MKI67', 'TOP2A', 'PCNA', 'MCM2', 'MCM5', 'TYMS']),
    'epithelial': ('上皮分化相关表达', ['EPCAM', 'KRT8', 'KRT18', 'KRT19', 'CDH1']),
    'transition': ('间质转化相关表达', ['VIM', 'FN1', 'ZEB1', 'ZEB2', 'SNAI1', 'SNAI2']),
    'endothelial': ('血管内皮标志表达', ['PECAM1', 'VWF', 'KDR', 'EMCN', 'CDH5']),
    'mast': ('颗粒与脱颗粒相关表达', ['TPSAB1', 'TPSB2', 'CPA3', 'KIT', 'HDC', 'MS4A2']),
    **{key: value for key, value in PROGRAMS.items() if key not in ('proline', 'sulfur')},
}
TYPE_PROGRAMS = {
    'Myeloids': ['macrophage', 'monocyte', 'phagocytosis', 'presentation', 'inflammation', 'regulation'],
    'T cells': ['cytotoxic', 'activation', 'exhaustion', 'cycling'],
    'B cells': ['bcell', 'plasma', 'presentation', 'cycling'],
    'Epithelial cells': ['epithelial', 'cycling', 'transition', 'regulation'],
    'Stromal cells': ['matrix', 'endothelial', 'inflammation', 'cycling'],
    'Mast cells': ['mast', 'inflammation', 'regulation'],
}
TYPE_PROGRAMS['Macrophages'] = TYPE_PROGRAMS['Myeloids']
TYPE_PROGRAMS['Dendritic cells'] = ['presentation', 'inflammation', 'regulation', 'cycling']
TYPE_PROGRAMS['Unknown myeloids'] = TYPE_PROGRAMS['Myeloids']
MYELOID_GROUPS = {
    'Macrophages': ('巨噬细胞', ['SPP1+', 'Pro-inflammatory', 'Proliferating']),
    'Dendritic cells': ('常规树突状细胞', ['cDC']),
    'Unknown myeloids': ('未细分髓系细胞', ['Unknown']),
}


class CellScreen:
    def __init__(self, matrix, genes, labels, patients, subtypes=None):
        self.raw = sparse.csr_matrix(matrix)
        self.expression = normalize(self.raw)
        self.genes = np.asarray(genes)
        self.labels, self.patients = np.asarray(labels), np.asarray(patients)
        self.subtypes = np.asarray(subtypes) if subtypes is not None else np.full(len(labels), '')
        if self.raw.shape != (len(self.labels), len(self.genes)) or len(self.patients) != len(self.labels):
            raise ValueError('筛选数据未对齐')
        positions = {gene: i for i, gene in enumerate(genes)}
        self.programs = {}
        for key, (name, members) in SIGNATURES.items():
            present = [gene for gene in members if gene in positions]
            available = len(present) >= 3 and len(present) >= .5 * len(members)
            scores = np.asarray(self.expression[:, [positions[g] for g in present]].mean(axis=1)).ravel() if available else None
            self.programs[key] = dict(name=name, genes=present, total=len(members), available=available, scores=scores)

    def type_mask(self, cell_type):
        if cell_type in MYELOID_GROUPS:
            return (self.labels == 'Myeloids') & np.isin(self.subtypes, MYELOID_GROUPS[cell_type][1])
        return self.labels == cell_type

    def taxonomy(self):
        return [dict(key=key, name=name, parent='Myeloids', count=int(self.type_mask(key).sum()))
                for key, (name, _) in MYELOID_GROUPS.items() if self.type_mask(key).any()]

    def screen(self, cell_type, program='all', patient='all', min_positive=.25, min_delta=.25, consistent=False):
        if cell_type not in TYPE_PROGRAMS:
            raise ValueError('请选择已有细胞类别')
        if not (0 <= min_positive <= 1 and 0 <= min_delta <= 10):
            raise ValueError('筛选阈值无效')
        if patient != 'all' and patient not in set(self.patients):
            raise ValueError('患者不存在')
        base = self.type_mask(cell_type)
        scope = np.ones(len(base), dtype=bool) if patient == 'all' else self.patients == patient
        selected = base & scope
        comparator = ~base & scope
        comparison = '其他细胞类别'
        if cell_type in MYELOID_GROUPS:
            comparator &= self.labels == 'Myeloids'
            comparison = '其余髓系细胞'
        threshold, excluded = None, []
        programs = []
        for key in TYPE_PROGRAMS[cell_type]:
            item = self.programs[key]
            programs.append(dict(key=key, **{k: v for k, v in item.items() if k != 'scores'},
                                 mean=float(item['scores'][selected].mean()) if item['available'] and selected.any() else None))
        if program != 'all':
            if program not in TYPE_PROGRAMS[cell_type] or not self.programs[program]['available']:
                raise ValueError('该功能的基因覆盖不足')
            item = self.programs[program]
            if selected.any():
                threshold = float(np.quantile(item['scores'][selected], .7))
                high = (item['scores'] >= threshold) & (item['scores'] > 0)
                comparator = selected & ~high
                selected = selected & high
            excluded = item['genes']
        distribution = [dict(patient=str(p), total=int((base & (self.patients == p)).sum()),
                             selected=int((selected & (self.patients == p)).sum())) for p in sorted(set(self.patients))]
        result = dict(cell_type=cell_type, program=program, programs=programs, indices=np.flatnonzero(selected).tolist(),
                      total=int(base.sum()), selected=int(selected.sum()), comparator=int(comparator.sum()),
                      comparison='同类其余细胞' if program != 'all' else comparison, threshold=threshold,
                      patients=distribution, candidates=[], candidate_count=0, excluded=excluded)
        result['annotations'] = pd.Series(self.subtypes[base]).value_counts().to_dict() if cell_type in MYELOID_GROUPS else {}
        if selected.sum() < 5 or comparator.sum() < 5:
            result['message'] = '当前选择或比较组少于5个细胞，展示表达与分布，候选排序待补充细胞。'
            return result
        mean = np.asarray(self.expression[selected].mean(axis=0)).ravel()
        other_mean = np.asarray(self.expression[comparator].mean(axis=0)).ravel()
        positive = np.asarray((self.raw[selected] > 0).mean(axis=0)).ravel()
        other_positive = np.asarray((self.raw[comparator] > 0).mean(axis=0)).ravel()
        delta = mean - other_mean
        agreements, eligible = np.zeros(len(self.genes), dtype=int), 0
        for p in sorted(set(self.patients[scope])):
            a, b = selected & (self.patients == p), comparator & (self.patients == p)
            if a.sum() >= 5 and b.sum() >= 5:
                eligible += 1
                direction = np.asarray(self.expression[a].mean(axis=0) - self.expression[b].mean(axis=0)).ravel()
                agreements += direction > 0
        keep = (positive >= min_positive) & (delta >= min_delta) & ~np.isin(self.genes, excluded)
        if consistent:
            keep &= (eligible >= 2) & (agreements == eligible)
        order = np.flatnonzero(keep)
        order = order[np.argsort(-delta[order], kind='stable')]
        result['candidate_count'] = len(order)
        result['candidates'] = [dict(gene=str(self.genes[i]), delta=round(float(delta[i]), 3),
                                     positive=round(float(positive[i]), 4), other_positive=round(float(other_positive[i]), 4),
                                     mean=round(float(mean[i]), 3), agreements=int(agreements[i]), eligible=eligible)
                                for i in order[:30]]
        return result
