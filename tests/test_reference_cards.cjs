"use strict";
// One picture per card, cards added by right click, and cards the user can resize.
const test=require("node:test"),assert=require("node:assert/strict");
const {boot,frames}=require("./browser_fixture.cjs");
const {arrange,freeSpot,readBoard,defaults,refKeys}=require("../extension/autosad_furniture_studio/ui/board.js");
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==","base64");
const file=name=>({name,mimeType:"image/png",buffer:png});
const refs='[data-node^="reference"]';
const overlap=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
const apart=nodes=>{const all=Object.values(nodes);all.forEach((a,i)=>all.slice(i+1).forEach(b=>assert.ok(!overlap(a,b),JSON.stringify([a,b]))))};
const filled=(page,n)=>page.waitForFunction(n=>document.querySelectorAll(".images img").length===n&&!document.getElementById("saveProject").disabled,n);
async function confirmIfNeeded(app) {
  await frames(app.page);
  if (await app.by("yes").isVisible()) await app.by("yes").click();
  await frames(app.page);
}
async function loadJson(app,id,data) {
  const [upload] = await Promise.all([
    app.page.waitForEvent("filechooser"),
    app.by(id).click().then(()=>confirmIfNeeded(app))
  ]);
  await upload.setFiles({name:"qa.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
  await confirmIfNeeded(app);
}
async function rightClickAdd(page,x,y,name){
  await page.mouse.click(x,y,{button:"right"});
  const chooser=page.waitForEvent("filechooser");
  await page.locator("#boardMenu button",{hasText:"新增參考圖卡片"}).click();
  const picker=await chooser;assert.equal(picker.isMultiple(),false);
  if(name)await picker.setFiles(file(name));
}

test("arranging and adding cards never overlap, and older files keep their card sizes",()=>{
  const nodes=defaults();
  for(const key of refKeys.slice(1)){nodes[key]=freeSpot(nodes);apart(nodes)}
  nodes.reference2.w=520;nodes.reference3.h=700;nodes.brief.w=600;
  const next=arrange(nodes);apart(next);
  assert.equal(next.reference2.w,520);assert.equal(next.reference3.h,700);
  const old=readBoard({reference:{x:0,y:0},brief:{x:0,y:282},model:{x:372,y:0}}).nodes;
  assert.deepEqual(old,{reference:{x:0,y:0,w:298,h:254},brief:{x:0,y:282,w:298,h:300},model:{x:372,y:0,w:548,h:582}});
  assert.throws(()=>readBoard({brief:{x:0,y:0,w:"9"}}));
});

test("right click adds a card at the pointer and opens the file picker for that card",async t=>{
  const app=await boot(t),{page}=app;
  assert.deepEqual(await page.locator("article").evaluateAll(a=>a.map(x=>x.dataset.node).sort()),["brief","model","reference"]);
  await app.by("minus").click();await app.by("minus").click();
  const box=await app.by("board").boundingBox();
  await rightClickAdd(page,box.x+30,box.y+25,"side.png");
  await filled(page,1);
  const card=page.locator('[data-node="reference2"]'),at=await card.boundingBox();
  assert.ok(Math.abs(at.x-box.x-30)<2&&Math.abs(at.y-box.y-25)<2,JSON.stringify(at));
  assert.equal(await card.locator("img").getAttribute("alt"),"side.png");
  assert.equal(await page.locator('[data-node="reference"] img').count(),0);
  assert.ok(await page.locator('[data-link="reference2"]').getAttribute("d"));
  await card.locator(".view-role").selectOption("side");
  // Cancelling the picker leaves an empty card that a later paste or drop fills first.
  await rightClickAdd(page,box.x+30,box.y+box.height-60,null);
  assert.equal(await page.locator(refs).count(),3);
  await page.locator('[data-node="reference"] .remove-attachment').click();
  assert.equal(await page.locator(refs).count(),2);
  const saved=await page.evaluate(()=>JSON.parse(JSON.stringify(StudioCanvas.board.snapshot().nodes)));
  assert.ok(saved.reference2&&saved.reference3&&!saved.reference);
});

test("a card holds one picture: several files make several cards up to four, and replace keeps the card",async t=>{
  const app=await boot(t),{page}=app;
  const chooser=page.waitForEvent("filechooser");await app.by("fromPhoto").click();
  await (await chooser).setFiles(["a","b","c","d"].map(n=>file(n+".png")));
  await filled(page,4);
  assert.deepEqual(await page.locator(refs).evaluateAll(a=>a.map(x=>x.querySelectorAll("img").length)),[1,1,1,1]);
  apart(await page.evaluate(()=>StudioCanvas.board.snapshot().nodes));
  await app.disabled("addImage");
  await page.locator('[data-node="reference2"] .handle').click({button:"right"});
  assert.equal(await page.locator("#boardMenu button",{hasText:"最多 4 張"}).isDisabled(),true);
  const swap=page.waitForEvent("filechooser");await page.locator("#boardMenu button",{hasText:"更換圖片"}).click();
  await (await swap).setFiles(file("new.png"));
  await page.waitForFunction(()=>document.querySelector('[data-node="reference2"] img')?.alt==="new.png");
  assert.equal(await page.locator(".images img").count(),4);
  await page.keyboard.press("Escape");
  await page.locator('[data-node="reference"] .remove-attachment').click();
  await app.disabled("addImage",false);
  assert.deepEqual(await page.locator(".images img").evaluateAll(a=>a.map(i=>i.alt).sort()),["c.png","d.png","new.png"]);
});

test("dragging the corner resizes a card, and size and position survive saving",async t=>{
  const app=await boot(t),{page}=app;
  await page.setInputFiles("#imageFiles",[file("a.png"),file("b.png")]);await filled(page,2);
  const read=()=>page.evaluate(()=>StudioCanvas.board.snapshot());
  const drag=async(key,dx,dy)=>{
    const g=await page.locator('[data-node="'+key+'"] .grip').boundingBox();
    await page.mouse.move(g.x+9,g.y+9);await page.mouse.down();await page.mouse.move(g.x+9+dx,g.y+9+dy,{steps:4});await page.mouse.up();
  };
  const before=await read(),wide=await app.by("modelCanvas").boundingBox();
  await drag("reference2",-40,70);await drag("model",60,-50);await drag("brief",-900,-900);
  const after=await read();
  assert.ok(after.nodes.reference2.w<before.nodes.reference2.w&&after.nodes.reference2.h>before.nodes.reference2.h+50);
  assert.deepEqual([after.nodes.reference2.x,after.nodes.reference2.y],[before.nodes.reference2.x,before.nodes.reference2.y]);
  assert.deepEqual([after.nodes.brief.w,after.nodes.brief.h],[270,270]);
  assert.ok((await app.by("modelCanvas").boundingBox()).width>wide.width+40);
  const [download]=await Promise.all([page.waitForEvent("download"),app.by("saveProject").click()]);
  const doc=JSON.parse(require("node:fs").readFileSync(await download.path(),"utf8"));
  assert.deepEqual(doc.nodes,after.nodes);
  await app.by("newProject").click();await confirmIfNeeded(app);
  await filled(page,0);assert.equal(await page.locator(refs).count(),1);
  await loadJson(app,"openProject",doc);await filled(page,2);
  assert.deepEqual((await read()).nodes,after.nodes);
  // A file from before this change: pictures shared one card and nothing had a size.
  const old={...doc,nodes:{reference:{x:0,y:0},brief:{x:0,y:282},model:{x:372,y:0}}};
  await loadJson(app,"openProject",old);
  await page.waitForFunction(()=>StudioCanvas.board.nodes.brief.w===298);await filled(page,2);
  const opened=(await read()).nodes;apart(opened);assert.equal(opened.model.w,548);
});

test("clearing the board keeps the reference cards usable",async t=>{
  const app=await boot(t),{page}=app;
  await page.setInputFiles("#imageFiles",[file("a.png"),file("b.png")]);await filled(page,2);
  await page.evaluate(()=>StudioCanvas.clear());
  assert.equal(await page.locator(refs).count(),2);
  apart(await page.evaluate(()=>StudioCanvas.board.snapshot().nodes));
  assert.deepEqual(Object.keys(await page.evaluate(()=>StudioCanvas.workspace().nodes)).sort(),["brief","model","reference","reference2"]);
});
