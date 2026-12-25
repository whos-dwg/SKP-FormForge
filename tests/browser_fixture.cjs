"use strict";

// A fresh, temporary browser profile per process and a new context per test.
// Only the SketchUp callback is replaced. Production code renders on a real canvas.
const { after } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const index = path.resolve(process.env.AUTOSAD_TEST_HTML || path.join(__dirname,
  "../extension/autosad_furniture_studio/ui/index.html"));
const idleState = { connected: true, connecting: false, account: "ChatGPT · fixture@example.invalid",
  model: "fixture-vision-model", busy: false };
const empty = {state: "idle", can_accept: false, recipe: null, root_transform: null, parts: 0, bounds: {}};
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];

function fixture() {
  return { version: 1, unit: "mm", name: "QA table", parts: [
    { id: "top", name: "桌面", kind: "box", size: [620,460,30], position: [0,0,535],
      rotation: [0,0,0], color: [170,130,90] },
    { id: "leg", name: "桌腳", kind: "cylinder", radius: 25, height: 520, segments: 16,
      position: [0,0,260], rotation: [0,0,0], color: [60,60,60] }
  ]};
}
function preview(overrides = {}) {
  const dimensions_mm = { width: 620, depth: 460, height: 550 };
  return { name: "QA table", recipe: fixture(), root_transform: identity, state: "preview",
    geometry_source: "recipe", root_pid: 48, parts: 2, part_count: 2, dimensions_mm,
    bounds: dimensions_mm, can_accept: true, ...overrides };
}
let browser;
after(async () => { if (browser) await browser.close(); });

async function boot(t, options = {}) {
  if (!browser) {
    const exe = process.env.AUTOSAD_CHROME;
    const launch = exe ? {executablePath: exe} : fs.existsSync(chromium.executablePath()) ? {} : {channel:"chrome"};
    browser = await chromium.launch({headless:true, ...launch});
  }
  const context = await browser.newContext({viewport:options.viewport || {width:1380,height:900}, offline:true});
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => { if (/^https?:/.test(r.url())) errors.push("Unexpected network request"); });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], "no script exceptions or HTTP requests");
  });
  await page.addInitScript(({opts,idleState,empty}) => {
    const receive = message => window.FurnitureStudio.receive(message);
    window.qa = {
      requests: [], replies: {},
      emit(event, data) { receive({event, data}); },
      queue(action, result, events = []) { this.replies[action] = {result, events}; }
    };
    if (!opts.native) return;
    if (opts.send === "timeout") {
      const later = window.setTimeout.bind(window);
      window.setTimeout = (fn,ms,...args) => {
        if (ms === 180000) window.qa.expire = fn;
        return later(fn,ms,...args);
      };
    }
    window.sketchup = {fs_action(raw) {
      const req = JSON.parse(raw);
      const {action,id} = req;
      qa.requests.push(req);
      const success = result => receive({id,ok:true,result});
      const fail = error => receive({id,ok:false,error});
      if (action === "ready") {
        qa.emit("state", {...idleState,...opts.state});
        qa.emit("preview", opts.preview || empty);
        return success({version:"0.2.0",executable:"fixture-codex.exe"});
      }
      if (action === "send") {
        if (opts.send === "throw") throw Error("橋接無法送出。");
        if (opts.send === "reject") return fail("請先補充尺寸。");
        if (opts.send === "lateReject") {
          qa.emit("state",{busy:true});
          return fail("回應失敗，但主程式尚未回報停止。");
        }
        if (opts.send === "timeout") return;
        return success({started:true});
      }
      const reply = qa.replies[action];
      if (reply) {
        delete qa.replies[action];
        for (const [name,data] of reply.events) qa.emit(name,data);
        success(reply.result);
      } else if (action === "save_workspace") success({saved:true,name:"qa.autosad.json"});
      else if (action === "open_workspace") success({cancelled:true});
      else success({});
    }};
  }, {opts:options,idleState,empty});
  await page.goto(pathToFileURL(index).href);
  await page.waitForFunction(() => !!window.StudioCanvas || !!window.qa?.requests.length);
  await frames(page);
  const requests = () => page.evaluate(() => qa.requests);
  const emit = (event,data) => page.evaluate(([event,data]) => qa.emit(event,data),[event,data]);
  const queue = (action,result,events=[]) => page.evaluate(args => qa.queue(...args), [action,result,events]);
  const snapshot = () => page.evaluate(() => StudioCanvas.snapshot());
  const matched = () => page.evaluate(() => StudioCanvas.hasHostCandidateMatch());
  const by = id => page.locator("#"+id);
  const disabled = async (id, value=true) => assert.equal(await by(id).isDisabled(),value,id+" disabled");
  return {page,requests,emit,queue,snapshot,matched,by,disabled};
}
async function frames(page) {
  await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
}
module.exports = {boot,fixture,preview,empty,identity,frames};
