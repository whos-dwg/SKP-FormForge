'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {spawnSync} = require('node:child_process');
const ui = path.join(__dirname, '../extension/autosad_furniture_studio/ui');
const {workspace} = require(path.join(ui, 'workspace.js'));
const {pack, unpack, isPacked} = require(path.join(ui, 'workspace_pack.js'));
const {boot} = require('./browser_fixture.cjs');
const MiB = 1024 * 1024;

// Irrational coordinates: the worst case for lossless compression.
function grid(cols, rows, seed = 1) {
  const vertices = [], uvs = [], faces = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) {
    vertices.push([x * Math.PI * seed, y * Math.E * seed, Math.sin(x * y + seed) * seed]);
    uvs.push([x / cols / seed, y / rows / seed]);
  }
  const stride = cols + 1;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const a = y * stride + x;
    faces.push([a, a + 1, a + stride + 1], [a, a + stride + 1, a + stride]);
  }
  return {vertices, uvs, faces};
}
const model = (seed = 1, cols = 3, rows = 2) => ({version: 1, unit: 'mm', name: '網格椅', parts: [
  {id: 'seat', kind: 'mesh', material_group: '木材', ...grid(cols, rows, seed)},
  {id: 'leg', kind: 'box', size: [40, 40, 400]}
]});
function project(recipes, changes = {}) {
  return {format: 'autosad-model-canvas', version: 1, title: '網格研究', updatedAt: '2026-12-24T00:00:00.000Z',
    history: recipes.map((recipe, i) => ({seq: i + 1, title: '版本 ' + (i + 1), recipe})),
    recipe: recipes.at(-1), activeSeq: recipes.length, ...changes};
}
const size = value => Buffer.byteLength(JSON.stringify(value));
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

