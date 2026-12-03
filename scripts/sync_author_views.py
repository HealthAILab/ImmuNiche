"""Export completed local author-model views into the Streamlit demonstration."""
import gzip
import json
from pathlib import Path
import shutil
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def export(base='http://127.0.0.1:8765'):
    local = ROOT.parent / 'webapp'
    ui = ROOT / 'code/reference_ui'
    data = ROOT / 'data/author_views'
    data.mkdir(parents=True, exist_ok=True)
    (ui / 'figures').mkdir(exist_ok=True)

    def get(route, **params):
        return json.load(urlopen(base + '/api/official/' + route + '?' + urlencode(params), timeout=90))

    dataset = 'crc2_official'
    views, plots = {}, {}
    for mode in ('spatial', 'recover'):
        result = get('result', dataset=dataset, mode=mode)
        metadata = get('staining', dataset=dataset, mode=mode)
        if not result['ready'] or not metadata['ready']:
            raise ValueError('Complete both models and figures before publishing')
        views[mode] = result
        for image, field in [('architecture.png', 'architecture_url'), ('abundance.png', 'abundance_url'), ('architecture.pdf', 'pdf_url')]:
            url = base + '/api/official/staining?' + urlencode(dict(dataset=dataset, mode=mode, key=metadata['key'], image=image))
            filename = f'{mode}_{image}'
            (ui / 'figures' / filename).write_bytes(urlopen(url, timeout=90).read())
            metadata[field] = 'figures/' + filename
        metadata['precomputed'] = True
        metadata['views'] = {}
        for width in (200, 500, 1000):
            key = f'cell_{metadata["center"]}_width_{width}'
            filename = f'{mode}_architecture_{width}.png'
            url = base + '/api/official/staining?' + urlencode(dict(dataset=dataset, mode=mode, key=key, image='architecture.png'))
            (ui / 'figures' / filename).write_bytes(urlopen(url, timeout=90).read())
            output = ROOT.parents[1] / 'runs/web_demo' / ('author_staining_regions' if mode=='spatial' else 'author_staining') / dataset / key
            method = json.loads((output / 'abundance_method.json').read_text(encoding='utf8'))
            panels = {}
            relative_panels = {}
            for se in method['se_names']:
                for prefix, target in [('', panels), ('relative_', relative_panels)]:
                    image = f'abundance_{prefix}{se}.png'
                    filename = f'{mode}_{width}_{image}'
                    url = base + '/api/official/staining?' + urlencode(dict(dataset=dataset, mode=mode, key=key, image=image))
                    (ui / 'figures' / filename).write_bytes(urlopen(url, timeout=90).read())
                    target[se] = 'figures/' + filename
            metadata['views'][str(width)] = dict(width=width, key=key, architecture_url=f'figures/{mode}_architecture_{width}.png',
                                                 abundance_method=method, panel_urls=panels, relative_panel_urls=relative_panels)
        metadata.update(metadata['views'][str(int(metadata['width']))])
        plots[mode] = metadata

    # Shared cell coordinates and identifiers are already in the published input bundle.
    shared = ['id', 'name', 'radius', 'scope', 'cells', 'coords', 'cell_ids', 'cell_types', 'type_source', 'genes']
    for key in shared:
        if views['spatial'][key] != views['recover'][key]:
            raise ValueError('Model views are not aligned: ' + key)
    for view in views.values():
        for key in shared:
            view.pop(key)
    with gzip.open(data / 'views.json.gz', 'wt', encoding='utf8') as stream:
        json.dump(dict(views=views, plots=plots), stream, ensure_ascii=False, separators=(',', ':'))

    for name in ('index.html', 'official.js', 'official.css', 'simple.css', 'style.css', 'spatial_canvas.js', 'agent_markdown.js'):
        shutil.copy2(local / 'static' / name, ui / name)
    html = (ui / 'index.html').read_text(encoding='utf8')
    html = html.replace('href="/', 'href="').replace('src="/', 'src="')
    html = html.replace('<script src="spatial_canvas', '<script src="bridge.js?v=59"></script><script src="spatial_canvas')
    start, end = html.index('<details'), html.index('</details>') + len('</details>')
    # Inputs and model fitting stay on the local execution page; the public app reads saved results.
    upload = html[start:end]
    html = html[:start] + html[end:]
    html = html.replace('</main>', '<div hidden>' + upload + '</div></main>')
    html = html.replace('上传数据 → 空间邻域建模 → 空间区域与计算染色 → 智能体解读', '空间区域与参考SE → 计算染色 → 智能体解读')
    html = html.replace('Upload data → Spatial neighborhood modeling → Spatial regions and staining → Agent interpretation', 'Spatial regions and reference SEs → Computational staining → Agent interpretation')
    (ui / 'index.html').write_text(html, encoding='utf8')
    script = (ui / 'official.js').read_text(encoding='utf8')
    script = script.replace("$('authorAnnotation').textContent=info.annotation;", "$('renderAuthorStain').hidden=Boolean(info.precomputed);$('authorAnnotation').textContent=info.annotation;")
    script = script.replace("t('当前绘图中心','Plotted center')", "t('示例选区中心','Example ROI center')")
    script = script.replace("t('恢复参考SE1–SE9','Recover reference SE1–SE9')", "t('读取参考SE1–SE9','Load reference SE1–SE9')")
    script = script.replace("t('计算空间生态位','Compute spatial regions')", "t('读取空间区域','Load spatial regions')")
    (ui / 'official.js').write_text(script, encoding='utf8')
    assistant = (local / 'official_assistant.py').read_text(encoding='utf8').replace('from deepseek_agent import', 'from reference_transport import')
    start = assistant.index("            if not hasattr(self.service,'regions')")
    end = assistant.index("        if name=='get_center_neighbors':", start)
    assistant = assistant[:start] + "            return self.service.reference_composition(args.get('region'))\n" + assistant[end:]
    (ROOT / 'code/webapp/reference_assistant.py').write_text(assistant, encoding='utf8')
    print('Exported both model views and six author figure files')


if __name__ == '__main__':
    export()
