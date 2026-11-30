import unittest
import numpy as np
from scipy import sparse
from spatial_model import aggregate_shells, spatial_graph, neighborhood_shells


class SpatialModelTests(unittest.TestCase):
    def test_exact_shells_exclude_center_and_repeated_paths(self):
        graph = sparse.csr_matrix((np.ones(8), ([0, 1, 0, 2, 1, 3, 2, 3], [1, 0, 2, 0, 3, 1, 3, 2])), shape=(5, 5))
        features = np.array([[1], [2], [4], [8], [16]])
        result = aggregate_shells(features, graph, 3)
        np.testing.assert_array_equal(result[3][0], [1, 3, 8, 0])
        np.testing.assert_array_equal(result[3][3], [8, 3, 1, 0])
        np.testing.assert_array_equal(result[3][4], [16, 0, 0, 0])
        np.testing.assert_array_equal(result[2], result[3][:, :3])
        shells = neighborhood_shells(graph, 0, 3)
        self.assertEqual(shells, [[0], [1, 2], [3], []])
        self.assertEqual(len(set(sum(shells, []))), sum(map(len, shells)))
        for layer, cells in enumerate(shells):
            expected = features[cells].mean(axis=0) if cells else [0]
            np.testing.assert_allclose(result[3][0, layer:layer+1], expected)

    def test_graph_is_symmetric_pruned_and_has_no_self_links(self):
        xy = np.array([[0, 0], [1, 0], [0, 1], [1, 1], [100, 100]])
        graph, info = spatial_graph(xy)
        self.assertEqual((graph != graph.T).nnz, 0)
        self.assertFalse(graph.diagonal().any())
        rows, cols = graph.nonzero()
        self.assertTrue((np.linalg.norm(xy[rows] - xy[cols], axis=1) <= info['cutoff']).all())

    def test_duplicate_or_collinear_coordinates_are_rejected(self):
        for xy in [[[0, 0], [0, 0], [1, 1]], [[0, 0], [1, 1], [2, 2]]]:
            with self.assertRaises(ValueError):
                spatial_graph(xy)


if __name__ == '__main__':
    unittest.main()