// Ruby reads, validates and rewrites the file exactly as the extension does.
function throughRuby(stored) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'autosad-pack-'));
  try {
    const input = path.join(directory, 'in.autosad.json'), output = path.join(directory, 'out.autosad.json');
    fs.writeFileSync(input, JSON.stringify(stored));
    const result = spawnSync('ruby', ['-e',
      "require './extension/autosad_furniture_studio/workspace_store';" +
      's=Autosad::FurnitureStudio::WorkspaceStore; s.write(ARGV[1], s.read(ARGV[0]))', input, output],
    {cwd: path.resolve(__dirname, '..'), encoding: 'utf8'});
    if (result.error?.code === 'ENOENT') return null;
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return JSON.parse(fs.readFileSync(output, 'utf8'));
  } finally {
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

test('documents without meshes keep the version 1 form', async () => {
  const doc = workspace(project([{version: 1, unit: 'mm', name: '方塊', parts: [{id: 'a', kind: 'box', size: [9, 9, 9]}]}]));
  assert.equal(await pack(doc), doc);
  assert.equal(await unpack(doc), doc);
  assert.equal(isPacked(doc), false);
});

test('packing stores each distinct mesh array once and is lossless', async () => {
  const doc = workspace(project([model(1), model(2), model(1)]));
  const before = JSON.stringify(doc);
  const stored = await pack(doc);
  assert.equal(JSON.stringify(doc), before);
  assert.equal(stored.version, 2);
  assert.equal(isPacked(stored), true);
  // Vertices and UVs differ between the two shapes; the topology is shared.
  assert.equal(stored.blobs.length, 5);
  assert.deepEqual(stored.history[0].recipe.parts[0], stored.history[2].recipe.parts[0]);
  const full = await unpack(JSON.parse(JSON.stringify(stored)));
  same(workspace(full), doc);
  assert.equal(full.blobs, undefined);
});

test('a browser document survives Ruby unchanged', async t => {
  const doc = workspace(project([model(1, 40, 30), model(1.5, 40, 30)]));
  const stored = await pack(doc);
  const returned = throughRuby(stored);
  if (!returned) return t.skip('Ruby is not installed');
  same(returned, stored);
  same(workspace(await unpack(returned)), doc);
});

test('twelve reshaped versions too large for version 1 save and reopen', async t => {
  const doc = workspace(project(Array.from({length: 12}, (_, i) => model(1 + i / 7, 130, 120))));
  assert.ok(size(doc) > 24 * MiB, String(size(doc)));
  const stored = await pack(doc);
  assert.ok(size(stored) < 24 * MiB, String(size(stored)));
  const returned = throughRuby(stored);
  if (!returned) return t.skip('Ruby is not installed');
  same(workspace(await unpack(returned)), doc);
});

const recorded = path.join(__dirname, '../outputs/product-4/POAENG-workshop.autosad.json');
test('the recorded four-version POAENG document packs below 10 MB', {skip: !fs.existsSync(recorded)}, async () => {
  const doc = workspace(JSON.parse(fs.readFileSync(recorded, 'utf8')));
  const stored = await pack(doc);
  assert.ok(size(stored) <= 10e6, String(size(stored)));
  same(workspace(await unpack(stored)), doc);
});

test('a stored document over the limit is refused with a clear message', async () => {
  // Images are not packed: 23.6 MiB of them leaves no room for the meshes.
  const bytes = Buffer.alloc(Math.floor(5.9 * MiB));
  bytes.write('RIFF0000WEBP');
  const image = {name: 'a.webp', mime: 'image/webp', data: bytes.toString('base64')};
  const recipes = Array.from({length: 12}, (_, i) => model(1 + i / 7, 130, 120));
  const doc = workspace(project(recipes, {images: [image, image, image]}));
  await assert.rejects(pack(doc), /超過 24 MB/);
});

test('hostile references, binary and expansion are refused', async () => {
  const stored = await pack(workspace(project([model()])));
  const bad = async (edit, pattern = /網格/) => {
    const copy = JSON.parse(JSON.stringify(stored));
    edit(copy, copy.recipe.parts[0]);
    await assert.rejects(unpack(copy), pattern);
  };
  await bad((d, p) => { p.vertices = 99; }, /不存在/);
  await bad((d, p) => { p.vertices = p.faces; }, /不存在/);
  await bad((d, p) => { p.faces = [[0, 1, 2]]; }, /不存在/);
  await bad(d => d.blobs.push({...d.blobs[0]}));
  await bad(d => { d.blobs[0].extra = 'x'; });
  await bad(d => { d.blobs[0].n = 30001; });
  await bad(d => { d.blobs[0].n += 1; });
  await bad(d => { d.blobs[0].data = '!!!!'; });
  await bad(d => { d.blobs[0].data = d.blobs[0].data.slice(0, 40); });
  await bad(d => { d.blobs[0].data = zlib.deflateSync(Buffer.alloc(5e6), {level: 9}).toString('base64'); });
  await bad(d => { d.history = Array(41).fill(d.history[0]); }, /40 版/);
  await bad(d => {
    d.blobs[0].n = 30000;
    d.recipe.parts = Array(3).fill(d.recipe.parts[0]);
  }, /60,000/);
});

test('expanded content still passes the document checks', async () => {
  const stored = await pack(workspace(project([model()])));
  const open = async changes => workspace(await unpack({...stored, ...changes}));
  await assert.rejects(open({title: 'Bearer ' + 'x'.repeat(20)}), /金鑰/);
  await assert.rejects(open({account: {}}), /未支援/);
  await assert.rejects(open({version: 3}), /未支援/);
  const nan = Buffer.alloc(12 * 3 * 8);
  nan.writeDoubleLE(NaN, 0);
  const blobs = stored.blobs.map((b, i) => i ? b : {...b, data: zlib.deflateSync(nan).toString('base64')});
  await assert.rejects(open({blobs}), /網格/);
});

test('the element total over all versions is bounded before anything is inflated', async () => {
  const blob = (kind, n) => ({kind, n, data: ''});
  const recipe = {version: 1, unit: 'mm', name: 'a', parts: [{id: 'a', kind: 'mesh', vertices: 0, faces: 1, uvs: 2}]};
  await assert.rejects(unpack({format: 'autosad-model-canvas', version: 2, title: 'a',
    history: Array(40).fill({recipe: {...recipe, parts: Array(2).fill(recipe.parts[0])}}),
    blobs: [blob('v', 30000), blob('f', 50000), blob('uv', 30000)]}), /800 萬/);
});

// The panel loads workspace_pack.js through index.html; add it here if absent.
async function panel(t, options) {
  const app = await boot(t, options);
  if (!await app.page.evaluate(() => !!window.WorkspacePack)) {
    await app.page.addScriptTag({path: path.join(ui, 'workspace_pack.js')});
  }
  await app.page.evaluate(recipes => recipes.forEach((recipe, i) => StudioCanvas.add({recipe, title: '網格 ' + i})),
    [model(1, 30, 20), model(2, 30, 20)]);
  return app;
}
async function settled(app) {
  await app.page.waitForFunction(() => !document.getElementById('saveProject').disabled);
}

test('offline HTML downloads the packed form and reopens every version', async t => {
  const app = await panel(t);
  const before = await app.snapshot();
  const [download] = await Promise.all([app.page.waitForEvent('download'), app.by('saveProject').click()]);
  const file = await download.path();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 2);
  await settled(app);
  await app.by('newProject').click();
  const chooser = app.page.waitForEvent('filechooser');
  await app.by('openProject').click();
  await (await chooser).setFiles({name: 'mesh.autosad.json', mimeType: 'application/json', buffer: fs.readFileSync(file)});
  await app.page.waitForFunction(n => StudioCanvas.snapshot().history.length === n, before.history.length);
  const after = await app.snapshot();
  same(after.history, before.history);
  same(after.recipe, before.recipe);
});

test('the SketchUp bridge sends the packed form and accepts it back from Ruby', async t => {
  const app = await panel(t, {native: true});
  const before = await app.snapshot();
  await app.by('saveProject').click();
  await app.page.waitForFunction(() => qa.requests.some(r => r.action === 'save_workspace'));
  const {workspace: sent} = (await app.requests()).find(r => r.action === 'save_workspace').payload;
  assert.equal(sent.version, 2);
  const returned = throughRuby(sent);
  if (!returned) return t.skip('Ruby is not installed');
  await settled(app);
  await app.queue('open_workspace', {workspace: returned, name: 'mesh.autosad.json'});
  await app.by('openProject').click();
  await app.page.waitForFunction(() => document.getElementById('toast').textContent.startsWith('已開啟畫布'));
  same((await app.snapshot()).history, before.history);
});
