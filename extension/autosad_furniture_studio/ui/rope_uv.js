/* Braid coordinates for swept cords, wrapped tubes and flat straps, read back from the mesh.
   U runs along the cord, V across it, one unit is one tile of TILE mm in both directions, so the
   ratio stays physical after the part is resized. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./mesh_contact'));
  else root.RopeUV=factory(root.MeshContact);
})(globalThis,function(M){
  'use strict';
  const {add,sub,mul,dot,cross,norm,unit}=M;
  const TILE=8;
  const mean=ps=>mul(ps.reduce(add,[0,0,0]),1/ps.length);
  const average=list=>list.reduce((a,b)=>a+b,0)/list.length;

  // Connected pieces, each with its faces in their original order and local vertex numbers.
  function pieces(p){
    const up=p.vertices.map((_,i)=>i),find=i=>{while(up[i]!==i)i=up[i]=up[up[i]];return i};
    for(const f of p.faces)for(const i of f.slice(1))up[find(i)]=find(f[0]);
    const out=new Map();
    p.faces.forEach((f,n)=>{
      const k=find(f[0]);if(!out.has(k))out.set(k,{ids:new Set(),list:[]});
      const o=out.get(k);for(const i of f)o.ids.add(i);o.list.push(n);
    });
    return [...out.values()].map(o=>{
      const ids=[...o.ids].sort((a,b)=>a-b),local=new Map(ids.map((v,i)=>[v,i]));
      return {points:ids.map(i=>p.vertices[i]),faces:o.list.map(n=>p.faces[n].map(i=>local.get(i))),list:o.list};
    });
  }

  // The ring-and-quad layout of a swept sleeve, open with two caps or closed.
  function sweep({points,faces}){
    const s=faces[0][2]-1,N=points.length;
    if(faces[0][0]!==0||faces[0][1]!==1||!(s>=4&&s<=64)||faces.length%(2*s))return null;
    const rings=faces.length/(2*s),closed=N===rings*s;
    if(!closed&&N!==rings*s+2||rings<(closed?3:2))return null;
    const same=(f,a,b,c)=>f[0]===a&&f[1]===b&&f[2]===c,at=(i,k)=>i*s+k%s;
    const rows=closed?rings:rings-1;
    for(let i=0,n=0;i<rows;i++)for(let k=0;k<s;k++){
      const j=(i+1)%rings,a=at(i,k),b=at(i,k+1),c=at(j,k+1),d=at(j,k);
      if(!same(faces[n++],a,b,c)||!same(faces[n++],a,c,d))return null;
    }
    const caps=[];
    if(!closed)for(const [e,i,out] of [[0,0,false],[1,rings-1,true]])for(let k=0;k<s;k++){
      const n=2*s*rows+e*s+k,c=rings*s+e,a=at(i,k),b=at(i,k+1);
      if(!(out?same(faces[n],c,a,b):same(faces[n],c,b,a)))return null;
      caps.push({n,end:e,ring:i});
    }
    return {s,rings,rows,closed,caps};
  }

  // Wrap ridges show as a radius that dips between turns, again and again.
  function valleys(radius,closed){
    const n=radius.length,out=[];
    for(let i=0;i<n;i++){
      if(!closed&&(!i||i===n-1))continue;
      if(radius[i]*1.015<Math.min(radius[(i+n-1)%n],radius[(i+1)%n]))out.push(i);
    }
    return out;
  }

  function tube(piece,shape){
    const {points,faces}=piece,{s,rings,rows,closed,caps}=shape,P=(i,k)=>points[i*s+k%s];
    const ring=Array.from({length:rings},(_,i)=>Array.from({length:s},(_,k)=>P(i,k)));
    const centre=ring.map(mean),radius=ring.map((r,i)=>average(r.map(v=>norm(sub(v,centre[i])))));
    const edge=ring.map((r,i)=>r.map((v,k)=>norm(sub(P(i,k+1),v))));
    // The hidden side faces the middle of the part: inside a wrap, under a seat, toward the sitter.
    const seam=(i)=>{
      const d=unit(sub(centre[(i+1)%rings],centre[closed?(i+rings-1)%rings:Math.max(0,i-1)]));
      let inward=mul(centre[i],-1);inward=unit(sub(inward,mul(d,dot(inward,d))));
      let best=0,score=-Infinity;
      for(let k=0;k<s;k++){const q=dot(unit(sub(P(i,k),centre[i])),inward);if(q>score){score=q;best=k}}
      return best;
    };
    // Running distance around a set of rings, starting at the seam.
    const around=(list,k0)=>{
      const out=[0];
      for(let m=0;m<s;m++)out.push(out[m]+average(list.map(i=>edge[i][(k0+m)%s])));
      return out;
    };
    const rowStep=Array.from({length:rows},(_,i)=>{
      const j=(i+1)%rings;
      return {side:average(ring[i].map((v,k)=>norm(sub(ring[j][k],v)))),axis:norm(sub(centre[j],centre[i]))};
    });
    const dips=s>=8?valleys(radius,closed):[],wrapped=dips.length>=3;
    const uv=Array(faces.length);
    const distance=[0];
    for(const r of rowStep)distance.push(distance[distance.length-1]+(wrapped?r.side:r.axis));
    // Each turn of a wrap is its own loop of cord with its own hidden joint.
    const turns=[];
    if(wrapped){
      const cuts=closed?dips:[...new Set([0,...dips,rings-1])];
      for(let t=0;t<(closed?cuts.length:cuts.length-1);t++){
        const from=cuts[t],length=closed?(cuts[(t+1)%cuts.length]-from+rings)%rings||rings:cuts[t+1]-from;
        turns.push({rows:Array.from({length},(_,j)=>(from+j)%rings),rings:Array.from({length:length+1},(_,j)=>(from+j)%rings)});
      }
    }else turns.push({rows:Array.from({length:rows},(_,i)=>i),rings:Array.from({length:rings},(_,i)=>i)});
    for(const turn of turns){
      const k0=seam(turn.rings[turn.rings.length>>1]),cum=around(turn.rings,k0);
      for(const i of turn.rows)for(let k=0;k<s;k++){
        const j=(i+1)%rings,m=(k-k0+s)%s,quad=[P(i,k),P(i,k+1),P(j,k+1),P(j,k)];
        // U runs along the cord: around the tube on a wrap, along the tube otherwise. Each quad
        // measures it straight along that direction, so facets never slant the braid or stretch it.
        const line=wrapped?unit(add(sub(quad[1],quad[0]),sub(quad[2],quad[3]))):unit(sub(centre[j],centre[i]));
        const origin=wrapped?mean(quad):mean([centre[i],centre[j]]);
        const start=wrapped?(cum[m]+cum[m+1])/2:(distance[i]+distance[i+1])/2;
        const [a,b,c,d]=quad.map((point,n)=>{
          const along=(start+dot(sub(point,origin),line))/TILE;
          const across=wrapped?distance[n<2?i:i+1]/TILE:cum[n===0||n===3?m:m+1]/TILE;
          return [along,across];
        });
        uv[2*(i*s+k)]=[a,b,c];
        uv[2*(i*s+k)+1]=[a,c,d];
      }
    }
    for(const {n,end,ring:i} of caps){
      const c=points[rings*s+end];
      let normal=[0,0,0];
      for(let k=0;k<s;k++)normal=add(normal,cross(sub(P(i,k),c),sub(P(i,k+1),c)));
      normal=unit(normal);
      const e=unit(sub(sub(P(i,0),c),mul(normal,dot(sub(P(i,0),c),normal)))),w=cross(normal,e);
      uv[n]=faces[n].map(v=>[dot(sub(points[v],c),e)/TILE,dot(sub(points[v],c),w)/TILE]);
    }
    return uv;
  }

  // A flat webbing: eight corners, four at each end, much longer than wide and wider than thick.
  function band({points,faces}){
    if(points.length!==8||faces.length!==12)return null;
    const ends=[points.slice(0,4),points.slice(4)],a=mean(ends[0]),run=sub(mean(ends[1]),a),length=norm(run);
    if(faces.filter(f=>f.every(i=>i<4)||f.every(i=>i>=4)).length!==4||length<1e-6)return null;
    const axis=unit(run),edges=ends[0].map((v,k)=>sub(ends[0][(k+1)%4],v)),sizes=edges.map(norm);
    const width=Math.max(...sizes),thick=Math.min(...sizes);
    if(!(length>1.5*width&&width>3*thick))return null;
    let across=edges[sizes.indexOf(width)];across=unit(sub(across,mul(axis,dot(across,axis))));
    const up=cross(axis,across);
    return faces.map(f=>{
      const [p,q,r]=f.map(i=>points[i]),n=unit(cross(sub(q,p),sub(r,p)));
      const end=f.every(i=>i<4)||f.every(i=>i>=4),flat=Math.abs(dot(n,up))>=Math.abs(dot(n,across));
      return f.map(i=>{
        const d=sub(points[i],a);
        return end?[dot(d,across)/TILE,dot(d,up)/TILE]:[dot(d,axis)/TILE,dot(d,flat?across:up)/TILE];
      });
    });
  }

  function chart(p){
    const uv=Array(p.faces.length);
    for(const piece of pieces(p)){
      const shape=sweep(piece),part=shape?tube(piece,shape):band(piece);
      if(!part)throw Error('「'+(p.name||p.id)+'」不是沿中心線掃掠的繩、管或扁帶，無法沿繩鋪紋，請改選其他材料。');
      piece.list.forEach((n,i)=>{uv[n]=part[i]});
    }
    return uv;
  }
  return {chart,pieces,sweep,valleys,TILE};
});
