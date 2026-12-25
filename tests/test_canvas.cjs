"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {readFile} = require("node:fs/promises");
const {boot,fixture,preview,empty,frames} = require("./browser_fixture.cjs");

const tab = (app,name) => app.page.locator('[data-tab="'+name+'"]').click();
const geometry = app => app.page.evaluate(()=>{
  const {recipe,root_transform} = StudioCanvas.snapshot();
  return FurnitureGeometry.buildRecipe(recipe,root_transform).parts.map(({id,name,color,bounds})=>
    ({id,name,color,center:bounds.center,size:bounds.size}));
});
const close = (actual,expected) => {
  assert.equal(actual.length,expected.length);
  actual.forEach((value,i)=>assert.ok(Math.abs(expected[i]-value)<0.001,[actual,expected].join(" != ")));
};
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

test("offline image brief cannot generate an AI message or send native requests",async t=>{
  const app = await boot(t);
  await app.by("brief").fill("依圖片建立桌子");
  await app.page.evaluate(()=>document.getElementById("generate").click());
  assert.deepEqual(await app.requests(),[]);
  assert.equal(await app.page.locator(".chat-message.assistant").count(),0);
  assert.equal(await app.matched(),false);
  await app.disabled("accept");
});

test("offline demonstration creates real selectable geometry, never an owned candidate",async t=>{
  const app=await boot(t);
  await app.page.evaluate(()=>StudioCanvas.demo());
  await confirmIfNeeded(app);
  const parts=await geometry(app);
  assert.ok(parts.length>1);
  assert.equal(await app.page.locator("#parts button").count(),parts.length);
  // Test the rendered surface, irrespective of path drawing versus depth buffering.
  const hitIds = await app.page.evaluate(()=>{
    const v=StudioCanvas.viewport,hits=new Set();
    for(let y=5;y<v.height;y+=10)for(let x=5;x<v.width;x+=10){
      const id=v.hitTest(x,y);
      if(id)hits.add(id);
    }
    return [...hits];
  });
  assert.ok(hitIds.length>1);
  assert.ok(hitIds.every(id=>parts.some(part=>part.id===id)));
  assert.equal(await app.matched(),false);
  await app.disabled("accept");
  await app.by("showParts").click();
  await app.page.locator("#parts button").last().click();
  assert.equal(await app.by("partName").inputValue(),parts.at(-1).name);
});

test("native host state stays authoritative while generation is active",async t=>{
  const app=await boot(t,{native:true});
  await app.emit("state",{busy:true});
  await app.emit("error",{message:"附件錯誤不能解除主程式工作鎖。"});
  await app.emit("chat_done",{text:"文字完成，幾何仍在處理。"});
  for(const id of ["generate","accept","send"])await app.disabled(id);
  await app.emit("state",{busy:false});
  await app.disabled("generate",false);
});

test("a complete disconnected draft requires confirmation and stays local",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  const before=await app.snapshot();
  await app.emit("recoverable",{recipe:before.recipe});
  await app.by("no").click();
  assert.equal((await app.snapshot()).history.length,before.history.length);
  await app.emit("recoverable",{recipe:before.recipe,note:'格柵：120 件合為 60 件'});
  await app.by("yes").click();
  await frames(app.page);
  assert.match(await app.page.locator('#messages').textContent(),/120 件合為 60 件/);
  assert.equal((await app.snapshot()).history.length,before.history.length+1);
  assert.equal(await app.matched(),false);
  assert(!(await app.requests()).some(x=>['apply_recipe','send'].includes(x.action)));
});

test("delayed modal close cannot confirm or cancel a later draft",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  const before=await app.snapshot();
  await app.page.evaluate(recipe=>{
    const raise=()=>FurnitureStudio.receive({event:'recoverable',data:{recipe}});
    raise();document.querySelector('#no').click();raise();
  },before.recipe);
  await frames(app.page);
  assert.equal((await app.snapshot()).history.length,before.history.length);
  await app.by('yes').click();
  await frames(app.page);
  assert.equal((await app.snapshot()).history.length,before.history.length+1);
});

test("only differing supplied axes remain as targets after measured AI output",async t=>{
  const app=await boot(t,{native:true,preview:preview({target_dimensions:{width:622.125}})});
  assert.equal(await app.by("dimensions0").inputValue(),"622.125");
  await app.queue("apply_dimensions",{});
  await app.by("dimensions-button").click();
  const req=(await app.requests()).find(x=>x.action==="apply_dimensions");
  assert.equal(req.payload.width,622.125);
  assert.equal(req.payload.depth,undefined);
  assert.equal(req.payload.height,undefined);
});

