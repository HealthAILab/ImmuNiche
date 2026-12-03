function renderAgentMarkdown(text){
  const inline=value=>{
    const codes=[];
    let escaped=esc(value).replace(/`([^`]+)`/g,(_,code)=>`\u0000${codes.push(`<code>${code}</code>`)-1}\u0000`);
    escaped=escaped.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
    return escaped.replace(/\u0000(\d+)\u0000/g,(_,index)=>codes[Number(index)]);
  };
  const html=[];let paragraph=[],list=null,code=null;
  const flush=()=>{if(paragraph.length){html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);paragraph=[];}};
  const closeList=()=>{if(list){html.push(`</${list}>`);list=null;}};
  for(const line of String(text).replace(/\r\n?/g,'\n').split('\n')){
    if(/^\s*```/.test(line)){
      flush();closeList();
      if(code===null)code=[];else{html.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);code=null;}
      continue;
    }
    if(code!==null){code.push(line);continue;}
    if(!line.trim()){flush();closeList();continue;}
    const heading=line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*$/);
    if(heading){flush();closeList();const level=heading[1].length;html.push(`<h${level}>${inline(heading[2])}</h${level}>`);continue;}
    const item=line.match(/^\s*(?:([-+*])\s+|(\d+)[.)]\s+)(.+)$/);
    if(item){flush();const kind=item[1]?'ul':'ol';if(list!==kind){closeList();list=kind;html.push(kind==='ol'?`<ol start="${Number(item[2])}">`:'<ul>');}html.push(`<li>${inline(item[3])}</li>`);continue;}
    closeList();
    if(/^\s*>\s?/.test(line)){flush();html.push(`<blockquote>${inline(line.replace(/^\s*>\s?/,''))}</blockquote>`);continue;}
    paragraph.push(line);
  }
  flush();closeList();if(code!==null)html.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
  return html.join('');
}
