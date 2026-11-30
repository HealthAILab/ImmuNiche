import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync('code/webapp/static/app.js','utf8');
const renderer=source.slice(source.indexOf('function renderAgentMarkdown'),source.indexOf('function agentBubble'));
const context=vm.createContext({esc:value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))});
vm.runInContext(renderer,context);
const render=context.renderAgentMarkdown;
test('agent replies render headings, bold and lists',()=>{
  assert.equal(render('## 生态位 6 的定位'),'<h2>生态位 6 的定位</h2>');
  assert.equal(render('**巨噬细胞**\n\n- 第一项\n- 第二项'),'<p><strong>巨噬细胞</strong></p><ul><li>第一项</li><li>第二项</li></ul>');
  assert.equal(render('1. A\n2. B'),'<ol start="1"><li>A</li><li>B</li></ol>');
});
test('model text cannot inject HTML and code remains literal',()=>{
  assert(!render('## <img src=x onerror=alert(1)>').includes('<img'));
  assert.equal(render('`**literal**`'),'<p><code>**literal**</code></p>');
  assert(render('```js\n<script>x</script>\n```').includes('&lt;script&gt;'));
});
