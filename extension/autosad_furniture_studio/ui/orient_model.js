(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./multiview.js'));
  else root.OrientModel = factory(root.FurnitureGeometry, root.MultiView);
})(typeof window === 'undefined' ? globalThis : window, function (geometry, mv) {
  'use strict';
  const azimuth = {front:0, back:Math.PI, side:-Math.PI/2, right:Math.PI/2, angle:.66, reverse:-.66};
  const turns = [
    ([x,y,z]) => [x,y,z], ([x,y,z]) => [y,-x,z],
    ([x,y,z]) => [-x,-y,z], ([x,y,z]) => [-y,x,z]
  ];

  function rotate(recipe, matrix, index) {
    const turn = turns[index];
    if (matrix) {
      // Left multiply the column-major world transform, including translation.
      const root_transform = matrix.slice();
      for (let i=0;i<16;i+=4) root_transform.splice(i,3,...turn(matrix.slice(i,i+3)));
      return {recipe,root_transform};
    }
    const parts = recipe.parts.map(p => {
      const position = turn(p.position || [0,0,0]);
      const [x,y,z] = p.rotation || [0,0,0];
      if (p.kind==='mesh' && !x && !y)
        return {...p, position, vertices:p.vertices.map(turn)};
      return {...p, position, rotation:[x,y,(z-index*90)%360]};
    });
    return {recipe:{...recipe,parts},root_transform:null};
  }

  function source({imageData,view}) {
    const {width:W,height:H,data} = imageData || {};
    if (![W,H].every(n=>Number.isInteger(n) && n>=8 && n<=2048) || data?.length!==4*W*H) return;
    const ref = new Uint8Array(W*H);
    let clear=0, border=0, white=0;
    for (let i=0;i<ref.length;i++) {
      if (i>=W && i<W*(H-1) && i%W && i%W!==W-1) continue;
      border++;
      if (data[4*i+3]<32) clear++;
      else if (Math.min(data[4*i],data[4*i+1],data[4*i+2])>=225) white++;
    }
    if (Math.max(clear,white)<.75*border) return;
    let l=W,r=0,t=H,b=0,n=0;
    for (let i=0;i<ref.length;i++) {
      const j=4*i;
      if (data[j+3]<128 || (clear<white && Math.min(data[j],data[j+1],data[j+2])>=225)) continue;
      ref[i]=1; n++;
      const x=i%W,y=Math.floor(i/W);
      l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y);
    }
    if (n<Math.max(32,.025*W*H) || b-t<8 || r-l<8) return;
    return {W,H,data,ref,view,h:b-t+1,cx:(l+r)/2,cy:(t+b)/2};
  }

  function fit(src, projection, mesh) {
    const a=azimuth[src.view];
    let z=mv.alignment(mesh,[a,0,0],src);
    if (src.view==='angle' || src.view==='reverse') {
      let best=-1;
      // Search only the labelled quadrant. Refit the bounding box for each seed.
      for (const yaw of [.35,.57,.78,1.02]) for (const tilt of [.06,.21,.35])
        for (const inv of src.wide ? [0,.1,.22] : [0,.26,.42]) {
          if (inv>src.maxInv) continue;
          const seed=mv.alignment(mesh,[Math.sign(a)*yaw,tilt,inv],src);
          const score=projection.score(mesh,seed);
          if (score>best) { best=score; z=seed; }
        }
      // Keep all vertices in front of the camera, including very wide sofas.
      const bounded={score:(parts,camera)=>camera[2]>src.maxInv ? -1 : projection.score(parts,camera)};
      const refined=mv.refineCamera(bounded,mesh,src,z,55);
      if (bounded.score(mesh,refined)>best) z=refined;
    } else {
      // Product photographs often show the seat top. Keep the labelled
      // azimuth fixed but allow modest pitch and camera perspective.
      let best=projection.score(mesh,z);
      for(const [tilt,inv] of [[.07,.18],[.14,.26],[.21,.32],[.14,0]]){
        if(best>.99 || inv>src.maxInv)continue;
        const trial=mv.alignment(mesh,[a,tilt,inv],src);
        const score=projection.score(mesh,trial);
        if(score>best+.002){z=trial;best=score}
      }
    }
    return projection.stats(mesh,z);
  }

  // Same projection and integer pixel centres as MultiView. Interpolate
  // depth divided by homogeneous w so nearer surfaces win under perspective.
  function sample(src, mesh, triangles, camera, histograms) {
    const {W,H,data,ref}=src;
    const [a,e,inv,scale,dx,dy]=camera;
    const s=Math.sin(a),c=Math.cos(a),se=Math.sin(e),ce=Math.cos(e);
    const points=mesh[0].verts.map(([x,y,z])=>{
      const f=(s*x-c*y)/1000, h=z/1000-.5, depth=ce*f+se*h, k=1/(1-inv*depth);
      return [dx+scale*k*(c*x+s*y)/1000,dy+scale*k*(se*f-ce*h),depth*k];
    });
    const owner=new Int32Array(W*H).fill(-1), depth=new Float64Array(W*H).fill(-Infinity);
    const ids=new Map();
    for (const {indices,partId} of triangles) {
      if (!ids.has(partId)) ids.set(partId,ids.size);
      const id=ids.get(partId);
      const [[x,y,z],[u,v,w],[p,q,r]]=indices.map(i=>points[i]);
      const det=(u-x)*(q-y)-(p-x)*(v-y);
      if (Math.abs(det)<1e-10) continue;
      const left=Math.max(0,Math.ceil(Math.min(x,u,p))), right=Math.min(W-1,Math.max(x,u,p));
      const bottom=Math.min(H-1,Math.max(y,v,q));
      for (let j=Math.max(0,Math.ceil(Math.min(y,v,q)));j<=bottom;j++) {
        for (let i=left;i<=right;i++) {
          const b=((i-x)*(q-y)-(j-y)*(p-x))/det, d=((j-y)*(u-x)-(i-x)*(v-y))/det;
          if (b<0 || d<0 || b+d>1) continue;
          const value=z+b*(w-z)+d*(r-z), pos=j*W+i;
          if (value>depth[pos]) { depth[pos]=value; owner[pos]=id; }
        }
      }
    }
    const bins=Array.from(ids.keys(),id=>{
      if (!histograms.has(id)) histograms.set(id,{n:0,rgb:[0,1,2].map(()=>new Uint32Array(256))});
      return histograms.get(id);
    });
    const offsets=[0,-1,1,-W,W];
    for (let j=1;j<H-1;j++) for (let i=1;i<W-1;i++) {
      const pos=j*W+i,id=owner[pos];
      if (id<0 || offsets.some(k=>!ref[pos+k] || owner[pos+k]!==id)) continue;
      const bin=bins[id];
      bin.n++;
      for (let k=0;k<3;k++) bin.rgb[k][data[pos*4+k]]++;
    }
  }

  function median(hist,n) {
    let count=0,lo;
    for (let i=0;i<256;i++) {
      count+=hist[i];
      if (lo===undefined && count>=n/2) lo=i;
      if (count>n/2) return Math.round((lo+i)/2);
    }
  }

  async function suggest(recipe,root_transform=null,photos=[],{cancelled=()=>false,progress=()=>{}}={}) {
    function check() {
      if (cancelled()) throw Object.assign(new Error('已取消方向分析。'),{name:'AbortError'});
    }
    const warnings=[], result={recipe,root_transform,angle:0,before:null,after:null,warnings,partColors:{}};
    function finish() { check(); progress(1); return result; }
    check(); progress(0);
    const sources=[];
    for (const photo of photos) {
      if (!Object.prototype.hasOwnProperty.call(azimuth,photo?.view)) {
        warnings.push('未標示視角，已略過這張照片。'); continue;
      }
      const src=source(photo);
      if (src) sources.push(src);
      else warnings.push('無法辨認家具輪廓，請使用白底或透明底照片。');
    }
    if (!sources.length) {
      if (!photos.length) warnings.push('沒有可供比對的照片。');
      return finish();
    }
    const scene=geometry.buildRecipe(recipe,root_transform);
    if (scene.warnings.length || !scene.triangles.length || !scene.dimensions[2]) {
      warnings.push('模型幾何不完整，已保留原方向。'); return finish();
    }
    const {center,size}=scene.bounds;
    const verts=scene.vertices.map(v=>v.map((x,i)=>(x-center[i])*1000/size[2]+(i===2?500:0)));
    const faces=scene.triangles.map(t=>t.indices);
    const meshes=turns.map(turn=>[{verts:verts.map(turn),faces}]);
    const trials=meshes.map((mesh,index)=>({mesh,index,score:0,fits:[]}));
    let done=0;
    async function pulse() {
      progress(++done/(5*sources.length+1));
      await new Promise(resolve=>setTimeout(resolve,0));
      check();
    }
    for (const src of sources) {
      src.maxInv=1.6*size[2]/Math.hypot(...size);
      src.wide=src.maxInv<.54;
      const projection=mv.makeView(src,src.h);
      for (const trial of trials) {
        check();
        const match=fit(src,projection,trial.mesh);
        trial.fits.push(match);
        trial.score+=match.iou/sources.length;
        await pulse();
      }
    }
    const original=trials[0];
    trials.sort((a,b)=>b.score-a.score);
    const [best,next]=trials;
    const confident=best.score>=.72 && best.score-next.score>=.035;
    const selected=confident ? best : original;
    if (!confident) warnings.push('輪廓重合度不足或方向相近，已保留原方向。');
    if (selected.index) Object.assign(result,rotate(recipe,root_transform,selected.index));
    result.angle=90*selected.index;
    result.before=original.score;
    result.after=selected.score;
    result.views=sources.map((src,i)=>({view:src.view,before:original.fits[i].iou,after:selected.fits[i].iou}));
    const histograms=new Map();
    for (const [i,src] of sources.entries()) {
      const match=selected.fits[i];
      if (match.iou>=.72) sample(src,selected.mesh,scene.triangles,match.camera,histograms);
      await pulse();
    }
    for (const [id,{n,rgb}] of histograms)
      if (n>=8) result.partColors[id]=rgb.map(h=>median(h,n));
    return finish();
  }
  return {suggest};
});
