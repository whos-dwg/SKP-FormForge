"use strict";

// Exercise the real panel in Chromium with a deterministic SketchUp transport.
// No account, AI response or native geometry is needed for these contract tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const {boot,preview,empty,frames} = require("./browser_fixture.cjs");

async function assertLocked(app) {
  for (const id of ["dimensions-button","accept","discard","fit-button","capture-button","sample","generate","send"]) {
    await app.disabled(id);
  }
  assert.equal(await app.by("cancel").isVisible(),true);
}
async function submit(app, text="建立木椅") {
  await app.by("brief").fill(text);
  await app.by("generate").click();
}

test("offline boot labels the local example and does not claim a native or AI connection",async t=>{
  const app = await boot(t);
  assert.equal(await app.by("browser-banner").isVisible(),true);
  assert.match(await app.by("browser-banner").textContent(),/離線/);
  assert.match(await app.by("sampleInfo").textContent(),/未使用 AI/);
  assert.doesNotMatch(await app.by("connection-status").textContent(),/已連線/);
  await app.disabled("accept");
  assert.equal(await app.page.locator(".chat-message.assistant").count(),0);
  assert.deepEqual(await app.requests(),[]);
});

test("ready consumes host state and enables generation only with account, model and connection",async t=>{
  const app = await boot(t,{native:true,state:{connected:false,account:null,model:null}});
  assert.equal(await app.by("browser-banner").isVisible(),false);
  const [req,...others] = await app.requests();
  assert.deepEqual(others,[]);
  assert.equal(req.action,"ready");
  assert.equal(typeof req.id,"string");
  assert.deepEqual(req.payload,{});
  assert.equal(await app.by("codex-executable").inputValue(),"fixture-codex.exe");
  await app.disabled("generate");
  await app.emit("state",{connected:true,account:null,model:"fixture-vision-model"});
  await app.disabled("generate");
  await app.emit("state",{account:"ChatGPT · fixture@example.invalid",model:null});
  await app.disabled("generate");
  assert.equal(await app.by("accountText").textContent(),"未取得圖片模型");
  await app.disabled("login-button");
  await app.emit("state",{connecting:true});
  assert.equal(await app.by("accountText").textContent(),"正在連接…");
  assert.match(await app.by("connection-status").textContent(),/確認/);
  await app.emit("state",{connecting:false});
  await app.emit("state",{model:"fixture-vision-model"});
  await app.disabled("generate",false);
  assert.match(await app.by("model-name").textContent(),/fixture-vision-model/);
  await app.emit("state",{connecting:true});
  await app.disabled("generate");
  await app.disabled("sample");
});

test("only a complete editable host recipe allows acceptance and accepted history survives idle",async t=>{
  const app = await boot(t,{native:true});
  assert.equal(await app.by("modelEmpty").isVisible(),true);
  await app.emit("preview",preview({recipe:null}));
  await app.disabled("accept");
  await app.emit("preview",preview({can_accept:false}));
  await app.disabled("accept");
  await app.emit("preview",preview());
  await app.disabled("accept",false);
  assert.equal(await app.matched(),true);
  assert.deepEqual(await app.page.evaluate(()=>StudioCanvas.viewport.getDimensions()),[620,460,550]);
  const accepted = preview({state:"accepted",can_accept:false});
  await app.queue("accept",accepted,[["preview",accepted],["chat_done",{text:"已接受"}]]);
  await app.by("accept").click();
  await app.emit("preview",{...empty,state:"accepted"});
  await app.emit("preview",empty);
  for (const id of ["accept","discard","fit-button"]) await app.disabled(id);
  const snapshot = await app.snapshot();
  assert.ok(snapshot.history.some(entry=>entry.accepted));
  assert.equal(snapshot.recipe.name,accepted.recipe.name);
  assert.equal(await app.matched(),false);
  await app.disabled("capture-button",false);
});

test("unrelated errors, invalid pasted images and chat completion never release a live generation",async t=>{
  const app = await boot(t,{native:true,preview:preview()});
  for(const [i,n] of [620,460,550].entries()) await app.by("dimensions"+i).fill(String(n));
  await submit(app,"調整桌板弧度");
  const send=(await app.requests()).find(req=>req.action==="send");
  assert.equal(send.payload.prompt,"調整桌板弧度");
  assert.deepEqual(send.payload.dimensions,{width:620,depth:460,height:550});
  assert.deepEqual(send.payload.images,[]);
  await assertLocked(app);
  await app.emit("state",{busy:true});
  await app.emit("error",{message:"附件處理失敗，原模型工作仍在進行。"});
  await assertLocked(app);
  const prevented = await app.page.evaluate(()=>{
    const data = new DataTransfer();
    data.items.add(new File(["unsupported"],"reference.gif",{type:"image/gif"}));
    const paste = new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true});
    document.dispatchEvent(paste);
    return paste.defaultPrevented;
  });
  await frames(app.page);
  assert.equal(prevented,true);
  assert.equal(await app.page.locator(".images img").count(),0);
  await assertLocked(app);
  await app.emit("chat_done",{text:"回應已整理，模型操作尚待主程式完成。"});
  await assertLocked(app);
  await app.emit("state",{busy:false});
  await app.disabled("accept",false);
  assert.equal(await app.by("cancel").isVisible(),false);
});

for (const [send,message] of [["reject",/補充尺寸/],["throw",/橋接無法送出/]]) {
  test("pre-acknowledgment "+send+" releases the optimistic lock",async t=>{
    const app = await boot(t,{native:true,send});
    await submit(app);
    await app.disabled("generate",false);
    assert.equal(await app.by("cancel").isVisible(),false);
    assert.match(await app.by("toast").textContent(),message);
  });
}

test("late rejection cannot release an acknowledged host turn",async t=>{
  const app = await boot(t,{native:true,send:"lateReject",preview:preview()});
  await submit(app);
  await assertLocked(app);
  await app.emit("state",{busy:false});
  await app.disabled("generate",false);
});

test("timeout is indeterminate and never retries or unlocks before host idle",async t=>{
  const app = await boot(t,{native:true,send:"timeout",preview:preview()});
  await submit(app);
  await app.page.evaluate(()=>qa.expire());
  assert.match(await app.by("toast").textContent(),/逾時|可能已經完成/);
  await assertLocked(app);
  await app.page.evaluate(()=>document.getElementById("generate").click());
  assert.equal((await app.requests()).filter(req=>req.action==="send").length,1);
  await app.emit("state",{busy:false});
  await app.disabled("generate",false);
});

test("user and assistant text stay literal even when reply arrives in fragments",async t=>{
  const app = await boot(t,{native:true});
  const unsafe='<img src=x onerror="window.panelXss=true"><script>window.panelXss=true</script>';
  await submit(app,unsafe);
  await app.emit("state",{busy:true});
  await app.emit("chat_delta",{text:unsafe.slice(0,20)});
  await app.emit("chat_delta",{text:unsafe.slice(20)});
  await app.emit("chat_done",{text:unsafe});
  for(const role of ["user","assistant"]) {
    assert.equal(await app.page.locator(".chat-message."+role+" .chat-text").last().textContent(),unsafe);
  }
  assert.equal(await app.page.locator(".chat-text img, .chat-text script").count(),0);
  assert.equal(await app.page.evaluate(()=>window.panelXss),undefined);
});
