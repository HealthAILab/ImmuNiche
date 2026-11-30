"""Composition, target-cell selection, spatial adjacency and regional morphology."""
from functools import lru_cache
import json
import numpy as np
import pandas as pd
from scipy import sparse
from scipy.sparse.csgraph import connected_components, minimum_spanning_tree, dijkstra
from scipy.spatial import Delaunay, QhullError
from sklearn.decomposition import PCA
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import balanced_accuracy_score

from analysis import INPUT, OUTPUT, load_input, normalize, TYPE_NAMES
from spatial_model import spatial_graph

NAMES = {**TYPE_NAMES, 'Macrophages': '巨噬细胞', 'Dendritic cells': '树突状细胞'}


def map_fine_types(payload):
    """Transfer author-defined macrophage/DC reference groups within mapped myeloid cells."""
    manifest = json.loads((INPUT / 'manifest.json').read_text(encoding='utf8'))
    ref = next(item for item in manifest['datasets'] if item['modality'] == 'scrna')
    counts, genes, obs = load_input(ref)
    subtypes = obs['Cell_subtype'].astype(str).to_numpy()
    labels = obs['cell_type_reference'].astype(str).to_numpy()
    fine = labels.copy().astype(object)
    fine[(labels == 'Myeloids') & np.isin(subtypes, ['SPP1+', 'Pro-inflammatory', 'Proliferating'])] = 'Macrophages'
    fine[(labels == 'Myeloids') & (subtypes == 'cDC')] = 'Dendritic cells'
    known = np.isin(fine, ['Macrophages', 'Dendritic cells'])
    spatial_items = [item for item in manifest['datasets'] if item['modality'] == 'spatial']
    shared = sorted(set.intersection(set(genes), *(set(pd.read_csv(INPUT / item['genes'], sep='\t')['gene']) for item in spatial_items)))
    x = normalize(counts[:, pd.Index(genes).get_indexer(shared)]).toarray()
    patients = obs['patient_id'].astype(str).to_numpy()
    validations = []

    def fit(mask):
        scaler = StandardScaler().fit(x[mask])
        pca = PCA(n_components=min(20, len(shared), int(mask.sum()) - 1), random_state=42).fit(scaler.transform(x[mask]))
        model = LogisticRegression(class_weight='balanced', max_iter=1000, random_state=42).fit(pca.transform(scaler.transform(x[mask])), fine[mask])
        return scaler, pca, model

    for patient in sorted(set(patients)):
        train, test = known & (patients != patient), known & (patients == patient)
        if train.sum() > 15 and test.sum() and len(set(fine[train])) == 2:
            scaler, pca, model = fit(train)
            predicted = model.predict(pca.transform(scaler.transform(x[test])))
            validations.append(dict(patient=patient, cells=int(test.sum()), balanced_accuracy=float(balanced_accuracy_score(fine[test], predicted))))
    scaler, pca, model = fit(known)
    for item in spatial_items:
        raw, other_genes, _ = load_input(item)
        z = pca.transform(scaler.transform(normalize(raw[:, pd.Index(other_genes).get_indexer(shared)]).toarray()))
        probabilities = model.predict_proba(z)
        predictions = model.classes_[probabilities.argmax(axis=1)]
        support = probabilities.max(axis=1)
        dataset = next(d for d in payload['datasets'] if d['id'] == item['dataset_id'])
        original = np.asarray(dataset['labels'], dtype=object)
        eligible = (original == 'Myeloids') & (support >= .7)
        original[eligible] = predictions[eligible]
        dataset['fine_labels'] = original.tolist()
        dataset['fine_support'] = np.where(eligible, support, np.nan_to_num(np.asarray(dataset['support']))).round(4).tolist()
    payload['fine_mapping'] = dict(method='共有基因标准化、PCA、类别平衡逻辑回归；在髓系细胞内映射原注释归并的巨噬/树突状细胞，支持度阈值0.70',
                                   validation=validations, shared_genes=len(shared), threshold=.7)


def alpha_boundary(points):
    """Smallest circumradius cutoff giving one polygon covering all component points."""
    from shapely.geometry import Polygon, MultiPoint
    from shapely.ops import unary_union
    tri = Delaunay(points).simplices
    xyz = points[tri]
    a = np.linalg.norm(xyz[:, 0] - xyz[:, 1], axis=1)
    b = np.linalg.norm(xyz[:, 1] - xyz[:, 2], axis=1)
    c = np.linalg.norm(xyz[:, 0] - xyz[:, 2], axis=1)
    first, second = xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]
    twice_area = np.abs(first[:, 0]*second[:, 1]-first[:, 1]*second[:, 0])
    radii = np.divide(a*b*c, 2*twice_area, out=np.full(len(a), np.inf), where=twice_area > 0)
    candidates = np.unique(radii[np.isfinite(radii)])
    cloud = MultiPoint(points)
    lo, hi = 0, len(candidates) - 1
    best = cloud.convex_hull
    while lo <= hi:
        mid = (lo + hi) // 2
        polygon = unary_union([Polygon(triangle) for triangle in xyz[radii <= candidates[mid]]])
        if polygon.geom_type == 'Polygon' and polygon.buffer(1e-8).covers(cloud):
            best, hi = polygon, mid - 1
        else:
            lo = mid + 1
    return Polygon(best.exterior, [ring for ring in best.interiors if Polygon(ring).area >= .1*best.area])


