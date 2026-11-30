"""Allowlisted API bridge for the original HTML interface on Streamlit."""
import json
import base64
from functools import lru_cache
import numpy as np
import pandas as pd
from urllib.parse import parse_qs, urlsplit
from analysis import INPUT, OUTPUT

API_VERSION = 3


@lru_cache(maxsize=1)
def payload(revision):
    return json.loads((OUTPUT / "analysis.json").read_text(encoding="utf8"))


@lru_cache(maxsize=1)
def explorer(revision):
    from niche_explorer import NicheExplorer
    return NicheExplorer(payload(revision))


@lru_cache(maxsize=1)
def cell_screen():
    from server import cell_screen as get_screen
    return get_screen()



class RequestError(ValueError):
    pass


def bootstrap(configured):
    return {
        '/api/analysis': json.loads((OUTPUT / 'analysis.json').read_text(encoding='utf8')),
        '/api/manifest': json.loads((INPUT / 'manifest.json').read_text(encoding='utf8')),
        '/api/agent/status': {'configured': bool(configured)},
        '/api/status': {'running': False, 'message': '分析完成', 'error': None, 'stage': 5},
    }


@lru_cache(maxsize=1)
def taxonomy_metadata():
    from screening import MYELOID_GROUPS
    manifest = json.loads((INPUT / 'manifest.json').read_text(encoding='utf8'))
    item = next(item for item in manifest['datasets'] if item['modality'] == 'scrna')
    obs = pd.read_csv(INPUT / item['observations'], sep='\t', dtype=str)
    rows = []
    for key, (name, states) in MYELOID_GROUPS.items():
        count = int(((obs['cell_type_reference'] == 'Myeloids') & obs['Cell_subtype'].isin(states)).sum())
        if count:
            rows.append(dict(key=key, name=name, parent='Myeloids', count=count))
    return rows


def bootstrap_transfer(configured):
    """Send one compressed analysis plus small startup routes, only on request."""
    import gzip
    archive = OUTPUT / 'analysis.json.gz'
    compressed = archive.read_bytes() if archive.exists() else gzip.compress((OUTPUT / 'analysis.json').read_bytes())
    return {'analysis_gzip_base64': base64.b64encode(compressed).decode('ascii'), 'routes': {
        '/api/manifest': json.loads((INPUT / 'manifest.json').read_text(encoding='utf8')),
        '/api/agent/status': {'configured': bool(configured)},
        '/api/status': {'running': False, 'message': '分析完成', 'error': None, 'stage': 5},
        '/api/cell-types': taxonomy_metadata(),
    }}