test("fine detail preset appends once, keeps custom text and does not submit",async t=>{
  const app=await boot(t,{native:true});
  await app.by("brief").fill("保留椅背");
  await app.by("detailBrief").click();
  await app.by("detailBrief").click();
  const text=await app.by("brief").inputValue();
  assert.ok(text.startsWith("保留椅背\n"));
  assert.equal(text.split("精細").length,2);
  assert.deepEqual((await app.requests()).map(r=>r.action),["ready"]);
});

test("moving a rotated part under shear keeps original primitives and root on subsequent resize",async t=>{
  const root_transform=[0,1.5,0,0, -.5,.15,0,0, 0,.1,2,0, 30,-40,10,1];
  const recipe=fixture();recipe.parts[1].rotation=[15,10,5];
  const app=await boot(t,{native:true,preview:preview({root_transform,recipe})});
  const before=await app.snapshot(),[top,leg]=await geometry(app);
  await app.by("showParts").click();
  assert.match(await app.by("meshStats").textContent(),/2 件.*76 個三角面/);
  await app.page.locator('#parts [data-id="leg"]').click();
  await app.by("partPosition0").fill("-50");
  await app.page.locator("#editor button[type=submit]").click();
  const moved=await app.snapshot(),[same,edited]=await geometry(app);
  assert.deepEqual(moved.root_transform,root_transform);
  assert.deepEqual(moved.recipe.parts[0],before.recipe.parts[0]);
  assert.deepEqual({...moved.recipe.parts[1],position:null},{...before.recipe.parts[1],position:null});
  close(edited.center,[-50,...leg.center.slice(1)]);close(edited.size,leg.size);
  assert.deepEqual(same,top);
  await app.by("partSize1").fill("100");
  await app.page.locator("#editor button[type=submit]").click();
  const after=await app.snapshot(),[sibling,scaled]=await geometry(app);
  assert.deepEqual(after.root_transform,root_transform);
  assert.deepEqual(after.recipe.parts[0],before.recipe.parts[0]);
  assert.equal(after.recipe.parts[1].kind,"mesh");
  assert.deepEqual(sibling,top);close(scaled.center,edited.center);
  close(scaled.size,[leg.size[0],100,leg.size[2]]);
});

test("part edits under nonuniform scaling and translation preserve world bounds of other parts",async t=>{
  const root_transform=[1.5,0,0,0, 0,0.5,0,0, 0,0,2,0, 30,-40,10,1];
  const app=await boot(t,{native:true,preview:preview({root_transform,
    bounds:{width:930,depth:230,height:1100},dimensions_mm:{width:930,depth:230,height:1100}})});
  const [top,leg]=await geometry(app);
  close(top.size,[930,230,60]);
  close(top.center,[30,-40,1080]);
  await app.by("showParts").click();
  await app.page.locator('#parts [data-id="top"]').click();
  await app.by("partName").fill("調整後的桌面");
  await app.by("partColor").fill("#abcdef");
  await app.by("partSize0").fill("950");
  await app.by("partPosition1").fill("-75");
  await app.page.locator("#editor button[type=submit]").click();
  const [edited,other]=await geometry(app);
  assert.equal(edited.name,"調整後的桌面");
  assert.deepEqual(edited.color,[171,205,239]);
  close(edited.size,[950,230,60]);
  close(edited.center,[30,-75,1080]);
  close(leg.center,other.center);
  close(leg.size,other.size);
  await app.disabled("accept");
  assert.equal((await app.snapshot()).history.length,2);
  await tab(app,"versions");
  await app.page.locator("#versions button").last().click();
  close((await geometry(app))[0].center,top.center);
  await app.disabled("accept");
  assert.deepEqual((await app.requests()).map(r=>r.action),["ready"]);
});

