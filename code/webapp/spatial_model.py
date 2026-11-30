"""Independent CellCharter-style spatial aggregation, using a train-fitted PCA representation.

Reference: https://cellcharter.readthedocs.io/en/stable/generated/cellcharter.gr.aggregate_neighbors.html
The representation is PCA of log-normalized counts, rather than a refitted scVI model.
"""
from itertools import product
from pathlib import Path
import sys
import numpy as np
import pandas as pd
from scipy import sparse
from scipy.spatial import Delaunay, QhullError
from sklearn.decomposition import PCA
from sklearn.metrics import fowlkes_mallows_score
from sklearn.mixture import GaussianMixture
from threadpoolctl import threadpool_limits

_packages = Path(__file__).resolve().parents[2] / '.runtime/python'
if _packages.is_dir() and str(_packages) not in sys.path:
    sys.path.insert(0, str(_packages))


def scvi_representation(samples, genes, progress):
    import anndata as ad
    import scvi
    import torch
    from analysis import OUTPUT
    scvi.settings.seed = 42
    torch.set_num_threads(2)
    matrices, batches, cell_ids = [], [], []
    for sample in samples:
        matrices.append(sample['counts'][:, pd.Index(sample['genes']).get_indexer(genes)])
        batches.extend([sample['id']] * len(sample['xy']))
        cell_ids.extend(f"{sample['id']}:{i}" for i in range(len(sample['xy'])))
    raw = sparse.vstack(matrices, format='csr').astype(np.float32)
    if not (np.isfinite(raw.data).all() and (raw.data >= 0).all() and (raw.data == np.floor(raw.data)).all()):
        raise ValueError('计数模型需要有限非负整数计数')
    adata = ad.AnnData(X=raw, obs=pd.DataFrame({'sample': batches}, index=cell_ids), var=pd.DataFrame(index=genes))
    scvi.model.SCVI.setup_anndata(adata, batch_key='sample')
    model = scvi.model.SCVI(adata, n_latent=10)
    progress('计数模型训练：批次校正与10维潜在表征')
    model.train(max_epochs=200, early_stopping=True, early_stopping_patience=20, accelerator='cpu', devices=1,
                batch_size=256, train_size=.9, check_val_every_n_epoch=1, enable_progress_bar=False,
                enable_checkpointing=False)
    latent = model.get_latent_representation().astype(np.float32)
    destination = OUTPUT / 'models/scvi'
    destination.mkdir(parents=True, exist_ok=True)
    model.save(destination, overwrite=True, save_anndata=True)
    np.save(destination / 'latent.npy', latent)
    sizes = np.cumsum([len(sample['xy']) for sample in samples])
    arrays = np.split(latent, sizes[:-1])
    epochs = int(model.trainer.current_epoch)
    return arrays, dict(backend='scVI', latent_dimensions=10, epochs=epochs, max_epochs=200,
                        early_stopping=True, batch_key='sample', gene_likelihood='zinb', accelerator='cpu',
                        discovery_samples=[sample['id'] for sample in samples], version=scvi.__version__)


def spatial_graph(xy, percentile=99):
    xy = np.asarray(xy, dtype=float)
    if xy.ndim != 2 or xy.shape[1] != 2 or len(xy) < 3 or not np.isfinite(xy).all():
        raise ValueError('空间图需要至少3个细胞及完整二维坐标')
    if len(np.unique(xy, axis=0)) != len(xy):
        raise ValueError('空间坐标重复，请先检查细胞位置')
    try:
        triangles = Delaunay(xy).simplices
    except QhullError as error:
        raise ValueError('空间坐标无法构建二维 Delaunay 图') from error
    pairs = np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [0, 2]]])
    pairs = np.unique(np.sort(pairs, axis=1), axis=0)
    distances = np.linalg.norm(xy[pairs[:, 0]] - xy[pairs[:, 1]], axis=1)
    cutoff = float(np.percentile(distances, percentile))
    kept = pairs[distances <= cutoff]
    rows, cols = np.concatenate([kept[:, 0], kept[:, 1]]), np.concatenate([kept[:, 1], kept[:, 0]])
    graph = sparse.csr_matrix((np.ones(len(rows)), (rows, cols)), shape=(len(xy), len(xy)))
    return graph, dict(edges=len(kept), cutoff=cutoff, percentile=percentile,
                       isolated_cells=int((np.asarray(graph.sum(axis=1)).ravel() == 0).sum()))


