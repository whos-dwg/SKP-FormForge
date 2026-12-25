/* Portable design data only. Keep these limits in sync with recipe.rb and
 * workspace_store.rb. A renderer may skip broken parts; an importer must not. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry,require('./parametric.js'));
  } else {
    root.CanvasData = factory(root.FurnitureGeometry,root.AutosadParams);
  }
})(typeof window !== 'undefined' ? window : globalThis, function (G,Params) {
  'use strict';

  const MiB = 1024 * 1024;
  // Vertices + triangles + UVs over all versions; see workspace_pack.js.
  const MAX_ELEMENTS = 8000000;
  const GEOMETRY = ['vertices', 'faces', 'uvs'];
  const elements = model => model.parts.reduce((sum, p) =>
    sum + GEOMETRY.reduce((n, key) => n + (p[key] ? p[key].length : 0), 0), 0);
  const DIMENSIONS = ['width', 'depth', 'height'];
  const SHAPES = {
    box: ['size'],
    rounded_box: ['size', 'segments', 'radius'],
    cylinder: ['radius', 'height', 'segments'],
    ellipsoid: ['size', 'segments'],
    mesh: ['vertices', 'faces', 'uvs', 'material_group', 'pbr_textures', 'finish']
  };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const fail = message => { throw new Error(message); };

  function fields(value, allowed, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path + ' 必須是物件。');
    if (Object.keys(value).some(k => !allowed.includes(k))) fail(path + ' 包含未支援的欄位。');
  }

  function list(value, max, path, min = 0) {
    if (!Array.isArray(value) || value.length > max || value.length < min) {
      fail(path + ' 必須包含 ' + min + ' 至 ' + max + ' 筆資料。');
    }
    return value;
  }

  function number(n, min, max, path) {
    if (!Number.isFinite(n) || n < min || n > max) fail(path + ' 超出範圍，請輸入 ' + min + ' 至 ' + max + '。');
    return n;
  }

  function vector(v, min, max, path) {
    return Array.from(list(v, 3, path, 3), n => number(n, min, max, path));
  }

  function utf8Size(text) {
    // TextEncoder is not exposed in some HtmlDialog test doubles.
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).byteLength;
    let bytes = 0;
    for (const c of text) {
      const n = c.codePointAt(0);
      bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    }
    return bytes;
  }

  function string(value, max, path) {
    if (typeof value !== 'string' || value.length > max * 2 || Array.from(value).length > max ||
        /[\uD800-\uDFFF]/u.test(value) || utf8Size(value) > 64000) fail(path + ' 文字格式或長度無效。');
    // Structured state is excluded by fields(). Also catch recognizable
    // credentials accidentally pasted into a design brief or a chat message.
    if (/\bsk-[A-Za-z0-9_-]{16,}|\btsk_[A-Za-z0-9_-]{12,}|\bBearer\s+[A-Za-z0-9._~+/-]{12,}|\b(?:access_token|refresh_token|id_token|api_?key)["']?\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{12,}/i.test(value)) {
      fail(path + ' 似乎含有金鑰或登入憑證，請移除後再儲存。');
    }
    return value;
  }

  function label(value, path) {
    if (!string(value, 120, path) || /[\x00-\x1f\x7f]/.test(value) || value.length > 120) {
      fail(path + ' 必須是 1 至 120 字的名稱，不可含有控制字元。');
    }
    return value;
  }

  function transform(raw) {
    if (raw === null) return null;
    const m = Array.from(list(raw, 16, '模型變換', 16), (v, i) => {
      const limit = i < 12 ? 10000 : 100000;
      return number(v, -limit, limit, '模型變換');
    });
    if ([3, 7, 11].some(i => Math.abs(m[i]) >= 1e-9) || Math.abs(m[15] - 1) >= 1e-9) {
      fail('只支援 4×4 仿射變換。');
    }
    const det = m[0] * (m[5] * m[10] - m[9] * m[6]) -
                m[4] * (m[1] * m[10] - m[9] * m[2]) +
                m[8] * (m[1] * m[6] - m[5] * m[2]);
    if (Math.abs(det) <= 1e-9) fail('模型變換不可壓成零厚度。');
    return m;
  }

  // Conservative budgets from Recipe.mesh_budget avoid building dense primitives
  // for every undo step. Only authored meshes need topology validation here.
  function budget(p) {
    const n = p.segments;
    switch (p.kind) {
      case 'box': return [8, 12];
      case 'cylinder': return [2 * n + 2, 4 * n];
      case 'ellipsoid': return [2 + n * (n / 2 - 1), 2 * n * (n / 2 - 1)];
      case 'rounded_box': return [6 * (n / 2 + 2) ** 2, 12 * (n / 2 + 1) ** 2];
      case 'mesh': return [p.vertices.length, p.faces.length];
    }
  }

  function part(raw, index) {
    const path = '零件 ' + (index + 1);
    if (!raw || typeof raw.kind !== 'string' || !own(SHAPES, raw.kind)) fail(path + ' 的幾何類型無效。');
    const shape = SHAPES[raw.kind];
    fields(raw, ['id', 'name', 'kind', 'position', 'rotation', 'color', 'opacity', ...shape], path);
    const { id, kind, name = id, position = [0,0,0], rotation = [0,0,0], color = [190,156,112] } = raw;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id)) fail(path + ' 的 ID 無效。');
    const p = {
      id, name: label(name, path), kind,
      position: vector(position, -100000, 100000, path + ' 位置'),
      rotation: vector(rotation, -3600, 3600, path + ' 角度').map(n =>
        n >= -180 && n < 180 ? n : ((n + 180) % 360 + 360) % 360 - 180),
      color: vector(color, 0, 255, path + ' 顏色')
    };
    if (!p.color.every(Number.isInteger)) fail(path + ' 的 RGB 色碼必須是整數。');
    if (own(raw, 'opacity')) p.opacity = number(raw.opacity, 0.05, 1, path + ' 不透明度');
    if (shape.includes('size')) p.size = vector(raw.size, 0.1, 20000, path + ' 尺寸');
    if (shape.includes('radius')) p.radius = number(raw.radius, 0.1, p.size ? Math.min(...p.size) / 2 : 10000, path + ' 半徑');
    if (shape.includes('height')) p.height = number(raw.height, 0.1, 20000, path + ' 高度');
    if (shape.includes('segments')) {
      const { segments = 24 } = raw;
      if (!Number.isInteger(segments)) fail(path + ' 的分段數必須是整數。');
      p.segments = Math.ceil(number(segments, 8, 64, path + ' 分段數') / 4) * 4;
    }
    if (kind === 'mesh') {
      try {
        // Same checked centering and quad triangulation as the visible preview.
        const mesh = G.meshForPart(raw);
        p.vertices = mesh.vertices;
        p.faces = mesh.faces;
      } catch (err) {
        fail(path + ' 的網格資料有誤。' + err.message);
      }
      if (own(raw, 'material_group') && raw.material_group != null) {
        const group = label(raw.material_group, path + ' 材質槽');
        if (group.length > 64) fail(path + ' 材質槽必須是 1 至 64 字的名稱。');
        p.material_group = group;
      }
      if (own(raw, 'uvs') && raw.uvs != null) {
        if (!Array.isArray(raw.uvs) || raw.uvs.length !== p.vertices.length) {
          fail(path + ' 的 UV 數量必須與頂點數一致。');
        }
        p.uvs = raw.uvs.map((uv, i) => {
          if (!Array.isArray(uv) || uv.length !== 2) fail(path + ' UV[' + i + '] 必須包含兩個數字。');
          return [number(uv[0], -1000, 1000, path + ' UV'), number(uv[1], -1000, 1000, path + ' UV')];
        });
      }
      if (own(raw, 'pbr_textures') && raw.pbr_textures != null) {
        fields(raw.pbr_textures, ['base_color', 'metallic', 'roughness', 'normal', 'ao'], path + ' PBR 貼圖');
        const textures = {};
        for (const [channel, filePath] of Object.entries(raw.pbr_textures)) {
          if (filePath == null) continue;
          if (typeof filePath !== 'string' || !filePath.length || filePath.length > 1024 ||
              /[\x00-\x1f\x7f]/.test(filePath) || !/\.(png|jpe?g|webp)$/i.test(filePath)) {
            fail(path + ' 的 PBR 貼圖路徑無效。');
          }
          textures[channel] = filePath;
        }
        p.pbr_textures = textures;
      }
      if(own(raw,'finish')){
        if(typeof raw.finish!=='string'||!/^(?:birch|walnut|blackash)_(?:straight|bent)$|^(?:linen|charcoal|darkgrey|cord_charcoal|cord_natural)$/.test(raw.finish)||
          !p.material_group||Object.keys(p.pbr_textures||{}).length||p.opacity<1)
          fail(path+' 的內建材料設定不相容。');
        p.finish=raw.finish;
      }
    }
    return p;
  }

  function validate(recipe, root_transform = null) {
    fields(recipe, ['name','version','unit','parts'], '模型');
    if (recipe.version !== 1 || recipe.unit !== 'mm') fail('只支援以 mm 為單位的第 1 版模型。');
    const name = label(recipe.name, '模型');
    const matrix = transform(root_transform);
    const ids = new Set();
    let vertices = 0, triangles = 0;
    const parts = Array.from(list(recipe.parts, G.limits.parts, '零件', 1), (raw, i) => {
      const clean = part(raw, i);
      if (ids.has(clean.id)) fail('模型內有重複的零件 ID。');
      ids.add(clean.id);
      const [v, t] = budget(clean);
      vertices += v;
      triangles += t;
      if (vertices > G.limits.vertices || triangles > G.limits.triangles) {
        fail('模型超出 60,000 個頂點或 100,000 個三角面的限制，請減少分段或零件。');
      }
      return clean;
    });
    return { recipe: { version: 1, unit: 'mm', name, parts }, root_transform: matrix };
  }

  function dimensions(source) {
    fields(source, DIMENSIONS, '尺寸');
    const result = {};
    for (const k of DIMENSIONS) {
      const value = source[k];
      if (value == null || value === '') continue;
      const n = typeof value === 'string' && /^[+-]?(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())
        ? Number(value) : value;
      result[k] = number(n, 1, 10000, '尺寸 (mm)');
    }
    return result;
  }

  function resize(recipe, root_transform, requested) {
    const result = validate(recipe, root_transform);
    const target = dimensions(requested);
    if (!Object.keys(target).length) fail('請填寫至少一個外框尺寸。');
    const scene = G.buildRecipe(result.recipe, result.root_transform);
    if (scene.warnings.length || !scene.bounds || scene.dimensions.some(n => n <= 1e-8)) {
      fail('模型沒有可縮放的立體尺寸。');
    }
    // Pre-multiply by a world-axis scale around the horizontal center at
    // floor level, exactly like Preview.resize, including mirrored candidates.
    const anchor = scene.bounds.center.slice();
    anchor[2] = scene.bounds.min[2];
    const matrix = result.root_transform || G.identity.slice();
    DIMENSIONS.forEach((key, axis) => {
      if (!own(target, key)) return;
      const factor = target[key] / scene.dimensions[axis];
      for (const col of [0,4,8]) matrix[col + axis] *= factor;
      matrix[12 + axis] = anchor[axis] + factor * (matrix[12 + axis] - anchor[axis]);
    });
    result.root_transform = transform(matrix);
    return result;
  }

  function image(raw) {
    fields(raw, ['id','name','mime','data','view'], '參考圖片');
    const { mime, data } = raw;
    const name = string(raw.name, 240, '圖片名稱');
    if (!['image/png','image/jpeg','image/webp'].includes(mime) || typeof data !== 'string' ||
        !data.length || data.length % 4 !== 0 || data.length > Math.ceil(8 * MiB / 3) * 4 ||
        /[^a-zA-Z0-9+/=]/.test(data) || data.slice(0,-2).includes('=')) fail('圖片格式錯誤或超過 8 MB。');
    let header;
    try {
      // Validate the last quartet canonically (padding and unused bits), then
      // decode just enough bytes for the signature, not the whole attachment.
      const end = data.slice(-4);
      if (btoa(atob(end)) !== end) fail('無效的 Base64。');
      header = atob(data.slice(0,16));
    } catch (_) { fail('參考圖片的 Base64 無效。'); }
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    if (data.length / 4 * 3 - padding > 8 * MiB) fail('單張參考圖片不可超過 8 MB。');
    const match = mime === 'image/png' ? header.startsWith('\x89PNG\r\n\x1a\n') :
      mime === 'image/jpeg' ? header.startsWith('\xff\xd8\xff') :
      header.startsWith('RIFF') && header.slice(8,12) === 'WEBP';
    if (!match) fail('參考圖片內容與格式不符。');
    const img = { name, mime, data };
    if (own(raw,'id')) img.id = string(raw.id, 128, '圖片 ID');
    if (own(raw,'view')) {
      if (!['auto','front','back','side','right','angle','reverse','top','bottom','detail','drawing'].includes(raw.view)) fail('參考圖片視角無效。');
      img.view = raw.view;
    }
    return img;
  }

  function point(raw) {
    return { x: number(raw.x, -1e6, 1e6, '水平位置'), y: number(raw.y, -1e6, 1e6, '垂直位置') };
  }

  function layout(raw, view) {
    fields(view, ['x','y','zoom'], '畫布視角');
    const nodes = { reference: { x:0,y:0 }, brief: { x:0,y:282 }, model: { x:372,y:0 } };
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length > 64) fail('畫布節點格式錯誤。');
    const allowed = [...Object.keys(nodes), 'reference2','reference3','reference4'];
    // Accept the array form in earlier Ruby documents as well as the keyed form.
    const array = Array.isArray(raw);
    const seen = new Set();
    for (const [name, node] of Object.entries(raw)) {
      fields(node, array ? ['id','x','y','w','h'] : ['x','y','w','h'], '節點');
      const id = array ? node.id : name;
      if (typeof id !== 'string' || !allowed.includes(id) || seen.has(id)) fail('畫布節點識別碼錯誤。');
      seen.add(id);
      nodes[id] = point(node);
      // Cards from before they could be resized carry no size.
      for (const side of ['w','h']) if (node[side] !== undefined) nodes[id][side] = number(node[side], 100, 4000, '卡片大小');
    }
    const camera = Object.assign({x:0,y:0,zoom:1}, view);
    return { nodes, view: { ...point(camera), zoom:number(camera.zoom,0.1,4,'畫布比例') } };
  }

  function message(raw) {
    fields(raw, ['role','text'], '建模紀錄');
    const role = raw.role;
    if (!['system','user','assistant','error'].includes(role)) fail('建模紀錄角色無效。');
    const text = string(raw.text, 64000, '建模紀錄');
    return { role, text };
  }

  function workspace(input) {
    fields(input, ['format','version','title','updatedAt','activeSeq','view','nodes','images','brief','dimensions',
                   'recipe','root_transform','history','messages'], '畫布');
    if (input.format !== 'autosad-model-canvas' || input.version !== 1) fail('不支援的畫布版本或檔案。');
    const { view = {}, nodes = {}, images = [], dimensions: sizes = {}, history = [], messages = [],
            brief = '', updatedAt = new Date().toISOString(), recipe = null, root_transform = null } = input;
    const doc = {
      format: 'autosad-model-canvas', version: 1, title: string(input.title, 160, '畫布名稱'),
      updatedAt: string(updatedAt, 64, '更新時間'), ...layout(nodes, view),
      images: Array.from(list(images, 4, '參考圖片'), image), brief: string(brief,12000,'建模要求'),
      dimensions: dimensions(sizes), recipe: null, root_transform: null,
      history: [], messages: Array.from(list(messages,160,'建模紀錄'), message)
    };
    let total = 0;
    const counted = model => {
      total += elements(model.recipe);
      if (total > MAX_ELEMENTS) fail('版本的網格資料總量超過上限（800 萬筆頂點、面與 UV），請刪除部分版本。');
      return model;
    };
    if (recipe !== null) Object.assign(doc, counted(validate(recipe, root_transform)));
    else if (root_transform !== null) fail('無模型的畫布不可套用變換。');
    let previous = 0;
    for (const entry of list(history, 40, '版本紀錄')) {
      fields(entry, ['seq','title','name','createdAt','accepted','elapsed','recipe','root_transform','parameters'], '歷史版本');
      const { seq = previous + 1, title = entry.name ?? ('版本 ' + seq), createdAt = updatedAt, accepted = false } = entry;
      if (!Number.isSafeInteger(seq) || seq <= previous || seq >= 1e8 || typeof accepted !== 'boolean') fail('版本序號或接受狀態無效。');
      previous = seq;
      doc.history.push({
        seq, title: string(title,120,'版本名稱'), createdAt: string(createdAt,64,'版本時間'), accepted,
          ...(own(entry,'elapsed')?{elapsed:number(entry.elapsed,0,86400,'花費時間')}:{}),
          ...(own(entry,'parameters')?{parameters:Params.validate(entry.parameters)}:{}),
        ...counted(validate(entry.recipe, entry.root_transform))
      });
    }
    if (input.activeSeq != null) {
      const current = doc.history.find(item => item.seq === input.activeSeq);
      if (!current || !doc.recipe || JSON.stringify([current.recipe,current.root_transform]) !== JSON.stringify([doc.recipe,doc.root_transform])) {
        fail('指定的版本和目前模型不一致。');
      }
      doc.activeSeq = current.seq;
    }
    // Mesh data is bounded by the element total above and by the size of the
    // stored form (WorkspacePack.pack); everything else must fit as it is.
    const rest = JSON.stringify(doc, (key, value) => GEOMETRY.includes(key) && Array.isArray(value) ? 0 : value);
    if (utf8Size(rest) > 24 * MiB) fail('畫布超過 24 MB，請減少圖片或版本。');
    return doc;
  }

  return { validate, workspace, resize };
});