test("switching history detaches acceptance until explicit staging, duplicate snapshots do not duplicate versions",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  await app.disabled("accept",false);
  const recipe=fixture();recipe.name="Second design";recipe.parts[0].size[0]=650;
  const second=preview({root_pid:49,recipe,name:recipe.name,bounds:{width:650,depth:460,height:550},
    dimensions_mm:{width:650,depth:460,height:550}});
  await app.emit("state",{busy:true});
  await app.emit("preview",second);
  await app.emit("state",{busy:false});
  await app.emit("preview",second);
  assert.equal((await app.snapshot()).history.length,2);
  await tab(app,"versions");
  await app.page.locator("#versions button").last().click();
  assert.equal((await app.snapshot()).recipe.name,"QA table");
  await app.disabled("accept");
  assert.equal(await app.matched(),false);
  await app.emit("preview",second);
  await app.disabled("accept");
  assert.equal((await app.snapshot()).recipe.name,"QA table");
  const next=preview({root_pid:50});
  await app.queue("apply_recipe",next,[["preview",next]]);
  await app.by("send").click();
  await confirmIfNeeded(app);
  const applied=(await app.requests()).filter(r=>r.action==="apply_recipe");
  assert.equal(applied.length,1);
  assert.equal(applied[0].payload.recipe.name,"QA table");
  assert.equal(await app.matched(),true);
  await app.disabled("accept",false);
  await app.queue("discard",{...empty,state:"cancelled"},[["preview",{...empty,state:"cancelled"}]]);
  await app.by("discard").click();
  await confirmIfNeeded(app);
  assert.equal(await app.matched(),false);
  await app.disabled("accept");
  assert.ok((await app.snapshot()).history.length>=2);
});

test("native workspace contains only design data and opening never grants acceptance",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  await app.by("title").fill("測試桌");
  await app.by("brief").fill("圓角橡木桌板");
  await app.by("saveProject").click();
  const {workspace}= (await app.requests()).find(req=>req.action==="save_workspace").payload;
  assert.equal(workspace.title,"測試桌");
  assert.equal(workspace.brief,"圓角橡木桌板");
  assert.equal(workspace.format,"autosad-model-canvas");
  assert.doesNotMatch(JSON.stringify(workspace),/fixture@example|fixture-codex|fixture-vision|"account"|"busy"|"connected"/);
  await app.queue("open_workspace",{workspace:{...workspace,title:"重開桌子"},name:"qa.autosad.json"});
  await app.by("openProject").click();
  await confirmIfNeeded(app);
  assert.equal(await app.by("title").inputValue(),"重開桌子");
  assert.equal((await app.snapshot()).recipe.name,"QA table");
  await app.disabled("accept");
  assert.equal(await app.matched(),false);
  assert.equal((await app.requests()).filter(req=>["apply_recipe","accept","discard"].includes(req.action)).length,0);
});

