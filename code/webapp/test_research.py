from types import SimpleNamespace
import unittest
from unittest.mock import patch
import numpy as np
import pandas as pd
from scipy import sparse
from analysis import normalize
from research import gene_evidence


class ResearchEvidenceTests(unittest.TestCase):
    def setUp(self):
        types = ['Macrophages']*10+['Epithelial cells']*10+['Macrophages']*10+['Epithelial cells']*10
        self.types = np.asarray(types)
        self.labels = [0]*20+[1]*20
        first = np.ones((40, 3)); first[:, 2] = 1000; first[:10, :2] = 200
        second = np.ones((40, 3)); second[:, 2] = 1000; second[20:30, :2] = 200
        spatial = {key: dict(id=key, labels=types, cellcharter_models={'3_2': dict(labels=self.labels)}) for key in ['A','B']}
        self.engine = SimpleNamespace(spatial=spatial, expression={'A': normalize(sparse.csr_matrix(first)), 'B': normalize(sparse.csr_matrix(second))},
                                      genes={key: np.array(['TARGET','LEADING','BACKGROUND']) for key in spatial})
        ref = np.ones((40, 3)); ref[:, 2] = 1000; ref[self.types == 'Macrophages', 0] = 200
        self.reference = dict(expression=normalize(sparse.csr_matrix(ref))[:, :1], genes=pd.Index(['TARGET']), labels=self.types,
                              patients=np.repeat(['P1','P2'],20), source='reference')

    def test_independent_evidence_axes_and_missing_reference(self):
        with patch('research.single_cell_reference', return_value=self.reference):
            result = gene_evidence(self.engine, 'A', 3, 2, 0, 'Macrophages')
        genes = {g['gene']:g for g in result['genes']}
        self.assertGreater(genes['TARGET']['delta'], 0)
        self.assertGreater(genes['TARGET']['specificity'], 0)
        self.assertEqual((genes['TARGET']['spatial_agreements'], genes['TARGET']['spatial_eligible']), (1,2))
        self.assertEqual((genes['TARGET']['reference_agreements'], genes['TARGET']['reference_eligible']), (2,2))
        self.assertIsNone(genes['LEADING']['reference_positive'])

    def test_sections_with_same_biological_id_count_once(self):
        for sample in self.engine.spatial.values():
            sample['biological_sample_id'] = 'same_patient'
        with patch('research.single_cell_reference', return_value=None):
            result = gene_evidence(self.engine, 'A', 3, 2, 0, 'Macrophages')
        self.assertEqual(result['spatial_unit'], '独立生物样本')
        self.assertTrue(all(g['spatial_eligible']==1 for g in result['genes']))

    def test_unsupported_target_rejected(self):
        with self.assertRaises(ValueError):
            gene_evidence(self.engine, 'A', 3, 2, 0, 'all')


if __name__ == '__main__':
    unittest.main()
