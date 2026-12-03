"""Read the published author-model predictions; never fit models in the web app."""
import base64
from collections import Counter
from functools import lru_cache
import io
import gzip
import json
from pathlib import Path
import zipfile
import numpy as np
from scipy import sparse
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[2]


class ReferenceService:
    def __init__(self):
        folder = ROOT / 'data/reference_demo'
        manifest = json.loads((folder / 'manifest.json').read_text())
        raw = b''.join(base64.b64decode((folder / name).read_text()) for name in manifest['parts'])
        if len(raw) != manifest['bytes']:
            raise ValueError('Demo bundle is incomplete')
        with zipfile.ZipFile(io.BytesIO(raw)) as bundle:
            self.view = json.loads(bundle.read('result.json'))
            self.public_source = json.loads(bundle.read('source.json'))
            self.tissue = dict(available=True, **json.loads(bundle.read('tissue.json')))
            self.tissue['images'] = {name: 'data:image/png;base64,' + base64.b64encode(bundle.read(name + '.png')).decode() for name in ['PKM', 'FOS', 'CD68', 'tissue']}
            with np.load(io.BytesIO(bundle.read('counts.npz'))) as matrix:
                self.counts = sparse.csr_matrix((matrix['data'], matrix['indices'], matrix['indptr']), shape=tuple(matrix['shape']))
        self.view['scores'] = json.loads(gzip.decompress(base64.b64decode((folder / 'prediction_scores.b64').read_text())))
        if len(self.view['scores']) != self.view['cells']:
            raise ValueError('Prediction scores and cells must align')
        with gzip.open(ROOT / 'data/author_views/views.json.gz', 'rt', encoding='utf8') as stream:
            saved = json.load(stream)
        self.views = {mode: {**self.view, **view} for mode, view in saved['views'].items()}
        self.plots = saved['plots']
        for mode, view in self.views.items():
            if len(view['labels']) != self.view['cells'] or view['mode'] != mode:
                raise ValueError('Model views and input cells must align')
        self.xy = np.asarray(self.view['coords'])
        self.tree = cKDTree(self.xy)

    def validate(self, dataset, mode='recover', radius=50):
        if dataset != self.view['id'] or mode not in self.views or float(radius) != 50:
            raise ValueError('请选择当前参考模型示例')

    def source(self, dataset):
        self.validate(dataset)
        return dict(name=self.view['name'], ids=self.view['cell_ids'], xy=self.xy,
                    types=self.view['cell_types'], counts=self.counts, genes=self.view['genes'])

    def result(self, dataset, mode='recover', radius=50):
        self.validate(dataset, mode, radius)
        return self.views[mode]

    def reference_composition(self, region=None):
        rows = self.plots['spatial']['correspondence']
        if region is not None:
            rows = [row for row in rows if row['region'] == region]
            if not rows:
                raise ValueError('空间区域编号无效')
        return dict(ready=True, interpretation='各空间区域内细胞的参考SE构成', regions=rows)

    @lru_cache(maxsize=6)
    def staining(self, mode, width=None):
        plot = dict(self.plots[mode])
        if width is not None:
            if str(width) not in plot['views']:
                raise ValueError('请选择200、500或1000 μm视野')
            plot.update(plot['views'][str(width)])
        plot.pop('views', None)
        if plot.get('panel_urls'):
            plot.pop('abundance_url', None)
        for key in ('architecture_url', 'abundance_url'):
            if key not in plot:
                continue
            path = ROOT / 'code/reference_ui' / plot[key]
            plot[key] = 'data:image/png;base64,' + base64.b64encode(path.read_bytes()).decode()
        for key in ('panel_urls', 'relative_panel_urls'):
            plot[key] = {name: 'data:image/png;base64,' + base64.b64encode((ROOT / 'code/reference_ui' / path).read_bytes()).decode()
                         for name, path in plot.get(key, {}).items()}
        return plot

    def neighborhood(self, dataset, center, radius=50):
        self.validate(dataset, radius=radius)
        center = int(center)
        if not 0 <= center < len(self.xy):
            raise ValueError('细胞 ID 无效')
        indices = self.tree.query_ball_point(self.xy[center], float(radius))
        return dict(center=center, indices=indices, radius=float(radius), cell_id=self.view['cell_ids'][center])

    @lru_cache(maxsize=6)
    def expression(self, dataset, gene):
        self.validate(dataset)
        if gene not in self.view['genes']:
            raise ValueError('当前数据未测该基因')
        return dict(gene=gene, values=np.log1p(self.counts[:, self.view['genes'].index(gene)].toarray().ravel().astype(float)).tolist())

    def route(self, request, get_assistant):
        from urllib.parse import urlsplit, parse_qs
        url = urlsplit(request.get('url', ''))
        if url.scheme or url.netloc:
            raise ValueError('请求地址无效')
        params = parse_qs(url.query)
        dataset = params.get('dataset', [self.view['id']])[0]
        mode = params.get('mode', ['recover'])[0]
        radius = float(params.get('radius', ['50'])[0])
        route = url.path.rsplit('/', 1)[-1]
        method = request.get('method', 'GET').upper()
        if method == 'POST':
            body = json.loads(request.get('body') or '{}')
            if url.path == '/api/official/chat':
                return get_assistant().chat(body)
            if url.path == '/api/official/run':
                self.validate(body.get('dataset'), body.get('mode', 'recover'), body.get('radius', 50))
                return dict(running=False, progress=100, message='已读取作者模型计算结果', error=None)
            if url.path == '/api/official/staining':
                self.validate(body.get('dataset'), body.get('mode', 'spatial'), body.get('radius', 50))
                mode = body.get('mode', 'spatial')
                return self.staining(mode, int(body.get('width', 500)))
            raise ValueError('此页面展示已完成的参考模型结果')
        if method != 'GET' or not url.path.startswith('/api/official/'):
            raise ValueError('请求无效')
        if route == 'health':
            return dict(ready=True, message='空间区域与参考SE1–SE9计算结果已就绪')
        if route == 'samples':
            return [dict(id=self.view['id'], name='肠癌样本 2', source='public')]
        self.validate(dataset, mode, radius)
        if route == 'source': return self.public_source
        if route == 'result': return self.result(dataset, mode, radius)
        if route == 'staining': return self.staining(mode)
        if route == 'status': return dict(running=False, progress=100, message='作者模型计算完成', error=None)
        if route == 'tissue': return self.tissue
        if route == 'neighbors': return self.neighborhood(dataset, params.get('cell', ['0'])[0], radius)
        if route == 'expression': return self.expression(dataset, params.get('gene', [''])[0])
        raise ValueError('请求无效')
