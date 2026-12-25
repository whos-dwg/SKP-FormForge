'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parse,compare}=require('../extension/autosad_furniture_studio/ui/dimension_text');
const base={width:650,depth:740,height:750,seatWidth:550,seatDepth:520,seatHeight:420,armHeight:620,armHeights:[620,620]};
test('local command uses actual dimensions in mm and retains all unspecified anchors',()=>{
  for(const text of ['座高改為 44 公分，鎖定外框和扶手高','座高提高 20 mm，總寬維持不變','請把座高設為０.４４ｍ','座高+20，其他不變']){
    const t=parse(text,base);
    assert.deepEqual(t,{seatHeight:440});
    const rows=compare(base,{...base,...t},t);
    assert.equal(rows.length,8);assert.equal(rows.filter(r=>r.changed).length,1);
  }
  assert.deepEqual(parse('座面高度降低1.5cm，扶手高度調到65公分',base),{seatHeight:405,armHeight:650});
});
test('reject ambiguous, conflicting, unavailable, partial and out-of-range requests',()=>{
  for(const text of ['座高 440，座高不變','鎖定外框，寬度增大20','鎖定外框，總寬700','座高420，改用鋼材','增高20','座高降到-2','座高 +200m','座高一半','座高 4 4','保持外框']){
    assert.throws(()=>parse(text,base),text);
  }
  assert.throws(()=>parse('扶手高 650',{...base,armHeight:null}));
  assert.throws(()=>parse('扶手高+10',{...base,armHeights:[610,630]}));
  assert.throws(()=>compare(base,{...base,seatHeight:440,armHeights:[620,621]},{seatHeight:440}));
});
test('from/to and directional commands preserve locked measurements',()=>{
  for(const text of ['把座高從42公分調到44公分，其他尺寸不變',
    '座高提高到 440 mm，總寬、總深、總高維持不變','座高 +2 cm，鎖定外框與扶手高',
    '請將座面高度從0.42m提高到44cm，其他尺寸維持不變']){
    const targets=parse(text,base);
    assert.deepEqual(targets,{seatHeight:440});
    const after={...base,...targets};
    assert.equal(compare(base,after,targets).length,8);
    for(const k of ['width','depth','height','seatWidth','seatDepth'])
      assert.throws(()=>compare(base,{...after,[k]:base[k]+1},targets));
  }
  assert.deepEqual(parse('座高從420降低到40公分，座寬加寬1cm，總深加深5',base),
    {seatHeight:400,seatWidth:560,depth:745});
});
test('reject stale measurements, incompatible verbs, incomplete clauses and contradictory directions',()=>{
  for(const text of ['座高從41公分調到44公分','座高從42調到44公分','座高從420加高20',
    '座高從420mm440mm','座高從420調到440左右','座高從420調到440，其他尺寸不變但換布',
    '座高提高到419','座高降低到43cm','座高提高到420','座高加寬20','座深加高5',
    '總高加深5','總寬提高到700','座寬降低10','座高+20，鎖定外框座深','座高+20，鎖定外框與座高'])
    assert.throws(()=>parse(text,base),text);
  const uneven={...base,armHeights:[610,630]};
  for(const text of ['扶手高從620調到650','扶手高提高到625','扶手高降低到615'])
    assert.throws(()=>parse(text,uneven),text);
});
test('comparison requires every requested dimension even when another change succeeds',()=>{
  const targets={width:660,seatHeight:440},after={...base,...targets};
  for(const invalid of [undefined,null,NaN,Infinity]){
    assert.throws(()=>compare({...base,width:invalid},after,targets));
    assert.throws(()=>compare(base,{...after,width:invalid},targets));
    assert.throws(()=>compare(base,after,{...targets,width:invalid}));
  }
  assert.throws(()=>compare(base,after,{...targets,unknown:10}));
  assert.throws(()=>compare(base,{...after,armHeights:[620]},targets));
  assert.throws(()=>compare({...base,armHeights:[null,620]},after,{...targets,armHeight:620}));
  assert.throws(()=>compare(base,{...after,armHeight:null}, {...targets,armHeight:620}));
});