def skeleton_linearity(polygon, resolution=512):
    from shapely import contains_xy
    from skimage.morphology import skeletonize
    xmin, ymin, xmax, ymax = polygon.bounds
    scale = (resolution - 4) / max(xmax-xmin, ymax-ymin)
    width, height = int((xmax-xmin)*scale)+5, int((ymax-ymin)*scale)+5
    yy, xx = np.mgrid[:height, :width]
    image = contains_xy(polygon, (xx-2)/scale+xmin, (yy-2)/scale+ymin)
    skeleton = skeletonize(image)
    pixels = np.argwhere(skeleton)
    if len(pixels) < 2:
        return None
    ids = np.full(skeleton.shape, -1, dtype=int)
    ids[pixels[:, 0], pixels[:, 1]] = np.arange(len(pixels))
    rows, cols, lengths = [], [], []
    for dy, dx in [(0, 1), (1, -1), (1, 0), (1, 1)]:
        shifted = pixels + [dy, dx]
        valid = (shifted[:, 0] >= 0) & (shifted[:, 0] < height) & (shifted[:, 1] >= 0) & (shifted[:, 1] < width)
        origin = np.flatnonzero(valid)
        target = ids[shifted[valid, 0], shifted[valid, 1]]
        keep = target >= 0
        rows.extend(origin[keep]); cols.extend(target[keep]); lengths.extend([np.hypot(dx, dy)]*int(keep.sum()))
    graph = sparse.csr_matrix((lengths, (rows, cols)), shape=(len(pixels), len(pixels)))
    graph = graph + graph.T
    # Break skeleton cycles at minimal-weight edges before computing a tree main path.
    tree = minimum_spanning_tree(graph)
    tree = tree + tree.T
    threshold = .05 * float(tree.sum()) / 2
    for _ in range(5):
        degree = np.diff(tree.indptr)
        remove = set()
        for endpoint in np.flatnonzero(degree == 1):
            previous, current, path, length = -1, int(endpoint), [], 0.
            while True:
                path.append(current)
                neighbors = tree.indices[tree.indptr[current]:tree.indptr[current+1]]
                forward = [int(n) for n in neighbors if n != previous]
                if not forward or (previous >= 0 and degree[current] != 2):
                    break
                nxt = forward[0]
                length += float(tree[current, nxt])
                previous, current = current, nxt
            if degree[current] >= 3 and length < threshold:
                remove.update(path[:-1])
        if not remove:
            break
        keep = np.ones(len(pixels)); keep[list(remove)] = 0
        tree = (sparse.diags(keep) @ tree @ sparse.diags(keep)).tocsr(); tree.eliminate_zeros()
    total = float(tree.sum()) / 2
    if total <= 0:
        return None
    _, components = connected_components(tree)
    longest = 0.
    for group in set(components):
        members = np.flatnonzero(components == group)
        if len(members) < 2:
            continue
        first = dijkstra(tree, indices=int(members[0]))
        distant = int(members[np.argmax(first[members])])
        second = dijkstra(tree, indices=distant)
        longest = max(longest, float(second[members].max()))
    return min(1., longest/total)


def region_shapes(xy, graph, labels, niche):
    from shapely import intersects_xy
    mask = labels == niche
    indices = np.flatnonzero(mask)
    _, assignments = connected_components(graph[mask][:, mask])
    results = []
    for group in sorted(set(assignments)):
        cells = indices[assignments == group]
        if len(cells) < 10:
            continue
        try:
            polygon = alpha_boundary(xy[cells])
            rect = np.asarray(polygon.minimum_rotated_rectangle.exterior.coords)
            axes = np.linalg.norm(np.diff(rect, axis=0), axis=1)
            major, minor = float(axes.max()), float(axes.min())
            area, perimeter = float(polygon.area), float(polygon.length)
            fiber = (perimeter + np.sqrt(max(perimeter**2 - 16*area, 0))) / 4
            inside = intersects_xy(polygon, xy[:, 0], xy[:, 1])
            results.append(dict(cells=len(cells), indices=cells.tolist(), area=area, purity=float(inside[cells].sum()/max(inside.sum(), 1)),
                                elongation=1-minor/max(major, 1e-9), curl=float(np.clip(1-major/max(fiber, 1e-9), 0, 1)),
                                linearity=skeleton_linearity(polygon), boundary=np.asarray(polygon.exterior.coords).round(3).tolist(),
                                holes=[np.asarray(ring.coords).round(3).tolist() for ring in polygon.interiors]))
        except (ValueError, AttributeError, QhullError):
            continue
    return sorted(results, key=lambda region: -region['cells'])