test("offline JSON roundtrip preserves images, dimensions, layout and history; corrupt import is atomic",async t=>{
  const app=await boot(t);
  await app.by("title").fill("專案甲");
  await app.by("brief").fill("維持比例");
  await app.by("dimensions0").fill("876");
  await app.by("plus").click();
  // Generate a test bitmap locally. The production canvas downsizes and decodes it.
  const png=await app.page.evaluate(()=>{
    const c=document.createElement("canvas");
    c.width=1800;c.height=900;
    c.getContext("2d").fillRect(12,20,600,180);
    return c.toDataURL().split(",")[1];
  });
  await app.by("imageFiles").setInputFiles({name:"test.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await app.page.waitForFunction(()=>document.querySelector(".images img")?.naturalWidth>0);
  assert.equal(await app.page.locator(".images img").evaluate(img=>img.naturalWidth),1600);
  await app.page.locator('.images .view-role').selectOption('bottom');
  const [download]=await Promise.all([app.page.waitForEvent("download"),app.by("saveProject").click()]);
  // Designs with meshes are saved in the compact form; compare the expanded document.
  const workspace=await require("../extension/autosad_furniture_studio/ui/workspace_pack").unpack(JSON.parse(await readFile(await download.path(),"utf8")));
  assert.equal(workspace.title,"專案甲");
  assert.equal(workspace.images.length,1);
  assert.equal(workspace.images[0].view,'bottom');
  assert.equal(workspace.dimensions.width,876);
  assert.ok(workspace.history.length>0);
  assert.doesNotMatch(workspace.images[0].data,/^data:/);
  await app.by("title").fill("乙");
  await app.by("minus").click();
  await loadJson(app,"openProject",workspace);
  await app.page.waitForFunction(()=>document.getElementById("title").value==="專案甲");
  assert.equal(await app.page.locator('.images .view-role').inputValue(),'bottom');
  assert.equal(await app.by("brief").inputValue(),"維持比例");
  assert.equal(await app.by("dimensions0").inputValue(),"876");
  const restored=await app.snapshot();
  assert.deepEqual(restored.recipe,workspace.recipe);
  assert.deepEqual(restored.history,workspace.history);
  assert.deepEqual(restored.nodes,workspace.nodes);
  assert.deepEqual(restored.view,workspace.view);
  const invalid=structuredClone(workspace);
  invalid.history[0].recipe.parts=[];invalid.title="不可套用";
  await loadJson(app,"openProject",invalid);
  await app.page.waitForFunction(()=>document.getElementById("toast").classList.contains("error"));
  assert.equal(await app.by("title").inputValue(),"專案甲");
  assert.deepEqual((await app.snapshot()).history,restored.history);
  assert.equal(await app.page.locator(".images img").count(),1);
});

test("orbit and wheel stay inside 3D, dragging a node updates its connector and not the camera",async t=>{
  const app=await boot(t);
  const {page}=app;
  const camera=()=>page.evaluate(()=>({yaw:StudioCanvas.viewport.yaw,zoom:StudioCanvas.viewport.zoom}));
  const before=await app.snapshot();
  const old=await camera();
  const rect=await app.by("modelCanvas").boundingBox();
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await page.mouse.down();
  await page.mouse.move(rect.x+rect.width/2+65,rect.y+rect.height/2-12,{steps:4});
  await page.mouse.up();
  await page.mouse.wheel(0,-180);
  await page.waitForFunction(initial=>StudioCanvas.viewport.zoom!==initial,old.zoom);
  const rotated=await camera();
  assert.notEqual(rotated.yaw,old.yaw);
  assert.deepEqual((await app.snapshot()).view,before.view);
  const handle=await page.locator('[data-node="reference"] .handle').boundingBox();
  const link=page.locator('[data-link="reference"]');
  const initial=await link.getAttribute("d");
  await page.mouse.move(handle.x+38,handle.y+14);
  await page.mouse.down();
  await page.mouse.move(handle.x+62,handle.y+40,{steps:5});
  await page.mouse.up();
  const moved=await app.snapshot();
  assert.notDeepEqual(moved.nodes.reference,before.nodes.reference);
  assert.notEqual(await link.getAttribute("d"),initial);
  assert.deepEqual(await camera(),rotated);
  await app.by("arrange").click();
  assert.deepEqual((await app.snapshot()).nodes,before.nodes);
});

test("at SketchUp minimum window size all three nodes fit and view controls work",async t=>{
  const app=await boot(t,{viewport:{width:900,height:620}});
  const bounds=await app.by("board").boundingBox();
  for (const node of ["reference","brief","model"]) {
    const box=await app.page.locator('[data-node="'+node+'"]').boundingBox();
    assert.ok(box.width>0&&box.height>0);
    assert.ok(box.x>=bounds.x-1&&box.y>=bounds.y-1&&box.x+box.width<=bounds.x+bounds.width+1&&box.y+box.height<=bounds.y+bounds.height+1,node);
  }
  await app.by("expand").click();
  await app.page.locator('[data-view="top"]').click();
  const pitch=await app.page.evaluate(()=>StudioCanvas.viewport.pitch);
  assert.ok(Math.abs(pitch-Math.PI/2)<0.001);
  await app.by("wire").click();
  await app.by("measure").click();
  assert.deepEqual(await app.page.evaluate(()=>[StudioCanvas.viewport.wireframe,StudioCanvas.viewport.showDimensions]),[true,false]);
  await app.page.keyboard.press("Escape");
  assert.equal(await app.page.locator("article.expanded").count(),0);
});

test("importing an identical JSON model does not inherit host authority",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  await app.disabled("accept",false);
  await loadJson(app,"importRecipe",fixture());
  await app.disabled("accept");
  assert.equal(await app.matched(),false);
  assert.equal((await app.snapshot()).recipe.name,"QA table");
  assert.deepEqual((await app.requests()).map(req=>req.action),["ready"]);
});

test("local model resizing preserves earlier version and does not change camera space",async t=>{
  const app=await boot(t);
  await loadJson(app,"importRecipe",fixture());
  const first=await app.snapshot();
  assert.equal(first.recipe.name,"QA table");
  for (const [index,value] of [700,540,760].entries()) await app.by("dimensions"+index).fill(String(value));
  await app.by("dimensions-button").click();
  const second=await app.snapshot();
  assert.equal(second.history.length,first.history.length+1);
  assert.deepEqual(second.view,first.view);
  close(await app.page.evaluate(()=>StudioCanvas.viewport.getDimensions()),[700,540,760]);
  await tab(app,"versions");
  await app.page.locator("#versions button").nth(1).click();
  close(await app.page.evaluate(()=>StudioCanvas.viewport.getDimensions()),[620,460,550]);
  assert.deepEqual(await app.requests(),[]);
});

test("real 3D hit-testing selects a part and shows its form after board zoom",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  await app.by("minus").click();
  await frames(app.page);
  const point=await app.page.evaluate(()=>{
    const view=StudioCanvas.viewport;
    const p=view.project([0,0,550]);
    const box=document.getElementById("modelCanvas").getBoundingClientRect();
    return [box.left+p.x*box.width/view.width,box.top+p.y*box.height/view.height];
  });
  await app.page.mouse.click(...point);
  assert.equal(await app.by("editor").isVisible(),true);
  assert.equal(await app.by("partName").inputValue(),"桌面");
  assert.equal(await app.by("partSize0").inputValue(),"620");
  assert.equal(await app.by("partPosition2").inputValue(),"535");
});

