/* Autosad | independent board and 3D camera spaces */
(function(root){
'use strict';
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
// One reference card holds one picture. The image limit is also the card limit.
const refKeys=['reference','reference2','reference3','reference4'];
const keys=[...refKeys,'brief','model'];
const kind=key=>key.startsWith('reference')?'reference':key;
const GAP=28,LINK=74;
const sizes={reference:{w:340,h:340},brief:{w:340,h:300},model:{w:600,h:668}};
// Cards in files from before cards could be resized.
const oldSizes={reference:{w:298,h:254},brief:{w:298,h:300},model:{w:548,h:582}};
const limits={reference:{w:[200,1600],h:[190,1600]},brief:{w:[270,1200],h:[270,1200]},model:{w:[500,2000],h:[430,1600]}};
// Places every card without overlap and keeps the size the user gave each one.
function arrange(nodes){
  const refs=refKeys.filter(k=>nodes[k]),out={},put=(k,x,y)=>{out[k]={...nodes[k],x,y}};
  const [a,b,c,d]=refs.map(k=>nodes[k]),first=a||{w:0,h:-GAP};
  if(a)put(refs[0],0,0);
  if(b)put(refs[1],-b.w-GAP,0);
  if(c)put(refs[2],-c.w-GAP,b.h+GAP);
  if(d)put(refs[3],0,-d.h-GAP);
  put('brief',0,first.h+GAP);
  put('model',Math.max(first.w,nodes.brief.w)+LINK,0);
  return out;
}
const defaults=()=>arrange({reference:{...sizes.reference},brief:{...sizes.brief},model:{...sizes.model}});
const hits=(a,b)=>a.x<b.x+b.w+8&&b.x<a.x+a.w+8&&a.y<b.y+b.h+8&&b.y<a.y+a.h+8;
function freeSpot(nodes,size=sizes.reference){
  const all=Object.values(nodes),first=nodes[refKeys.find(k=>nodes[k])]||{x:0,y:0},{w,h}=size;
  for(let col=1;col<=12;col++){
    const x=first.x-col*(w+GAP);
    for(const spot of [{x,y:first.y},{x,y:first.y+h+GAP},...(col===1?[{x:first.x,y:first.y-h-GAP}]:[]),{x,y:first.y-h-GAP}])
      if(!all.some(n=>hits({...spot,w,h},n)))return {...spot,w,h};
  }
  return {x:first.x+GAP,y:first.y+GAP,w,h};
}
const pt=(p)=>p && Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.max(Math.abs(p.x),Math.abs(p.y))<=1e6;
function readBoard(nodes={},view={x:0,y:0,zoom:1}){
  if(!pt(view)||!Number.isFinite(view.zoom)||view.zoom<.1||view.zoom>4)throw Error('無效的畫布位置或比例');
  if(!nodes||Array.isArray(nodes)||typeof nodes!=='object'||Object.keys(nodes).length>64)throw Error('畫布節點格式錯誤');
  const result=arrange(structuredClone(oldSizes));
  for (const key of keys) if(Object.hasOwn(nodes,key)){
    if(!pt(nodes[key])) throw Error('節點位置超出範圍');
    const {x,y,w,h}=nodes[key],type=kind(key),limit=limits[type],old=oldSizes[type];
    if([w,h].some(n=>n!==undefined&&!Number.isFinite(n)))throw Error('卡片大小格式錯誤');
    result[key]={x,y,w:clamp(w??old.w,...limit.w),h:clamp(h??old.h,...limit.h)};
  }
  return {nodes:result,view:{x:view.x,y:view.y,zoom:view.zoom}};
}
function zoomAt(v,x,y,to){
  const z=clamp(to,.1,4);
  return {x:x-(x-v.x)*z/v.zoom,y:y-(y-v.y)*z/v.zoom,zoom:z};
}
function fit(nodes,w,h) {
  const all=Object.values(nodes);
  const edge=(axis,dim)=>[Math.min(...all.map(n=>n[axis])),Math.max(...all.map(n=>n[axis]+n[dim]))];
  const [x0,x1]=edge('x','w'),[y0,y1]=edge('y','h');
  const zoom=clamp(Math.min((w-68)/(x1-x0),(h-112)/(y1-y0)),.1,1.32);
  return {x:(w-zoom*(x0+x1))/2,y:(h-zoom*(y0+y1))/2-13,zoom};
}
class Board {
 constructor(el,onchange=()=>{}){
  this.el=el;
  this.world=el.querySelector('.world');
  this.links=el.querySelector('.links');this.items={};this.paths={};
  this.mode='select';this.changed=onchange;
  this.nodes=defaults();this.view={x:0,y:0,zoom:1};
  this.auto=true;
  for(const k of ['brief','model'])this.equip(k,el.querySelector('[data-node="'+k+'"]'));
  const inside=(node)=>node.closest('button,input,textarea,select,a,[contenteditable],.board-tools,.float-ui');
  const pan=e=>e.button===1||this.space||this.mode==='hand'||!e.target.closest('[data-node]');
  const release=()=>{
    this.drag=null;el.classList.remove('moving');
  };
  el.addEventListener('pointerdown',e=>{
    if(this.drag||e.button>1||inside(e.target)||e.target.closest('.viewport'))return;
    let key=null,size=false;
    if(!pan(e)){
     const handle=e.target.closest('.handle,.grip');
     if(!handle)return;
     size=handle.classList.contains('grip');
     key=handle.closest('[data-node]').dataset.node;
     this.world.appendChild(this.items[key]);
    }
    const start=key?this.nodes[key]:this.view;
    this.drag={id:e.pointerId,key,size,cx:e.clientX,cy:e.clientY,x:start.x,y:start.y,w:start.w,h:start.h};
    el.setPointerCapture(e.pointerId);el.classList.add('moving');e.preventDefault();
  });
  el.addEventListener('pointermove',e=>{
    const d=this.drag;if(!d||e.pointerId!==d.id)return;
    const dest=d.key?this.nodes[d.key]:this.view,scale=d.key?this.view.zoom:1;
    const dx=(e.clientX-d.cx)/scale,dy=(e.clientY-d.cy)/scale;
    if(d.size){
      const limit=limits[kind(d.key)];
      dest.w=Math.round(clamp(d.w+dx,...limit.w));dest.h=Math.round(clamp(d.h+dy,...limit.h));
    }else{
      dest.x=clamp(d.x+dx,-90000,90000);
      dest.y=clamp(d.y+dy,-90000,90000);
    }
    this.auto=false;this.draw();this.changed();
  });
  for(const ev of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(ev,e=>{
    if(this.drag&&this.drag.id===e.pointerId)release();
  });
  el.addEventListener('wheel',e=>{
    if(e.target.closest('.viewport,textarea,input,.float-ui'))return;
    e.preventDefault();
    const r=el.getBoundingClientRect();
    this.zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:1),-400,400)*.0016),e.clientX-r.left,e.clientY-r.top);
  },{passive:false});
  window.addEventListener('keydown',e=>{
    if(e.code==='Space'&&!inside(e.target)&&!e.isComposing){e.preventDefault();this.space=true;el.classList.add('space')}
  });
  const up=()=>{this.space=false;el.classList.remove('space')};
  window.addEventListener('keyup',e=>{if(e.code==='Space')up()});
  window.addEventListener('blur',()=>{up();release()});
  this.observer=new ResizeObserver(()=>{if(this.auto)this.fit();else this.draw()});
  this.observer.observe(el);
  this.fit();
 }
 equip(key,item){
   const grip=document.createElement('div');
   grip.className='grip';grip.title='拖曳調整卡片大小';item.append(grip);
   const path=document.createElementNS('http://www.w3.org/2000/svg','path');
   if(key!=='model'){path.dataset.link=key;this.links.append(path);this.paths[key]=path}
   this.items[key]=item;
 }
 attach(key,item,node){
   item.dataset.node=key;this.nodes[key]=node;this.equip(key,item);this.world.append(item);
   if(this.auto)this.fit();else this.draw();
 }
 detach(key){
   this.items[key]?.remove();this.paths[key]?.remove();
   for(const store of [this.items,this.paths,this.nodes])delete store[key];
   if(this.auto)this.fit();else this.draw();
 }
 at(clientX,clientY){
   const r=this.el.getBoundingClientRect(),{x,y,zoom}=this.view;
   return {x:(clientX-r.left-x)/zoom,y:(clientY-r.top-y)/zoom};
 }
 shows(key){
   const n=this.nodes[key],{x,y,zoom}=this.view;
   return n.x*zoom+x>=0&&n.y*zoom+y>=0&&(n.x+n.w)*zoom+x<=this.el.clientWidth&&(n.y+n.h)*zoom+y<=this.el.clientHeight;
 }
 tool(mode){this.mode=mode;this.el.dataset.mode=mode}
 zoom(factor,x=this.el.clientWidth/2,y=this.el.clientHeight/2){
   this.auto=false;this.view=zoomAt(this.view,x,y,this.view.zoom*factor);this.draw();this.changed()
 }
 fit(){
   this.auto=true;
   this.view=fit(this.nodes,this.el.clientWidth,this.el.clientHeight);
   this.draw()
 }
 reset(){this.nodes=arrange(this.nodes);this.fit();this.changed()}
 clear(){
   // Reference cards are added and removed by their own module; here they only go home.
   this.nodes=arrange(Object.fromEntries(Object.keys(this.nodes).map(k=>[k,{...sizes[kind(k)]}])));this.fit();
 }
 restore(data){
   for(const k of Object.keys(this.nodes))if(data.nodes[k])this.nodes[k]={...data.nodes[k]};
   this.view={...data.view};this.auto=false;this.draw()
 }
 snapshot(){return structuredClone({nodes:this.nodes,view:this.view})}
 draw(){
   const {x,y,zoom}=this.view;
   if(this.lastZoom!==zoom){this.lastZoom=zoom;this.onScale?.()}
   this.el.style.backgroundPosition=x+'px '+y+'px';
   this.el.style.backgroundSize=(22*zoom)+'px '+(22*zoom)+'px';
   this.world.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';
   this.el.querySelector('[data-zoom]').textContent=Math.round(zoom*100)+'%';
   for(const [k,item] of Object.entries(this.items)){
    const n=this.nodes[k];
    item.style.transform='translate('+n.x+'px,'+n.y+'px)';
    item.style.setProperty('--w',n.w+'px');item.style.setProperty('--h',n.h+'px');
   }
   for(const [k,path] of Object.entries(this.paths)){
    const start=this.nodes[k],end=this.nodes.model;
    const a=start.x+start.w,b=start.y+start.h*.5;
    const c=end.x,d=end.y+end.h*(k==='brief' ? .75 : .24);
    const t=clamp(Math.abs(a-c)*.6,40,240);
    path.setAttribute('d','M '+a+' '+b+' C '+(a+t)+' '+b+' '+(c-t)+' '+d+' '+c+' '+d);
   }
 }
}
const api={Board,readBoard,zoomAt,fit,defaults,arrange,freeSpot,refKeys,sizes};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.AutosadBoard=api;
})(globalThis);
