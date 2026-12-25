'use strict';
// Real UI -> JSON fs_action -> Ruby Controller -> HtmlDialog JSON -> real UI.
// SketchUp groups/picker and the app-server transport are isolated test doubles.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const index = path.resolve(process.env.AUTOSAD_TEST_HTML ||
  path.join(__dirname, '../extension/autosad_furniture_studio/ui/index.html'));

function host(directory) {
  const child = spawn('ruby', [path.join(__dirname,'fixtures/pipeline_host.rb'), directory],
    { stdio:['pipe','pipe','pipe'], windowsHide:true });
  const pending = [];
  child.stderr.resume(); // Native errors can contain local paths, never echo them.
  const rejectAll = err => pending.splice(0).forEach(p => p.reject(err));
  child.stdin.on('error', rejectAll);
  child.on('error', rejectAll);
  createInterface({input:child.stdout,crlfDelay:Infinity}).on('line', line => {
    const job = pending.shift();
    if (!job) return;
    try { job.resolve(JSON.parse(line)); } catch (err) { job.reject(err); }
  });
  const closed = new Promise(resolve => child.once('close', code => {
    rejectAll(Error('Ruby fixture exited with code ' + code));
    resolve(code);
  }));
  return {
    dispatch(raw) {
      if (child.exitCode !== null) throw Error('Ruby fixture stopped');
      return new Promise((resolve,reject) => {
        pending.push({resolve,reject});
        child.stdin.write(raw + '\n');
      });
    },
    async close() {
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 5000);
      const code = await closed;
      clearTimeout(timer);
      assert.equal(code, 0, 'Ruby fixture exited unexpectedly');
    }
  };
}

