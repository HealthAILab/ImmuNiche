import json
import base64
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'code/webapp'))
from reference_service import ReferenceService
from reference_assistant import OfficialAssistant


class AuthorViewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.service = ReferenceService()

    def request(self, route, mode):
        return self.service.route(dict(url=f'/api/official/{route}?dataset=crc2_official&mode={mode}'), lambda: None)

    def test_model_views_remain_distinct_and_aligned(self):
        regions = self.request('result', 'spatial')
        reference = self.request('result', 'recover')
        self.assertEqual(regions['cell_ids'], reference['cell_ids'])
        self.assertEqual(regions['assigned_cells'], 61916)
        self.assertEqual(reference['assigned_cells'], 36087)
        self.assertTrue(all(label.startswith('NewSE') for label in regions['niches']))
        self.assertEqual(reference['niches'], [f'SE{i}' for i in range(1, 10)])
        self.assertIsNone(regions['scores'])

    def test_figures_and_three_zoom_levels(self):
        for mode in ('spatial', 'recover'):
            plot = self.request('staining', mode)
            self.assertEqual(plot['revision'], 8)
            self.assertEqual(plot['abundance_method']['min_cells'], 5)
            self.assertEqual(plot['abundance_method']['smoothing_neighbors'], 7)
            self.assertEqual(plot['abundance_method']['denominator'], 'SE-assigned cells only')
            for width in (200, 500, 1000):
                request = dict(method='POST', url='/api/official/staining', body=json.dumps(dict(dataset='crc2_official', mode=mode, width=width)))
                selected = self.service.route(request, lambda: None)
                self.assertEqual(selected['width'], width)
                image = selected['architecture_url']
                self.assertTrue(image.startswith('data:image/png;base64,'))
                self.assertTrue(base64.b64decode(image.split(',', 1)[1]).startswith(b'\x89PNG'))
                self.assertEqual(len(selected['panel_urls']), 9)
                self.assertEqual(len(selected['relative_panel_urls']), 9)
                for panel in selected['relative_panel_urls'].values():
                    self.assertTrue(base64.b64decode(panel.split(',', 1)[1]).startswith(b'\x89PNG'))

    def test_agent_queries_real_region_reference_composition(self):
        assistant = OfficialAssistant(self.service, None)
        rows = assistant.tool('get_region_reference', {'region': 'NewSE1'}, dict(dataset='crc2_official', mode='spatial', radius=50))['regions']
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(sum(rows[0]['fractions'].values()), 1)
        self.assertGreater(len(rows[0]['fractions']), 1)

    def test_streamlit_entry_starts(self):
        from streamlit.testing.v1 import AppTest
        app = AppTest.from_file(str(ROOT / 'streamlit_app.py')).run(timeout=30)
        self.assertEqual(len(app.exception), 0)
        self.assertEqual(len(app.get('component_instance')), 1)


if __name__ == '__main__':
    unittest.main()