class NicheExplorer:
    def __init__(self, payload):
        self.data = payload
        self.spatial = {d['id']: d for d in payload['datasets'] if d['modality'] == 'spatial'}
        manifest = json.loads((INPUT / 'manifest.json').read_text(encoding='utf8'))
        self.graphs, self.xy, self.expression, self.genes = {}, {}, {}, {}
        for item in manifest['datasets']:
            if item['dataset_id'] not in self.spatial:
                continue
            counts, genes, obs = load_input(item)
            key = item['dataset_id']
            self.xy[key] = obs[['x', 'y']].to_numpy()
            self.graphs[key] = spatial_graph(self.xy[key])[0]
            self.expression[key], self.genes[key] = normalize(counts), np.asarray(genes)

    @lru_cache(maxsize=32)
    def summarize(self, dataset_id, layers, k, method='multiscale'):
        dataset = self.spatial[dataset_id]
        key = f'{layers}_{k}'
        models = dataset['cellcharter_models'] if method == 'multiscale' else dataset['niche_models']
        model = models[key]
        labels = np.asarray(model['labels'])
        types = np.asarray(dataset.get('fine_labels', dataset['labels']))
        graph = self.graphs[dataset_id]
        edge = graph.tocoo(); cross = labels[edge.row] != labels[edge.col]
        counts = np.zeros((k, k)); np.add.at(counts, (labels[edge.row[cross]], labels[edge.col[cross]]), 1)
        proportions = np.bincount(labels, minlength=k)/len(labels)
        observed = np.divide(counts, counts.sum(axis=1, keepdims=True), out=np.zeros_like(counts), where=counts.sum(axis=1, keepdims=True)>0)
        # Two-sided randomization of cross-niche enrichment, with a finite-permutation correction.
        rng, random_ratios = np.random.default_rng(42), []
        for _ in range(999):
            permuted = rng.permutation(labels)
            cross_p = permuted[edge.row] != permuted[edge.col]
            perm_count = np.zeros((k, k)); np.add.at(perm_count, (permuted[edge.row[cross_p]], permuted[edge.col[cross_p]]), 1)
            ratio = np.divide(perm_count, perm_count.sum(axis=1, keepdims=True), out=np.zeros_like(perm_count), where=perm_count.sum(axis=1, keepdims=True)>0)
            random_ratios.append(ratio)
        random_ratios = np.asarray(random_ratios)
        expected = random_ratios.mean(axis=0)
        enrichment = observed - expected
        pvalues = (1 + (np.abs(random_ratios-expected) >= np.abs(enrichment)).sum(axis=0))/1000
        off_diagonal = ~np.eye(k, dtype=bool)
        raw_p = pvalues[off_diagonal]
        order = np.argsort(raw_p)
        corrected = np.minimum.accumulate((raw_p[order]*len(raw_p)/np.arange(1, len(raw_p)+1))[::-1])[::-1]
        qvalues = np.ones((k, k)); values = np.empty_like(raw_p); values[order] = np.minimum(corrected, 1)
        qvalues[off_diagonal] = values
        np.fill_diagonal(enrichment, 0)
        entries = []
        for n in range(k):
            mask = labels == n
            if not mask.any():
                continue
            composition = pd.Series(types[mask]).value_counts().to_dict()
            cell_enrichment = {t: float((types[mask] == t).mean()/max((types == t).mean(), 1e-9)) for t in composition}
            enriched = sorted(composition, key=lambda t: -(cell_enrichment[t] * (composition[t]/mask.sum())**.5))
            top = [t for t in enriched if composition[t]/mask.sum() >= .1][:2]
            name = ' · '.join(NAMES.get(t, t) for t in top) + '相关区'
            neighbor_ids = graph[mask].indices
            neighborhood = pd.Series(types[neighbor_ids]).value_counts().to_dict()
            markers = []
            if mask.sum() >= 5 and (~mask).sum() >= 5:
                x = self.expression[dataset_id]
                mean = np.asarray(x[mask].mean(axis=0)).ravel()
                delta = mean-np.asarray(x[~mask].mean(axis=0)).ravel()
                positive = np.asarray((x[mask] > 0).mean(axis=0)).ravel()
                eligible = np.flatnonzero((positive >= .25) & (delta >= .25))
                for i in eligible[np.argsort(-delta[eligible])[:15]]:
                    markers.append(dict(gene=str(self.genes[dataset_id][i]), delta=round(float(delta[i]), 3), positive=round(float(positive[i]), 3)))
            samples = []
            for other in self.spatial.values():
                other_model = other.get('cellcharter_models' if method == 'multiscale' else 'niche_models', {}).get(key)
                if other_model:
                    number = other_model['labels'].count(n)
                    samples.append(dict(id=other['id'], name=other['name'], cells=number, fraction=number/other['cells']))
            target_neighbors, target_markers = {}, {}
            for target in composition:
                centers = mask & (types == target)
                target_neighbors[target] = pd.Series(types[graph[centers].indices]).value_counts().to_dict()
                comparison = (~mask) & (types == target)
                target_markers[target] = []
                if centers.sum() >= 5 and comparison.sum() >= 5:
                    x = self.expression[dataset_id]
                    difference = np.asarray(x[centers].mean(axis=0)-x[comparison].mean(axis=0)).ravel()
                    positive = np.asarray((x[centers] > 0).mean(axis=0)).ravel()
                    eligible = np.flatnonzero((positive >= .25) & (difference >= .25))
                    for i in eligible[np.argsort(-difference[eligible])[:15]]:
                        target_markers[target].append(dict(gene=str(self.genes[dataset_id][i]), delta=round(float(difference[i]), 3), positive=round(float(positive[i]), 3)))
            entries.append(dict(niche=n, name=name, cells=int(mask.sum()), fraction=float(mask.mean()),
                                support=float(np.mean(np.asarray(model['support'])[mask])), composition=composition,
                                enrichment=cell_enrichment, neighborhood=neighborhood, markers=markers, samples=samples,
                                target_neighbors=target_neighbors, target_markers=target_markers))
        return dict(dataset=dataset_id, rows=entries, targets=[dict(key=t, name=NAMES.get(t, t)) for t in sorted(set(types))],
                    adjacency=enrichment.round(4).tolist(), pvalues=pvalues.round(4).tolist(), qvalues=qvalues.round(4).tolist(), permutations=999)

    @lru_cache(maxsize=64)
    def research(self, dataset_id, depth, k, niche, target, method='multiscale'):
        from research import gene_evidence
        return gene_evidence(self, dataset_id, depth, k, niche, target, method)

    @lru_cache(maxsize=64)
    def shapes(self, dataset_id, layers, k, niche, method='multiscale'):
        dataset = self.spatial[dataset_id]
        models = dataset['cellcharter_models'] if method == 'multiscale' else dataset['niche_models']
        labels = np.asarray(models[f'{layers}_{k}']['labels'])
        return region_shapes(self.xy[dataset_id], self.graphs[dataset_id], labels, niche)

    def compare_conditions(self, layers, k, method='multiscale'):
        """Permute independent biological-sample labels, never individual cells."""
        blocks, conditions = {}, {}
        for dataset in self.spatial.values():
            group, biological_id = dataset.get('condition'), dataset.get('biological_sample_id')
            if not group or not biological_id:
                raise ValueError('组间比较需要每张切片的条件和独立生物样本编号')
            if biological_id in conditions and conditions[biological_id] != group:
                raise ValueError('同一生物样本的条件不一致')
            conditions[biological_id] = group
            blocks.setdefault(biological_id, []).append(np.asarray(self.summarize(dataset['id'], layers, k, method)['adjacency']))
        groups = sorted(set(conditions.values()))
        if len(groups) != 2 or any(list(conditions.values()).count(group) < 2 for group in groups):
            raise ValueError('每个条件至少需要2个独立生物样本')
        identifiers = sorted(blocks)
        matrices = np.asarray([np.mean(blocks[key], axis=0) for key in identifiers])
        assignment = np.asarray([conditions[key] == groups[1] for key in identifiers])
        difference = matrices[assignment].mean(axis=0)-matrices[~assignment].mean(axis=0)
        rng, extreme = np.random.default_rng(42), np.zeros((k, k))
        for _ in range(999):
            permuted = rng.permutation(assignment)
            effect = matrices[permuted].mean(axis=0)-matrices[~permuted].mean(axis=0)
            extreme += np.abs(effect) >= np.abs(difference)
        pvalues = (extreme+1)/1000
        mask = ~np.eye(k, dtype=bool)
        values = pvalues[mask]
        order = np.argsort(values)
        sorted_q = np.minimum.accumulate((values[order]*len(values)/np.arange(1, len(values)+1))[::-1])[::-1]
        qvalues = np.ones((k, k)); restored = np.empty_like(values); restored[order] = np.minimum(sorted_q, 1)
        qvalues[mask] = restored
        return dict(groups=groups, difference=difference.round(4).tolist(), pvalues=pvalues.tolist(), qvalues=qvalues.tolist(),
                    samples={group: sum(value == group for value in conditions.values()) for group in groups},
                    unit='independent biological sample', permutations=999)
