"""Prepare the local HTML/CSS/JS as a Streamlit custom component."""
from pathlib import Path
import shutil
import gzip

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'code/webapp/static'
DEST = ROOT / 'code/webapp/component'


def build():
    DEST.mkdir(parents=True, exist_ok=True)
    for filename in ['index.html', 'app.js', 'style.css', 'i18n.js', 'niche_explorer.js', 'research.js', 'neighborhood.js']:
        shutil.copy2(SOURCE / filename, DEST / filename)
    html = (DEST / 'index.html').read_text(encoding='utf8')
    html = html.replace('href="/style.css', 'href="style.css').replace('src="/app.js', 'src="app.js')
    for name in ['i18n.js', 'niche_explorer.js', 'research.js', 'neighborhood.js']:
        html = html.replace('src="/' + name, 'src="' + name)
    html = html.replace('<script src="app.js', '<script src="bridge.js?v=2"></script><script src="app.js')
    (DEST / 'index.html').write_text(html, encoding='utf8')
    shutil.copy2(ROOT / 'code/webapp/component_bridge.js', DEST / 'bridge.js')
    script = (DEST / 'app.js').read_text(encoding='utf8')
    old = "function download(url, filename) { const a = document.createElement('a'); a.href = url; if (filename) a.download = filename; a.click(); }"
    new = "async function download(url, filename) { const result=await fetch(url);if(!result.ok){toast('下载失败');return;}const objectUrl=URL.createObjectURL(await result.blob());const a=document.createElement('a');a.href=objectUrl;if(filename)a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000); }"
    if old not in script:
        raise ValueError('Local download handler changed; update the component adapter')
    script = script.replace(old, new)
    start = script.index('function sendUpload(')
    end = script.index('function configureUpload()', start)
    script = script[:start] + """async function sendUpload(key,role,file,completed,total){
  for(let offset=0;offset<file.size;offset+=524288){
    const bytes=new Uint8Array(await file.slice(offset,offset+524288).arrayBuffer());
    let binary='';for(let start=0;start<bytes.length;start+=16384)binary+=String.fromCharCode(...bytes.subarray(start,start+16384));
    await uploadRequest(`/api/uploads/${key}/${role}`,{chunk:btoa(binary),offset,total:file.size});
    $('uploadProgress').value=100*(completed+offset+bytes.length)/total;
  }
}
""" + script[end:]
    (DEST / 'app.js').write_text(script, encoding='utf8')
    analysis = ROOT / 'runs/web_demo/analysis.json'
    if analysis.exists():
        analysis.with_suffix('.json.gz').write_bytes(gzip.compress(analysis.read_bytes(), mtime=0))
    print('Prepared local HTML interface for Streamlit')


if __name__ == '__main__':
    build()