test('headless canvas + Ruby controller with simulated SketchUp and Codex', {timeout:90000}, async t => {
  const check = spawnSync('ruby',['--version'],{windowsHide:true});
  if (check.error?.code === 'ENOENT') return t.skip('Ruby not installed');
  const exe = process.env.AUTOSAD_CHROME;
  const launch = exe ? {executablePath:exe} : fs.existsSync(chromium.executablePath()) ? {} : {channel:'chrome'};
  const browser = await chromium.launch({headless:true,...launch});
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'autosad-pipeline-'));
  const ruby = host(temp);
  const errors = [], requests = [];
  t.after(async () => {
    try { await browser.close(); await ruby.close(); }
    finally {
      for (const name of ['canvas.autosad.json','model.json']) fs.rmSync(path.join(temp,name),{force:true});
      fs.rmdirSync(temp);
    }
    assert.deepEqual(errors, []);
  });
  const context = await browser.newContext({offline:true,viewport:{width:1380,height:900}});
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('request', req => { if (/^https?:/.test(req.url())) errors.push('Unexpected network request'); });
  page.on('pageerror', error => errors.push(error.message));

  await page.exposeFunction('testRubyDispatch', async raw => {
    const {action,id,payload} = JSON.parse(raw);
    const {messages,roots} = await ruby.dispatch(raw);
    const ack = messages.find(msg => msg.id === id);
    const preview = messages.find(msg => msg.event === 'preview')?.data;
    if (!ack?.ok || messages.some(msg => msg.event === 'error')) errors.push(action + ' failed in Ruby');
    requests.push({action,roots,expected:payload.expected_root_pid,matrix:payload.expected_transform,
      pid:preview?.root_pid,dimensions:preview?.dimensions_mm,partCount:preview?.part_count,
      state:preview?.state,transform:preview?.root_transform,busy:messages.filter(m=>m.event==='state').map(m=>m.data.busy)});
    return messages;
  });
  await page.addInitScript(() => {
    window.roundTrips = [];
    window.sketchup = {fs_action(raw) {
      const {action} = JSON.parse(raw);
      window.testRubyDispatch(raw).then(messages => {
        for (const message of messages) window.FurnitureStudio.receive(message);
        window.roundTrips.push(action);
      }).catch(() => window.roundTrips.push('transport-error'));
    }};
  });
  const by = id => page.locator('#'+id);
  const click = id => by(id).click();
  const linked = () => page.evaluate(() => StudioCanvas.hasHostCandidateMatch());
  const dims = () => page.evaluate(() => StudioCanvas.viewport.getDimensions().map(n => Math.round(n*1000)/1000));
  const history = () => page.evaluate(() => StudioCanvas.history.entries.map(e => [e.seq,e.accepted]));
  const selectVersion = async seq => {
    await page.locator('[data-tab=versions]').click();
    await page.locator('#versions button').filter({hasText:'V'+String(seq).padStart(2,'0')}).click();
  };
  let count = 0;
  async function expectAction(action) {
    await page.waitForFunction(n => window.roundTrips.length > n, count);
    assert.equal(await page.evaluate(i => window.roundTrips[i],count),action);
    assert.deepEqual(errors,[]);
    const record = requests[count++];
    assert.equal(record.action,action);
    await page.waitForSelector('#newProject:enabled');
    return record;
  }

  await page.goto(pathToFileURL(index).href);
  await expectAction('ready');
  await click('sample');
  assert.deepEqual(await dims(),[720,750,790]);
  assert.deepEqual(await history(),[[1,false]]);
  await click('send');
  const stage = await expectAction('apply_recipe');
  assert.equal(stage.state,'preview');
  assert.equal(stage.pid,'9007199254740993'); // Must survive JS round-trip as a string.
  assert.equal(stage.partCount,await page.locator('#parts button').count());
  assert.deepEqual(stage.dimensions,{width:720,depth:750,height:790});
  assert.deepEqual(await history(),[[1,false]]);
  assert.equal(await linked(),true);

  const sizes = [840,710,815];
  for (const [i,value] of sizes.entries()) await by('dimensions'+i).fill(String(value));
  await click('dimensions-button');
  const resize = await expectAction('apply_dimensions');
  assert.equal(resize.expected, stage.pid);
  assert.deepEqual(resize.matrix, stage.transform);
  assert.deepEqual(resize.dimensions,{width:840,depth:710,height:815});
  assert.deepEqual(await dims(),sizes);
  assert.deepEqual(await history(),[[1,false],[2,false]]);
  await click('accept');
  const accepted = await expectAction('accept');
  assert.equal(accepted.expected,stage.pid);
  assert.deepEqual(accepted.matrix,resize.transform);
  assert.deepEqual(accepted.roots,[[stage.pid,'accepted']]);
  assert.equal(await linked(),false);
  assert.deepEqual(await history(),[[1,false],[2,true]]);

  await selectVersion(1);
  assert.deepEqual(await dims(),[720,750,790]);
  assert.equal(await linked(),false);
  await click('send');
  const other = await expectAction('apply_recipe');
  assert.notEqual(other.pid,stage.pid);
  await click('discard');
  await click('yes');
  const discarded = await expectAction('discard');
  assert.equal(discarded.expected,other.pid);
  assert.deepEqual(discarded.roots,accepted.roots);
  assert.equal(discarded.state,'cancelled');
  assert.equal(await linked(),false);
  assert.deepEqual(await history(),[[1,false],[2,true]]);

  // Persist a non-latest selection, then restore it without staging anything.
  await by('title').fill('畫布往返驗證');
  await click('saveProject');
  await expectAction('save_workspace');
  const saved = JSON.parse(fs.readFileSync(path.join(temp,'canvas.autosad.json'),'utf8'));
  assert.equal(saved.activeSeq,1);
  assert.equal(saved.title,'畫布往返驗證');
  assert.deepEqual(saved.history.map(e=>[e.seq,e.accepted]),[[1,false],[2,true]]);
  await click('newProject');
  assert.deepEqual(await history(),[]);
  await click('openProject');
  const opened = await expectAction('open_workspace');
  assert.deepEqual(opened.roots,accepted.roots);
  assert.equal(await by('title').inputValue(),saved.title);
  assert.deepEqual(await dims(),[720,750,790]);
  assert.equal(await linked(),false);
  assert.equal(await by('accept').isDisabled(),true);
  assert.deepEqual(await history(),[[1,false],[2,true]]);

  // A transformed export must carry the new geometry after loading the file,
  // with no dependency on the old host's transformation or candidate ID.
  await selectVersion(2);
  await click('exportRecipe');
  await expectAction('save_recipe');
  await page.locator('[data-tab=create]').click();
  const picker = page.waitForEvent('filechooser');
  await click('importRecipe');
  await (await picker).setFiles(path.join(temp,'model.json'));
  await page.waitForFunction(() => StudioCanvas.history.entries.length === 3);
  assert.deepEqual(await dims(),sizes);
  assert.equal(await linked(),false);
  assert.deepEqual(await history(),[[1,false],[2,true],[3,false]]);

  // Exercise image packing and the real controller's structured response path.
  // The deterministic peer checks the local image exists and returns Recipe.demo.
  await click('account');
  await click('connect-button');
  await expectAction('connect');
  const png = await by('modelCanvas').screenshot();
  await by('imageFiles').setInputFiles({name:'reference.png',mimeType:'image/png',buffer:png});
  await page.locator('.images img').waitFor();
  await by('brief').fill('測試固定資料');
  await click('generate');
  const generated = await expectAction('send');
  assert.ok(generated.busy.includes(true) && generated.busy.at(-1) === false);
  assert.deepEqual(await dims(),[620,460,550]);
  assert.equal(await linked(),true);
  assert.deepEqual(await history(),[[1,false],[2,true],[3,false],[4,false]]);
  assert.equal(requests.length,count);
});