test("valid paste and drop produce at most four references and send only raw image bytes",async t=>{
  const app=await boot(t,{native:true});
  const feed=kind=>app.page.evaluate(kind=>{
    const c=document.createElement("canvas");
    c.width=12;c.height=9;c.getContext("2d").fillRect(1,1,10,7);
    const bytes=Uint8Array.from(atob(c.toDataURL().split(",")[1]),ch=>ch.charCodeAt(0));
    const transfer=new DataTransfer();
    transfer.items.add(new File([bytes],kind+".png",{type:"image/png"}));
    const options={bubbles:true,cancelable:true};
    const event=kind==="paste"?new ClipboardEvent(kind,{...options,clipboardData:transfer})
                           :new DragEvent(kind,{...options,dataTransfer:transfer});
    document.querySelector(".images").dispatchEvent(event);
  },kind);
  for(const [i,kind] of ["paste","drop","paste","drop"].entries()){
    await feed(kind);
    await app.page.waitForFunction(n=>document.querySelectorAll(".images img").length===n,i+1);
  }
  await feed("drop");
  await frames(app.page);
  assert.equal(await app.page.locator(".images img").count(),4);
  assert.equal(await app.page.locator('[data-node^="reference"]').count(),4);
  assert.match(await app.by("toast").textContent(),/最多加入 4 張/);
  await app.disabled("addImage");
  await app.disabled("capture-button");
  await app.page.locator('.images select.view-role').nth(1).selectOption('back');
  await app.page.locator('.images select.view-role').nth(3).selectOption('top');
  await app.by("brief").fill("桌面和桌腳分開建模");
  await app.by("generate").click();
  const send=(await app.requests()).find(req=>req.action==="send");
  assert.equal(send.payload.images.length,4);
  assert.equal(send.payload.images[1].view,'back');
  assert.equal(send.payload.images[3].view,'top');
  for(const image of send.payload.images){
    assert.match(image.data,/^iVBOR/);
    assert.equal(image.mime,"image/png");
    assert.ok(!image.url&&!image.path);
  }
  await app.by("cancel").click();
  assert.equal((await app.requests()).filter(req=>req.action==="interrupt").length,1);
  await app.disabled("generate");
  await app.emit("state",{busy:false});
  await app.disabled("generate",false);
});

test("two consecutive image batches keep project actions locked until both decodes complete",async t=>{
  const app=await boot(t,{native:true});
  await app.page.evaluate(()=>{
    // Pause the second read at a deterministic handoff. Image decoding is still real.
    const original=FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL=function(file){
      if(file.name==="two.png"){qa.finishSecond=()=>original.call(this,file);return}
      return original.call(this,file);
    };
    const bitmap=document.createElement("canvas");
    bitmap.width=12;bitmap.height=12;
    const bytes=Uint8Array.from(atob(bitmap.toDataURL().split(",")[1]),ch=>ch.charCodeAt(0));
    for (const name of ["one.png","two.png"]) {
      const data=new DataTransfer();
      data.items.add(new File([bytes],name,{type:"image/png"}));
      document.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));
    }
  });
  await app.page.waitForFunction(()=>!!qa.finishSecond);
  for (const id of ["newProject","saveProject","openProject","generate"]) await app.disabled(id);
  await app.page.evaluate(()=>qa.finishSecond());
  await app.page.waitForFunction(()=>document.querySelectorAll(".images img").length===2);
  for (const id of ["newProject","saveProject","openProject","generate"]) await app.disabled(id,false);
  assert.deepEqual(await app.page.locator(".images img").evaluateAll(imgs=>imgs.map(img=>img.alt)),["one.png","two.png"]);
});

