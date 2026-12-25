/* In-memory immutable model snapshots; host authority is deliberately transient. */
(function(root){
'use strict';
const copy=value=>JSON.parse(JSON.stringify(value));
const vec=(v,positive)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&(!positive||n>0));
const text=(v,limit)=>typeof v==='string'&&v.trim().length&&v.length<=limit;
function editVertices(vertices,bounds,size,center){
 if(!vec(size,false)||size.some((n,i)=>n<0||(!n&&bounds.size[i]>0))||!vec(center,false))throw Error('請輸入有效的零件尺寸和中心座標');
 const scale=bounds.size.map((s,i)=>{
   if(!s&&size[i]!==0)throw Error('平面零件無法沿零厚度軸縮放');
   return s?size[i]/s:1;
 });
 return vertices.map(p=>p.map((a,i)=>center[i]+(a-bounds.center[i])*scale[i]));
}
// Invert just the linear part of the column-major root transformation.
// Translations apply to points, never to a movement vector.
function localVector(matrix){
 if(!matrix)return v=>v.slice();
 const [a,d,g,,b,e,h,,c,f,i]=matrix;
 const rows=[[e*i-f*h,c*h-b*i,b*f-c*e],[f*g-d*i,a*i-c*g,c*d-a*f],[d*h-e*g,b*g-a*h,a*e-b*d]];
 const det=a*rows[0][0]+b*rows[1][0]+c*rows[2][0];
 if(!Number.isFinite(det)||Math.abs(det)<=1e-9)throw Error('模型變換無法反算');
 return ([x,y,z])=>rows.map(([u,v,w])=>(u*x+v*y+w*z)/det);
}
function editPart(G,part,matrix,bounds,size,center){
 const inverse=localVector(matrix);
 if(size.every((s,i)=>s===bounds.size[i])){
   const delta=inverse(center.map((v,i)=>v-bounds.center[i]));
   return {...part,position:part.position.map((v,i)=>v+delta[i])};
 }
 // Only a real change of dimensions needs a mesh. Transform this part back
 // into root-local space and preserve every sibling in its original form.
 const mesh=G.meshForPart(part);
 const world=mesh.vertices.map(v=>G.transformPoint(v,part.rotation,part.position,matrix));
 const updated=editVertices(world,bounds,size,center);
 const origin=matrix?matrix.slice(12,15):[0,0,0];
 const local=updated.map(p=>inverse(p.map((v,i)=>v-origin[i])));
 const position=G.bounds(local).center;
 return {id:part.id,name:part.name,kind:'mesh',position,rotation:[0,0,0],color:part.color,
   ...(part.opacity===undefined?{}:{opacity:part.opacity}),
   vertices:local.map(p=>p.map((v,i)=>v-position[i])),faces:mesh.faces};
}
const seconds=v=>Number.isFinite(v)&&v>=0&&v<=86400;
function snapshot(source,seq,validate) {
 if(!source||!source.recipe)throw Error('缺少版本模型');
 const {recipe,root_transform=null}=validate(source.recipe,source.root_transform??null);
 return {seq,title:text(source.title,120)?source.title.trim():'模型 '+seq,
  createdAt:typeof source.createdAt==='string'&&Number.isFinite(Date.parse(source.createdAt))?new Date(source.createdAt).toISOString():new Date().toISOString(),
  recipe,root_transform,accepted:source.accepted===true,...(seconds(source.elapsed)?{elapsed:Math.round(source.elapsed)}:{}),...(source.parameters?{parameters:copy(source.parameters)}:{})};
}
class Revisions {
 constructor(validate){this.validate=validate;this.clear()}
 clear(){this.entries=[];this.index=-1;this.seq=0;this.detach()}
 get current(){return this.entries[this.index]??null}
 get canAccept(){return !!this.current&&this.pending===this.current&&this.permitted}
 detach(){this.pending=null;this.permitted=false}
 get list(){return this.entries.slice().reverse()}
 activate(index){
  if(!Number.isInteger(index)||index<0||index>=this.entries.length)throw Error('找不到版本');
  this.detach();this.index=index;return this.current;
 }
 add(source){
  const entry=snapshot(source,this.seq+1,this.validate);
  this.detach();this.seq=entry.seq;
  this.entries.push(entry);if(this.entries.length>40)this.entries.shift();
  this.index=this.entries.length-1;return entry;
 }
 link(entry,can=true){
  this.pending=entry;this.permitted=can===true;
 }
 confirm(){
  if(!this.canAccept)throw Error('請先將此版本送至 SketchUp 預覽');
  this.current.accepted=true;this.detach()
 }
 load(history,current){
  if(!Array.isArray(history)||history.length>40)throw Error('歷史版本格式錯誤，最多 40 版');
  const candidate=new Revisions(this.validate);
  for (const item of history) {
   if(Number.isSafeInteger(item?.seq)&&item.seq>candidate.seq&&item.seq<1e8)candidate.seq=item.seq-1;
   candidate.add(item);
  }
  if(current?.recipe) {
   const now=snapshot(current,0,this.validate);
   const match=entry=>JSON.stringify([entry.recipe,entry.root_transform])===JSON.stringify([now.recipe,now.root_transform]);
   let i=current.activeSeq!=null?candidate.entries.findIndex(e=>e.seq===current.activeSeq):candidate.entries.length-1;
   for(;i>=0;i--)if(match(candidate.entries[i]))break;
   if(i<0)candidate.add(current);else candidate.activate(i);
  }else if(current)candidate.index=-1;
  Object.assign(this,candidate);
 }
 // One string per entry: forty detailed models do not fit comfortably in one.
 serialize(){return this.entries.map(copy)}
}
const api={Revisions,editVertices,editPart};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.AutosadRevisions=api;
})(globalThis);