def aggregate_shells(features, graph, layers=3):
    """Append means at exact shortest-path distances; no repeated cells or central-cell loops."""
    features = np.asarray(features)
    graph = graph.tocsr().astype(float)
    graph.setdiag(0)
    graph.eliminate_zeros()
    graph.data[:] = 1
    frontier = sparse.eye(graph.shape[0], format='csr')
    visited = frontier.copy()
    blocks = [features]
    results = {}
    for layer in range(1, layers + 1):
        candidate = (frontier @ graph).tocsr()
        candidate.data[:] = 1
        frontier = candidate - candidate.multiply(visited)
        frontier.eliminate_zeros()
        counts = np.asarray(frontier.sum(axis=1)).ravel()
        blocks.append((frontier @ features) / np.maximum(counts[:, None], 1))
        visited = visited + frontier
        visited.data[:] = 1
        results[layer] = np.concatenate(blocks, axis=1)
    return results


def neighborhood_shells(graph, center, layers=3):
    """Inspect exact shortest-path layers from the same graph used by aggregation."""
    if not 0 <= center < graph.shape[0] or not 1 <= layers <= 3:
        raise ValueError('中心细胞或邻域层数无效')
    frontier, visited = {center}, {center}
    shells = [[int(center)]]
    for _ in range(layers):
        reached = set()
        for cell in frontier:
            reached.update(graph.indices[graph.indptr[cell]:graph.indptr[cell+1]].tolist())
        frontier = reached-visited
        visited.update(frontier)
        shells.append(sorted(frontier))
    return shells


