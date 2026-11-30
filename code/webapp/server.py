"""Loopback-only local viewer. Run with Python; no web framework required."""
from functools import lru_cache
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import argparse
import json
import threading
import traceback
import numpy as np
import pandas as pd
from scipy import sparse
from example_io import load_counts
from analysis import INPUT, OUTPUT, run
from deepseek_agent import Agent, AgentError
from uploads import UploadStore
from screening import CellScreen

STATIC = Path(__file__).resolve().parent / 'static'
job = {'running': False, 'message': '就绪', 'error': None, 'stage': 5}
lock = threading.Lock()
uploads = UploadStore(INPUT.parent / 'uploads')

@lru_cache(maxsize=3)
def matrix_for(dataset_id):
    items = json.loads((INPUT / 'manifest.json').read_text(encoding='utf8'))['datasets']
    item = next((v for v in items if v['dataset_id'] == dataset_id), None)
    if item is None:
        raise KeyError('Unknown dataset')
    return load_counts(INPUT / item['counts']), pd.read_csv(INPUT / item['genes'], sep='\t')['gene'].tolist()

agent = Agent(OUTPUT, matrix_for)


@lru_cache(maxsize=1)
def cell_screen():
    manifest = json.loads((INPUT / 'manifest.json').read_text(encoding='utf8'))
    item = next(v for v in manifest['datasets'] if v['modality'] == 'scrna')
    matrix, genes = matrix_for(item['dataset_id'])
    obs = pd.read_csv(INPUT / item['observations'], sep='\t', dtype=str)
    return CellScreen(matrix, genes, obs['cell_type_reference'], obs['patient_id'], obs.get('Cell_subtype'))


@lru_cache(maxsize=1)
def niche_explorer(modified):
    from niche_explorer import NicheExplorer
    return NicheExplorer(json.loads((OUTPUT / 'analysis.json').read_text(encoding='utf8')))

def update_progress(message):
    prefixes = ['读取', '按患者验证', '注释与建图', '拟合并应用', '写出分析结果', '分析完成']
    stage = next((i for i, prefix in enumerate(prefixes) if message.startswith(prefix)), job['stage'])
    job.update(message=message, stage=stage)


