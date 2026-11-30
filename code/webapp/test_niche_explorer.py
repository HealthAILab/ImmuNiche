import unittest
import numpy as np
from scipy import sparse

from analysis import normalize
from niche_explorer import NicheExplorer, region_shapes, skeleton_linearity
from spatial_model import spatial_graph
from shapely.geometry import box


class NicheExplorerTests(unittest.TestCase):
    def test_component_purity_includes_other_cells_inside_boundary(self):
        points = np.array([[x, y] for x in range(5) for y in range(3)] + [[2.3, 1.3]], dtype=float)
        graph, _ = spatial_graph(points)
        labels = np.array([0]*15+[1])
        regions = region_shapes(points, graph, labels, 0)
        self.assertEqual(len(regions), 1)
        self.assertAlmostEqual(regions[0]['purity'], 15/16)
        self.assertEqual(len(regions[0]['indices']), 15)
        self.assertTrue(0 <= regions[0]['linearity'] <= 1)

    def test_straight_region_has_main_skeleton_path(self):
        self.assertGreater(skeleton_linearity(box(0, 0, 10, 1)), .9)

    def test_target_markers_compare_same_cell_type_across_niches(self):
        engine = NicheExplorer.__new__(NicheExplorer)
        xy = np.random.default_rng(1).normal(size=(40, 2))
        labels = [0]*20+[1]*20
        types = ['Macrophages']*10+['Epithelial cells']*10+['Macrophages']*10+['Epithelial cells']*10
        raw = np.ones((40, 2)); raw[:, 1] = 1000; raw[:10, 0] = 200
        dataset = dict(id='sample', name='sample', cells=40, labels=types, fine_labels=types,
                       cellcharter_models={'3_2': dict(labels=labels, support=[.9]*40)})
        engine.spatial = {'sample': dataset}; engine.graphs = {'sample': spatial_graph(xy)[0]}
        engine.expression = {'sample': normalize(sparse.csr_matrix(raw))}; engine.genes = {'sample': np.array(['TARGET', 'BACKGROUND'])}
        result = engine.summarize('sample', 3, 2)
        target = result['rows'][0]['target_markers']['Macrophages']
        self.assertEqual(target[0]['gene'], 'TARGET')
        self.assertEqual(result['rows'][0]['composition']['Macrophages'], 10)
        self.assertTrue(np.all(np.asarray(result['qvalues']) >= np.asarray(result['pvalues'])))

    def test_condition_comparison_requires_sample_metadata(self):
        engine = NicheExplorer.__new__(NicheExplorer)
        engine.spatial = {'sample': dict(id='sample')}
        with self.assertRaises(ValueError):
            engine.compare_conditions(3, 4)

    def test_condition_permutations_use_biological_samples_not_sections(self):
        engine = NicheExplorer.__new__(NicheExplorer)
        engine.spatial = {str(i): dict(id=str(i), condition='A' if i < 2 else 'B', biological_sample_id=str(i)) for i in range(4)}
        engine.spatial['extra_section'] = dict(id='extra_section', condition='A', biological_sample_id='0')
        engine.summarize = lambda dataset_id, *args: {'adjacency': [[0, .5 if dataset_id in ['2','3'] else 0], [0,0]]}
        result = engine.compare_conditions(3, 2)
        self.assertEqual(result['samples'], {'A': 2, 'B': 2})
        self.assertEqual(result['difference'][0][1], .5)
        self.assertTrue(np.all(np.asarray(result['qvalues']) >= np.asarray(result['pvalues'])))


if __name__ == '__main__':
    unittest.main()
