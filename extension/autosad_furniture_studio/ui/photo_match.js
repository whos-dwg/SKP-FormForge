/* Fixed azimuth, bounded camera tilt and perspective. Never deform the model. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(() => require('./model_viewport.js').geometry);
  else root.PhotoMatch = factory(() => root.FurnitureGeometry);
})(typeof window === 'undefined' ? globalThis : window, function (geometry) {
  'use strict';

  function segment({width:w, height:h, data:d}) {
    const n = w*h;
    if (![w,h].every(v => Number.isInteger(v) && v >= 8 && v <= 2048) || d?.length !== n*4)
      throw Error('請提供長邊約 480 像素的照片。');
    const border = [];
    for (let i=0; i<n; i++) {
      if (i<w || i>=n-w || i%w===0 || i%w===w-1) border.push(i*4);
    }
    const alpha = border.filter(i => d[i+3]<32).length > border.length*.75;
    const bg = [0,1,2].map(c => border.map(i => d[i+c]).sort((a,b)=>a-b)[border.length>>1]);
    if (!alpha && (Math.min(...bg)<220 || Math.max(...bg)-Math.min(...bg)>22))
      throw Error('背景不明，請使用白底或透明底的單件家具照片。');
    const mask = new Uint8Array(n);
    for (let i=0; i<n; i++) {
      const j=i*4;
      mask[i] = d[j+3]>=128 && (alpha || Math.max(Math.abs(d[j]-bg[0]),Math.abs(d[j+1]-bg[1]),Math.abs(d[j+2]-bg[2]))>22);
    }
    // Remove isolated specks without filling openings between legs or rails.
    const queue = new Int32Array(n);
    let x0=w, y0=h, x1=0, y1=0, area=0, largest=0;
    for (let i=0; i<n; i++) {
      if (mask[i]!==1) continue;
      let end=1;
      queue[0]=i; mask[i]=2;
      for (let k=0; k<end; k++) {
        const p=queue[k], x=p%w;
        if (x && mask[p-1]===1) { mask[p-1]=2; queue[end++]=p-1; }
        if (x<w-1 && mask[p+1]===1) { mask[p+1]=2; queue[end++]=p+1; }
        if (mask[p-w]===1) { mask[p-w]=2; queue[end++]=p-w; }
        if (mask[p+w]===1) { mask[p+w]=2; queue[end++]=p+w; }
      }
      if (end<Math.max(3,n*.00015)) {
        for (let k=0;k<end;k++) mask[queue[k]]=0;
        continue;
      }
      largest=Math.max(largest,end);
      area+=end;
      for (let k=0;k<end;k++) {
        const x=queue[k]%w, y=Math.floor(queue[k]/w);
        x0=Math.min(x0,x); x1=Math.max(x1,x+1);
        y0=Math.min(y0,y); y1=Math.max(y1,y+1);
      }
    }
    if (area<Math.max(16,n*.003) || area>n*.96 || Math.min(x1-x0,y1-y0)<3)
      throw Error('無法辨識完整輪廓，請確認照片的背景、對比和留白。');
    const warning = !x0 || !y0 || x1===w || y1===h ? '輪廓碰到照片邊界，可能遭裁切。' :
      largest<area*.8 ? '照片含多個分離區域，請確認背景。' : '';
    return {mask,area,x0,y0,width:x1-x0,height:y1-y0,warning};
  }

  // Larger depth is closer. Each pixel stores the foremost part index plus one.
  function render(scene, view, length, tilt=0, perspective=0) {
    const side=view==='left'||view==='right', sign=view==='left'||view==='back'?-1:1;
    const axis=side?1:0, size=scene.bounds.size, center=scene.bounds.center;
    if (!(size[axis]>0 && size[2]>0)) throw Error('模型在此方向沒有可比對的面積。');
    const sin=Math.sin(tilt*Math.PI/180), cos=Math.cos(tilt*Math.PI/180);
    const inverseDistance=perspective/Math.max(...size);
    let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
    const points=scene.vertices.map(v=>{
      const z=v[2]-center[2], d=sign*(side?v[0]-center[0]:center[1]-v[1]);
      const depth=d*cos+z*sin, factor=1/(1-inverseDistance*depth);
      const x=sign*(v[axis]-center[axis])*factor, y=(d*sin-z*cos)*factor;
      left=Math.min(left,x); right=Math.max(right,x);
      top=Math.min(top,y); bottom=Math.max(bottom,y);
      return [x,y,depth*factor];
    });
    const scale=length/Math.max(right-left,bottom-top);
    const w=Math.max(1,Math.round((right-left)*scale)), h=Math.max(1,Math.round((bottom-top)*scale));
    for(const p of points){p[0]=(p[0]-left)*scale-.5;p[1]=(p[1]-top)*scale-.5}
    const ids=new Map(scene.parts.map((p,i)=>[p.id,i+1]));
    const owner=new Uint8Array(w*h), depth=new Float64Array(w*h).fill(-Infinity);
    for (const face of scene.triangles) {
      const f=face.indices, a=points[f[0]], b=points[f[1]], c=points[f[2]];
      const bx=b[0]-a[0], by=b[1]-a[1], cx=c[0]-a[0], cy=c[1]-a[1];
      const det=bx*cy-by*cx;
      if (Math.abs(det)<1e-10) continue;
      const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0]))), x1=Math.min(w-1,Math.floor(Math.max(a[0],b[0],c[0])));
      const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1]))), y1=Math.min(h-1,Math.floor(Math.max(a[1],b[1],c[1])));
      const id=ids.get(face.partId);
      for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) {
        const u=((x-a[0])*cy-(y-a[1])*cx)/det, v=((y-a[1])*bx-(x-a[0])*by)/det;
        if (u< -1e-8 || v< -1e-8 || u+v>1.00000001) continue;
        const z=a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]), i=y*w+x;
        if (z>depth[i]) { depth[i]=z; owner[i]=id; }
      }
    }
    const rows=[];
    for (let y=0;y<h;y++) {
      const row=[];
      for (let x=0;x<w;) {
        if (!owner[y*w+x]) { x++; continue; }
        const start=x++;
        while (x<w && owner[y*w+x]) x++;
        row.push(start,x);
      }
      rows.push(row);
    }
    return {w,h,owner,rows,view,tilt,perspective};
  }

  // Row prefix sums allow a bounded scale/translation search without re-rendering.
  function register(model, photo, w, h, sums) {
    const {width:pw,height:ph,x0,y0}=photo;
    const length=Math.max(pw,ph);
    let best={iou:-1};
    function tryFit(scale,dx,dy) {
      const left=x0+pw/2-model.w*scale/2+dx, top=y0+ph/2-model.h*scale/2+dy;
      let area=0, hit=0;
      for (let r=0;r<model.h;r++) {
        const row=model.rows[r], end=Math.round(top+(r+1)*scale);
        for (let y=Math.round(top+r*scale);y<end;y++) {
          for (let j=0;j<row.length;j+=2) {
            const a=Math.round(left+row[j]*scale), b=Math.round(left+row[j+1]*scale);
            area+=b-a; // Include projected area falling outside the photo.
            if (y>=0 && y<h && b>0 && a<w) {
              const offset=y*(w+1);
              hit+=sums[offset+Math.min(w,b)]-sums[offset+Math.max(0,a)];
            }
          }
        }
      }
      const iou=hit/(photo.area+area-hit);
      if (iou>best.iou) best={iou,scale,dx,dy,left,top,model};
    }
    tryFit(1,0,0);
    for (const step of [.05,.015,.004]) {
      const {scale,dx,dy}=best;
      for (let i=-2;i<=2;i++) for (let j=-2;j<=2;j++) for (let k=-2;k<=2;k++)
        tryFit(scale+i*step,dx+j*length*step,dy+k*length*step);
    }
    return best;
  }

  function compare(fit, photo, image, parts) {
    const {width:w,height:h,data}=image, {model,scale,left,top}=fit;
    const overlay=new Uint8ClampedArray(w*h*4), visible=new Uint8Array(w*h);
    const extent=[w,h,-1,-1];
    const zones=['上部','中部','下部'].map(label=>({label,hit:0,union:0}));
    const start=Math.min(photo.y0,Math.round(top)), end=Math.max(photo.y0+photo.height,Math.round(top+model.h*scale));
    // Invert rounded cell boundaries, including half-pixel ties.
    const cell=(p,origin)=>Math.ceil((p+.5-origin)/scale)-1;
    let hit=0, union=0;
    for (let y=start;y<end;y++) {
      const zone=zones[Math.floor(3*(y-start)/(end-start))], r=cell(y,top);
      for (let x=Math.min(0,Math.round(left));x<Math.max(w,Math.round(left+model.w*scale));x++) {
        const c=cell(x,left), i=y*w+x, inside=x>=0 && x<w && y>=0 && y<h;
        const id=r>=0 && r<model.h && c>=0 && c<model.w ? model.owner[r*model.w+c] : 0;
        const actual=inside && photo.mask[i];
        if (!actual && !id) continue;
        zone.union++; union++;
        if (!inside) continue;
        if(id){
          extent[0]=Math.min(extent[0],x);extent[1]=Math.min(extent[1],y);
          extent[2]=Math.max(extent[2],x);extent[3]=Math.max(extent[3],y);
        }
        if (actual && id) { zone.hit++; hit++; visible[i]=id; }
        overlay.set(actual ? (id ? [54,222,209,70] : [255,136,25,185]) : [39,112,255,180],4*i);
      }
    }
    if (!union || union===photo.area && !hit) throw Error('模型投影無法辨識。');
    const iou=hit/union;
    const warning=[photo.warning,iou<.6?'輪廓重合度偏低，請確認視角與背景。':''].filter(Boolean).join(' ');
    const partColors=Object.create(null);
    if (!warning) {
      const samples=parts.map(()=>[[],[],[]]);
      for (let y=2;y<h-2;y++) for (let x=2;x<w-2;x++) {
        const i=y*w+x, id=visible[i];
        if (!id || data[i*4+3]<240) continue;
        let interior=true;
        for (let dy=-2;dy<=2 && interior;dy++) for (let dx=-2;dx<=2;dx++)
          if (visible[i+dy*w+dx]!==id) { interior=false; break; }
        if (interior) for (let c=0;c<3;c++) samples[id-1][c].push(data[i*4+c]);
      }
      samples.forEach((rgb,i)=>{
        if (rgb[0].length>=16) partColors[parts[i].id]=rgb.map(values=>values.sort((a,b)=>a-b)[values.length>>1]);
      });
    }
    return {iou, zones:zones.map(z=>({label:z.label,iou:z.union?z.hit/z.union:1,area:z.union})),
      registration:{photoWidth:photo.width,photoHeight:photo.height,photoArea:photo.area,
        modelWidth:extent[2]-extent[0]+1,modelHeight:extent[3]-extent[1]+1,
        clipped:extent[0]<=0||extent[1]<=0||extent[2]>=w-1||extent[3]>=h-1},
      overlay, warning, partColors, view:model.view,tilt:model.tilt,perspective:model.perspective};
  }

  function analyze(recipe,imageData,view,rootTransform=null,fitCamera=false) {
    if (!['front','back','left','right','side'].includes(view)) throw Error('不支援此視角。');
    const photo=segment(imageData), {width:w,height:h}=imageData;
    const scene=geometry().buildRecipe(recipe,rootTransform);
    if (scene.warnings.length || !scene.triangles.length) throw Error('無法完整讀取模型網格。');
    const sums=new Uint32Array((w+1)*h);
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const i=y*(w+1)+x;
      sums[i+1]=sums[i]+Number(!!photo.mask[y*w+x]);
    }
    const fits=(view==='side'?['right','left']:[view]).map(direction=>{
      const run=(tilt,depth)=>register(render(scene,direction,Math.max(photo.width,photo.height),tilt,depth),photo,w,h,sums);
      let best=run(0,0);
      if(fitCamera && best.iou<.97){
        // Same camera for every part. Prefer orthographic on near ties.
        for(const [tilt,depth] of [[4,.18],[8,.26],[12,.32],[8,0]]){
          const candidate=run(tilt,depth);
          if(candidate.iou>best.iou+.005)best=candidate;
        }
      }
      return best;
    });
    fits.sort((a,b)=>b.iou-a.iou);
    if (fits.length===2 && fits[0].iou-fits[1].iou<.01) {
      photo.warning=(photo.warning+' 左右輪廓相近，請指定側面方向再取色。').trim();
    }
    return compare(fits[0],photo,imageData,scene.parts);
  }
  return {analyze};
});
