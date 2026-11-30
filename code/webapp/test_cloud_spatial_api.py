"""Exercise the Streamlit bridge against the published demonstration inputs."""
import base64
import json
from pathlib import Path
import tempfile
import unittest
from urllib.parse import urlencode
import numpy as np
from component_api import bootstrap, route_request, RequestError
from server import matrix_for
from uploads import UploadStore


class CloudSpatialTests(unittest.TestCase):
    def query(self, path, **params):
        return route_request({'url': path + '?' + urlencode(params)}, matrix_for, None)['data']

    def test_taxonomy_and_screening(self):
        taxonomy = self.query('/api/cell-types')
        self.assertEqual(next(row['count'] for row in taxonomy if row['key'] == 'Macrophages'), 549)
        result = self.query('/api/screen', type='Macrophages', program='all')
        self.assertEqual(result['selected'], 549)

    def test_cell_id_and_exact_shells(self):
        dataset = 'HumanColonCancerPatient2_demo'
        item = next(d for d in bootstrap(False)['/api/analysis']['datasets'] if d['id'] == dataset)
        center = item['cell_ids'].index('50571')
        result = self.query('/api/spatial-neighborhood', dataset=dataset, cell=center, depth=3)
        self.assertEqual(str(result['cell_id']), '50571')
        self.assertEqual([shell['count'] for shell in result['shells']], [1,7,12,13])
        indices = [i for shell in result['shells'] for i in shell['indices']]
        self.assertEqual(len(indices), len(set(indices)))
        self.assertEqual(result['feature_dimensions'], 40)

    def test_niche_and_gene_evidence(self):
        params = dict(dataset='HumanColonCancerPatient2_demo', method='multiscale', depth=3, clusters=6)
        result = self.query('/api/niches', **params)
        row = next(row for row in result['rows'] if row['niche'] == 5)
        self.assertEqual(row['composition']['Macrophages'], 194)
        proof = self.query('/api/research-candidates', **params, niche=5, target='Macrophages')
        self.assertEqual(proof['selected'], 194)
        exported = self.query('/api/export', **{k:v for k,v in params.items() if k != 'depth'}, layers=3)
        self.assertEqual(len(exported.splitlines()), 3999)
        self.assertIn('multiscale', exported.splitlines()[1])

    def test_session_upload_and_chunk_order(self):
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            store, other = UploadStore(Path(first)), UploadStore(Path(second))
            def post(url, body):
                return route_request({'url':url, 'method':'POST', 'body':json.dumps(body)}, matrix_for, None, store)['data']
            item = post('/api/uploads', {'name':'Example', 'modality':'reference', 'format':'csv', 'orientation':'cells_rows'})
            content = b'cell_id,G1,G2\n001,1,2\n002,3,4\n'
            url = '/api/uploads/' + item['id'] + '/counts'
            split = 12
            post(url, {'offset':0, 'total':len(content), 'chunk':base64.b64encode(content[:split]).decode()})
            with self.assertRaises(RequestError):
                post(url, {'offset':0, 'total':len(content), 'chunk':base64.b64encode(content[:split]).decode()})
            post(url, {'offset':split, 'total':len(content), 'chunk':base64.b64encode(content[split:]).decode()})
            result = post('/api/uploads/' + item['id'] + '/complete', {})
            self.assertEqual(result['cells'], 2)
            self.assertEqual(other.list(), [])


if __name__ == '__main__':
    unittest.main()
