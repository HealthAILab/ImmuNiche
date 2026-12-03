'use strict';
function clusterHull(points){
  const sorted=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);if(sorted.length<3)return sorted;
  const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const half=rows=>{const hull=[];for(const p of rows){while(hull.length>1&&cross(hull.at(-2),hull.at(-1),p)<=0)hull.pop();hull.push(p);}hull.pop();return hull;};
  return [...half(sorted),...half([...sorted].reverse())];
}
function drawClusterFrames(ctx,groups,positions,box){
  const labels=[];ctx.save();ctx.lineJoin='round';ctx.font='600 12px "Microsoft YaHei",sans-serif';
  for(const group of groups||[]){
    const points=group.indices.map(i=>positions[i]).filter(Boolean);if(!points.length)continue;
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
    if(right<box.left||left>box.right||bottom<box.top||top>box.bottom)continue;
    const hull=clusterHull(points),cx=(left+right)/2,cy=(top+bottom)/2;
    ctx.beginPath();
    if(hull.length<3)ctx.arc(cx,cy,Math.max(12,Math.hypot(right-left,bottom-top)/2+9),0,Math.PI*2);
    else hull.forEach(([x,y],i)=>{const length=Math.hypot(x-cx,y-cy)||1,px=x+9*(x-cx)/length,py=y+9*(y-cy)/length;i?ctx.lineTo(px,py):ctx.moveTo(px,py);});
    ctx.closePath();ctx.fillStyle=group.color;ctx.globalAlpha=.055;ctx.fill();ctx.strokeStyle=group.color;ctx.lineWidth=1.4;ctx.globalAlpha=.5;ctx.stroke();
    const width=ctx.measureText(group.name).width+18,height=23;
    let x=Math.max(box.left+4,Math.min(box.right-width-4,cx-width/2)),y=Math.max(box.top+4,Math.min(box.bottom-height-4,top-height-8));
    for(let attempt=0;attempt<20&&labels.some(label=>x<label.x+label.width+5&&x+width+5>label.x&&y<label.y+height+4&&y+height+4>label.y);attempt++){
      y+=height+5;if(y+height>box.bottom){y=box.top+4;x=Math.max(box.left+4,Math.min(box.right-width-4,x+width+8));}
    }
    labels.push({x,y,width,height,name:group.name,color:group.color});
  }
  ctx.restore();return labels;
}
function drawClusterLabels(ctx,labels){
  ctx.save();ctx.font='600 12px "Microsoft YaHei",sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';
  for(const label of labels){ctx.beginPath();ctx.roundRect(label.x,label.y,label.width,label.height,6);ctx.fillStyle='#ffffff';ctx.globalAlpha=.94;ctx.fill();ctx.globalAlpha=.65;ctx.strokeStyle=label.color;ctx.lineWidth=1;ctx.stroke();ctx.globalAlpha=1;ctx.fillStyle=label.color;ctx.fillText(label.name,label.x+9,label.y+label.height/2);}
  ctx.restore();
}

