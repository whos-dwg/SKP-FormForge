// Public controls only. Selections come from the suggest button and parameters from
// presets; only the finish groups are chosen by hand. Used offline and in SketchUp.
async function assistFlow(snapshot=async()=>{}) {
 const el=id=>document.getElementById(id),click=id=>el(id).click();
 const find=(attr,k)=>document.querySelector('#workshop ['+attr+'="'+k+'"]');
 const wait=async(fn,what)=>{for(let n=0;n<600;n++){if(fn())return;await new Promise(r=>setTimeout(r,80))}
   throw Error('timeout '+what+'｜'+el('shopStatus').textContent+'｜'+el('textStatus').textContent)};
 const expect=(ok,msg)=>{if(!ok)throw Error(msg)};
 const notes={},timing={};let steps=0;
 const add=()=>{click('shopAdd');steps++;expect(el('shopSteps').textContent.startsWith(steps+' 步'),el('shopStatus').textContent)};
 const preset=async id=>{
   const button=()=>document.querySelector('#shopPresets [data-preset="'+id+'"]');
   await wait(()=>button()?.getAttribute('aria-disabled')==='false',id);button().click();
 };
 const auto=async(count,key)=>{
   const start=performance.now();click('shopAuto');
   await wait(()=>el('shopPicked').textContent==='已選 '+count+' 件',key);
   timing[key]=Math.round(performance.now()-start);notes[key]=el('shopStatus').textContent;
 };
 click('cleanOpen');await wait(()=>!el('cleanApply').disabled,'clean');click('cleanApply');
 click('workshopOpen');
 await auto(4,'rails');
 await preset('rails-ladder');notes.levels=el('shopLevels').value;await snapshot('rails');add();
 find('data-shop','bend').click();await preset('bend-relaxed');
 notes.bend=[el('shopRise').value,el('shopSweep').value];await snapshot('bend');add();
 find('data-shop','metal').click();await preset('metal-medium');
 await auto(2,'metal');click('shopScan');
 expect(el('shopHeads').querySelectorAll('input').length===6,'expected 6 heads');await snapshot('metal');add();
 const finish=(kind,ids)=>{
   find('data-finish',kind).click();for(const id of ids)find('data-id',id).click();add();
 };
 const parts=list=>list.map(n=>'part_'+String(n).padStart(2,'0'));
 find('data-shop','finish').click();click('shopBent');finish('birch',parts([3,4]));
 click('shopStraight');finish('birch',parts([7,8,9,11,12,13,14,16]).concat('rail_1','rail_2','rail_3'));
 finish('charcoal',parts([1,2,5,6,10,15,17,18,19,20,23,24]));
 finish('pad',parts([21,22]));
 click('shopApply');expect(!el('workshop').open,el('shopStatus').textContent);
 click('structureOpen');
 el('dimensionRequest').value='總寬 680，總深 820，座墊寬 560，座墊深 500，座高 420，鎖定總高與扶手高';
 el('dimensionRequest').dispatchEvent(new Event('input'));
 click('runDimension');
 await wait(()=>!el('measuredChanges').hidden||el('textStatus').classList.contains('warn'),'dimension');
 expect(!el('structureApply').disabled,el('textStatus').textContent);
 const rows=Array.from(el('measuredChanges').tBodies[0].rows,row=>Array.from(row.cells,c=>c.textContent));
 click('structureApply');expect(!el('structureDialog').open,'cannot apply dimensions');
 return {notes,timing,rows};
}
