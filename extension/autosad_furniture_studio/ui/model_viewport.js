/* Autosad geometry viewport. No network, WebGL, or package dependency.
 * Geometry follows recipe.rb: millimetres, centered parts, X -> Y -> Z rotation.
 * The canvas is a software-rendered view of the actual recipe mesh, never an AI image.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) { root.ModelViewport = api.ModelViewport; root.FurnitureGeometry = api.geometry; }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  var DEG = Math.PI / 180;
  var IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  var LIMITS = { parts: 96, vertices: 60000, triangles: 100000, partVertices: 12000, partFaces: 24000, cloudPartVertices: 30000, cloudPartFaces: 60000 };
  var KINDS = ['box', 'rounded_box', 'cylinder', 'ellipsoid', 'mesh'];
  var clamp = function (n, lo, hi) { return Math.max(lo, Math.min(hi, n)); };
  var finite = function (n) { return typeof n === 'number' && Number.isFinite(n); };
  var sub = function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; };
  var dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  var cross = function (a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; };
  var norm = function (v) { var n = Math.hypot(v[0], v[1], v[2]); return n ? v.map(function (x) { return x / n; }) : [0, 0, 1]; };
  function fail(message) { throw new Error(message); }
  function number(n, lo, hi, name) { if (!finite(n) || n < lo || n > hi) fail(name + ' out of range'); return n; }
  function vector(v, lo, hi, name) {
    if (!Array.isArray(v) || v.length !== 3) fail(name + ' must have three numbers');
    return v.map(function (n) { return number(n, lo, hi, name); });
  }
  function segments(n) { n = n == null ? 24 : n; if (!Number.isInteger(n)) fail('segments must be an integer'); return Math.ceil(number(n, 8, 64, 'segments') / 4) * 4; }
  function bounds(vertices) {
    if (!vertices.length) return null;
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    vertices.forEach(function (v) { for (var i = 0; i < 3; i++) { min[i] = Math.min(min[i], v[i]); max[i] = Math.max(max[i], v[i]); } });
    return { min: min, max: max, center: min.map(function (v, i) { return (v + max[i]) / 2; }), size: min.map(function (v, i) { return max[i] - v; }) };
  }
  function transformPoint(v, rotation, position, matrix) {
    rotation = rotation || [0, 0, 0]; position = position || [0, 0, 0];
    var x = v[0], y = v[1], z = v[2], r = rotation.map(function (a) { return a * DEG; });
    var c = Math.cos(r[0]), s = Math.sin(r[0]), a = y * c - z * s; z = y * s + z * c; y = a;
    c = Math.cos(r[1]); s = Math.sin(r[1]); a = x * c + z * s; z = -x * s + z * c; x = a;
    c = Math.cos(r[2]); s = Math.sin(r[2]); a = x * c - y * s; y = x * s + y * c; x = a;
    x += position[0]; y += position[1]; z += position[2];
    if (!matrix) return [x, y, z];
    return [matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12], matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13], matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]];
  }
  function validTransform(m) {
    if (m == null) return IDENTITY.slice();
    if (!Array.isArray(m) || m.length !== 16 || !m.every(finite) || Math.abs(m[3]) > 1e-9 || Math.abs(m[7]) > 1e-9 || Math.abs(m[11]) > 1e-9 || Math.abs(m[15] - 1) > 1e-9) fail('root transform must be an affine 4×4 matrix');
    if (m.some(function (x) { return Math.abs(x) > 1e9; })) fail('root transform exceeds preview bounds');
    return m.slice();
  }
  function box(size) {
    var x = size[0] / 2, y = size[1] / 2, z = size[2] / 2;
    return { vertices: [[-x,-y,-z],[x,-y,-z],[x,y,-z],[-x,y,-z],[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]], faces: [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]] };
  }
  function cylinder(radius, height, n) {
    var vertices = [], faces = [], i, z;
    for (z = -1; z <= 1; z += 2) for (i = 0; i < n; i++) vertices.push([radius * Math.cos(2 * Math.PI * i / n), radius * Math.sin(2 * Math.PI * i / n), z * height / 2]);
    var bottom = vertices.length; vertices.push([0, 0, -height / 2]); var top = vertices.length; vertices.push([0, 0, height / 2]);
    for (i = 0; i < n; i++) { var j = (i + 1) % n; faces.push([i,j,n+j],[i,n+j,n+i],[bottom,j,i],[top,n+i,n+j]); }
    return { vertices: vertices, faces: faces };
  }
  function ellipsoid(size, n) {
    var radii = size.map(function (v) { return v / 2; }), rings = Math.max(Math.floor(n / 2), 4), vertices = [[0, 0, radii[2]]], faces = [], i, j, k;
    for (i = 1; i < rings; i++) { var polar = Math.PI * i / rings; for (j = 0; j < n; j++) { var azimuth = 2 * Math.PI * j / n; vertices.push([radii[0] * Math.sin(polar) * Math.cos(azimuth), radii[1] * Math.sin(polar) * Math.sin(azimuth), radii[2] * Math.cos(polar)]); } }
    var bottom = vertices.length; vertices.push([0, 0, -radii[2]]);
    for (i = 0; i < n; i++) { j = (i + 1) % n; faces.push([0,1+i,1+j]); for (k = 0; k < rings - 2; k++) { var a = 1 + k * n + i, b = 1 + k * n + j, c = a + n, d = b + n; faces.push([a,c,d],[a,d,b]); } var last = 1 + (rings - 2) * n; faces.push([bottom,last+j,last+i]); }
    return { vertices: vertices, faces: faces };
  }
  function roundedBox(size, radius, n) {
    var halves = size.map(function (v) { return v / 2; }), core = halves.map(function (v) { return v - radius; }), divisions = Math.ceil(n / 4), lookup = new Map(), vertices = [], faces = [];
    var samples = halves.map(function (h) { var result = []; for (var i = 0; i <= divisions; i++) result.push(-h + radius * i / divisions); for (i = 0; i <= divisions; i++) result.push(h - radius + radius * i / divisions); return Array.from(new Set(result)); });
    [[0,1,2],[1,2,0],[2,0,1]].forEach(function (axes) {
      [-1,1].forEach(function (sign) {
        var grid = samples[axes[1]].map(function (u) { return samples[axes[2]].map(function (v) {
          var point = [0,0,0]; point[axes[0]] = halves[axes[0]] * sign; point[axes[1]] = u; point[axes[2]] = v;
          var nearest = point.map(function (p,i) { return clamp(p, -core[i], core[i]); }), delta = sub(point,nearest), length = Math.hypot.apply(null,delta);
          var p = nearest.map(function (q,i) { return q + delta[i] * radius / length; }), key = p.map(function (q) { return Math.round(q * 1e9); }).join(',');
          if (!lookup.has(key)) { lookup.set(key,vertices.length); vertices.push(p); } return lookup.get(key);
        }); });
        for (var i = 0; i < grid.length - 1; i++) for (var j = 0; j < grid[i].length - 1; j++) { var a = grid[i][j], b = grid[i+1][j], c = grid[i+1][j+1], d = grid[i][j+1]; if (sign > 0) faces.push([a,b,c],[a,c,d]); else faces.push([a,c,b],[a,d,c]); }
      });
    });
    return { vertices: vertices, faces: faces };
  }
  function meshForPart(part) {
    if (!part || typeof part !== 'object' || KINDS.indexOf(part.kind) < 0) fail('unsupported part kind');
    var size, radius, n;
    if (['box','rounded_box','ellipsoid'].indexOf(part.kind) >= 0) size = vector(part.size,0.1,20000,'size');
    if (part.kind !== 'box' && part.kind !== 'mesh') n = segments(part.segments);
    if (part.kind === 'box') return box(size);
    if (part.kind === 'rounded_box') return roundedBox(size,number(part.radius,0.1,Math.min.apply(null,size)/2,'radius'),n);
    if (part.kind === 'cylinder') return cylinder(number(part.radius,0.1,10000,'radius'),number(part.height,0.1,20000,'height'),n);
    if (part.kind === 'ellipsoid') return ellipsoid(size,n);
    var isCloud = !!(part.uvs || part.material_group);
    var maxVerts = isCloud ? LIMITS.cloudPartVertices : LIMITS.partVertices;
    var maxFaces = isCloud ? LIMITS.cloudPartFaces : LIMITS.partFaces;
    if (!Array.isArray(part.vertices) || part.vertices.length < 3 || part.vertices.length > maxVerts || !Array.isArray(part.faces) || !part.faces.length || part.faces.length > maxFaces) fail('mesh exceeds preview budget');
    var vertices = part.vertices.map(function (v) { return vector(v,-20000,20000,'vertex'); }), b = bounds(vertices), faces = [], seen = new Set();
    if (b.size.some(function (v) { return v > 20000; })) fail('mesh exceeds local dimensions');
    vertices = vertices.map(function (v) { return sub(v,b.center); });
    const base=vertices.length;
    for (const f of part.faces) {
      if (!Array.isArray(f) || (f.length!==3 && f.length!==4)) fail('invalid mesh face');
      for (let j=0;j<f.length;j++) {
        const v=f[j];
        if(!Number.isInteger(v) || v<0 || v>=base || f.indexOf(v)!==j) fail('invalid mesh face');
      }
      for (let i=1;i<f.length-1;i++) {
        const a=f[0], b=f[i], c=f[i+1], lo=Math.min(a,b,c), hi=Math.max(a,b,c);
        // A sorted triple in base N is exact (N <= 30000). No temporary
        // sort or string per triangle. Keep the original winding for drawing.
        const key=(lo*base+(a+b+c-lo-hi))*base+hi;
        const cr=cross(sub(vertices[b],vertices[a]),sub(vertices[c],vertices[a]));
        if (dot(cr,cr)/4 < 1e-12 || seen.has(key)) fail('degenerate or repeated mesh face');
        seen.add(key); faces.push([a,b,c]);
      }
      if (faces.length > maxFaces) fail('mesh triangle budget exceeded');
    }
    return { vertices: vertices, faces: faces };
  }
  function buildRecipe(recipe, matrix) {
    var result = { parts: [], vertices: [], triangles: [], bounds: null, warnings: [], name: '', dimensions: [0,0,0] };
    if (recipe == null) return result;
    if (typeof recipe !== 'object' || recipe.version !== 1 || recipe.unit !== 'mm' || !Array.isArray(recipe.parts) || recipe.parts.length > LIMITS.parts) { result.warnings.push('Invalid recipe or geometry budget exceeded'); return result; }
    var transform;
    try { transform = validTransform(matrix); } catch (e) { result.warnings.push(e.message); return result; }
    if(typeof recipe.name!=='string' || !recipe.name.length || recipe.name.length>120 || /[\x00-\x1f\x7f]/.test(recipe.name)){result.warnings.push('Invalid recipe name');return result;}
    result.name = recipe.name;
    var ids = new Set();
    recipe.parts.forEach(function (part,index) {
      try {
        if (!part || typeof part.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(part.id) || ids.has(part.id)) fail('invalid or repeated part ID');
        var position = vector(part.position || [0,0,0],-100000,100000,'position'), rotation = vector(part.rotation || [0,0,0],-3600,3600,'rotation'), color = vector(part.color || [190,156,112],0,255,'color');
        if(color.some(function(v){return !Number.isInteger(v);}))fail('color channels must be integers');
        const hasOpacity=Object.prototype.hasOwnProperty.call(part,'opacity');
        if(hasOpacity)number(part.opacity,0.05,1,'opacity');
        if(part.name!=null && (typeof part.name!=='string' || !part.name.length || part.name.length>120 || /[\x00-\x1f\x7f]/.test(part.name)))fail('invalid part name');
        var mesh = meshForPart(part);
        if (result.vertices.length + mesh.vertices.length > LIMITS.vertices || result.triangles.length + mesh.faces.length > LIMITS.triangles) fail('total geometry budget exceeded');
        var transformed = mesh.vertices.map(function (p) { return transformPoint(p,rotation,position,transform); });
        if (transformed.some(function (p) { return p.some(function (v) { return !finite(v) || Math.abs(v) > 1e12; }); })) fail('invalid transformed geometry');
        ids.add(part.id);
        var offset = result.vertices.length, descriptor = { id:part.id, name:typeof part.name === 'string' ? part.name.slice(0,120) : part.id, color:color, material_group:typeof part.material_group === 'string' && part.material_group ? part.material_group : null, bounds:bounds(transformed), vertexCount:transformed.length, triangleCount:mesh.faces.length };
        if(hasOpacity)descriptor.opacity=part.opacity;
        descriptor.footprint=bounds(transformed.filter(v=>v[2]<=descriptor.bounds.min[2]+.2));
        result.parts.push(descriptor);
        transformed.forEach(function (v) { result.vertices.push(v); });
        mesh.faces.forEach(function (f) { var a = transformed[f[0]], b = transformed[f[1]], c = transformed[f[2]], rawNormal = cross(sub(b,a),sub(c,a)); if (dot(rawNormal,rawNormal) < 1e-18) return; result.triangles.push({ indices:f.map(function (v) { return v+offset; }), partId:part.id, color:color, normal:norm(rawNormal) }); });
      } catch (e) { result.warnings.push('Part ' + (index+1) + ': ' + e.message); }
    });
    result.bounds = bounds(result.vertices);
    if (result.bounds) result.dimensions = result.bounds.size.slice();
    return result;
  }
  function bakeRecipe(recipe,matrix) {
    var scene=buildRecipe(recipe,matrix);
    if(!recipe || scene.warnings.length || !scene.parts.length) fail(scene.warnings.join('; ') || 'No model to bake');
    var result={version:1,unit:'mm',name:typeof recipe.name==='string' ? recipe.name : 'Model',parts:[]},offset=0;
    let triangle=0;
    scene.parts.forEach(function(part){
      if(part.bounds.size.some(function(v){return v>20000;})) fail('Baked part exceeds maximum local dimension');
      if(part.bounds.center.some(function(v){return Math.abs(v)>100000;})) fail('Baked part exceeds maximum position');
      var start=offset,end=offset+part.vertexCount,vertices=scene.vertices.slice(start,end).map(function(v){return sub(v,part.bounds.center);}),faces=[];
      // buildRecipe appends triangles in part order, including after filtering
      // faces collapsed by a root transform. Visit each surviving face once.
      while(triangle<scene.triangles.length && scene.triangles[triangle].partId===part.id){
        const f=scene.triangles[triangle++].indices;
        faces.push([f[0]-start,f[1]-start,f[2]-start]);
      }
      if(!faces.length)fail('Baked part has no valid faces');
      result.parts.push({id:part.id,name:part.name,kind:'mesh',position:part.bounds.center.slice(),rotation:[0,0,0],color:part.color.slice(),
        ...(part.opacity===undefined?{}:{opacity:part.opacity}),
        ...(part.material_group?{material_group:part.material_group}:{}),vertices:vertices,faces:faces});offset=end;
    });
    return result;
  }
  function pointInTriangle(p,a,b,c) {
    var d = (b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);
    if (Math.abs(d) < 1e-7) return false;
    var u = ((b.y-c.y)*(p.x-c.x)+(c.x-b.x)*(p.y-c.y))/d, v = ((c.y-a.y)*(p.x-c.x)+(a.x-c.x)*(p.y-c.y))/d;
    return u >= -1e-5 && v >= -1e-5 && u+v <= 1.00001;
  }
  function fmt(n) { return Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1); }
  function niceStep(n) { var power = Math.pow(10,Math.floor(Math.log10(Math.max(0.01,n)))), f = n/power; return (f > 5 ? 10 : f > 2 ? 5 : f > 1 ? 2 : 1)*power; }
  function ModelViewport(canvas,options) {
    if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('ModelViewport needs a canvas');
    this.canvas = canvas; this.options = options || {}; this.ctx = null; this.destroyed = false; this.listeners = []; this.frame = null; this.source = null; this.rootTransform = IDENTITY.slice(); this.scene = buildRecipe(null); this.selectedPart = null; this.wireframe = false; this.showDimensions = this.options.showDimensions !== false; this.projected = []; this.renderFaces = [];
    this.yaw = -55*DEG; this.pitch = 28*DEG; this.zoom = 1; this.pan = [0,0]; this.drag = null; this.width = 480; this.height = 360;
    this.viewWindow = canvas.ownerDocument && canvas.ownerDocument.defaultView || (typeof window !== 'undefined' ? window : null);
    try { this.ctx = canvas.getContext('2d'); } catch (_) { /* A host without a graphics context still permits geometry inspection. */ }
    canvas.setAttribute('aria-label',this.options.label || '可旋轉的三維模型預覽；拖曳旋轉，滾輪縮放，點選零件');
    canvas.setAttribute('role','img'); canvas.tabIndex = 0;
    canvas.style.touchAction = 'none'; canvas.style.cursor = 'grab';
    if(!canvas.style.width)canvas.style.width='100%';if(!canvas.style.height)canvas.style.height='100%';
    this.bindEvents();
    var Observer = this.viewWindow && this.viewWindow.ResizeObserver;
    if (Observer) { var self = this; this.observer = new Observer(function () { self.resize(); }); this.observer.observe(canvas); }
    this.resize();
  }
  ModelViewport.prototype.listen = function (target,name,fn,options) { target.addEventListener(name,fn,options); this.listeners.push([target,name,fn,options]); };
  ModelViewport.prototype.bindEvents = function () {
    var self = this, canvas = this.canvas;
    this.listen(canvas,'pointerdown',function (e) {
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      e.preventDefault(); e.stopPropagation(); canvas.focus({preventScroll:true});
      self.drag = { id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false,pan:e.shiftKey || e.button !== 0 };
      canvas.style.cursor = 'grabbing'; try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });
    this.listen(canvas,'pointermove',function (e) {
      if (!self.drag || self.drag.id !== e.pointerId) return; e.stopPropagation();
      var dx = e.clientX-self.drag.x, dy = e.clientY-self.drag.y;
      if (Math.hypot(e.clientX-self.drag.startX,e.clientY-self.drag.startY) > 3) self.drag.moved = true;
      self.drag.x=e.clientX; self.drag.y=e.clientY;
      if (self.drag.pan) { self.pan[0]+=dx; self.pan[1]+=dy; } else if (self.drag.moved) { self.yaw-=dx*0.008; self.pitch=clamp(self.pitch+dy*0.007,-Math.PI/2+0.01,Math.PI/2-0.01); }
      self.requestRender();
    });
    var up = function (e) {
      if (!self.drag || self.drag.id !== e.pointerId) return; e.stopPropagation();
      var drag=self.drag; self.drag=null; canvas.style.cursor='grab';
      if(drag.moved)self.requestRender();
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      if (!drag.moved && !drag.pan && e.type !== 'pointercancel') { var rect=canvas.getBoundingClientRect(), id=self.hitTest((e.clientX-rect.left)*self.width/(rect.width || self.width),(e.clientY-rect.top)*self.height/(rect.height || self.height)); self.selectPart(id); if (typeof self.options.onSelectPart==='function') self.options.onSelectPart(id); }
    };
    this.listen(canvas,'pointerup',up); this.listen(canvas,'pointercancel',up);
    this.listen(canvas,'lostpointercapture',function () {
      const moved=self.drag && self.drag.moved;
      self.drag=null;canvas.style.cursor='grab';
      if(moved)self.requestRender();
    });
    this.listen(canvas,'wheel',function (e) { e.preventDefault(); e.stopPropagation(); var delta=e.deltaY*(e.deltaMode===1 ? 16 : e.deltaMode===2 ? self.height : 1); self.zoom=clamp(self.zoom*Math.exp(-delta*0.0012),0.25,5); self.requestRender(); },{passive:false});
    this.listen(canvas,'dblclick',function (e) { e.preventDefault(); e.stopPropagation(); self.setView('isometric'); });
    this.listen(canvas,'contextmenu',function (e) { e.preventDefault(); });
    this.listen(canvas,'keydown',function (e) {
      var handled=true;
      if (e.key==='ArrowLeft') self.yaw+=0.1; else if (e.key==='ArrowRight') self.yaw-=0.1; else if (e.key==='ArrowUp') self.pitch=clamp(self.pitch+0.1,-1.56,1.56); else if (e.key==='ArrowDown') self.pitch=clamp(self.pitch-0.1,-1.56,1.56); else if (e.key==='+' || e.key==='=') self.zoom=clamp(self.zoom*1.1,0.25,5); else if (e.key==='-') self.zoom=clamp(self.zoom/1.1,0.25,5); else if (e.key==='0' || e.key==='Home') self.setView('isometric'); else if (e.key==='Escape') { self.selectPart(null);if(self.options.onSelectPart)self.options.onSelectPart(null);handled=false; } else handled=false;
      if (handled) { e.preventDefault(); e.stopPropagation(); self.requestRender(); }
    });
    if (this.viewWindow) this.listen(this.viewWindow,'resize',function () { self.resize(); });
  };
  ModelViewport.prototype.setRecipe = function (recipe,matrix) {
    this.source=recipe; this.rootTransform=matrix == null ? IDENTITY.slice() : matrix;
    this.scene=buildRecipe(recipe,this.rootTransform); this.selectedPart=null; this.pan=[0,0]; this.zoom=1;
    if(recipe?.parts?.some?.(p=>p?.finish)&&globalThis.Workshop)globalThis.Workshop.decorate(this,recipe);
    this.requestRender(); return this.scene;
  };
  ModelViewport.prototype.setTransform = function (matrix) { this.rootTransform=matrix; this.scene=buildRecipe(this.source,matrix); this.requestRender(); return this.scene; };
  ModelViewport.prototype.selectPart = function (id) { this.selectedPart=this.scene.parts.some(function (p) { return p.id===id; }) ? id : null; this.requestRender(); };
  ModelViewport.prototype.setWireframe = function (value) { this.wireframe=!!value; this.requestRender(); };
  ModelViewport.prototype.setDimensions = function (value) { this.showDimensions=!!value; this.requestRender(); };
  ModelViewport.prototype.setView = function (name) {
    var views = { front:[-90,0],back:[90,0],side:[0,0],right:[0,0],left:[180,0],top:[-90,90],bottom:[-90,-90],isometric:[-55,28],iso:[-55,28],reset:[-55,28] };
    var view=views[name] || views.isometric; this.yaw=view[0]*DEG; this.pitch=view[1]*DEG; this.zoom=1; this.pan=[0,0]; this.requestRender();
  };
  ModelViewport.prototype.getDimensions = function () { return this.scene.dimensions.slice(); };
  ModelViewport.prototype.resize = function () {
    if (this.destroyed) return;
    var rect=this.canvas.getBoundingClientRect(), parent=this.canvas.parentElement;
    this.width=Math.max(1,rect.width || this.canvas.clientWidth || parent && parent.clientWidth || 480);
    this.height=Math.max(1,rect.height || this.canvas.clientHeight || parent && parent.clientHeight || 360);
    this.dpr=Math.min(clamp(this.viewWindow && this.viewWindow.devicePixelRatio || 1,1,2),
      Math.sqrt(8100000/(this.width*this.height)));
    this.canvas.width=Math.round(this.width*this.dpr); this.canvas.height=Math.round(this.height*this.dpr); this.requestRender();
  };
  ModelViewport.prototype.requestRender = function () {
    if (this.destroyed || this.frame!==null || !this.ctx) return;
    var self=this;
    if (this.viewWindow && this.viewWindow.requestAnimationFrame) this.frame=this.viewWindow.requestAnimationFrame(function () { self.frame=null; self.render(); });
    else this.render();
  };
  ModelViewport.prototype.camera = function () {
    var cy=Math.cos(this.yaw),sy=Math.sin(this.yaw),cp=Math.cos(this.pitch),sp=Math.sin(this.pitch), b=this.options.frameBounds||this.scene.bounds;
    var center=b ? b.center : [0,0,0], span=b ? Math.max(1,Math.hypot.apply(null,b.size)) : 600;
    const right=[-sy,cy,0],up=[-cy*sp,-sy*sp,cp];
    // Keep a steady orbit scale. Fit the principal views to their visible axes.
    const flat=Math.abs(sp)<1e-8 || Math.abs(cp)<1e-8;
    const projected = axis => b ? b.size.reduce((s,v,i)=>s+Math.abs(axis[i])*v,0) : span;
    const availableX=Math.max(this.width*.6,this.width-(this.showDimensions?100:55));
    const availableY=Math.max(this.height*.55,this.height-(this.showDimensions?88:66));
    const fit=Math.min(availableX/Math.max(1,projected(right)),availableY/Math.max(1,projected(up)));
    const stable=Math.min(this.width*.88,this.height*.966)/span;
    const scale=(flat ? fit : Math.min(fit,stable))*this.zoom;
    return {right,up,toward:[cy*cp,sy*cp,sp],center,scale,
      screen:[this.width/2+this.pan[0],this.height*.51+this.pan[1]],span};
  };
  ModelViewport.prototype.project = function (p,camera) { var c=camera || this._camera || this.camera(), v=sub(p,c.center); return {x:c.screen[0]+dot(v,c.right)*c.scale,y:c.screen[1]-dot(v,c.up)*c.scale,z:dot(v,c.toward)}; };
  // Reuse the projected vertex records during orbit, pan and zoom. At the
  // mesh limit, projecting via map/sub would allocate 120,000 objects a frame.
  function projectVertices(view,c) {
    const src=view.scene.vertices, out=view.projected, center=c.center;
    const r=c.right, u=c.up, t=c.toward;
    out.length=src.length;
    for(let i=0;i<src.length;i++){
      const v=src[i], x=v[0]-center[0], y=v[1]-center[1], z=v[2]-center[2];
      const p=out[i] || (out[i]={x:0,y:0,z:0});
      p.x=c.screen[0]+(x*r[0]+y*r[1]+z*r[2])*c.scale;
      p.y=c.screen[1]-(x*u[0]+y*u[1]+z*u[2])*c.scale;
      p.z=x*t[0]+y*t[1]+z*t[2];
    }
  }
  ModelViewport.prototype.line = function (a,b,color,width,dash) { var ctx=this.ctx; ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.strokeStyle=color; ctx.lineWidth=width || 1; if (dash) ctx.setLineDash(dash); ctx.stroke(); if (dash) ctx.setLineDash([]); };
  ModelViewport.prototype.renderGround = function (c) {
    var ctx=this.ctx,b=this.scene.bounds, span=b ? Math.max.apply(null,b.size) : 600, step=niceStep(span/7), cx=b ? b.center[0] : 0,cy=b ? b.center[1] : 0,z=b ? b.min[2] : -180, radius=step*8, self=this;
    if (Math.abs(Math.sin(this.pitch)) < 0.03) return;
    if(!this.options.inspection)for (var i=-8;i<=8;i++) { var alpha=(1-Math.abs(i)/10)*0.13; this.line(this.project([cx+i*step,cy-radius,z],c),this.project([cx+i*step,cy+radius,z],c),'rgba(121,134,135,'+alpha+')',0.65); this.line(this.project([cx-radius,cy+i*step,z],c),this.project([cx+radius,cy+i*step,z],c),'rgba(121,134,135,'+alpha+')',0.65); }
    if (!b || this.pitch<0) return;
    var center=this.project([cx,cy,z],c), radiusX=Math.max(span*.68*c.scale,10);
    const slope=Math.abs(Math.sin(this.pitch));
    function shadow(p,r,alpha) {
      ctx.save();ctx.translate(p.x,p.y);ctx.scale(r,Math.max(r*slope*.8,1));
      const fade=ctx.createRadialGradient(0,0,0,0,0,1);
      fade.addColorStop(0,'rgba(38,28,17,'+alpha+')');
      fade.addColorStop(.52,'rgba(45,38,23,'+(alpha*.43)+')');
      fade.addColorStop(1,'rgba(50,43,35,0)');
      ctx.fillStyle=fade;ctx.beginPath();ctx.arc(0,0,1,0,Math.PI*2);ctx.fill();ctx.restore();
    }
    shadow(center,radiusX,.21);
    for(const part of this.scene.parts) {
      if(part.bounds.min[2]>z+.006*span)continue;
      const base=part.footprint;
      if(!base)continue;
      const r=Math.max(base.size[0],base.size[1])*.96*c.scale;
      shadow(this.project(base.center,c),Math.max(5,r),.33);
    }
  };
  ModelViewport.prototype.drawDimensions = function (c) {
    const box=this.scene.bounds;if (!box)return;
    const ctx=this.ctx, min=box.min,max=box.max, center=this.project(box.center,c);
    const width=this.width,height=this.height;
    const corner=(axis,dir)=>dir<0 ? min[axis] : max[axis];
    const low=axis=>corner(axis,-c.up[axis]);
    const left=axis=>corner(axis,-c.right[axis]);
    const floor=low(2);
    // Project the silhouette edges of the 3D bounding box, then offset the
    // witness lines in screen space. The height stays outside the chair back.
    const anchors=[
      [0,low(1),floor],
      [Math.abs(c.up[0])<1e-6 ? max[0] : low(0),0,floor],
      [left(0),left(1),0]
    ];
    const labels=[];
    ctx.save(); ctx.font='500 11px "Segoe UI", sans-serif';
    ctx.textAlign='center'; ctx.textBaseline='middle';
    for(let i=0; i<3; i++) {
      const lo=anchors[i].slice(),hi=lo.slice();
      lo[i]=min[i]; hi[i]=max[i];
      const a=this.project(lo,c),b=this.project(hi,c),length=Math.hypot(b.x-a.x,b.y-a.y);
      if(length<42)continue;
      const vx=(b.x-a.x)/length,vy=(b.y-a.y)/length;
      const sign=(a.y-center.y)*vx-(a.x-center.x)*vy<0?-1:1;
      const nx=-vy*sign,ny=vx*sign, gap=i===2 ? 20 : 12;
      const offset=(p,n)=>({x:p.x+nx*n,y:p.y+ny*n});
      const start=offset(a,gap),end=offset(b,gap);
      const x=(start.x+end.x)/2,y=(start.y+end.y)/2;
      const text='WDH'[i]+' '+fmt(box.size[i]), w=ctx.measureText(text).width+10;
      if(x<w/2+3 || x>width-w/2-3 || y<14 || y>height-13)continue;
      if(labels.some(l=>Math.abs(l.x-x)<(l.w+w)/2+2&&Math.abs(l.y-y)<19))continue;
      labels.push({x,y,w,text});
      this.line(start,end,'rgba(74,92,86,.66)',.85);
      for(const pt of [a,b]) {
        this.line(offset(pt,3),offset(pt,gap+4),'rgba(77,91,85,.42)',.8);
        this.line(offset(pt,gap-3),offset(pt,gap+3),'#697c74',1.15);
      }
    }
    for(const l of labels) {
      ctx.fillStyle='rgba(241,244,240,.96)';
      ctx.fillRect(l.x-l.w/2,l.y-8,l.w,16);
      ctx.fillStyle='#465951';ctx.fillText(l.text,l.x,l.y);
    }
    ctx.restore();
  };
  ModelViewport.prototype.drawAxes = function (c) {
    var ctx=this.ctx,origin={x:30,y:this.height-32},colors=['#bf746c','#6c9a80','#779fc0'],labels=['X','Y','Z'];
    ctx.save();ctx.font='9px system-ui, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    for(var i=0;i<3;i++){var v=[0,0,0];v[i]=1;var end={x:origin.x+dot(v,c.right)*17,y:origin.y-dot(v,c.up)*17};this.line(origin,end,colors[i],1.4);ctx.fillStyle=colors[i];ctx.fillText(labels[i],end.x+(end.x-origin.x)*0.35,end.y+(end.y-origin.y)*0.35);}
    ctx.restore();
  };
  ModelViewport.prototype.drawSelection = function(c) {
    if(!this.selectedPart)return;var part=this.scene.parts.find(function(p){return p.id===this.selectedPart;},this);if(!part)return;
    var b=part.bounds,pad=Math.max(c.span*0.007,0.1),min=b.min.map(function(v){return v-pad;}),max=b.max.map(function(v){return v+pad;});
    var pts=[[min[0],min[1],min[2]],[max[0],min[1],min[2]],[max[0],max[1],min[2]],[min[0],max[1],min[2]],[min[0],min[1],max[2]],[max[0],min[1],max[2]],[max[0],max[1],max[2]],[min[0],max[1],max[2]]].map(function(p){return this.project(p,c);},this);
    [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]].forEach(function(e){this.line(pts[e[0]],pts[e[1]],'rgba(41,127,95,0.92)',1,[3,3]);},this);
  };
  // Interpolate a lighting value at each triangle corner, sharing normals only
  // across shallow creases. The geometry exported to SketchUp is never modified.
  function prepareShading(scene) {
    const incident = scene.vertices.map(() => []);
    const light = norm([-.5,-.62,1]), fill = norm([.75,-.15,.56]);
    const shades = new Float32Array(scene.triangles.length*6);
    const partIndex = new Map(scene.parts.map((part,i) => [part.id,i+1]));
    const owners = new Uint8Array(scene.triangles.length);
    for (const face of scene.triangles) {
      for (const i of face.indices) incident[i].push(face.normal);
    }
    function shade(nx,ny,nz) {
      const main = nx*light[0]+ny*light[1]+nz*light[2];
      const bounce = nx*fill[0]+ny*fill[1]+nz*fill[2];
      return .49 + .43*Math.max(0,main) + .12*Math.max(0,bounce) + .06*nz;
    }
    scene.triangles.forEach((face,index) => {
      owners[index] = partIndex.get(face.partId);
      for(let j=0; j<3; ++j) {
        const neighbors = incident[face.indices[j]];
        let x=0,y=0,z=0;
        // Cap the work for high-valence imported triangle fans.
        if (neighbors.length>48) [x,y,z]=face.normal;
        else for (const n of neighbors) {
          if(dot(n,face.normal)>.5) { x+=n[0]; y+=n[1]; z+=n[2]; }
        }
        const len=Math.sqrt(x*x+y*y+z*z)||1;
        shades[index*6+j] = shade(x/len,y/len,z/len);
        shades[index*6+j+3] = shade(-x/len,-y/len,-z/len);
      }
    });
    return {scene,shades,owners};
  }

  // A valid mesh can include thousands of overlapping faces. Bound the pixel
  // work per frame even on a close-up of such an import.
  function workScale(view, moving) {
    const pts=view.projected, faces=view.scene.triangles;
    if(faces.length<96)return 2;
    let area=0;
    for(const {indices} of faces) {
      const a=pts[indices[0]], b=pts[indices[1]], c=pts[indices[2]];
      const w=Math.min(view.width,Math.max(a.x,b.x,c.x))-Math.max(0,Math.min(a.x,b.x,c.x));
      const h=Math.min(view.height,Math.max(a.y,b.y,c.y))-Math.max(0,Math.min(a.y,b.y,c.y));
      if(w>0 && h>0)area+=w*h;
    }
    return Math.sqrt((moving?8000000:27000000)/Math.max(area,1));
  }

  // The render target is transparent. Drawing the background and labels on the
  // presentation canvas keeps the grid and text crisp when the model is moving.
  function surface(view) {
    const doc = view.canvas.ownerDocument;
    const movable = doc && doc.createElement;
    const moving = view.drag && view.drag.moved;
    const glassCount=view.scene.parts.filter(p=>p.opacity<1).length;
    // Each transparent part needs one depth and one light value per pixel.
    // Bound those buffers independently from the triangle budget.
    const maxPixels = Math.min(moving ? 260000 : 1350000, 4800000/Math.max(1,glassCount));
    const scale = movable ? Math.min(2, workScale(view,moving), Math.sqrt(maxPixels/(view.width*view.height))) : view.dpr;
    const w = Math.max(1,Math.round(view.width*scale)), h = Math.max(1,Math.round(view.height*scale));
    let target = view.buffer;
    if(!target || target.w!==w || target.h!==h) {
      let canvas = null, ctx = view.ctx;
      if (movable) {
        canvas=doc.createElement('canvas');
        canvas.width=w; canvas.height=h;
        ctx=canvas.getContext('2d');
      }
      if(!ctx || typeof ctx.putImageData!=='function' ||
        typeof ctx[canvas?'createImageData':'getImageData']!=='function')return null;
      // Some embed/test contexts expose only the Canvas path API.
      const pixels = canvas ? ctx.createImageData(w,h) : ctx.getImageData(0,0,w,h);
      if(!(pixels && pixels.data && pixels.data.length===4*w*h))return null;
      target={w,h,canvas,ctx,pixels,depth:new Float32Array(w*h),parts:new Uint8Array(w*h)};
      view.buffer=target;
    } else if (target.canvas) target.pixels.data.fill(0);
    else target.pixels=target.ctx.getImageData(0,0,w,h);
    target.depth.fill(-Infinity);
    target.parts.fill(0);
    if(!glassCount)target.glass=null;
    else {
      if(!target.glass || target.glass.length!==glassCount) {
        target.glass=Array.from({length:glassCount},()=>({
          depth:new Float32Array(w*h), light:new Float32Array(w*h)
        }));
      }
      for(const layer of target.glass)layer.depth.fill(-Infinity);
    }
    return target;
  }

  // Estimate contact shading from opposing samples of the finished depth field.
  // Slopes cancel in the sum. Large discontinuities do not cast contact shadows.
  function contacts(target,scale) {
    const {w,h,depth,parts}=target, rgba=target.pixels.data;
    const radius=Math.max(2,Math.round(4*scale));
    for(let y=radius;y<h-radius;y++) {
      for(let i=y*w+radius, last=(y+1)*w-radius;i<last;i++) {
        if(!parts[i])continue;
        const z=depth[i];
        let occluded=0;
        for(let j=0;j<6;j++) {
          const offset = j===0 ? 2 : j===1 ? 2*w : j===2 ? radius : j===3 ? radius*w :
            j===4 ? radius*(w+1) : radius*(w-1);
          const a=depth[i+offset]-z,b=depth[i-offset]-z;
          const step = j<2 ? 2 : radius;
          if(a+b > .6*step && Math.max(a,b) < 6*radius) occluded++;
        }
        if(!occluded)continue;
        const f=1-occluded*.047;
        rgba[i*4]*=f; rgba[i*4+1]*=f; rgba[i*4+2]*=f;
      }
    }
  }

  // A pane should tint the scene once, even at a shared triangle edge or
  // where its back surface is visible. Each layer holds the nearest surface
  // of one part. Depth sorting at the pixel handles crossing panes.
  function compositeGlass(target,left,top,right,bottom) {
    const {w,glass,depth,parts}=target, rgba=target.pixels.data;
    const order=new Array(glass.length);
    for(let y=top;y<=bottom;y++)for(let p=y*w+left,last=y*w+right;p<=last;p++) {
      let count=0;
      for(const layer of glass) {
        const z=layer.depth[p];
        if(z<=depth[p])continue;
        let j=count++;
        while(j>0 && order[j-1].depth[p]>z) {
          order[j]=order[j-1];
          j--;
        }
        order[j]=layer;
      }
      if(!count)continue;
      const i=4*p;
      let alpha=rgba[i+3]/255, r=rgba[i]*alpha, g=rgba[i+1]*alpha, b=rgba[i+2]*alpha;
      for(let k=0;k<count;k++) {
        const layer=order[k], {color,opacity}=layer.part;
        const a=1-opacity, s=layer.light[p]*(layer.selected ? .66 : 1);
        r=r*a+opacity*(color[0]*s+(layer.selected?39:13));
        g=g*a+opacity*(color[1]*s+(layer.selected?85:13));
        b=b*a+opacity*(color[2]*s+(layer.selected?69:13));
        alpha=alpha*a+opacity;
      }
      rgba[i]=r/alpha; rgba[i+1]=g/alpha; rgba[i+2]=b/alpha; rgba[i+3]=255*alpha;
      const nearest=order[count-1];
      parts[p]=nearest.owner;
      depth[p]=nearest.depth[p];
    }
  }

  function rasterize(view,c,target) {
    const {w,h,depth,parts}=target, rgba=target.pixels.data;
    const sx=w/view.width, sy=h/view.height, pts=view.projected;
    if(!view.shading || view.shading.scene!==view.scene) view.shading=prepareShading(view.scene);
    const {shades,owners}=view.shading, faces=view.scene.triangles;
    const wire=view.wireframe;
    const layers=[];
    let left=w,top=h,right=-1,bottom=-1;
    if(target.glass) {
      let next=0;
      view.scene.parts.forEach((part,j)=>{
        if(!(part.opacity<1))return;
        const layer=target.glass[next++];
        layer.owner=j+1;
        layer.part=part;
        layer.selected=part.id===view.selectedPart;
        layers[layer.owner]=layer;
      });
    }
    for(let i=0; i<faces.length; ++i) {
      const face=faces[i], ids=face.indices, a=pts[ids[0]], b=pts[ids[1]], d=pts[ids[2]];
      const x0=a.x*sx, y0=a.y*sy, x1=b.x*sx, y1=b.y*sy, x2=d.x*sx, y2=d.y*sy;
      const minX=Math.max(0,Math.floor(Math.min(x0,x1,x2)));
      const minY=Math.max(0,Math.floor(Math.min(y0,y1,y2)));
      const maxX=Math.min(w-1,Math.floor(Math.max(x0,x1,x2)));
      const maxY=Math.min(h-1,Math.floor(Math.max(y0,y1,y2)));
      if(maxX<minX || maxY<minY)continue;
      const area=(x1-x0)*(y2-y0)-(x2-x0)*(y1-y0);
      if(Math.abs(area)<1e-8)continue;
      const ux=(y2-y0)/area, uy=(x0-x2)/area, vx=(y0-y1)/area, vy=(x1-x0)/area;
      const u0=ux*(minX+.5-x0), v0=vx*(minX+.5-x0);
      const offset=i*6+(area>0 ? 3 : 0), sa=shades[offset], su=shades[offset+1]-sa, sv=shades[offset+2]-sa;
      const za=a.z*c.scale*sx, zu=(b.z-a.z)*c.scale*sx, zv=(d.z-a.z)*c.scale*sx;
      const selected=face.partId===view.selectedPart, k=selected ? .66 : 1;
      const glass=layers[owners[i]];
      const zBuffer=glass ? glass.depth : depth;
      if(glass) {
        left=Math.min(left,minX); top=Math.min(top,minY);
        right=Math.max(right,maxX); bottom=Math.max(bottom,maxY);
      }
      const r=face.color[0]*k,g=face.color[1]*k,blue=face.color[2]*k;
      const tile=face.finishMap&&!view.options.marked?.has(face.partId)?face.finishMap:null;
      const line=.32*sx;
      const edgeU=wire ? line*Math.sqrt(ux*ux+uy*uy) : 0;
      const edgeV=wire ? line*Math.sqrt(vx*vx+vy*vy) : 0;
      const edgeW=wire ? line*Math.sqrt((ux+vx)**2+(uy+vy)**2) : 0;
      // Slender rods, spokes and long fan triangles cover only a fraction
      // of their bounding box. Clip wide rows to the three edge half-planes.
      const clip=maxX-minX>24, wx=-ux-vx;
      for(let y=minY;y<=maxY;++y) {
        let u=u0+uy*(y+.5-y0), v=v0+vy*(y+.5-y0);
        let first=minX, last=maxX;
        if(clip) {
          let from=0,to=maxX-minX;
          if(ux>0)from=Math.max(from,(-1e-7-u)/ux);
          if(ux<0)to=Math.min(to,(-1e-7-u)/ux);
          if(vx>0)from=Math.max(from,(-1e-7-v)/vx);
          if(vx<0)to=Math.min(to,(-1e-7-v)/vx);
          if(wx>0)from=Math.max(from,(u+v-1.0000001)/wx);
          if(wx<0)to=Math.min(to,(u+v-1.0000001)/wx);
          if(from>to+1)continue;
          // Round outwards; the original per-sample tests decide edge pixels.
          const skip=Math.floor(from);
          first+=skip; last=minX+Math.ceil(to);
          u+=ux*skip; v+=vx*skip;
        }
        for(let p=y*w+first,end=y*w+last;p<=end;++p,u+=ux,v+=vx) {
          if(u< -1e-7 || v< -1e-7 || u+v>1.0000001)continue;
          const z=za+u*zu+v*zv;
          if(z<=zBuffer[p])continue;
          zBuffer[p]=z;
          let s=sa+u*su+v*sv;
          if(wire && (u<edgeU||v<edgeV||1-u-v<edgeW))s*=.46;
          if(glass){glass.light[p]=s;continue}
          parts[p]=owners[i];
          const j=p*4;
          if(tile&&!selected){
            const t=tile.uv;
            const tx=t[0][0]*(1-u-v)+t[1][0]*u+t[2][0]*v;
            const ty=t[0][1]*(1-u-v)+t[1][1]*u+t[2][1]*v;
            const index=4*((Math.floor(tx*tile.w)%tile.w+tile.w)%tile.w+((Math.floor(-ty*tile.h)%tile.h+tile.h)%tile.h)*tile.w);
            rgba[j]=tile.data[index]*s+9;rgba[j+1]=tile.data[index+1]*s+9;rgba[j+2]=tile.data[index+2]*s+9;
          }else{
            rgba[j]=r*s+(selected?39:13);
            rgba[j+1]=g*s+(selected?85:13);
            rgba[j+2]=blue*s+(selected?69:13);
          }
          rgba[j+3]=255;
        }
      }
    }
    if(!view.drag && !wire)contacts(target,sx);
    if(target.glass)compositeGlass(target,left,top,right,bottom);
    target.ctx.putImageData(target.pixels,0,0);
    if(target.canvas) view.ctx.drawImage(target.canvas,0,0,view.width,view.height);
  }

  // Path-only canvas implementations cannot accept ImageData. Preserve the
  // original drawing path there, but still use interpolated depth for picking.
  function drawPaths(view,c) {
    const ctx=view.ctx;
    const opacity=new Map(view.scene.parts.map(part=>[part.id,part.opacity??1]));
    view.renderFaces=view.scene.triangles.map(t=>{
      const points=t.indices.map(i=>view.projected[i]);
      return {points,partId:t.partId,color:t.color,normal:t.normal,depth:points[0].z+points[1].z+points[2].z};
    }).sort((a,b)=>a.depth-b.depth);
    const light=norm([-.5,-.62,1]);
    for(const face of view.renderFaces) {
      const [a,b,d]=face.points, n=face.normal;
      const s=.55+.4*Math.max(0,dot(n,c.toward)<0 ? -dot(n,light) : dot(n,light));
      ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(d.x,d.y);ctx.closePath();
      ctx.globalAlpha=opacity.get(face.partId);
      ctx.fillStyle='rgb('+face.color.map(v=>Math.round(v*s+13)).join(',')+')';ctx.fill();
      ctx.strokeStyle=view.wireframe?'rgba(41,59,52,.35)':ctx.fillStyle;ctx.lineWidth=.5;ctx.stroke();
    }
    ctx.globalAlpha=1;
  }
  ModelViewport.prototype.render = function () {
    if(this.destroyed || !this.ctx)return;
    var ctx=this.ctx,w=this.width,h=this.height,c=this.camera();this._camera=c;ctx.setTransform(this.dpr || 1,0,0,this.dpr || 1,0,0);ctx.clearRect(0,0,w,h);
    var bg=ctx.createLinearGradient(0,0,0,h);bg.addColorStop(0,this.options.backgroundTop || '#f5f6f2');bg.addColorStop(1,this.options.backgroundBottom || '#e8ede8');ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
    this.renderGround(c);projectVertices(this,c);
    const target=surface(this);
    if(target)rasterize(this,c,target);
    else drawPaths(this,c);
    this.drawnScene=this.scene;
    if(this.showDimensions)this.drawDimensions(c);this.drawSelection(c);
    if(this.options.drawOverlay)this.options.drawOverlay(this,c);
    if(this.options.inspection)return;
    this.drawAxes(c);
    ctx.save();ctx.font='10px system-ui, sans-serif';ctx.textBaseline='middle';ctx.fillStyle='#78827b';ctx.textAlign='right';ctx.fillText(this.scene.bounds ? this.scene.parts.length+' 個零件 · mm' : 'mm',w-15,h-20);
    if(!this.scene.bounds){ctx.textAlign='center';ctx.fillStyle='#87938a';ctx.font='12px system-ui, sans-serif';ctx.fillText(this.scene.warnings.length ? '模型資料無法預覽' : '模型會顯示在這裡',w/2,h/2);}
    ctx.restore();
  };
  ModelViewport.prototype.hitTest = function(x,y) {
    // Part indices in the last frame cannot identify a newly loaded scene.
    if(this.destroyed || this.drawnScene!==this.scene || x<0||y<0||x>=this.width||y>=this.height)return null;
    const target=this.buffer;
    if(target) {
      const col=Math.floor(x*target.w/this.width), row=Math.floor(y*target.h/this.height);
      const index=target.parts[row*target.w+col];
      return index && this.scene.parts[index-1] ? this.scene.parts[index-1].id : null;
    }
    let best=-Infinity, id=null;
    for(const face of this.renderFaces) {
      const [a,b,d]=face.points;
      if(!pointInTriangle({x,y},a,b,d))continue;
      const denom=(b.y-d.y)*(a.x-d.x)+(d.x-b.x)*(a.y-d.y);
      const u=((b.y-d.y)*(x-d.x)+(d.x-b.x)*(y-d.y))/denom;
      const v=((d.y-a.y)*(x-d.x)+(a.x-d.x)*(y-d.y))/denom;
      const z=d.z+u*(a.z-d.z)+v*(b.z-d.z);
      if(z>best) { best=z;id=face.partId; }
    }
    return id;
  };
  ModelViewport.prototype.destroy = function() {this.destroyed=true;this.listeners.forEach(function(l){l[0].removeEventListener(l[1],l[2],l[3]);});this.listeners=[];if(this.observer)this.observer.disconnect();if(this.frame!==null && this.viewWindow && this.viewWindow.cancelAnimationFrame)this.viewWindow.cancelAnimationFrame(this.frame);this.frame=null;this.drag=null;this.buffer=null;this.shading=null;this.drawnScene=null;this.renderFaces=[];this.projected=[];this.canvas.style.cursor='';};
  var geometry={buildRecipe:buildRecipe,bakeRecipe:bakeRecipe,meshForPart:meshForPart,transformPoint:transformPoint,bounds:bounds,identity:IDENTITY.slice(),limits:Object.assign({},LIMITS)};
  return {ModelViewport:ModelViewport,geometry:geometry};
});
