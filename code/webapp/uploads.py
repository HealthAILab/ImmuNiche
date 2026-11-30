"""Local uploads, kept separate from the currently displayed example analysis."""
import json
import csv
import gzip
import re
import sys
import threading
import uuid
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import sparse
from scipy.io import mmread

LOCAL_PACKAGES = Path(__file__).resolve().parents[2] / '.runtime/python'
if LOCAL_PACKAGES.is_dir():
    sys.path.insert(0, str(LOCAL_PACKAGES))


class UploadStore:
    filenames = {'counts': 'counts.npz', 'genes': 'genes.tsv', 'cells': 'cells.tsv'}
    vizgen_files = {'counts': 'cell_by_gene.csv', 'cells': 'cell_metadata.csv'}
    single_cell_files = {
        'h5ad': {'counts': 'input.h5ad', 'metadata': 'metadata.tsv'},
        'tenx': {'counts': 'matrix.mtx', 'genes': 'features.tsv', 'cells': 'barcodes.tsv', 'metadata': 'metadata.tsv'},
        'csv': {'counts': 'expression.csv', 'metadata': 'metadata.tsv'},
    }
    max_file_size = 8 * 1024**3

    def __init__(self, root):
        self.root = Path(root)
        self.lock = threading.Lock()

    def folder(self, key):
        if not re.fullmatch(r'[0-9a-f]{32}', key):
            raise ValueError('无效的数据编号')
        folder = self.root / key
        if not (folder / 'dataset.json').is_file():
            raise ValueError('数据不存在')
        return folder

    def create(self, body):
        name = str(body.get('name', '')).strip()
        modality = body.get('modality')
        if not name or len(name) > 80 or any(ord(c) < 32 for c in name):
            raise ValueError('请输入数据名称，最多80个字符')
        if modality not in ('reference', 'spatial'):
            raise ValueError('请选择数据类型')
        input_format = body.get('format', 'prepared')
        if input_format not in ('prepared', 'vizgen', *self.single_cell_files) or (input_format == 'vizgen' and modality != 'spatial') or (input_format in self.single_cell_files and modality != 'reference'):
            raise ValueError('数据格式无效')
        orientation = body.get('orientation', 'cells_rows')
        if orientation not in ('cells_rows', 'genes_rows'):
            raise ValueError('矩阵方向无效')
        item = dict(id=uuid.uuid4().hex, name=name, modality=modality, format=input_format, status='uploading')
        item['orientation'] = orientation
        folder = self.root / item['id']
        folder.mkdir(parents=True)
        self.save(folder, item)
        return item

    def save(self, folder, item):
        temporary = folder / 'dataset.json.tmp'
        temporary.write_text(json.dumps(item, ensure_ascii=False), encoding='utf8')
        temporary.replace(folder / 'dataset.json')

    def receive(self, key, role, stream, length):
        if not 0 < length <= self.max_file_size:
            raise ValueError('文件为空或超过8 GB')
        with self.lock:
            folder = self.folder(key)
            item = json.loads((folder / 'dataset.json').read_text(encoding='utf8'))
            filenames = self.single_cell_files.get(item.get('format'), self.vizgen_files if item.get('format') == 'vizgen' else self.filenames)
            if role not in filenames:
                raise ValueError('文件类型无效')
            if item['status'] == 'ready':
                raise ValueError('已校验的数据不可覆盖，请新建上传')
            target = folder / filenames[role]
            temporary = target.with_suffix(target.suffix + '.part')
            try:
                with temporary.open('wb') as output:
                    remaining = length
                    while remaining:
                        chunk = stream.read(min(65536, remaining))
                        if not chunk:
                            raise ValueError('文件上传未完成，请重新上传')
                        output.write(chunk)
                        remaining -= len(chunk)
                temporary.replace(target)
            finally:
                temporary.unlink(missing_ok=True)
        return {'saved': role}

    @staticmethod
    def open_input(path):
        with path.open('rb') as source:
            compressed = source.read(2) == b'\x1f\x8b'
        return gzip.open(path, 'rb') if compressed else path.open('rb')

    def convert_single_cell(self, folder, item):
        kind = item['format']
        required = {role: name for role, name in self.single_cell_files[kind].items() if role != 'metadata'}
        if any(not (folder / name).is_file() for name in required.values()):
            raise ValueError('请补齐文件：' + '、'.join(required.values()))
        if kind == 'h5ad':
            import anndata
            data = anndata.read_h5ad(folder / 'input.h5ad')
            counts = sparse.csr_matrix(data.layers['counts'] if 'counts' in data.layers else data.X)
            genes = data.var_names.astype(str).tolist()
            cells = data.obs.copy()
            cells.index = cells.index.astype(str)
        elif kind == 'tenx':
            with self.open_input(folder / 'matrix.mtx') as source:
                counts = sparse.csr_matrix(mmread(source)).T.tocsr()
            with self.open_input(folder / 'features.tsv') as source:
                features = pd.read_csv(source, sep='\t', header=None, dtype=str)
            with self.open_input(folder / 'barcodes.tsv') as source:
                barcodes = pd.read_csv(source, sep='\t', header=None, dtype=str)
            symbols = features.iloc[:, 1] if features.shape[1] > 1 else features.iloc[:, 0]
            genes = (features.iloc[:, 0] if symbols.duplicated().any() else symbols).tolist()
            cells = pd.DataFrame(index=pd.Index(barcodes.iloc[:, 0], name='cell_id'))
        else:
            with (folder / 'expression.csv').open(encoding='utf-8-sig', newline='') as source:
                header = next(csv.reader(source), [])
            if len(header) < 2 or len(set(header)) != len(header):
                raise ValueError('CSV 需要唯一的行列名称')
            blocks, ids = [], []
            for frame in pd.read_csv(folder / 'expression.csv', index_col=0, converters={0: str}, chunksize=10000):
                values = frame.apply(pd.to_numeric, errors='coerce').to_numpy(dtype=float)
                blocks.append(sparse.csr_matrix(values))
                ids.extend(frame.index)
            if not blocks:
                raise ValueError('表达矩阵为空')
            counts = sparse.vstack(blocks, format='csr')
            genes = header[1:]
            if item.get('orientation') == 'genes_rows':
                counts = counts.T.tocsr()
                genes, ids = ids, genes
            cells = pd.DataFrame(index=pd.Index(ids, name='cell_id'))
        if counts.shape != (len(cells), len(genes)) or not min(counts.shape):
            raise ValueError('矩阵维度与基因名、细胞 ID 不一致')
        if (not cells.index.is_unique or cells.index.hasnans or (cells.index == '').any()
                or pd.Series(genes).isna().any() or pd.Series(genes).duplicated().any()
                or any(not str(gene).strip() for gene in genes)):
            raise ValueError('基因名与细胞 ID 需要唯一且完整')
        values = counts.data
        if not (np.isfinite(values).all() and (values >= 0).all() and (values == np.floor(values)).all()):
            raise ValueError('请提供原始非负整数计数；H5AD 优先读取 layers/counts，否则读取 X')
        annotation = folder / 'metadata.tsv'
        if annotation.exists():
            extra = pd.read_csv(annotation, sep=None, engine='python', dtype=str)
            extra = extra.set_index(extra.columns[0])
            if not extra.index.is_unique or extra.index.hasnans or set(extra.index) != set(cells.index):
                raise ValueError('选填细胞信息的第一列应为细胞 ID，并与表达矩阵一致')
            for column in extra:
                cells[column] = extra.loc[cells.index, column]
        sparse.save_npz(folder / 'counts.npz', counts)
        pd.DataFrame({'gene': genes}).to_csv(folder / 'genes.tsv', sep='\t', index=False)
        cells.to_csv(folder / 'cells.tsv', sep='\t', index_label='cell_id')

    def convert_vizgen(self, folder):
        for filename in self.vizgen_files.values():
            if not (folder / filename).is_file():
                raise ValueError('请上传 cell_by_gene.csv 和 cell_metadata.csv')
        with (folder / 'cell_by_gene.csv').open(encoding='utf-8-sig', newline='') as source:
            header = next(csv.reader(source), [])
        if len(header) < 2 or len(set(header)) != len(header) or any(not value.strip() for value in header[1:]):
            raise ValueError('计数表需要细胞 ID 列及唯一、完整的基因列名')
        with (folder / 'cell_metadata.csv').open(encoding='utf-8-sig', newline='') as source:
            metadata_header = next(csv.reader(source), [])
        if not metadata_header:
            raise ValueError('细胞信息表为空')
        metadata = pd.read_csv(folder / 'cell_metadata.csv', dtype=str)
        metadata = metadata.set_index(metadata.columns[0])
        if metadata.index.hasnans or not metadata.index.is_unique or (metadata.index == '').any():
            raise ValueError('细胞信息表需要唯一且完整的细胞 ID')
        coords = ['center_x', 'center_y'] if {'center_x', 'center_y'} <= set(metadata) else ['x', 'y']
        if not set(coords) <= set(metadata):
            raise ValueError('细胞信息表需要 center_x、center_y 空间坐标')
        xy = metadata[coords].apply(pd.to_numeric, errors='coerce').to_numpy()
        if not np.isfinite(xy).all():
            raise ValueError('空间坐标应为有限数值')
        blocks, identifiers, seen = [], [], set()
        for frame in pd.read_csv(folder / 'cell_by_gene.csv', index_col=0, converters={0: str}, chunksize=10000):
            if frame.index.hasnans or not frame.index.is_unique or (frame.index == '').any() or seen.intersection(frame.index):
                raise ValueError('计数表需要唯一且完整的细胞 ID')
            seen.update(frame.index)
            identifiers.extend(frame.index)
            values = frame.apply(pd.to_numeric, errors='coerce').to_numpy(dtype=float)
            if not (np.isfinite(values).all() and (values >= 0).all() and (values == np.floor(values)).all()):
                raise ValueError('计数表应为完整的非负整数，请检查 CSV 下载是否完成')
            blocks.append(sparse.csr_matrix(values))
        if not blocks or seen != set(metadata.index):
            raise ValueError('两个 CSV 的细胞 ID 应一致')
        counts = sparse.vstack(blocks, format='csr')
        cells = metadata.loc[identifiers].copy()
        cells['x'] = pd.to_numeric(cells[coords[0]])
        cells['y'] = pd.to_numeric(cells[coords[1]])
        sparse.save_npz(folder / 'counts.npz', counts)
        pd.DataFrame({'gene': header[1:]}).to_csv(folder / 'genes.tsv', sep='\t', index=False)
        cells.to_csv(folder / 'cells.tsv', sep='\t', index_label='cell_id')

    def complete(self, key):
        with self.lock:
            folder = self.folder(key)
            item = json.loads((folder / 'dataset.json').read_text(encoding='utf8'))
            if item.get('format') == 'vizgen' and item['status'] != 'ready':
                self.convert_vizgen(folder)
            elif item.get('format') in self.single_cell_files and item['status'] != 'ready':
                self.convert_single_cell(folder, item)
            if any(not (folder / filename).is_file() for filename in self.filenames.values()):
                raise ValueError('请上传计数、基因和细胞信息三个文件')
            try:
                with zipfile.ZipFile(folder / 'counts.npz') as archive:
                    if sum(entry.file_size for entry in archive.infolist()) > self.max_file_size:
                        raise ValueError('计数矩阵解压后超过8 GB')
                counts = sparse.load_npz(folder / 'counts.npz').tocsr()
                genes = pd.read_csv(folder / 'genes.tsv', sep='\t', dtype=str)
                cells = pd.read_csv(folder / 'cells.tsv', sep='\t', dtype=str)
                cells = cells.set_index(cells.columns[0])
            except Exception as error:
                raise ValueError('文件无法读取，请检查 NPZ / TSV 格式') from error
            if 'gene' not in genes or genes['gene'].isna().any() or genes['gene'].duplicated().any():
                raise ValueError('genes.tsv 需要唯一且完整的 gene 列')
            if counts.shape != (len(cells), len(genes)) or not min(counts.shape):
                raise ValueError('矩阵行列数应分别对应细胞数和基因数')
            if cells.index.hasnans or cells.index.duplicated().any():
                raise ValueError('cells.tsv 第一列需要唯一且完整的细胞 ID')
            values = counts.data
            if not (np.isfinite(values).all() and (values >= 0).all() and (values == np.floor(values)).all()):
                raise ValueError('计数应为有限非负整数')
            required = ['x', 'y'] if item['modality'] == 'spatial' else []
            if any(col not in cells or cells[col].isna().any() for col in required):
                raise ValueError('cells.tsv 需要完整字段：' + ', '.join(required))
            if item['modality'] == 'spatial':
                coords = cells[required].apply(pd.to_numeric, errors='coerce').to_numpy()
                if not np.isfinite(coords).all():
                    raise ValueError('空间坐标 x、y 应为有限数值')
            item.update(status='ready', cells=counts.shape[0], genes=counts.shape[1])
            self.save(folder, item)
            return item

    def list(self):
        with self.lock:
            return [json.loads(path.read_text(encoding='utf8')) for path in sorted(self.root.glob('*/dataset.json'))]