test("a mixed image drop during generation cannot sneak a valid file into the active project",async t=>{
  const app=await boot(t,{native:true});
  await app.emit("state",{busy:true});
  await app.page.evaluate(()=>{
    const bitmap=document.createElement("canvas");
    bitmap.width=12;bitmap.height=12;
    const bytes=Uint8Array.from(atob(bitmap.toDataURL().split(",")[1]),ch=>ch.charCodeAt(0));
    const data=new DataTransfer();
    data.items.add(new File([bytes],"one.png",{type:"image/png"}));
    data.items.add(new File(["unsupported"],"two.gif",{type:"image/gif"}));
    qa.readCount=0;
    const read=FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL=function(file){qa.readCount++;return read.call(this,file)};
    document.dispatchEvent(new DragEvent("drop",{dataTransfer:data,bubbles:true,cancelable:true}));
  });
  await frames(app.page);
  assert.equal(await app.page.evaluate(()=>qa.readCount),0);
  assert.equal(await app.page.locator(".images img").count(),0);
  await app.disabled("generate");
});

test("activeSeq restores the selected historical version even when two recipes are identical",async t=>{
  const app=await boot(t,{native:true});
  await loadJson(app,"importRecipe",fixture());
  await loadJson(app,"importRecipe",fixture());
  const {history}=await app.snapshot();
  assert.equal(history.length,2);
  assert.deepEqual(history[0].recipe,history[1].recipe);
  assert.notEqual(history[0].seq,history[1].seq);
  await tab(app,"versions");
  await app.page.locator("#versions button").last().click();
  assert.equal(await app.page.evaluate(()=>StudioCanvas.history.current.seq),history[0].seq);
  await app.by("saveProject").click();
  const {workspace}=(await app.requests()).find(req=>req.action==="save_workspace").payload;
  assert.equal(workspace.activeSeq,history[0].seq);
  await app.page.locator("#versions button").first().click();
  await app.queue("open_workspace",{workspace,name:"qa.autosad.json"});
  await app.by("openProject").click();
  await confirmIfNeeded(app);
  assert.equal(await app.page.evaluate(()=>StudioCanvas.history.current.seq),history[0].seq);
  assert.equal(await app.matched(),false);
  await app.disabled("accept");
});

test("offline primary action edits the example and can reload it on a new empty board",async t=>{
  const app=await boot(t);
  assert.equal(await app.by("generate").isVisible(),false);
  await app.by("editLocal").click();
  assert.equal(await app.by("editor").isVisible(),true);
  await app.by("newProject").click();
  await confirmIfNeeded(app);
  assert.equal((await app.snapshot()).recipe,null);
  assert.equal(await app.by("modelCanvas").isVisible(),false);
  await app.by("editLocal").click();
  assert.ok((await app.snapshot()).recipe.parts.length>1);
  assert.equal(await app.by("modelCanvas").isVisible(),true);
  assert.deepEqual(await app.requests(),[]);
});

test("renaming pre-fills the current title, persists literal text and retains candidate geometry",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  const before=await app.snapshot();
  await tab(app,"versions");
  await app.by("renameVersion").click();
  assert.equal(await app.by("versionTitle").inputValue(),before.history[0].title);
  await app.by("versionTitle").fill("取消這個標題");
  await app.by("no").click();
  await frames(app.page);
  assert.deepEqual(await app.snapshot(),before);
  const title="桌板 <b>版本 01</b>";
  await app.by("renameVersion").click();
  await app.by("versionTitle").fill(" "+title+" ");
  await app.by("versionTitle").press("Enter");
  await frames(app.page);
  const after=await app.snapshot();
  assert.equal(after.history.length,1);
  assert.equal(after.history[0].title,title);
  assert.deepEqual(after.recipe,before.recipe);
  assert.equal(after.activeSeq,before.activeSeq);
  assert.equal(await app.page.locator("#versions button b").count(),0);
  assert.equal(await app.matched(),true);
  await app.by("saveProject").click();
  const {workspace}=(await app.requests()).find(req=>req.action==="save_workspace").payload;
  assert.equal(workspace.history[0].title,title);
  assert.deepEqual((await app.requests()).map(req=>req.action),["ready","save_workspace"]);
});