def fit_cellcharter(samples, progress=print, layers=3, repeats=10, seed=42, max_iter=200,
                    representation='scvi', k_min=3, k_max=10, model_directory=None):
    """Joint discovery across samples, with independent within-sample spatial graphs."""
    from analysis import normalize
    if not samples:
        raise ValueError('空间输入为空')
    genes = sorted(set.intersection(*(set(sample['genes']) for sample in samples)))
    if len(genes) < 3:
        raise ValueError('空间样本的共有基因不足')
    if representation == 'scvi':
        latent, representation_info = scvi_representation(samples, genes, progress)
        dimensions = 10
    elif representation == 'pca':
        expression = [normalize(sample['counts'][:, pd.Index(sample['genes']).get_indexer(genes)]).toarray() for sample in samples]
        dimensions = min(10, len(genes), len(expression[0]) - 1)
        pca = PCA(n_components=dimensions, random_state=seed).fit(expression[0])
        latent = [pca.transform(matrix) for matrix in expression]
        representation_info = dict(backend='PCA', latent_dimensions=dimensions)
    else:
        raise ValueError('表达表征方法无效')
    with threadpool_limits(limits=1):
        aggregated, graph_stats = [], []
        for sample, features in zip(samples, latent):
            graph, stats = spatial_graph(sample['xy'])
            aggregated.append(aggregate_shells(features, graph, layers))
            graph_stats.append(dict(dataset_id=sample['id'], **stats))
        output = {sample['id']: {} for sample in samples}
        stability = {}
        for layer in range(1, layers + 1):
            train = np.concatenate([features[layer] for features in aggregated])
            if model_directory:
                model_directory.mkdir(parents=True, exist_ok=True)
                for sample, features in zip(samples, aggregated):
                    np.save(model_directory / f"{sample['id']}_layer{layer}.npy", features[layer])
            if len(train) <= k_max + 1 or k_min < 2 or repeats < 2:
                raise ValueError('聚类范围或重复次数不适用于当前细胞数')
            assignments, best = {}, {}
            for k in range(k_min - 1, k_max + 2):
                progress(f'多尺度空间建模：{layer}层邻域，K={k}')
                assignments[k] = []
                for repeat in range(repeats):
                    model = GaussianMixture(n_components=k, covariance_type='full', n_init=1,
                                            random_state=seed + 100 * layer + 10 * k + repeat,
                                            max_iter=max_iter, reg_covar=1e-5).fit(train)
                    assignments[k].append(model.predict(train))
                    if k not in best or (model.converged_, model.lower_bound_) > (best[k].converged_, best[k].lower_bound_):
                        best[k] = model
            adjacent = {k: float(np.mean([fowlkes_mallows_score(a, b)
                                          for a, b in product(assignments[k], assignments[k + 1])]))
                        for k in range(k_min - 1, k_max + 1)}
            rows = [dict(k=k, score=(adjacent[k - 1] + adjacent[k]) / 2,
                         converged=bool(best[k].converged_)) for k in range(k_min, k_max + 1)]
            from scipy.signal import find_peaks
            peaks = set(find_peaks([row['score'] for row in rows])[0].tolist())
            for i, row in enumerate(rows):
                row['local_peak'] = i in peaks
            eligible = [row for row in rows if row['converged']] or rows
            peak_rows = [row for row in eligible if row['local_peak']]
            recommended = max(peak_rows or eligible, key=lambda row: row['score'])['k']
            stability[str(layer)] = dict(scores=rows, recommended_k=recommended)
            for k in range(k_min, k_max + 1):
                model = best[k]
                if model_directory:
                    np.savez_compressed(model_directory / f'gmm_layer{layer}_k{k}.npz', weights=model.weights_,
                                        means=model.means_, covariances=model.covariances_, precisions_cholesky=model.precisions_cholesky_)
                for sample, features in zip(samples, aggregated):
                    posterior = model.predict_proba(features[layer])
                    output[sample['id']][f'{layer}_{k}'] = dict(
                        labels=posterior.argmax(axis=1).tolist(), support=posterior.max(axis=1).round(4).tolist(),
                        probabilities=posterior.round(4).tolist(), converged=bool(model.converged_),
                        train_sample='joint_discovery', clusters=k, layers=layer)
    return output, dict(method='多尺度空间建模', representation=representation_info,
                        latent_dimensions=dimensions, shared_genes=len(genes), layers=list(range(1, layers + 1)),
                        repeats=repeats, seed=seed, covariance_type='full', graphs=graph_stats, stability=stability,
                        train_sample='joint_discovery', selection='Highest stable local peak, otherwise highest converged mean FMI',
                        reference='https://www.nature.com/articles/s41588-023-01588-4')


def attach_cellcharter(payload, progress=print, **options):
    from analysis import INPUT, OUTPUT, load_input
    import json
    manifest = json.loads((INPUT / 'manifest.json').read_text(encoding='utf8'))
    samples = []
    for item in manifest['datasets']:
        if item['modality'] == 'spatial':
            counts, genes, obs = load_input(item)
            samples.append(dict(id=item['dataset_id'], counts=counts, genes=genes, xy=obs[['x', 'y']].to_numpy()))
    models, metadata = fit_cellcharter(samples, progress, model_directory=OUTPUT / 'models/spatial', **options)
    for dataset in payload['datasets']:
        if dataset['id'] in models:
            dataset['cellcharter_models'] = models[dataset['id']]
            item = next(item for item in manifest['datasets'] if item['dataset_id'] == dataset['id'])
            for column in ['condition', 'biological_sample_id']:
                if column in item:
                    dataset[column] = item[column]
    payload['cellcharter'] = metadata
    from niche_explorer import map_fine_types
    progress('空间细胞细分注释与映射验证')
    map_fine_types(payload)
    payload['methods']['cellcharter'] = '原始计数经scVI按样本批次校正得到10维表征；各切片独立Delaunay建图并裁去最长1%连边；拼接自身与1至3阶邻域均值；跨样本联合发现，全协方差GMM每K重复10次，比较相邻K的FMI并选稳定性峰。'
    return payload
