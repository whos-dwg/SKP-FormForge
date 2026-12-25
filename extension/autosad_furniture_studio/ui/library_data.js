/* Portable library items have no storage identity or canvas history. */
(function(root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./workspace.js'), require('./parametric.js'), require('./model_viewport.js').geometry);
  } else root.LibraryData = factory(root.CanvasData, root.AutosadParams, root.FurnitureGeometry);
})(typeof window !== 'undefined' ? window : globalThis, function(Canvas, Params, Geometry) {
  'use strict';
  const limit = 24 * 1024 * 1024;
  const common = ['kind', 'name', 'category'];
  const furniture = [...common, 'thumbnail', 'dimensions', 'partCount'];
  const finish = [...common, 'color', 'opacity'];
  const model = ['recipe', 'root_transform', 'parameters'];

  function check(ok, message) {
    if (!ok) throw new Error(message);
  }

  function bounded(value) {
    const json = JSON.stringify(value);
    check(json && json.length <= limit && new TextEncoder().encode(json).length <= limit, '收藏項目超過 24 MiB。');
    return value;
  }

  function label(text, max) {
    check(typeof text === 'string' && text.trim() && [...text.trim()].length <= max &&
      !/[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(text), '收藏名稱或分類格式錯誤。');
    check(!/(?:sk-|tsk_)[\w-]{12,}|Bearer\s+|(?:token|api[_-]?key|password|authorization)["']?\s*[:=]/i.test(text),
      '收藏內容疑似含有登入憑證。');
    check(!/[\\/]/.test(text), '收藏名稱、分類及零件標籤不能包含斜線或檔案路徑。');
    return text.trim();
  }

  function thumbnail(value = '') {
    if (value === '') return value;
    const prefix = 'data:image/jpeg;base64,';
    check(typeof value === 'string' && value.length <= 128 * 1024 && value.startsWith(prefix),
      '收藏縮圖須為 128 KiB 以內的 JPEG。');
    const data = value.slice(prefix.length);
    check(data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data), '收藏縮圖編碼無效。');
    const bytes = atob(data);
    check(bytes.startsWith('\xff\xd8\xff') && bytes.endsWith('\xff\xd9'), '收藏縮圖不是 JPEG。');
    return value;
  }

  function dimensions(values, count) {
    check(Array.isArray(values) && values.length === 3 && Array.from(values).every(n => Number.isFinite(n) && n > 0) &&
      Number.isSafeInteger(count) && count > 0, '家具尺寸或零件數無效。');
    return {dimensions: [...values], partCount: count};
  }

  function clean(value, summary = false) {
    const kind = value?.kind;
    check(kind === 'finish' || kind === 'furniture', '收藏類型無效。');
    const allowed = kind === 'finish' ? finish : summary ? furniture : [...furniture, ...model];
    check(!Array.isArray(value) && Object.keys(value).every(key => allowed.includes(key)), '收藏項目含有不支援的欄位。');
    bounded(value);
    const base = {kind, name: label(value.name, 80), category: label(value.category, 32)};
    if (kind === 'finish') {
      const {color, opacity} = value;
      check(typeof color === 'string' && /^#[a-f\d]{6}$/i.test(color) &&
        Number.isFinite(opacity) && opacity >= 0.05 && opacity <= 1, '材質顏色或不透明度無效。');
      return {...base, color: color.toLowerCase(), opacity};
    }
    base.thumbnail = thumbnail(value.thumbnail);
    if (summary) return {...base, ...dimensions(value.dimensions, value.partCount)};
    const item = Canvas.validate(value.recipe, value.root_transform);
    label(item.recipe.name, 120);
    for (const part of item.recipe.parts) {
      check(!Object.hasOwn(part, 'pbr_textures'), '收藏不能包含 PBR 貼圖路徑。');
      label(part.id, 64);
      label(part.name, 120);
      if (part.material_group) label(part.material_group, 64);
    }
    if (Object.hasOwn(value, 'parameters')) {
      check(typeof value.parameters?.family === 'string', '家具參數無效。');
      item.parameters = Params.validate(value.parameters);
    }
    const scene = Geometry.buildRecipe(item.recipe, item.root_transform);
    check(!scene.warnings.length && scene.parts.length === item.recipe.parts.length, '無法完整建立家具模型。');
    return bounded({...base, ...dimensions(scene.dimensions, scene.parts.length), ...item});
  }

  function validate(item) { return clean(item); }

  function pack(record) {
    const {id, createdAt, ...item} = record;
    return validate(item);
  }

  function unpack(obj) { return validate(obj); }

  function validId(id) {
    check(typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id), '收藏 ID 無效。');
    return id;
  }

  function read(record, summary, expectedId) {
    check(record, '找不到收藏項目。');
    const {id, createdAt, ...item} = record;
    validId(id);
    check((expectedId === undefined || id === expectedId) && typeof createdAt === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(createdAt) && Number.isFinite(Date.parse(createdAt)),
      '收藏識別資料無效。');
    return {id, createdAt, ...clean(item, summary)};
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      check(globalThis.indexedDB, '此環境無法使用 IndexedDB 收藏。');
      const req = indexedDB.open('AutosadModelCanvasLibrary', 1);
      req.onupgradeneeded = () => {
        for (const store of ['meta', 'records']) req.result.createObjectStore(store, {keyPath:'id'});
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
  }

  // Resolve writes only after the transaction commits, including quota checks.
  async function local(action, {id, item}) {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const list = action === 'library_list', get = action === 'library_get';
        const tx = db.transaction(list ? ['meta'] : get ? ['records'] : ['meta', 'records'],
          list || get ? 'readonly' : 'readwrite');
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error || new Error('收藏操作未完成。'));
        try {
          if (list) {
            const req = tx.objectStore('meta').getAll();
            req.onsuccess = () => { result = {items:req.result}; };
          } else if (get) {
            const req = tx.objectStore('records').get(id);
            req.onsuccess = () => { result = {item:req.result}; };
          } else if (action === 'library_add') {
            const record = {...item, id:crypto.randomUUID(), createdAt:new Date().toISOString()};
            const {recipe, root_transform, parameters, ...meta} = record;
            tx.objectStore('records').add(record);
            tx.objectStore('meta').add(meta);
            result = {item:meta};
          } else {
            const meta = tx.objectStore('meta');
            const req = meta.count(id);
            req.onsuccess = () => { result = {removed:req.result === 1}; };
            meta.delete(id);
            tx.objectStore('records').delete(id);
          }
        } catch (error) {
          tx.abort();
          reject(error);
        }
      });
    } finally {
      db.close();
    }
  }

  function create(request = null) {
    const call = typeof request === 'function' ? request : local;
    return {
      async list() {
        const {items} = await call('library_list', {});
        check(Array.isArray(items), '收藏清單無效。');
        return items.map(item => read(item, true)).sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      },
      async get(id) {
        return read((await call('library_get', {id:validId(id)})).item, false, id);
      },
      async add(item) {
        return read((await call('library_add', {item:validate(item)})).item, true);
      },
      async remove(id) {
        check((await call('library_remove', {id:validId(id)})).removed === true, '未能刪除收藏項目。');
        return true;
      }
    };
  }
  return {validate, pack, unpack, create};
});