class Scatter {
  constructor(canvas, tooltip, select) {
    this.canvas = canvas; this.tooltip = tooltip; this.select = select; this.zoom = 1; this.pan = [0,0]; this.selected = -1; this.positions=[];
    canvas.tabIndex = 0;
    new ResizeObserver(() => this.draw()).observe(canvas.parentElement);
    canvas.addEventListener('wheel', event => { if(!this.points)return; event.preventDefault(); this.zoom=Math.max(1,Math.min(15,this.zoom*(event.deltaY<0?1.15:1/1.15))); this.draw(); }, {passive:false});
    canvas.addEventListener('pointerdown', event=>{this.down=[event.clientX,event.clientY];this.last=this.down;this.dragged=0;canvas.setPointerCapture(event.pointerId);});
    canvas.addEventListener('pointermove', event=>{
      const rect=canvas.getBoundingClientRect(), x=event.clientX-rect.left,y=event.clientY-rect.top;
      if(this.down){const dx=event.clientX-this.last[0],dy=event.clientY-this.last[1];this.pan[0]+=dx;this.pan[1]+=dy;this.last=[event.clientX,event.clientY];this.dragged+=Math.abs(dx)+Math.abs(dy);this.tooltip.hidden=true;this.draw();return;}
      const nearest=this.nearest(x,y); if(nearest<0){this.tooltip.hidden=true;return;}
      this.tooltip.textContent=this.tooltipText(nearest);this.tooltip.style.left=`${Math.min(x+12,Math.max(0,rect.width-240))}px`;this.tooltip.style.top=`${Math.max(0,y-40)}px`;this.tooltip.hidden=false;
    });
    canvas.addEventListener('pointerup', event=>{if(!this.down)return;const rect=canvas.getBoundingClientRect();if(this.dragged<5){const i=this.nearest(event.clientX-rect.left,event.clientY-rect.top);if(i>=0)this.choose(i);}this.down=null;});
    canvas.addEventListener('pointerleave',()=>this.tooltip.hidden=true);
    canvas.addEventListener('pointercancel',()=>this.down=null);
    canvas.addEventListener('keydown',event=>{if(!this.points)return;if(['ArrowRight','ArrowLeft'].includes(event.key)){event.preventDefault();this.choose((Math.max(0,this.selected)+(event.key==='ArrowRight'?1:this.points.length-1))%this.points.length);}if(event.key==='Home'){event.preventDefault();this.reset();}});
  }
  focusIndices(indices){
    if(!this.points||!indices.length)return;const xs=this.points.map(p=>p[0]),ys=this.points.map(p=>p[1]),xmin=Math.min(...xs),ymin=Math.min(...ys),dx=Math.max(...xs)-xmin||1,dy=Math.max(...ys)-ymin||1;
    const x=indices.map(i=>(this.points[i][0]-xmin)/dx),y=indices.map(i=>(this.points[i][1]-ymin)/dy),cx=(Math.min(...x)+Math.max(...x))/2,cy=(Math.min(...y)+Math.max(...y))/2;
    this.zoom=Math.max(1,Math.min(15,.75/Math.max(Math.max(...x)-Math.min(...x),Math.max(...y)-Math.min(...y),.02)));
    this.pan=[-(cx-.5)*(this.canvas.clientWidth-72)*this.zoom,-(cy-.5)*(this.canvas.clientHeight-57)*this.zoom];this.draw();
  }
  choose(i){this.selected=i;this.select(i);this.draw();}
  clear(message){this.points=null;this.positions=[];this.selected=-1;this.tooltip.hidden=true;const ctx=this.canvas.getContext('2d'),dpr=window.devicePixelRatio||1;this.canvas.width=Math.max(1,this.canvas.clientWidth)*dpr;this.canvas.height=Math.max(1,this.canvas.clientHeight)*dpr;ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,this.canvas.width,this.canvas.height);ctx.scale(dpr,dpr);ctx.fillStyle='#6c828f';ctx.font='15px "Microsoft YaHei",sans-serif';ctx.textAlign='center';ctx.fillText(message,this.canvas.clientWidth/2,this.canvas.clientHeight/2);}
  reset(){this.zoom=1;this.pan=[0,0];this.draw();}
  set(points, colors, options={}){this.points=points;this.colors=colors;this.options=options;this.selected=-1;this.tooltip.hidden=true;this.tooltipText=options.tooltip || (i=>`细胞 ${i+1}`);if(options.reset)this.reset();else this.draw();}
  nearest(x,y){let idx=-1,best=90;for(let i=0;i<this.positions.length;i++){const p=this.positions[i];if(!p)continue;const d=(p[0]-x)**2+(p[1]-y)**2;if(d<best){best=d;idx=i;}}return idx;}
  draw(){
    if(!this.points || this.canvas.clientWidth<10)return;
    const width=this.canvas.clientWidth,height=this.canvas.clientHeight,dpr=window.devicePixelRatio||1;
    this.canvas.width=width*dpr;this.canvas.height=height*dpr;const ctx=this.canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.fillStyle=this.options.background||'#fff';ctx.fillRect(0,0,width,height);
    const pad=this.options.padding!==undefined?{left:this.options.padding,right:this.options.padding,top:this.options.padding,bottom:this.options.padding}:{left:54,right:18,top:15,bottom:42};let pw=width-pad.left-pad.right,ph=height-pad.top-pad.bottom;
    let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
    for(const [x,y] of this.points){xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);}
    if(this.options.bounds){[xmin,xmax,ymin,ymax]=this.options.bounds;}
    let dx=xmax-xmin||1,dy=ymax-ymin||1;if(this.options.spatial){const scale=Math.max(dx/pw,dy/ph);if(this.options.exactBounds&&this.options.bounds){const dataWidth=dx/scale,dataHeight=dy/scale;pad.left+=(pw-dataWidth)/2;pad.top+=(ph-dataHeight)/2;pw=dataWidth;ph=dataHeight;}else{const cx=(xmin+xmax)/2,cy=(ymin+ymax)/2;dx=scale*pw;dy=scale*ph;xmin=cx-dx/2;ymin=cy-dy/2;}}
    ctx.font='11px "Segoe UI",sans-serif';ctx.strokeStyle='#edf2f5';ctx.lineWidth=1;ctx.fillStyle='#92a1ad';
    if(this.options.showAxes!==false)for(let j=0;j<=4;j++){const x=pad.left+pw*j/4,y=pad.top+ph*j/4;ctx.beginPath();ctx.moveTo(x,pad.top);ctx.lineTo(x,pad.top+ph);ctx.stroke();ctx.beginPath();ctx.moveTo(pad.left,y);ctx.lineTo(pad.left+pw,y);ctx.stroke();if(this.zoom===1&&Math.abs(this.pan[0])+Math.abs(this.pan[1])<1){ctx.textAlign='center';ctx.fillText((xmin+dx*j/4).toFixed(this.options.spatial?0:1),x,height-22);ctx.textAlign='right';ctx.fillText((this.options.spatial?ymin+dy*j/4:ymax-dy*j/4).toFixed(this.options.spatial?0:1),pad.left-9,y+4);}}
    ctx.save();ctx.beginPath();ctx.rect(pad.left,pad.top,pw,ph);ctx.clip();this.positions=this.points.map(point=>[pad.left+pw/2+((point[0]-xmin)/dx-.5)*pw*this.zoom+this.pan[0],pad.top+ph/2+((this.options.spatial?(point[1]-ymin)/dy:1-(point[1]-ymin)/dy)-.5)*ph*this.zoom+this.pan[1]]);
    const frameLabels=drawClusterFrames(ctx,this.options.clusterFrames,this.positions,{left:pad.left,right:pad.left+pw,top:pad.top,bottom:pad.top+ph});
    if(this.options.spatial&&this.options.links?.length){ctx.strokeStyle='#aebdca';ctx.lineWidth=.7;ctx.globalAlpha=.65;ctx.beginPath();for(const [a,b] of this.options.links){for(const [position,index] of [[0,a],[1,b]]){const point=this.points[index],px=pad.left+pw/2+((point[0]-xmin)/dx-.5)*pw*this.zoom+this.pan[0],py=pad.top+ph/2+((point[1]-ymin)/dy-.5)*ph*this.zoom+this.pan[1];position?ctx.lineTo(px,py):ctx.moveTo(px,py);}}ctx.stroke();ctx.globalAlpha=1;}
    const raster=this.options.raster;
    if(raster?.image?.complete&&raster.image.naturalWidth){const [x0,x1,y0,y1]=raster.bounds;const px=pad.left+pw/2+((x0-xmin)/dx-.5)*pw*this.zoom+this.pan[0],py=pad.top+ph/2+((y0-ymin)/dy-.5)*ph*this.zoom+this.pan[1];ctx.drawImage(raster.image,px,py,(x1-x0)*pw*this.zoom/dx,(y1-y0)*ph*this.zoom/dy);}
    for(let i=0;i<(this.options.skipPoints?0:this.points.length);i++){
      const [px,py]=this.positions[i];
      ctx.globalAlpha=this.options.opacity?this.options.opacity(i):.83;ctx.fillStyle=this.colors[i];ctx.beginPath();
      const rings=this.options.cellPolygons?.[i];
      const project=([x,y])=>[pad.left+pw/2+((x-xmin)/dx-.5)*pw*this.zoom+this.pan[0],pad.top+ph/2+((y-ymin)/dy-.5)*ph*this.zoom+this.pan[1]];
      if(rings?.length){for(const ring of rings){ctx.beginPath();ring.forEach((p,j)=>{const [x,y]=project(p);j?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.closePath();ctx.fill();ctx.strokeStyle=this.options.cellOutlines?'#c6cdd2':this.colors[i];ctx.lineWidth=.7;ctx.stroke();}continue;}
      const cellBox=this.options.cellBoxes?.[i];
      if(cellBox&&this.options.spatial){ctx.ellipse(px,py,Math.max(.5,(cellBox[1]-cellBox[0])*pw*this.zoom/dx/2),Math.max(.5,(cellBox[3]-cellBox[2])*ph*this.zoom/dy/2),0,0,Math.PI*2);ctx.fill();if(this.options.cellOutlines){ctx.strokeStyle='#a7b4bf';ctx.lineWidth=.65;ctx.stroke();}}
      else{ctx.arc(px,py,this.options.center===i?6:this.options.pointRadius|| (this.options.spatial?Math.min(3.5,1.8*Math.sqrt(this.zoom)):2.1),0,Math.PI*2);ctx.fill();}
    }
    ctx.globalAlpha=1;
    if(this.options.molecules){ctx.fillStyle='#ff655f';for(const [x,y] of this.options.molecules){const px=pad.left+pw/2+((x-xmin)/dx-.5)*pw*this.zoom+this.pan[0],py=pad.top+ph/2+((y-ymin)/dy-.5)*ph*this.zoom+this.pan[1];ctx.beginPath();ctx.arc(px,py,1.25,0,Math.PI*2);ctx.fill();}}
    if(this.selected>=0){const p=this.positions[this.selected];ctx.strokeStyle=this.options.background?'#fff':'#12374b';ctx.lineWidth=2;ctx.beginPath();ctx.arc(p[0],p[1],6,0,Math.PI*2);ctx.stroke();}if(this.options.spatial&&this.options.boundaries?.length){for(const region of this.options.boundaries){ctx.beginPath();for(const ring of [region.boundary,...(region.holes||[])]){ring.forEach(([x,y],i)=>{const px=pad.left+pw/2+((x-xmin)/dx-.5)*pw*this.zoom+this.pan[0],py=pad.top+ph/2+((y-ymin)/dy-.5)*ph*this.zoom+this.pan[1];i?ctx.lineTo(px,py):ctx.moveTo(px,py);});ctx.closePath();}if(region.fill){ctx.fillStyle=region.color||'#5984c2';ctx.globalAlpha=.1;ctx.fill('evenodd');ctx.globalAlpha=1;}ctx.strokeStyle=region.color||'#344f79';ctx.lineWidth=region.dashed?1:1.8;ctx.setLineDash(region.dashed?[5,4]:[]);ctx.stroke();}ctx.setLineDash([]);}
    drawClusterLabels(ctx,frameLabels);
    ctx.restore();
    ctx.fillStyle='#8a9ba7';ctx.textAlign='right';ctx.font='11px "Microsoft YaHei",sans-serif';if(this.options.showAxes!==false)ctx.fillText(this.options.spatial?'空间坐标 x':'PC 1',width-pad.right,height-3);
  }
  save(name){const a=document.createElement('a');a.href=this.canvas.toDataURL('image/png');a.download=name;a.click();}
}