test("removing an active candidate version changes only the board and revokes acceptance",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  const next=fixture();next.name="第二版桌子";
  next.parts[0].size[0]=800;
  const second=preview({root_pid:49,recipe:next,name:next.name,
    bounds:{width:800,depth:460,height:550},dimensions_mm:{width:800,depth:460,height:550}});
  await app.emit("state",{busy:true});
  await app.emit("preview",second);
  await app.emit("state",{busy:false});
  await tab(app,"versions");
  const before=await app.snapshot();
  assert.equal(before.history.length,2);
  assert.equal(await app.matched(),true);
  await app.by("removeVersion").click();
  await app.by("no").click();
  await frames(app.page);
  assert.deepEqual(await app.snapshot(),before);
  await app.by("removeVersion").click();
  await app.by("yes").click();
  await frames(app.page);
  const after=await app.snapshot();
  assert.equal(after.history.length,1);
  assert.equal(after.activeSeq,before.history[0].seq);
  assert.equal(after.recipe.name,"QA table");
  assert.equal(await app.by("dimensions0").inputValue(),"620");
  await app.disabled("removeVersion");
  await app.disabled("accept");
  await app.emit("preview",second);
  assert.equal(await app.matched(),false);
  assert.equal((await app.snapshot()).recipe.name,"QA table");
  assert.deepEqual((await app.requests()).map(req=>req.action),["ready"]);
});

test("native resize and accept requests carry candidate identity and use measured transforms",async t=>{
  const initial=preview();
  const app=await boot(t,{native:true,preview:initial});
  const root_transform=[2,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const measured={width:1240,depth:460,height:550};
  const resized=preview({root_transform,bounds:measured,dimensions_mm:measured});
  await app.by("dimensions0").fill("1240");
  await app.queue("apply_dimensions",{},[["preview",resized]]);
  await app.by("dimensions-button").click();
  const {payload}=(await app.requests()).find(req=>req.action==="apply_dimensions");
  assert.equal(payload.expected_root_pid,String(initial.root_pid));
  assert.deepEqual(payload.expected_transform,initial.root_transform);
  assert.equal(payload.width,1240);
  close(await app.page.evaluate(()=>StudioCanvas.viewport.getDimensions()),[1240,460,550]);
  const after=await app.snapshot();
  assert.equal(after.history.length,2);
  assert.deepEqual(after.root_transform,root_transform);
  const accepted={...resized,state:"accepted",can_accept:false};
  await app.queue("accept",accepted,[["preview",accepted]]);
  await app.by("accept").click();
  const accept=(await app.requests()).find(req=>req.action==="accept");
  assert.equal(accept.payload.expected_root_pid,String(initial.root_pid));
  assert.deepEqual(accept.payload.expected_transform,root_transform);
  assert.equal((await app.snapshot()).history.at(-1).accepted,true);
  await app.disabled("accept");
  await app.queue("save_skp_copy",{saved:true,name:'test.skp'});
  await app.by('skpCopy').click();
  const copy=(await app.requests()).find(req=>req.action==='save_skp_copy');
  assert.deepEqual(copy.payload,{expected_root_pid:String(initial.root_pid)});
  assert.equal((await app.snapshot()).history.length,2);
});

test("new board suppresses stale candidate context and never auto-disposes SketchUp objects",async t=>{
  const app=await boot(t,{native:true,preview:preview()});
  await app.by("newProject").click();
  await confirmIfNeeded(app);
  assert.equal((await app.snapshot()).recipe,null);
  assert.equal((await app.snapshot()).history.length,0);
  assert.equal(await app.matched(),false);
  await app.by("brief").fill("建立全新的雙人沙發");
  await app.by("generate").click();
  await confirmIfNeeded(app);
  const requests=await app.requests();
  assert.deepEqual(requests.map(req=>req.action),["ready","send"]);
  assert.equal(requests[1].payload.canvas_context,false);
  assert.deepEqual(requests[1].payload.images,[]);
  assert.deepEqual(requests[1].payload.dimensions,{});
});
