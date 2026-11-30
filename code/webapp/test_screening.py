import unittest
import numpy as np
from scipy import sparse
from screening import CellScreen


class ScreeningTests(unittest.TestCase):
    def setUp(self):
        genes = ['C1QA', 'C1QB', 'C1QC', 'APOE', 'CD68', 'CSF1R', 'TARGET', 'BACKGROUND']
        counts = np.ones((80, 8))
        counts[:, -1] = 1000
        labels = np.array(['Myeloids'] * 20 + ['T cells'] * 20)  # Per patient.
        labels = np.tile(labels, 2)
        patients = np.repeat(['P1', 'P2'], 40)
        for start in [0, 40]:
            counts[start:start + 6, :6] = 100
            counts[start:start + 6, 6] = 200
        self.engine = CellScreen(sparse.csr_matrix(counts), genes, labels, patients)

    def test_real_selection_and_non_circular_candidate_ranking(self):
        result = self.engine.screen('Myeloids', 'macrophage', min_positive=.1, min_delta=.1, consistent=True)
        self.assertEqual(result['selected'], 12)
        self.assertEqual(result['comparator'], 28)
        self.assertEqual(result['candidates'][0]['gene'], 'TARGET')
        self.assertFalse(set(result['excluded']) & {g['gene'] for g in result['candidates']})
        self.assertEqual(result['candidates'][0]['eligible'], 2)

    def test_patient_filter_and_consistency_requirement(self):
        result = self.engine.screen('Myeloids', 'macrophage', patient='P1')
        self.assertTrue(all(i < 40 for i in result['indices']))
        result = self.engine.screen('Myeloids', 'macrophage', patient='P1', consistent=True)
        self.assertEqual(result['candidate_count'], 0)

    def test_invalid_type_or_threshold(self):
        with self.assertRaises(ValueError):
            self.engine.screen('invented subtype')
        with self.assertRaises(ValueError):
            self.engine.screen('Myeloids', min_positive=float('nan'))


if __name__ == '__main__':
    unittest.main()
