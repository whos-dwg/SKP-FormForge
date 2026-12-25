// Calicut through public workshop controls only. Coordinates were measured from the maker's
// photos; everything else is the tool's own detection and defaults.
async function weaveFlow(snapshot=async()=>{}) {
 const el=id=>document.getElementById(id),click=id=>el(id).click();
 const find=(attr,k)=>document.querySelector('#workshop ['+attr+'="'+k+'"]');
 const wait=async(fn,what)=>{for(let n=0;n<900;n++){if(fn())return;await new Promise(r=>setTimeout(r,80))}
   throw Error('timeout '+what+'｜'+el('shopStatus').textContent+'｜'+el('textStatus').textContent)};
 const expect=(ok,msg)=>{if(!ok)throw Error(msg)};
 const set=(id,v)=>{el(id).value=v;el(id).dispatchEvent(new Event('change'))};
 const notes={},timing={};
 const steps=n=>el('shopSteps').textContent.startsWith(n+' 步');
 const tube=async(name,radius,nodes)=>{
   const o=[...el('shopTube').options].find(x=>x.textContent===name);expect(o,'no tube '+name);
   el('shopTube').dispatchEvent(new Event('focus'));set('shopTube',o.value);
   notes.auto[name]=[el('shopRadius').value,el('shopNodes').value];
   set('shopRadius',radius);set('shopNodes',nodes.map(n=>n.join(', ')).join('\n'));
   expect(!el('shopStatus').classList.contains('warn'),el('shopStatus').textContent);
 };
 click('workshopOpen');find('data-shop','weave').click();
 let t=performance.now();click('shopSplit');await wait(()=>steps(1),'split');
 timing.split=Math.round(performance.now()-t);notes.split=el('shopStatus').textContent;await snapshot('split');
 t=performance.now();click('shopTrace');await wait(()=>el('shopTube').options.length===3,'trace');
 timing.trace=Math.round(performance.now()-t);notes.trace=el('shopStatus').textContent;notes.auto={};
 await snapshot('trace');
 notes.weave=Object.fromEntries([...el('shopWeave').querySelectorAll('input')].map(i=>[i.id.slice(6),i.value]));
 await tube('主框',11.3,[[333.5,-266,0],[333.5,-266,655.5,48],[329,-27,655.5,230],[330.5,99.5,700],[322,128,709],[310,155,718],[290,196,731.5],[265,232,744],[235,259,756],[200,280,764],[160,292,769.5],[110,304,776],[60,312,780],[0,317,782]]);
 await tube('後腳',11.3,[[283,247,0],[280,166,560,200],[300,146,660,200],[319,135,706]]);
 await tube('座圈',11.3,[[0,-312,391],[270,-312,391,48],[258,191,380,36],[0,191,380]]);
 notes.follow=Object.fromEntries([...el('shopWeave').querySelectorAll('input')].map(i=>[i.id.slice(6),i.value]));
 set('weave_count',57);set('weave_straps',6);set('shopBackW',503);
 await snapshot('nodes');
 t=performance.now();click('shopAdd');await wait(()=>steps(2)||el('shopStatus').classList.contains('warn'),'build');
 expect(steps(2),el('shopStatus').textContent);timing.build=Math.round(performance.now()-t);
 await snapshot('built');
 find('data-shop','finish').click();
 find('data-finish','charcoal').click();for(const id of ['soft_seat','soft_back'])find('data-id',id).click();
 click('shopAdd');expect(steps(3),el('shopStatus').textContent);
 click('shopApply');expect(!el('workshop').open,el('shopStatus').textContent);
 click('structureOpen');
 el('dimensionRequest').value='總寬 698.5，總深 660.4，總高 850.9，座高 506';
 el('dimensionRequest').dispatchEvent(new Event('input'));
 t=performance.now();click('runDimension');
 await wait(()=>!el('measuredChanges').hidden||el('textStatus').classList.contains('warn'),'dimension');
 timing.dimension=Math.round(performance.now()-t);
 expect(!el('structureApply').disabled,el('textStatus').textContent);
 const rows=Array.from(el('measuredChanges').tBodies[0].rows,row=>Array.from(row.cells,c=>c.textContent));
 click('structureApply');expect(!el('structureDialog').open,'cannot apply dimensions');
 return {notes,timing,rows};
}
