import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';

test('component bootstraps locally and serializes API queries',async()=>{
  const sent=[];let listener,resizeObserver,viewportResize,bodyHeight=900;
  const parent={postMessage:value=>sent.push(value)};
  const window={parent,fetch:()=>{throw new Error('Unexpected network access')},addEventListener:(type,fn)=>{if(type==='message')listener=fn;else if(type==='resize')viewportResize=fn;},requestAnimationFrame:fn=>fn()};
  const context=vm.createContext({window,crypto:{randomUUID:()=> 'test'},Response,ResizeObserver:class{constructor(fn){resizeObserver=fn;}observe(){}},document:{body:{getBoundingClientRect:()=>({height:bodyHeight})},getElementById:()=>null,querySelector:()=>null}});
  vm.runInContext(readFileSync('code/webapp/component_bridge.js','utf8'),context);
  assert.equal(sent[0].type,'streamlit:componentReady');
  listener({source:parent,data:{type:'streamlit:render',args:{bootstrap:{'/api/analysis':{cells:2709}}}}});
  const heights=()=>sent.filter(x=>x.type==='streamlit:setFrameHeight').map(x=>x.height);
  assert.deepEqual(heights(),[902]);
  bodyHeight=1800;resizeObserver();assert.equal(heights().at(-1),1802);
  bodyHeight=720;viewportResize();assert.equal(heights().at(-1),722);
  const count=heights().length;resizeObserver();assert.equal(heights().length,count);
  assert.deepEqual(await (await window.fetch('/api/analysis')).json(),{cells:2709});
  const first=window.fetch('/api/genes?dataset=test');
  const second=window.fetch('/api/export?dataset=test');
  await Promise.resolve();
  let request=sent.find(x=>x.type==='streamlit:setComponentValue').value;
  listener({source:parent,data:{type:'streamlit:render',args:{reply:{id:request.id,data:['MPST']}}}});
  assert.deepEqual(await (await first).json(),['MPST']);
  request=sent.filter(x=>x.type==='streamlit:setComponentValue').at(-1).value;
  listener({source:parent,data:{type:'streamlit:render',args:{reply:{id:request.id,data:'cell_id\nx',content_type:'text/tab-separated-values'}}}});
  assert.equal(await (await second).text(),'cell_id\nx');
});


test('compressed bootstrap runs once and repeated queries share a cached result',async()=>{
  const sent=[];let listener;
  const parent={postMessage:value=>sent.push(value)};
  const window={parent,fetch:()=>{throw new Error('Unexpected network access')},addEventListener:(type,fn)=>{if(type==='message')listener=fn;},requestAnimationFrame:fn=>fn()};
  const context=vm.createContext({window,crypto:{randomUUID:()=> 'compressed'},Response,Blob,DecompressionStream,Uint8Array,atob,
    ResizeObserver:class{observe(){}},document:{body:{getBoundingClientRect:()=>({height:900})},getElementById:()=>null,querySelector:()=>null}});
  vm.runInContext(readFileSync('code/webapp/component_bridge.js','utf8'),context);
  const render=args=>listener({source:parent,data:{type:'streamlit:render',args}});
  render({});
  const requests=()=>sent.filter(x=>x.type==='streamlit:setComponentValue');
  assert.equal(requests().length,1);
  assert.equal(requests()[0].value.url,'/api/bootstrap');
  const initial=window.fetch('/api/analysis');
  render({reply:{id:requests()[0].value.id,data:{analysis_gzip_base64:gzipSync(JSON.stringify({cells:7998})).toString('base64'),routes:{'/api/cell-types':[{key:'Macrophages'}]}}}});
  assert.deepEqual(await (await initial).json(),{cells:7998});
  assert.deepEqual(await (await window.fetch('/api/cell-types')).json(),[{key:'Macrophages'}]);
  assert.equal(requests().length,1);
  const first=window.fetch('/api/genes?dataset=test&q=CD68');
  const duplicate=window.fetch('/api/genes?dataset=test&q=CD68');
  await new Promise(setImmediate);
  assert.equal(requests().length,2);
  render({reply:{id:requests().at(-1).value.id,data:['CD68']}});
  assert.deepEqual(await (await first).json(),['CD68']);
  assert.deepEqual(await (await duplicate).json(),['CD68']);
  assert.deepEqual(await (await window.fetch('/api/genes?dataset=test&q=CD68')).json(),['CD68']);
  render({});
  assert.equal(requests().length,2);
  const uploads=window.fetch('/api/uploads');await new Promise(setImmediate);
  render({reply:{id:requests().at(-1).value.id,data:[]}});await uploads;
  const refreshed=window.fetch('/api/uploads');await new Promise(setImmediate);
  assert.equal(requests().length,4);
  render({reply:{id:requests().at(-1).value.id,data:[{id:'new'}]}});
  assert.deepEqual(await (await refreshed).json(),[{id:'new'}]);
});