def route_request(request, matrix_for, get_agent, upload_store=None):
    if not isinstance(request, dict):
        raise RequestError('请求格式无效。')
    if len(json.dumps(request, ensure_ascii=False).encode('utf8')) > (1048576 if str(request.get("url", "")).startswith("/api/uploads/") else 262144):
        raise RequestError('本次对话过长，请开始新对话后重试。')
    if not isinstance(request.get('url', ''), str) or not isinstance(request.get('method', 'GET'), str):
        raise RequestError('请求地址或方法格式无效。')
    url = urlsplit(request.get('url', ''))
    if url.scheme or url.netloc:
        raise RequestError('Only local analysis routes are supported')
    params = parse_qs(url.query)
    method = request.get('method', 'GET').upper()
    if method == 'POST':
        try:
            body = json.loads(request.get('body') or '{}')
        except (ValueError, TypeError):
            raise RequestError('请求内容格式无效，请刷新页面后重试。') from None
        if not isinstance(body, dict):
            raise RequestError('请求内容须为对象。')
        if upload_store is not None and (url.path == '/api/uploads' or url.path.startswith('/api/uploads/')):
            try:
                return {'data': receive_upload(url.path, body, upload_store)}
            except (ValueError, TypeError) as error:
                raise RequestError(str(error)) from None
        if url.path != '/api/agent/chat':
            raise RequestError('线上版本提供分析结果查询')
        return {'data': get_agent().chat(body.get('message', ''), body.get('history', []), context=body.get('context'), language=body.get('language', 'zh'))}
    if method != 'GET':
        raise RequestError('Unsupported request method')
    dataset = params.get('dataset', [''])[0]
    if url.path == '/api/uploads':
        return {'data': upload_store.list() if upload_store is not None else []}
    if url.path == '/api/cell-types':
        return {'data': taxonomy_metadata()}
    if url.path == '/api/screen':
        return {'data': cell_screen().screen(params.get('type', ['Myeloids'])[0], params.get('program', ['all'])[0],
            params.get('patient', ['all'])[0], float(params.get('positive', ['.25'])[0]),
            float(params.get('delta', ['.25'])[0]), params.get('consistent', ['0'])[0] == '1')}
    revision = (OUTPUT / 'analysis.json').stat().st_mtime_ns
    if url.path == '/api/spatial-neighborhood':
        from spatial_model import neighborhood_shells
        center, depth = int(params.get('cell', ['0'])[0]), int(params.get('depth', ['3'])[0])
        if depth not in [1, 2, 3]:
            raise RequestError('邻域层数无效')
        engine = explorer(revision)
        if dataset not in engine.spatial:
            raise RequestError('空间样本不存在')
        graph = engine.graphs[dataset]
        shells = neighborhood_shells(graph, center, 3)
        selected = sorted(cell for layer, cells in enumerate(shells) if layer <= depth for cell in cells)
        subgraph = graph[selected][:, selected].tocoo()
        features = np.load(OUTPUT / f'models/spatial/{dataset}_layer3.npy', mmap_mode='r')
        return {'data': dict(dataset=dataset, center=center, cell_id=engine.spatial[dataset]['cell_ids'][center], depth=depth,
            shells=[dict(layer=i, indices=cells, count=len(cells), used=i <= depth,
                mean_latent=np.asarray(features[center, i*10:(i+1)*10]).round(4).tolist()) for i, cells in enumerate(shells)],
            edges=[[selected[a], selected[b]] for a, b in zip(subgraph.row, subgraph.col) if a < b],
            feature_dimensions=(depth+1)*10, graph='Delaunay；边长99百分位阈值裁剪')}
    if url.path in ['/api/niches', '/api/niche-shapes', '/api/niche-conditions', '/api/research-candidates']:
        method = params.get('method', ['multiscale'])[0]
        depth, k = int(params.get('depth', ['3'])[0]), int(params.get('clusters', ['4'])[0])
        if method not in ('multiscale', 'baseline') or depth not in ([1,2,3] if method == 'multiscale' else [12,24]):
            raise RequestError('空间方法或邻域范围无效')
        engine = explorer(revision)
        if url.path == '/api/niche-conditions':
            return {'data': engine.compare_conditions(depth, k, method)}
        if url.path == '/api/niches':
            return {'data': engine.summarize(dataset, depth, k, method)}
        niche = int(params.get('niche', ['0'])[0])
        if not 0 <= niche < k:
            raise RequestError('生态位编号无效')
        if url.path == '/api/research-candidates':
            return {'data': engine.research(dataset, depth, k, niche, params.get('target', ['all'])[0], method)}
        return {'data': {'regions': engine.shapes(dataset, depth, k, niche, method),
            'method': '自适应α边界；最少10细胞连通区；骨架主路径与区域纯度、细长度、弯曲度。'}}

    if url.path in ['/api/genes', '/api/expression', '/api/export']:
        try:
            matrix, genes = matrix_for(dataset)
        except KeyError:
            raise RequestError('数据集不存在，请重新选择。') from None
        if url.path == '/api/genes':
            term = params.get('q', [''])[0].upper()
            return {'data': [gene for gene in genes if term in gene.upper()][:60]}
        if url.path == '/api/export' and 'method' in params:
            item = next(d for d in payload(revision)['datasets'] if d['id'] == dataset)
            method = params['method'][0]
            if method not in ('multiscale', 'baseline'):
                raise RequestError('空间方法无效')
            depth = params.get('layers' if method == 'multiscale' else 'neighbors', ['3' if method == 'multiscale' else '12'])[0]
            key = depth + '_' + params.get('clusters', ['4'])[0]
            model = item.get('cellcharter_models' if method == 'multiscale' else 'niche_models', {}).get(key)
            if model is None:
                raise RequestError('空间模型不存在')
            frame = pd.DataFrame(dict(cell_id=item['cell_ids'], x=[xy[0] for xy in item['coords']], y=[xy[1] for xy in item['coords']],
                cell_type=item.get('fine_labels', item['labels']), niche=np.asarray(model['labels'])+1,
                niche_probability=model['support'], method=method))
            return {'data': frame.to_csv(sep='\t', index=False), 'content_type': 'text/tab-separated-values; charset=utf-8'}
        if url.path == '/api/export':
            return {'data': (OUTPUT / f'{dataset}_annotations.tsv').read_text(encoding='utf8'), 'content_type': 'text/tab-separated-values; charset=utf-8'}
        gene = params.get('gene', [''])[0]
        if gene not in genes:
            return {'data': {'gene': gene, 'measured': False}}
        values = matrix[:, genes.index(gene)].toarray().ravel()
        return {'data': {'gene': gene, 'measured': True, 'values': values.tolist(), 'positive': int((values > 0).sum()), 'cells': len(values)}}
    raise RequestError('Unknown analysis route')


def receive_upload(path, body, store):
    if path == '/api/uploads':
        return store.create(body)
    parts = path.strip('/').split('/')
    if len(parts) != 4:
        raise RequestError('上传地址无效')
    key, role = parts[2:]
    if role == 'complete':
        return store.complete(key)
    folder = store.folder(key)
    item = json.loads((folder / 'dataset.json').read_text(encoding='utf8'))
    names = store.single_cell_files.get(item.get('format'), store.vizgen_files if item.get('format') == 'vizgen' else store.filenames)
    if role not in names or item.get('status') == 'ready':
        raise RequestError('上传文件类型或状态无效')
    chunk = base64.b64decode(body.get('chunk', ''), validate=True)
    if not chunk or len(chunk) > 524288:
        raise RequestError('上传分片大小无效')
    offset, total = int(body.get('offset', -1)), int(body.get('total', 0))
    if not 0 < total <= store.max_file_size or offset < 0 or offset + len(chunk) > total:
        raise RequestError('上传文件大小无效')
    temporary = folder / (names[role] + '.cloudpart')
    existing = temporary.stat().st_size if temporary.exists() else 0
    if offset != existing:
        raise RequestError('上传分片顺序无效，请重新上传')
    with temporary.open('ab') as output:
        output.write(chunk)
    if offset + len(chunk) == total:
        with temporary.open('rb') as stream:
            result = store.receive(key, role, stream, total)
        temporary.unlink()
        return result
    return {'received': offset + len(chunk)}
