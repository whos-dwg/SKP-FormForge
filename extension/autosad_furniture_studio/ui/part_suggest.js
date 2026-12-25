/* Workshop selection hints from geometry and material slots only. World mm, Z up,
 * front -Y. Never reads ids or names as evidence and never changes its input.
 * Load after model_viewport.js, mesh_contact.js, hardware_split.js and workshop_ops.js. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./mesh_contact.js'),
      require('./hardware_split.js'), require('./workshop_ops.js'));
  else root.PartSuggest = factory(root.FurnitureGeometry, root.MeshContact, root.HardwareSplit, root.WorkshopOps);
})(typeof window === 'undefined' ? globalThis : window, function(G, M, Hardware, Ops) {
  'use strict';

  // Same defaults as the workshop form. The hint is only offered if it works with them.
  const RAIL = {height:42, depth:15, bow:12, lock:true};
  const HEAD = {minDiameter:12, maxDiameter:18};

  const refuseRails = note => ({ok:false, left:[], right:[], note});
  const refuse = note => ({ok:false, ids:[], note});

  function scene(recipe, m) {
    const pieces = recipe.parts.map(part => {
      const points = (part.kind === 'mesh' ? part.vertices : G.meshForPart(part).vertices)
        .map(v => G.transformPoint(v, part.rotation, part.position, m));
      const faces = part.kind === 'mesh' ? part.faces : G.meshForPart(part).faces;
      return {id:part.id, part, points, faces, ...M.bounds(points)};
    });
    const {lo,hi} = M.bounds(pieces.flatMap(p => [p.lo,p.hi]));
    const size = hi.map((v,i) => v-lo[i]);
    if (!pieces.length || !size.every(v => Number.isFinite(v) && v > 0)) throw Error('模型沒有可判讀的尺寸。');
    return {pieces, lo, hi, size, mid:(lo[0]+hi[0])/2, midY:(lo[1]+hi[1])/2};
  }

  /* ---- rails ------------------------------------------------------------ */

  // A wide piece with a real upper surface, well below the top of the furniture.
  function seatTop({pieces, lo, size:[W,D,H]}) {
    let best = null;
    for (const p of pieces) {
      const [w,d,h] = p.hi.map((v,i) => v-p.lo[i]);
      const top = (p.hi[2]-lo[2])/H;
      if (w < .5*W || d < .4*D || h > .45*Math.min(w,d) || top < .2 || top > .74) continue;
      let area = 0;
      for (const face of p.faces) {
        const [a,b,c] = face.map(i => p.points[i]);
        const n = M.cross(M.sub(b,a), M.sub(c,a)), length = M.norm(n);
        if (length && Math.abs(n[2]) >= .7*length && (a[2]+b[2]+c[2])/3 >= p.hi[2]-h/3)
          area += Math.abs(n[2])/2;
      }
      if (area >= .35*w*d && (best === null || p.hi[2] > best)) best = p.hi[2];
    }
    return best;
  }

  // Bounds of each piece's cut at every sample height, in one pass over its faces.
  function sections(piece, start, step, count) {
    const cuts = new Map();
    for (const face of piece.faces) {
      const tri = face.map(i => piece.points[i]);
      const low = Math.min(tri[0][2],tri[1][2],tri[2][2]), high = Math.max(tri[0][2],tri[1][2],tri[2][2]);
      const first = Math.max(0, Math.ceil((low-start)/step));
      const last = Math.min(count-1, Math.floor((high-start)/step));
      for (let k=first; k<=last; k++) {
        const z = start+k*step;
        let cut = cuts.get(k);
        if (!cut) cuts.set(k, cut = [Infinity,Infinity,-Infinity,-Infinity]);
        const include = (x,y) => {
          cut[0] = Math.min(cut[0],x); cut[1] = Math.min(cut[1],y);
          cut[2] = Math.max(cut[2],x); cut[3] = Math.max(cut[3],y);
        };
        for (let i=0;i<3;i++) {
          const a = tri[i], b = tri[(i+1)%3];
          if (a[2] === z) include(a[0],a[1]);
          if ((a[2]-z)*(b[2]-z) < 0) {
            const t = (z-a[2])/(b[2]-a[2]);
            include(a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t);
          }
        }
      }
    }
    return cuts;
  }

  function rails(recipe, m) {
    if (m && (m.length !== 16 || m.some((v,i) => Math.abs(v-G.identity[i]) > 1e-9)))
      return refuseRails('補橫檔僅支援單位根變換，請手動確認模型方向。');
    if (recipe.parts.some(p => p.kind !== 'mesh' || p.rotation?.some(Boolean) ||
        p.faces.some(f => f.length !== 3)))
      return refuseRails('補橫檔僅支援未旋轉的三角網格。');
    const model = scene(recipe, m);
    const {pieces, hi, size:[W,D,H], lo, mid, midY} = model;
    const seat = seatTop(model);
    if (seat === null) return refuseRails('找不到明確的座面，無法判斷哪裡是背框。');

    const start = seat+.005*H, count = 33, step = (hi[2]-.005*H-start)/(count-1);
    if (!(step > 0)) return refuseRails('座面上方沒有足夠的背框高度。');
    // At each height: post-like cuts behind the middle on each side, plus any front posts.
    const rows = Array.from({length:count}, () => ({rear:[[],[]], front:[false,false]}));
    for (const piece of pieces) {
      for (const [k,[x0,y0,x1,y1]] of sections(piece,start,step,count)) {
        const w = x1-x0, t = y1-y0, x = (x0+x1)/2, y = (y0+y1)/2;
        if (w < .025*W || w > .2*W || t < .012*D || t > .25*D || Math.abs(x-mid) < .2*W ||
            (x0 < mid && x1 > mid)) continue;
        const side = x < mid ? 0 : 1, row = rows[k];
        if (y < midY-.1*D) row.front[side] = true;
        if (y > midY) row.rear[side].push({piece, w, t, rear:y1, out:Math.abs(x-mid)});
      }
    }
    const high = seat+.5*(hi[2]-seat);
    if (rows.some((row,k) => start+k*step > high && row.front[0] && row.front[1]))
      return refuseRails('座面上方前後都有立柱，看起來不是單一背框的椅子。');

    // Follow the back posts downward from the top. An armrest joining them from
    // outboard may reach farther back, but it leaves the posts' lateral line.
    const paired = [], line = [null,null];
    let rearmost = -Infinity;
    for (let k=count-1; k>=0; k--) {
      const [a,b] = rows[k].rear.map((cuts,side) => cuts
        .filter(c => line[side] === null || Math.abs(c.out-line[side]) <= .05*W)
        .reduce((best,c) => !best || c.rear > best.rear ? c : best, null));
      if (a && b && a.piece !== b.piece && Math.abs(a.out-b.out) <= .04*W &&
          Math.abs(a.rear-b.rear) <= .04*D && Math.abs(a.w-b.w) <= .35*Math.max(a.w,b.w) &&
          Math.abs(a.t-b.t) <= .35*Math.max(a.t,b.t)) {
        paired.unshift({z:start+k*step, pieces:[a.piece,b.piece]});
        line[0] = a.out; line[1] = b.out;
        rearmost = Math.max(rearmost, Math.min(a.rear,b.rear));
      }
    }
    // Supports that stay well in front of the furniture's back are not a backrest.
    if (paired.length && rearmost < hi[1]-.15*D)
      return refuseRails('成對的立柱離模型後緣太遠，無法確認是背框，請手動點選。');
    const groups = [0,1].map(side => {
      const seen = new Map();
      for (const row of paired) seen.set(row.pieces[side], (seen.get(row.pieces[side]) || 0)+1);
      return pieces.filter(p => seen.get(p) >= 2);
    });
    const used = paired.filter(row => row.pieces.every((p,side) => groups[side].includes(p)));
    if (!used.length || used[used.length-1].z < lo[2]+.75*H || used[used.length-1].z-used[0].z < .2*H)
      return refuseRails('座面上方找不到夠高且左右對稱的成對背框。');
    if (groups[0].some(p => groups[1].includes(p)))
      return refuseRails('左右背框連成同一零件，無法分成左框與右框。');
    if (groups.some(group => group.some((p,i) => group.slice(i+1).some(q =>
        Math.min(p.hi[2],q.hi[2])-Math.max(p.lo[2],q.lo[2]) > .06*H))))
      return refuseRails('同一側有高度重疊的框件，無法確定該用哪一件。');

    // Prove it with the real operation at spread-out heights before suggesting.
    const [left,right] = groups.map(group => group.map(p => p.id));
    const levels = [];
    let reason = '';
    for (const f of [.1,.9,.5,.3,.7]) {
      const z = Math.round(used[Math.round(f*(used.length-1))].z);
      if (levels.includes(z)) continue;
      try {
        Ops.rails(recipe, m, {...RAIL, leftIds:left, rightIds:right, levels:[z]});
        levels.push(z);
      } catch (error) { reason = error.message; }
      if (levels.length === 2) break;
    }
    if (!levels.length) return refuseRails('找到成對框件，但試補橫檔未成功：'+reason);
    return {ok:true, left, right, note:'依座面上方左右對稱的後側框建議（左 '+left.length+' 件、右 '+
      right.length+' 件）；已用預設斷面試算中心高度 '+levels.sort((a,b) => a-b).join('、')+' mm 可補橫檔。'};
  }

  /* ---- exposed hardware -------------------------------------------------- */

  function metal(recipe, m) {
    const {pieces, lo, hi, size:[W,D,H], mid} = scene(recipe, m);
    // Side frames reach one outer flank and stay clear of the other.
    const frames = pieces.filter(p => {
      const left = p.lo[0] <= lo[0]+.15*W, right = p.hi[0] >= hi[0]-.15*W;
      return left !== right && (left ? p.hi[0] < hi[0]-.25*W : p.lo[0] > lo[0]+.25*W) &&
        Math.max(p.hi[1]-p.lo[1], p.hi[2]-p.lo[2]) >= .15*Math.max(D,H);
    });
    if (!frames.length) return refuse('找不到左右兩側的框件。');
    const {candidates, warnings} = Hardware.detect(recipe, m, {...HEAD, ids:frames.map(p => p.id)});
    const near = .03*Math.max(D,H);
    const rest = candidates.filter(c => c.side > 0 && c.center[0] > mid);
    const matched = new Set();
    let pairs = 0;
    for (const a of candidates.filter(c => c.side < 0 && c.center[0] < mid)) {
      let best = -1, score = Infinity;
      rest.forEach((b,i) => {
        const x = Math.abs((mid-a.center[0])-(b.center[0]-mid));
        const y = Math.abs(a.center[1]-b.center[1]), z = Math.abs(a.center[2]-b.center[2]);
        if (b.partId !== a.partId && x <= .03*W && y <= near && z <= near &&
            Math.min(a.diameter,b.diameter) >= .7*Math.max(a.diameter,b.diameter) && x+y+z < score) {
          best = i; score = x+y+z;
        }
      });
      if (best < 0) continue;
      const [b] = rest.splice(best,1);
      matched.add(a.partId).add(b.partId);
      pairs++;
    }
    if (!pairs) return refuse(candidates.length ? '偵測到的突起左右不對稱，請手動選取框件再掃描。' :
      '側框上沒有偵測到直徑 12–18 mm 的外露五金。'+(warnings.length ? '部分框件無法掃描。' : ''));
    return {ok:true, ids:pieces.filter(p => matched.has(p.id)).map(p => p.id),
      note:'這些側框有 '+pairs+' 對左右對稱的圓形突起（直徑 12–18 mm）；掃描後請逐一核對。'};
  }

  /* ---- finish selection -------------------------------------------------- */

  // Parts that WorkshopOps.finish is able to repaint.
  const paintable = p => p.kind === 'mesh' && !(p.opacity < 1) && !Object.keys(p.pbr_textures || {}).length;

  function samples(piece) {
    const stride = Math.max(1, Math.floor(piece.faces.length/96)), out = [];
    for (let i=0; i<piece.faces.length; i+=stride) {
      const [a,b,c] = piece.faces[i].map(j => piece.points[j]);
      out.push(M.mul(M.add(M.add(a,b),c), 1/3));
    }
    return out;
  }

  // The single part on the other side whose surface coincides with the reflection.
  function mirrorOf(piece, pieces, mid, tolerance) {
    const offset = (piece.lo[0]+piece.hi[0])/2-mid;
    if (Math.abs(offset) <= tolerance) return null;
    const flip = v => [2*mid-v[0], v[1], v[2]];
    const lo = [2*mid-piece.hi[0], piece.lo[1], piece.lo[2]], hi = [2*mid-piece.lo[0], piece.hi[1], piece.hi[2]];
    const covers = (from, to) => {
      to.tree ||= M.mesh(to.points,to.faces).tree;
      const points = samples(from);
      return points.filter(v => M.nearest(flip(v),to.tree,tolerance)).length >= .85*points.length;
    };
    const matches = pieces.filter(q => q !== piece && offset*((q.lo[0]+q.hi[0])/2-mid) < 0 &&
      paintable(q.part) && lo.every((v,i) => Math.abs(v-q.lo[i]) <= tolerance &&
        Math.abs(hi[i]-q.hi[i]) <= tolerance) && covers(piece,q) && covers(q,piece));
    return matches.length === 1 ? matches[0] : null;
  }

  function finish(recipe, m, seeds) {
    if (!Array.isArray(seeds) || !seeds.length) return refuse('請先點選至少一個要換材質的零件。');
    const {pieces, size, mid} = scene(recipe, m);
    const byId = new Map(pieces.map(p => [p.id,p]));
    const chosen = new Set();
    for (const id of seeds) {
      const p = byId.get(id);
      if (!p) return refuse('選取的零件已不存在，請重新點選。');
      if (!paintable(p.part)) return refuse('選取的零件含透明或既有貼圖，或不是網格，無法換材質。');
      chosen.add(p);
    }
    const picked = chosen.size;
    // A slot shared by every part says nothing about which parts belong together.
    const slots = new Set([...chosen].map(p => p.part.material_group).filter(slot =>
      slot && pieces.some(p => p.part.material_group !== slot)));
    for (const p of pieces) if (slots.has(p.part.material_group) && paintable(p.part)) chosen.add(p);
    const bySlot = chosen.size-picked;
    const tolerance = .025*Math.max(...size);
    for (const p of [...chosen]) {
      const other = mirrorOf(p, pieces, mid, tolerance);
      if (other) chosen.add(other);
    }
    const mirrored = chosen.size-picked-bySlot;
    if (chosen.size === picked) return refuse((slots.size ? '' : '材質槽無法分辨零件；')+
      '沒有可再加入的同材質槽或左右對稱件。');
    return {ok:true, ids:pieces.filter(p => chosen.has(p)).map(p => p.id),
      note:'在已選 '+picked+' 件外，加入同材質槽 '+bySlot+' 件、左右對稱 '+mirrored+' 件'+
        (slots.size ? '' : '（材質槽涵蓋全部或未指定，未依槽擴選）')+'；套用前請核對清單。'};
  }

  function suggest(recipe, root_transform, mode, seeds = []) {
    const deny = mode === 'rails' ? refuseRails : refuse;
    if (!['rails','metal','finish'].includes(mode)) return deny('此功能沒有自動選件建議。');
    if (!Array.isArray(recipe?.parts) || !recipe.parts.length) return deny('目前沒有可判讀的零件。');
    try {
      if (mode === 'rails') return rails(recipe, root_transform);
      if (mode === 'metal') return metal(recipe, root_transform);
      return finish(recipe, root_transform, seeds);
    } catch (error) {
      return deny('無法判讀此模型：'+error.message);
    }
  }
  return {suggest};
});
