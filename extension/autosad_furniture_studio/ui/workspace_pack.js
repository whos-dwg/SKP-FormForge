/* Stored form of a canvas document (version 2). Every distinct mesh array is
 * written once as deflated little-endian binary; recipes refer to it by index.
 * Lossless. Keep in sync with workspace_store.rb. The expanded document still
 * has to pass CanvasData.workspace: this module only bounds the expansion. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkspacePack = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const MAX_BYTES = 24 * 1024 * 1024;
  const MAX_VERSIONS = 40, MAX_PARTS = 96;
  const MAX_BLOBS = (MAX_VERSIONS + 1) * MAX_PARTS * 3;
  // Vertices + triangles + UVs over every version, counted before expansion.
  const MAX_ELEMENTS = 8000000;
  const MAX_RECIPE_VERTICES = 60000, MAX_RECIPE_FACES = 100000;
  // width: numbers per row; bytes: per number; rows: largest single mesh.
  const KINDS = {
    v: { key: 'vertices', width: 3, bytes: 8, rows: 30000 },
    f: { key: 'faces', width: 3, bytes: 2, rows: 60000 },
    uv: { key: 'uvs', width: 2, bytes: 8, rows: 30000 }
  };
  const SLOTS = Object.keys(KINDS);
  const fail = message => { throw new Error(message); };
  const broken = () => fail('畫布的網格資料損毀或格式不符。');
  const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const isPacked = doc => object(doc) && doc.format === 'autosad-model-canvas' && doc.version === 2;

  // Faces are stored as differences from the previous index (mod 65536).
  function encode(kind, rows) {
    const { width, bytes } = KINDS[kind];
    const out = new Uint8Array(rows.length * width * bytes), view = new DataView(out.buffer);
    let offset = 0, previous = 0;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== width) broken();
      for (const n of row) {
        if (kind === 'f') { view.setUint16(offset, (n - previous) & 0xffff, true); previous = n; }
        // Match the JSON form, which writes negative zero as zero.
        else view.setFloat64(offset, n === 0 ? 0 : n, true);
        offset += bytes;
      }
    }
    return out;
  }

  function decode(kind, raw) {
    const { width, bytes } = KINDS[kind];
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    let offset = 0, previous = 0;
    return Array.from({ length: raw.length / (width * bytes) }, () => Array.from({ length: width }, () => {
      const n = kind === 'f' ? (previous = (previous + view.getUint16(offset, true)) & 0xffff) : view.getFloat64(offset, true);
      offset += bytes;
      return n;
    }));
  }

  function binary(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    return text;
  }

  // Streams zlib data and stops as soon as the output passes the limit.
  async function transform(bytes, Stream, limit) {
    if (typeof Stream !== 'function') fail('此瀏覽器不支援畫布壓縮功能，請改用新版 Chrome 或 SketchUp 2025。');
    const reader = new Blob([bytes]).stream().pipeThrough(new Stream('deflate')).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) { await reader.cancel(); broken(); }
      chunks.push(value);
    }
    const out = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    return out;
  }

  const recipes = doc => [doc.recipe, ...(Array.isArray(doc.history) ? doc.history.map(e => e && e.recipe) : [])];
  const meshes = recipe => object(recipe) && Array.isArray(recipe.parts) ?
    recipe.parts.filter(p => object(p) && p.kind === 'mesh') : [];

  function mapRecipes(doc, convert) {
    return { ...doc,
      recipe: convert(doc.recipe),
      history: doc.history.map(entry => ({ ...entry, recipe: convert(entry.recipe) })) };
  }
  const mapMeshes = (recipe, convert) => !object(recipe) ? recipe : { ...recipe,
    parts: recipe.parts.map(p => object(p) && p.kind === 'mesh' ? convert(p) : p) };

  /* Takes the output of CanvasData.workspace. A document without meshes stays
   * in the version 1 form, which earlier releases can still open. */
  async function pack(doc) {
    let stored = doc;
    if (recipes(doc).some(r => meshes(r).length)) {
      const index = new Map(), pending = [];
      const reference = (kind, rows) => {
        const raw = encode(kind, rows), key = kind + binary(raw);
        if (!index.has(key)) {
          index.set(key, pending.length);
          pending.push({ kind, n: rows.length, raw });
        }
        return index.get(key);
      };
      stored = mapRecipes(doc, recipe => mapMeshes(recipe, part => {
        const out = { ...part };
        for (const kind of SLOTS) {
          const key = KINDS[kind].key;
          if (part[key] != null) out[key] = reference(kind, part[key]);
        }
        return out;
      }));
      stored.version = 2;
      stored.blobs = [];
      for (const { kind, n, raw } of pending) {
        stored.blobs.push({ kind, n, data: btoa(binary(await transform(raw, globalThis.CompressionStream, Infinity))) });
      }
    }
    if (new Blob([JSON.stringify(stored)]).size > MAX_BYTES) fail('畫布超過 24 MB，請減少參考圖片或版本。');
    return stored;
  }

  // Check every blob header and reference before inflating anything.
  function inspect(doc) {
    const blobs = doc.blobs;
    if (!Array.isArray(blobs) || blobs.length > MAX_BLOBS) broken();
    if (!Array.isArray(doc.history) || doc.history.length > MAX_VERSIONS) fail('版本紀錄最多 40 版。');
    for (const blob of blobs) {
      if (!object(blob) || Object.keys(blob).sort().join() !== 'data,kind,n' || !SLOTS.includes(blob.kind)) broken();
      const { width, bytes, rows } = KINDS[blob.kind];
      // Deflate grows incompressible input by only a few bytes per block.
      const longest = Math.ceil((blob.n * width * bytes * 1.01 + 64) / 3) * 4;
      if (!Number.isInteger(blob.n) || blob.n < 1 || blob.n > rows || typeof blob.data !== 'string' ||
          blob.data.length > longest) broken();
    }
    const used = new Set();
    let total = 0;
    for (const recipe of recipes(doc)) {
      if (recipe === null || recipe === undefined) continue;
      if (!object(recipe) || !Array.isArray(recipe.parts) || recipe.parts.length > MAX_PARTS) broken();
      const count = { v: 0, f: 0, uv: 0 };
      for (const part of meshes(recipe)) {
        for (const kind of SLOTS) {
          const ref = part[KINDS[kind].key];
          if (ref == null && kind === 'uv') continue;
          if (!Number.isInteger(ref) || ref < 0 || ref >= blobs.length || blobs[ref].kind !== kind) {
            fail('畫布參照了不存在或類型不符的網格資料。');
          }
          used.add(ref);
          count[kind] += blobs[ref].n;
        }
      }
      if (count.v > MAX_RECIPE_VERTICES || count.f > MAX_RECIPE_FACES) {
        fail('模型超出 60,000 個頂點或 100,000 個三角面的限制，請減少分段或零件。');
      }
      total += count.v + count.f + count.uv;
      if (total > MAX_ELEMENTS) fail('版本的網格資料總量超過上限（800 萬筆頂點、面與 UV），請刪除部分版本。');
    }
    if (used.size !== blobs.length) broken();
  }

  /* Returns the version 1 form. Anything that is not a packed document is
   * returned unchanged for CanvasData.workspace to accept or reject. */
  async function unpack(doc) {
    if (!isPacked(doc)) return doc;
    inspect(doc);
    const rows = [];
    for (const { kind, n, data } of doc.blobs) {
      const size = n * KINDS[kind].width * KINDS[kind].bytes;
      let raw;
      try {
        const packed = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        raw = await transform(packed, globalThis.DecompressionStream, size);
      } catch (error) {
        if (/瀏覽器/.test(error.message)) throw error;
        broken();
      }
      if (raw.length !== size) broken();
      rows.push(decode(kind, raw));
    }
    const out = mapRecipes(doc, recipe => mapMeshes(recipe, part => {
      const full = { ...part };
      for (const kind of SLOTS) {
        const key = KINDS[kind].key;
        if (part[key] != null) full[key] = rows[part[key]];
      }
      return full;
    }));
    out.version = 1;
    delete out.blobs;
    return out;
  }

  return { pack, unpack, isPacked };
});
