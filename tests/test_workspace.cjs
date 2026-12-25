'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const ui = path.join(__dirname, '../extension/autosad_furniture_studio/ui');
const { validate, workspace, resize } = require(path.join(ui, 'workspace.js'));
const { geometry: G } = require(path.join(ui, 'model_viewport.js'));

function model(changes = {}) {
  return {
    version: 1, unit: 'mm', name: '桌子',
    parts: [
      {id: 'tray', kind: 'rounded_box', size: [590,350,34], radius: 13, position: [0,0,433], segments: 10},
      {id: 'leg', kind: 'cylinder', height: 416, radius: 32, position: [140,0,208]},
      {id: 'base', kind: 'box', size: [330,270,60], position: [0,0,30]},
      {id: 'pad', kind: 'ellipsoid', size: [180,80,22], position: [0,0,461], rotation: [360,0,-195]},
      {id: 'rim', kind: 'mesh', vertices: [[10,20,0],[110,20,0],[110,60,0],[10,60,0]],
       faces: [[0,1,2,3]], color: [115,155,188]}
    ], ...changes
  };
}
const image = () => ({name: 'chair.png', mime: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/iqy5xwAAAABJRU5ErkJggg=='});
const project = (changes = {}) => ({
  format: 'autosad-model-canvas', version: 1, title: '實驗',
  updatedAt: '2026-12-13T00:00:00.000Z', recipe: model(),
  images: [image()], history: [{name: '第一版', recipe: model()}],
  messages: [{role: 'user', text: '研究外框'}], ...changes
});
const mirror = [0,-1.5,0,0, -2,0,0,0, 0,0,0.8,0, 1150,-544,105,1];
const close = (a, b) => assert.ok(Math.abs(a-b) < 1e-7, a + ' != ' + b);

test('reference view roles survive a save and reject unrecognised values', () => {
  assert.deepEqual(workspace(project()).images, [image()]);
  for (const view of ['auto','front','back','side','top','bottom','detail','drawing']) {
    const images = [{...image(),view}];
    assert.deepEqual(workspace(project({images})).images, images);
  }
  for (const view of [null, false, 1, [], '', 'SIDE', 'custom']) {
    assert.throws(() => workspace(project({images:[{...image(),view}]})), /視角/);
  }
});

test('four references preserve their order and a fifth exceeds the workspace limit', () => {
  const images = ['front','side','back','top'].map(view => ({...image(), name: view + '.png', view}));
  assert.deepEqual(workspace(project({images})).images, images);
  assert.throws(() => workspace(project({images:[...images,image()]})), /參考圖片 必須包含 0 至 4 筆/);
});

test('time spent on a version survives a save and older files stay without it', () => {
  const saved = elapsed => workspace(project({history:[{name:'第一版', recipe:model(), elapsed}]})).history[0];
  assert.equal(saved(815).elapsed, 815);
  assert.equal('elapsed' in workspace(project()).history[0], false);
  for (const elapsed of [-1, 86401, '75', null, NaN]) assert.throws(() => saved(elapsed), /花費時間/);
});

test('browser and CommonJS expose the same standalone workspace API', () => {
  const context = vm.createContext({ window: {FurnitureGeometry: G}, atob, btoa });
  vm.runInContext(fs.readFileSync(path.join(ui, 'workspace.js'), 'utf8'), context);
  const api = context.window.CanvasData;
  assert.deepEqual(Object.keys(api).sort(), ['resize','validate','workspace']);
  assert.deepEqual(JSON.parse(JSON.stringify(api.workspace(project()))), workspace(project()));
});

test('primitive defaults, mesh centering, and triangulation match the authoring model', () => {
  const source = model();
  const {recipe,root_transform} = validate(source);
  assert.equal(root_transform, null);
  assert.deepEqual(recipe.parts.map(p => p.kind), ['rounded_box','cylinder','box','ellipsoid','mesh']);
  assert.equal(recipe.parts[0].segments, 12);
  assert.equal(recipe.parts[1].segments, 24);
  assert.deepEqual(recipe.parts[3].rotation, [0,0,165]);
  assert.deepEqual(recipe.parts[2].color, [190,156,112]);
  assert.deepEqual(recipe.parts[4].vertices[0], [-50,-20,0]);
  assert.deepEqual(recipe.parts[4].faces, [[0,1,2],[0,2,3]]);
  assert.deepEqual(source, model());
  assert.deepEqual(validate(recipe).recipe, recipe);
});

test('an invalid part rejects the whole import without mutating the source', () => {
  for (const changes of [
    {kind:'script'}, {kind:'__proto__'}, {color:[0,0,255.3]}, {position:null},
    {name:'bad\nname'}, {id:'leg'}, {size:[5,90,100]}, {segments:'12'},
    {segments:65}, {rotation:[0,3601,0]}, {radius:0.01}, {token:'forbidden'}
  ]) {
    const raw = model();
    Object.assign(raw.parts[0], changes);
    const before = JSON.stringify(raw);
    assert.throws(() => validate(raw));
    assert.equal(JSON.stringify(raw), before);
  }
  for (const changes of [
    {version: 2}, {unit:'cm'}, {name:''}, {parts:[]}, {parts: new Array(97).fill(model().parts[0])}
  ]) assert.throws(() => validate(model(changes)));
  const raw = model();
  raw.parts[4].faces.push([0,2,1]);
  assert.throws(() => validate(raw));
});

test('budget uses conservative Ruby rounded-box estimate including shared vertices', () => {
  const parts = Array.from({length:8}, (_,i) => ({...model().parts[0], segments:64, id:'p'+i}));
  assert.throws(() => validate(model({parts})), /100,000/);
  assert.equal(validate(model({parts:parts.slice(0,7)})).recipe.parts.length, 7);
});

test('incompatible matrices are rejected in current and historic models', () => {
  for (const [axis, value] of [[3,1e-9],[1,0],[1,Infinity],[12,-100001],[10,10001],[15,1.1]]) {
    const bad = mirror.slice();
    bad[axis] = value;
    assert.throws(() => validate(model(),bad));
    assert.throws(() => workspace(project({history:[{recipe:model(),root_transform:bad}]})));
  }
  assert.throws(() => workspace(project({recipe:null,root_transform:mirror})));
});

test('resize composes in world axes, preserving reflected rotations, center and base', () => {
  const raw = model();
  const matrix = mirror.slice();
  const before = G.buildRecipe(raw, matrix);
  const result = resize(raw, matrix, {width:850,height:775});
  const after = G.buildRecipe(result.recipe, result.root_transform);
  close(after.dimensions[0],850);
  close(after.dimensions[1],before.dimensions[1]);
  close(after.dimensions[2],775);
  close(after.bounds.center[0],before.bounds.center[0]);
  close(after.bounds.center[1],before.bounds.center[1]);
  close(after.bounds.min[2],before.bounds.min[2]);
  assert.deepEqual(result.recipe, validate(raw).recipe);
  assert.deepEqual(matrix, mirror);
  assert.deepEqual(raw, model());
  const changed = resize(raw, null, {depth:700});
  close(G.buildRecipe(changed.recipe, changed.root_transform).dimensions[1], 700);
  for (const dim of [{}, {width:0}, {depth:'abc'}, {width:true}, {length:2}, {height:10001}]) {
    assert.throws(() => resize(raw,null,dim));
  }
  assert.throws(() => resize(model({parts:[raw.parts[4]]}),null,{height:100}));
});

test('workspace normalizes earlier node and history records and returns a deep copy', () => {
  const source = project({
    nodes:[{id:'brief',x:6,y:-35}], dimensions:{width:'632',depth:null,height:''}, root_transform:mirror.slice()
  });
  const clean = workspace(source);
  assert.deepEqual(clean.nodes.brief, {x:6,y:-35});
  assert.deepEqual(clean.dimensions,{width:632});
  assert.equal(clean.history[0].title, '第一版');
  assert.equal(clean.history[0].accepted, false);
  assert.equal(clean.history[0].seq, 1);
  assert.deepEqual(workspace(clean),clean);
  clean.root_transform[1] = 0;
  clean.history[0].recipe.parts[0].size[0] = 10;
  clean.images[0].data = '';
  assert.deepEqual(source.root_transform,mirror);
  assert.deepEqual(source.history[0].recipe,model());
  assert.deepEqual(source.images[0],image());
});

test('credentials, live state, unknown keys and malformed history cannot enter a document', () => {
  for (const extra of [
    {connected:true}, {busy:false}, {account:{}}, {authorization:'value'}, {version:'1'},
    {nodes:{reference:{x:15,y:20,token:'x'}}}, {view:{zoom:0}}, {view:{x:Infinity}},
    {messages:[{role:'assistant',text:'ok',apiKey:'x'}]}, {messages:[{role:'html',text:'ok'}]},
    {messages:[{role:'user',text:'Authorization: Bearer ' + 'x'.repeat(18)}]},
    {brief:'api_key: ' + 'x'.repeat(16)},
    {images:[{...image(),executable:'path'}]}, {history:[{recipe:model(),accepted:'false'}]},
    {history:[{recipe:model({parts:[]})}]}, {history:[{recipe:model(),seq:0}]},
    {history:[{recipe:model(),seq:4},{recipe:model(),seq:4}]},
    {brief:'x'.repeat(12001)}, {history:Array(41).fill({recipe:model()})},
    {messages:Array(161).fill({role:'user',text:'ok'})}, {messages:[{role:'assistant',text:'繪'.repeat(21334)}]},
    {nodes:new Array(65).fill({})}
  ]) assert.throws(() => workspace(project(extra)));
});

test('image checks include signature, canonical padding, per-file and total UTF-8 limits', () => {
  for (const extra of [{mime:'image/jpeg'}, {data:'not valid'}, {data:'/9jx=='},
                       {data:'iVBORw0KGgp='}, {data:'iVBORw0KGgo=AAAA'}]) {
    assert.throws(() => workspace(project({images:[{...image(),...extra}]})));
  }
  const bytes = Buffer.alloc(8 * 1024 * 1024 + 1);
  bytes.write('RIFF0000WEBP');
  const webp = {name:'test.webp', mime:'image/webp', data:bytes.toString('base64')};
  assert.throws(() => workspace(project({images:[webp]})),/8 MB/);
  webp.data = bytes.subarray(0,-1).toString('base64');
  assert.equal(workspace(project({images:[webp]})).images[0].data.length, webp.data.length);
  assert.throws(() => workspace(project({images:[webp,webp,webp]})),/24 MB/);
});

test('Ruby accepts a browser workspace with edited, baked and affine-transformed geometry', t => {
  const editor = resize(model(), mirror, {width:650,height:740});
  const baked = G.bakeRecipe(editor.recipe, editor.root_transform);
  const doc = workspace(project({...editor,history:[{recipe:baked,seq:7,accepted:true}]}));
  const script = [
    "require 'json'",
    "require './extension/autosad_furniture_studio/workspace_store'",
    "doc = Autosad::FurnitureStudio::WorkspaceStore.validate(JSON.parse(STDIN.read))",
    "puts JSON.generate(Autosad::FurnitureStudio::Recipe.validate(doc.fetch('recipe')))"
  ].join(';');
  const result = spawnSync('ruby',['-e',script], {
    cwd:path.resolve(__dirname,'..'), input:JSON.stringify(doc), encoding:'utf8'
  });
  if (result.error?.code === 'ENOENT') return t.skip('Ruby is not installed');
  assert.equal(result.status,0,result.stderr || result.error?.message);
  assert.deepEqual(JSON.parse(result.stdout),doc.recipe);
});

test('cloud mesh parts preserve uvs, material_group, pbr_textures and support cloud mesh limits', () => {
  const cloudPart = {
    id: 'cushion_01',
    name: '座墊 01',
    kind: 'mesh',
    position: [0, 0, 420],
    rotation: [0, 0, 0],
    color: [188, 162, 134],
    material_group: '材質 · 亞麻布',
    vertices: [[0, 0, 0], [400, 0, 0], [400, 400, 0], [0, 400, 0]],
    faces: [[0, 1, 2], [0, 2, 3]],
    uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    pbr_textures: {
      base_color: 'C:/temp/albedo.png',
      normal: 'C:/temp/normal.webp',
      roughness: null
    }
  };
  const { recipe } = validate({ version: 1, unit: 'mm', name: '雲端椅', parts: [cloudPart] });
  assert.equal(recipe.parts[0].material_group, '材質 · 亞麻布');
  assert.deepEqual(recipe.parts[0].uvs, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  assert.deepEqual(recipe.parts[0].pbr_textures, { base_color: 'C:/temp/albedo.png', normal: 'C:/temp/normal.webp' });

  const scene = G.buildRecipe(recipe);
  assert.equal(scene.warnings.length, 0);
  assert.equal(scene.parts[0].material_group, '材質 · 亞麻布');

  // Cloud mesh (with material_group or uvs) allows >12,000 verts and >24,000 faces up to 30,000 / 60,000.
  const cols = 120, rows = 120; // 14,641 vertices, 28,800 triangles (>12k verts and >24k faces!)
  const vertices = [];
  const faces = [];
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= cols; x++) {
      vertices.push([x * 4, y * 4, 0]);
    }
  }
  const stride = cols + 1;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const a = y * stride + x;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      faces.push([a, b, c], [a, c, d]);
    }
  }
  const proceduralBig = { id: 'big_proc', kind: 'mesh', vertices, faces };
  assert.throws(() => validate({ version: 1, unit: 'mm', name: '大網格', parts: [proceduralBig] }), /budget/);

  const cloudBig = { ...proceduralBig, id: 'big_cloud', material_group: '材質 01' };
  const validCloud = validate({ version: 1, unit: 'mm', name: '雲端大網格', parts: [cloudBig] });
  assert.equal(validCloud.recipe.parts[0].vertices.length, vertices.length);
  assert.equal(validCloud.recipe.parts[0].faces.length, faces.length);
});

