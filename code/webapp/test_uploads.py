import gzip
import io
import tempfile
import unittest

import numpy as np
import pandas as pd
from scipy import sparse
from scipy.io import mmwrite

from uploads import UploadStore


class SingleCellUploads(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = UploadStore(self.temp.name)

    def upload(self, kind, files, **options):
        item = self.store.create(dict(name='test', modality='reference', format=kind, **options))
        for role, content in files.items():
            raw = content.encode() if isinstance(content, str) else content
            self.store.receive(item['id'], role, io.BytesIO(raw), len(raw))
        self.store.complete(item['id'])
        folder = self.store.folder(item['id'])
        cells = pd.read_csv(folder / 'cells.tsv', sep='\t', dtype=str)
        return sparse.load_npz(folder / 'counts.npz').toarray(), cells

    def test_csv_without_annotations(self):
        counts, cells = self.upload('csv', {'counts': 'cell,A,B\n001,3,0\n002,0,2\n'})
        np.testing.assert_array_equal(counts, [[3, 0], [0, 2]])
        self.assertEqual(cells['cell_id'].tolist(), ['001', '002'])

    def test_csv_gene_rows_and_optional_metadata(self):
        counts, cells = self.upload('csv', {
            'counts': 'gene,001,002\nA,3,0\nB,0,2\n',
            'metadata': 'cell_id,patient_id\n002,P2\n001,P1\n',
        }, orientation='genes_rows')
        np.testing.assert_array_equal(counts, [[3, 0], [0, 2]])
        self.assertEqual(cells['patient_id'].tolist(), ['P1', 'P2'])

    def test_tenx_gzip(self):
        matrix = io.BytesIO()
        mmwrite(matrix, sparse.coo_matrix([[3, 0], [0, 2]]))
        counts, cells = self.upload('tenx', {
            'counts': gzip.compress(matrix.getvalue()),
            'genes': gzip.compress(b'ID1\tA\tGene Expression\nID2\tB\tGene Expression\n'),
            'cells': gzip.compress(b'001\n002\n'),
        })
        np.testing.assert_array_equal(counts, [[3, 0], [0, 2]])
        self.assertEqual(cells['cell_id'].tolist(), ['001', '002'])

    def test_h5ad_counts_layer(self):
        import anndata
        data = anndata.AnnData(X=sparse.csr_matrix([[0.5, 0], [0, 0.7]]),
                              obs=pd.DataFrame(index=['001', '002']), var=pd.DataFrame(index=['A', 'B']))
        data.layers['counts'] = sparse.csr_matrix([[3, 0], [0, 2]])
        path = self.store.root / 'test.h5ad'
        data.write_h5ad(path)
        counts, cells = self.upload('h5ad', {'counts': path.read_bytes()})
        np.testing.assert_array_equal(counts, [[3, 0], [0, 2]])
        self.assertEqual(cells['cell_id'].tolist(), ['001', '002'])

    def test_invalid_counts_and_annotations(self):
        with self.assertRaises(ValueError):
            self.upload('csv', {'counts': 'cell,A\n001,0.5\n'})
        with self.assertRaises(ValueError):
            self.upload('csv', {'counts': 'cell,A\n001,1\n', 'metadata': 'cell_id,group\n002,test\n'})


if __name__ == '__main__':
    unittest.main()
