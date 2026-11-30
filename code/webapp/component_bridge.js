/* Streamlit Components v1 protocol; API credentials stay in Python. */
(() => {
  let initialized=false, current=null, serial=0;
  let resolveBoot,rejectBoot;
  const bootReady=new Promise((resolve,reject)=>{resolveBoot=resolve;rejectBoot=reject;}),queue=[],pending=new Map();
  const session=crypto.randomUUID();
  const post=(type,extra={})=>window.parent.postMessage({isStreamlitMessage:true,type,...extra},'*');
  let heightQueued=false,lastHeight=0;
  function scheduleHeight(){
    if(heightQueued)return;
    heightQueued=true;
    window.requestAnimationFrame(()=>{
      heightQueued=false;
      // Measure normal-flow content, not the iframe viewport: this also allows shrinking.
      const height=Math.max(680,Math.ceil(document.body.getBoundingClientRect().height)+2);
      if(height!==lastHeight){lastHeight=height;post('streamlit:setFrameHeight',{height});}
    });
  }
  function observeHeight(){
    const observer=new ResizeObserver(scheduleHeight);
    observer.observe(document.body);
    const main=document.querySelector('main');if(main)observer.observe(main);
    window.addEventListener('resize',scheduleHeight);
    if(document.fonts)document.fonts.ready.then(scheduleHeight);
    scheduleHeight();
  }
  const response=reply=>new Response(typeof reply.data==='string'&&reply.content_type?reply.data:JSON.stringify(reply.data),{status:reply.status||200,headers:{'Content-Type':reply.content_type||'application/json; charset=utf-8'}});
  function pump(){if(current||!queue.length)return;current=queue.shift();post('streamlit:setComponentValue',{dataType:'json',value:current.request});}
  const cache=new Map(),inflight=new Map();
  function enqueue(url,options={}){
    return new Promise((resolve,reject)=>{const id=`${session}:${++serial}`;const item={request:{id,url,method:options.method||'GET',body:options.body||''},resolve,reject};pending.set(id,item);queue.push(item);pump();});
  }
  async function decodeBootstrap(bundle){
    if(!bundle.analysis_gzip_base64)return bundle;
    const bytes=Uint8Array.from(atob(bundle.analysis_gzip_base64),c=>c.charCodeAt(0));
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const analysis=await new Response(stream).json();
    return {...bundle.routes,'/api/analysis':analysis};
  }
  const nativeFetch=window.fetch.bind(window);
  window.fetch=async(url,options={})=>{
    if(typeof url!=='string'||!url.startsWith('/api/'))return nativeFetch(url,options);
    const boot=await bootReady;
    if((!options.method||options.method==='GET')&&Object.hasOwn(boot,url))return response({data:boot[url]});
    const cacheable=(!options.method||options.method==='GET')&&!['/api/uploads','/api/status','/api/agent/status'].includes(url.split('?')[0]);
    if(cacheable&&cache.has(url))return response(cache.get(url));
    if(!cacheable)return enqueue(url,options);
    if(!inflight.has(url))inflight.set(url,enqueue(url,options).then(async reply=>{
      const content_type=reply.headers.get('Content-Type')||'application/json';
      const saved={data:content_type.includes('application/json')?await reply.json():await reply.text(),status:reply.status,content_type};
      if(reply.ok&&!saved.data?.error){if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(url,saved);}
      return saved;
    }).finally(()=>inflight.delete(url)));
    return response(await inflight.get(url));
  };
  window.addEventListener('message',event=>{
    if(event.source!==window.parent||event.data?.type!=='streamlit:render')return;
    const args=event.data.args||{};
    if(!initialized){initialized=true;if(args.bootstrap)resolveBoot(args.bootstrap);else enqueue('/api/bootstrap').then(reply=>{if(!reply.ok)throw new Error('初始化数据读取失败');return reply.json();}).then(decodeBootstrap).then(resolveBoot,rejectBoot);const rebuild=document.getElementById('rebuild');if(rebuild){rebuild.disabled=true;rebuild.textContent='基线已完成';}const badge=document.querySelector('.local-badge');if(badge)badge.textContent='在线运行';observeHeight();}
    const reply=args.reply;
    if(reply&&pending.has(reply.id)){const item=pending.get(reply.id);pending.delete(reply.id);current=null;item.resolve(response(reply));pump();}
  });
  post('streamlit:componentReady',{apiVersion:1});
})();
