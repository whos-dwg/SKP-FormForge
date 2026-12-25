'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Library = require('../extension/autosad_furniture_studio/ui/library_data.js');
const sample = require('../extension/autosad_furniture_studio/ui/sample.js');
const params = require('../extension/autosad_furniture_studio/ui/parametric.js');
const finish = {kind:'finish', name:'銀色', category:'金屬', color:'#abcdef', opacity:0.05};
const identity = {id:crypto.randomUUID(), createdAt:new Date().toISOString()};
const chair = () => ({kind:'furniture', name:'椅', category:'座椅', recipe:sample(), root_transform:null});

test('library derives transformed bounds and count, exports detached data without identity', () => {
  const input = {...chair(), dimensions:[1,2,3], partCount:8, parameters:params.defaults('chair'),
    root_transform:[2,0,0,0,0,1,0,0,0,0,1,0,10,20,30,1]};
  const packed = Library.pack({...input, ...identity});
  assert.deepEqual(packed.dimensions, [1440,750,790]);
  assert.equal(packed.partCount, 19);
  assert.equal(packed.thumbnail, '');
  assert.equal('id' in packed || 'createdAt' in packed, false);
  // JSON normalizes negative zero in mesh coordinates.
  const portable = JSON.parse(JSON.stringify(packed));
  assert.deepEqual(Library.unpack(portable), portable);
  assert.notEqual(input.recipe.parts[0].vertices, packed.recipe.parts[0].vertices);
  assert.equal(input.partCount, 8);
  assert.deepEqual(packed.parameters, input.parameters);
});

test('finish validation, Unicode labels and sensitive data boundaries', () => {
  assert.deepEqual(Library.validate({...finish, color:'#ABCDEF', name:' 銀色 '}), finish);
  assert.deepEqual(Library.unpack(Library.pack({...identity,...finish})), finish);
  assert.doesNotThrow(() => Library.validate({...finish, name:'🪑'.repeat(80), opacity:1}));
  for (const patch of [{name:' '},{name:'椅'.repeat(81)},{category:'a'.repeat(33)},{category:'\n'},
    {opacity:0.049},{opacity:1.01},{opacity:'1'},{color:'#abc'},{name:'Bearer abcdefghijklmnop'},
    {category:'C:\\images\\oak.png'},identity,{history:[]},{token:'x'},{kind:'image'}]) {
    assert.throws(() => Library.unpack({...finish,...patch}));
  }
});

test('library rejects texture paths, secrets, invalid parameters and non-JPEG thumbnails', () => {
  const input = chair();
  for (const thumbnail of ['data:image/png;base64,AAAA','data:image/jpeg;base64,AAAA',
    'data:image/jpeg;base64,'+'a'.repeat(128*1024)]) {
    assert.throws(() => Library.validate({...input,thumbnail}), /縮圖/);
  }
  assert.throws(() => Library.validate({...input,parameters:{...params.defaults('chair'),secret:'x'}}));
  assert.throws(() => Library.validate({...input,root_transform:[1]}));
  input.recipe.parts[0].pbr_textures = {normal:'wood.jpg'};
  assert.throws(() => Library.validate(input), /貼圖/);
  delete input.recipe.parts[0].pbr_textures;
  input.recipe.name = 'sk-'+'x'.repeat(20);
  assert.throws(() => Library.validate(input), /憑證/);
  assert.throws(() => Library.validate({...finish,name:'椅'.repeat(8*1024*1024)}), /24 MiB/);
});

test('native transport uses the agreed payloads and validates returned metadata', async () => {
  const input = chair(), item = Library.validate(input);
  const {recipe,root_transform,...summary} = item;
  const meta = {...summary,...identity}, record = {...item,...identity};
  const calls = [];
  const library = Library.create(async (action, payload) => {
    calls.push([action,payload]);
    return {library_add:{item:meta}, library_list:{items:[meta]}, library_get:{item:record},
      library_remove:{removed:true}}[action];
  });
  assert.deepEqual(await library.add(input), meta);
  assert.deepEqual(await library.list(), [meta]);
  assert.deepEqual(await library.get(identity.id), record);
  assert.equal(await library.remove(identity.id), true);
  const key = {id:identity.id};
  assert.deepEqual(calls,[['library_add',{item}],['library_list',{}],['library_get',key],['library_remove',key]]);
  await assert.rejects(library.add(record));
  await assert.rejects(library.get('../bad'));
  assert.equal(calls.length,4);
  await assert.rejects(Library.create(() => ({items:[record]})).list());
  await assert.rejects(Library.create(() => ({removed:false})).remove(identity.id));
  await assert.rejects(Library.create(() => { throw Error('disk full'); }).add(finish), /disk full/);
});

test('offline lists read only metadata and a transaction abort rejects add', async t => {
  const scopes = [];
  const db = {
    close(){},
    transaction(names, mode) {
      scopes.push([names,mode]);
      const req = {result:[{...identity,...finish}]};
      const tx = {objectStore:() => ({getAll:() => req, add() {}})};
      queueMicrotask(() => {
        if (mode === 'readonly') {
          req.onsuccess();
          tx.oncomplete();
        } else {
          tx.error = Error('quota');
          tx.onabort();
        }
      });
      return tx;
    }
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis,'indexedDB');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,'indexedDB',previous);
    else delete globalThis.indexedDB;
  });
  globalThis.indexedDB = {open() {
    const req = {result:db};
    queueMicrotask(() => req.onsuccess());
    return req;
  }};
  const library = Library.create();
  assert.deepEqual(await library.list(),[{...identity,...finish}]);
  await assert.rejects(library.add(finish), /quota/);
  assert.deepEqual(scopes,[[['meta'],'readonly'],[['meta','records'],'readwrite']]);
});