test('cloud mesh validation rejects mismatched uvs, invalid pbr_textures, and Tripo API keys', () => {
  const baseMesh = {
    id: 'm1', kind: 'mesh',
    vertices: [[0, 0, 0], [100, 0, 0], [100, 100, 0]],
    faces: [[0, 1, 2]]
  };
  assert.throws(() => validate({ version: 1, unit: 'mm', name: '壞 UV', parts: [{ ...baseMesh, uvs: [[0, 0], [1, 0]] }] }), /UV/);
  assert.throws(() => validate({ version: 1, unit: 'mm', name: '壞 UV 範圍', parts: [{ ...baseMesh, uvs: [[0, 0], [1001, 0], [0, 1]] }] }), /UV/);
  assert.throws(() => validate({ version: 1, unit: 'mm', name: '壞材質槽', parts: [{ ...baseMesh, material_group: 'x'.repeat(65) }] }), /材質槽/);
  assert.throws(() => validate({ version: 1, unit: 'mm', name: '壞貼圖', parts: [{ ...baseMesh, pbr_textures: { base_color: 'C:/temp/bad.exe' } }] }), /PBR/);
  assert.throws(() => validate({ version: 1, unit: 'mm', name: '壞貼圖鍵', parts: [{ ...baseMesh, pbr_textures: { emission: 'C:/temp/a.png' } }] }), /PBR/);
  assert.throws(() => workspace(project({ brief: 'my key is tsk_AbCdEf0123456789' })), /金鑰/);
  assert.throws(() => workspace(project({ messages: [{ role: 'user', text: 'use tsk_1234567890abcdef' }] })), /金鑰/);
});
