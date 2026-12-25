// Exercise only the public controls. Executed by both the offline test and the isolated native fixture.
async function workshopFlow(snapshot=async()=>{}) {
 const el=id=>document.getElementById(id),click=id=>el(id).click();
 const button=(attr,k)=>document.querySelector('#workshop ['+attr+'="'+k+'"]').click();
 const field=(id,v)=>{el(id).value=v;el(id).dispatchEvent(new Event('input'))};
 const select=(ids)=>ids.forEach(id=>button('data-id',id));
 const wait=async fn=>{for(let n=0;n<200;n++){if(fn())return;await new Promise(r=>setTimeout(r,80))}throw Error('timeout '+el('shopStatus').textContent+' '+el('textStatus').textContent)};
 const expect=(ok,msg)=>{if(!ok)throw Error(msg)};
 const steps=[];
 function add(){
   click('shopAdd');
   expect(el('shopSteps').textContent.startsWith((steps.length+1)+' 步'),el('shopStatus').textContent);
   steps.push(el('shopStatus').textContent);
 }
 click('cleanOpen');await wait(()=>!el('cleanApply').disabled);
 expect(el('feetInfo').textContent.includes('滑橇'),el('feetInfo').textContent);
 click('cleanApply');
 click('workshopOpen');
 select(['part_12','part_13']);click('shopRight');select(['part_07','part_14']);
 field('shopN',3);field('shopLevels','442, 752, 905');add();
 await snapshot('crossbars');
 button('data-shop','bend');field('shopRise',10);field('shopSweep',8);add();
 await snapshot('curve');
 button('data-shop','metal');select(['part_03','part_04']);click('shopScan');
 const heads=el('shopHeads').querySelectorAll('input');
 expect(heads.length===6,'expected 6 heads, got '+heads.length);
 el('shopHeads').querySelector('button').click();await snapshot('hardware');
 heads[0].click();add();expect(steps.at(-1).includes('5 個'),'subset');
 click('shopUndo');steps.pop();select(['part_03','part_04']);click('shopScan');add();
 button('data-shop','finish');button('data-finish','birch');click('shopBent');
 select(['part_03','part_04']);add();
 click('shopStraight');
 select(['part_07','part_08','part_09','part_11','part_12','part_13','part_14','part_16','rail_1','rail_2','rail_3']);add();
 button('data-finish','charcoal');select([1,2,5,6,10,15,17,18,19,20,23,24].map(n=>'part_'+String(n).padStart(2,'0')));add();
 button('data-finish','pad');select(['part_21','part_22']);add();
 click('shopBefore');expect(el('shopApply').disabled,'before state can commit');click('shopAfter');
 button('data-shop-view','back');await snapshot('grain');
 click('shopApply');
 expect(!el('workshop').open,el('shopStatus').textContent);
 click('structureOpen');field('dimensionRequest','總寬 680，總深 820，座墊寬 560，座墊深 500，座高 420，鎖定總高與扶手高');
 click('runDimension');
 await wait(()=>!el('measuredChanges').hidden||el('textStatus').classList.contains('warn'));
 expect(!el('structureApply').disabled,el('textStatus').textContent);
 const rows=Array.from(el('measuredChanges').tBodies[0].rows,row=>Array.from(row.cells,c=>c.textContent));
 await snapshot('dimensions');click('structureApply');
 expect(!el('structureDialog').open,'cannot apply dimensions');
 return {steps,rows};
}