def rebuild():
    try:
        run(update_progress)
        niche_explorer.cache_clear()
        job.update(message='基线分析完成', error=None)
    except Exception:
        traceback.print_exc()
        job.update(message='计算失败，请查看终端日志', error='计算失败')
    finally:
        with lock:
            job['running'] = False

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def send_bytes(self, body, content_type, filename=None):
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        if filename:
            self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, value):
        self.send_bytes(json.dumps(value, ensure_ascii=False, allow_nan=False).encode(), 'application/json; charset=utf-8')

    def do_GET(self):
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        try:
            if url.path == '/api/agent/status':
                return self.send_json(agent.status())
            if url.path == '/api/status':
                return self.send_json(job)
            if url.path == '/api/uploads':
                return self.send_json(uploads.list())
            if url.path == '/api/cell-types':
                return self.send_json(cell_screen().taxonomy())
            if url.path == '/api/spatial-neighborhood':
                try:
                    from spatial_model import neighborhood_shells
                    dataset_id = query.get('dataset', [''])[0]
                    center, depth = int(query.get('cell', ['0'])[0]), int(query.get('depth', ['3'])[0])
                    if depth not in [1,2,3]:
                        raise ValueError('邻域层数无效')
                    explorer = niche_explorer((OUTPUT / 'analysis.json').stat().st_mtime_ns)
                    graph = explorer.graphs[dataset_id]
                    shells = neighborhood_shells(graph, center, 3)
                    dataset = explorer.spatial[dataset_id]
                    levels = {cell: layer for layer, cells in enumerate(shells) for cell in cells}
                    selected = sorted(cell for cell, layer in levels.items() if layer <= depth)
                    subgraph = graph[selected][:, selected].tocoo()
                    edges = [[selected[a], selected[b]] for a, b in zip(subgraph.row, subgraph.col) if a < b]
                    features = np.load(OUTPUT/f'models/spatial/{dataset_id}_layer3.npy', mmap_mode='r')
                    self.send_json(dict(dataset=dataset_id, center=center, cell_id=dataset['cell_ids'][center], depth=depth,
                                        shells=[dict(layer=i, indices=cells, count=len(cells), used=i<=depth,
                                                     mean_latent=np.asarray(features[center, i*10:(i+1)*10]).round(4).tolist()) for i,cells in enumerate(shells)],
                                        edges=edges, feature_dimensions=(depth+1)*10,
                                        graph='Delaunay；边长99百分位阈值裁剪'))
                    return
                except (ValueError, KeyError, IndexError) as error:
                    return self.send_json({'error': str(error)})
            if url.path in ['/api/niches', '/api/niche-shapes', '/api/niche-conditions', '/api/research-candidates']:
                try:
                    dataset_id = query.get('dataset', [''])[0]
                    method = query.get('method', ['multiscale'])[0]
                    depth, k = int(query.get('depth', ['3'])[0]), int(query.get('clusters', ['4'])[0])
                    if method not in ('multiscale', 'baseline') or depth not in ([1, 2, 3] if method == 'multiscale' else [12, 24]):
                        raise ValueError('空间方法或邻域范围无效')
                    explorer = niche_explorer((OUTPUT / 'analysis.json').stat().st_mtime_ns)
                    if url.path == '/api/niche-conditions':
                        return self.send_json(explorer.compare_conditions(depth, k, method))
                    if url.path == '/api/niches':
                        return self.send_json(explorer.summarize(dataset_id, depth, k, method))
                    niche = int(query.get('niche', ['0'])[0])
                    if not 0 <= niche < k:
                        raise ValueError('生态位编号无效')
                    if url.path == '/api/research-candidates':
                        return self.send_json(explorer.research(dataset_id, depth, k, niche, query.get('target', ['all'])[0], method))
                    return self.send_json({'regions': explorer.shapes(dataset_id, depth, k, niche, method),
                                           'method': '自适应α边界，去除面积小于10%的孔洞；最少10细胞连通区；最长边512像素骨架、短枝阈值5%，骨架去环后求主路径占比。'})
                except (ValueError, KeyError) as error:
                    return self.send_json({'error': str(error)})
            if url.path == '/api/screen':
                try:
                    return self.send_json(cell_screen().screen(
                        query.get('type', ['Myeloids'])[0], query.get('program', ['all'])[0],
                        query.get('patient', ['all'])[0], float(query.get('positive', ['.25'])[0]),
                        float(query.get('delta', ['.25'])[0]), query.get('consistent', ['0'])[0] == '1'))
                except ValueError as error:
                    return self.send_json({'error': str(error)})
            if url.path == '/api/analysis':
                path = OUTPUT / 'analysis.json'
                if not path.exists():
                    return self.send_error(503, 'Analysis not ready')
                return self.send_bytes(path.read_bytes(), 'application/json; charset=utf-8')
            if url.path == '/api/manifest':
                return self.send_bytes((INPUT / 'manifest.json').read_bytes(), 'application/json; charset=utf-8', 'manifest.json')
            if url.path in ['/api/expression', '/api/genes']:
                matrix, genes = matrix_for(query.get('dataset', [''])[0])
                if url.path == '/api/genes':
                    term = query.get('q', [''])[0].upper()
                    return self.send_json([g for g in genes if term in g.upper()][:60])
                gene = query.get('gene', [''])[0]
                if gene not in genes:
                    return self.send_json({'gene': gene, 'measured': False})
                vector = matrix[:, genes.index(gene)].toarray().ravel()
                return self.send_json({'gene': gene, 'measured': True, 'values': vector.tolist(),
                                       'positive': int((vector > 0).sum()), 'cells': len(vector)})
            if url.path == '/api/export':
                dataset_id = query.get('dataset', [''])[0]
                matrix_for(dataset_id)
                if 'method' in query:
                    payload = json.loads((OUTPUT / 'analysis.json').read_text(encoding='utf8'))
                    dataset = next(d for d in payload['datasets'] if d['id'] == dataset_id)
                    method = query['method'][0]
                    key = f"{query.get('layers', ['3'])[0]}_{query.get('clusters', ['4'])[0]}" if method == 'multiscale' else f"{query.get('neighbors', ['12'])[0]}_{query.get('clusters', ['4'])[0]}"
                    model = dataset.get('cellcharter_models' if method == 'multiscale' else 'niche_models', {}).get(key)
                    if method not in ('multiscale', 'baseline') or model is None:
                        return self.send_error(400, 'Invalid spatial model')
                    frame = pd.DataFrame(dict(cell_id=dataset['cell_ids'], x=[xy[0] for xy in dataset['coords']],
                                              y=[xy[1] for xy in dataset['coords']], cell_type=dataset['labels'],
                                              niche=np.asarray(model['labels']) + 1, niche_probability=model['support'],
                                              method='multiscale_pca' if method == 'multiscale' else 'composition_baseline'))
                    return self.send_bytes(frame.to_csv(sep='\t', index=False).encode(), 'text/tab-separated-values; charset=utf-8', 'spatial_annotations.tsv')
                path = OUTPUT / f'{dataset_id}_annotations.tsv'
                return self.send_bytes(path.read_bytes(), 'text/tab-separated-values; charset=utf-8', 'annotations.tsv')
        except KeyError:
            return self.send_error(404, 'Unknown dataset')
        except Exception:
            traceback.print_exc()
            return self.send_error(500, 'Unable to read analysis data')
        if url.path.startswith('/api/'):
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        route = urlsplit(self.path).path
        if route not in ['/api/rebuild', '/api/agent/chat', '/api/uploads'] and not route.startswith('/api/uploads/'):
            return self.send_error(404)
        host = self.headers.get('Host', '')
        origin = self.headers.get('Origin')
        if origin and origin != f'http://{host}':
            return self.send_error(403)
        if self.headers.get('X-Requested-With') != 'NicheLab':
            return self.send_error(403)
        if route == '/api/uploads' or route.startswith('/api/uploads/'):
            try:
                length = int(self.headers.get('Content-Length', '0'))
                parts = route.strip('/').split('/')
                if route == '/api/uploads':
                    if not 0 < length <= 4096:
                        raise ValueError('上传信息格式无效')
                    body = json.loads(self.rfile.read(length))
                    if not isinstance(body, dict):
                        raise ValueError('上传信息格式无效')
                    result = uploads.create(body)
                elif len(parts) == 4 and parts[3] == 'complete':
                    result = uploads.complete(parts[2])
                elif len(parts) == 4:
                    result = uploads.receive(parts[2], parts[3], self.rfile, length)
                else:
                    return self.send_error(404)
                return self.send_json(result)
            except (ValueError, TypeError) as error:
                return self.send_json({'error': str(error)})
            except Exception:
                return self.send_json({'error': '上传保存失败，请检查文件后重试'})
        if route.startswith('/api/agent/'):
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 <= length <= 65536:
                    raise AgentError('请求内容过长。')
                body = json.loads(self.rfile.read(length) or b'{}')
                if not isinstance(body, dict):
                    raise AgentError('请求格式无效。')
                result = agent.chat(body.get('message', ''), body.get('history', []), context=body.get('context'))
                return self.send_json(result)
            except AgentError as error:
                return self.send_json({'error': str(error)})
            except (ValueError, TypeError, AttributeError):
                return self.send_json({'error': '请求或服务返回的格式无效。'})
            except Exception:
                # Do not log provider objects or requests containing credentials.
                return self.send_json({'error': '智能体请求失败，请重试。'})
        with lock:
            if job['running']:
                return self.send_json(job)
            job.update(running=True, message='开始读取示例数据', error=None, stage=0)
            threading.Thread(target=rebuild, daemon=True).start()
        self.send_json(job)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    if agent.key:
        try:
            agent.configure(agent.key)
        except AgentError as error:
            print(str(error), flush=True)
    if not (OUTPUT / 'analysis.json').exists():
        run(lambda message: print(message, flush=True))
    server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    print(f'Local: http://127.0.0.1:{args.port}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
