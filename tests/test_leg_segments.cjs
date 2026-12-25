const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {analyze} = require('../extension/autosad_furniture_studio/ui/leg_segments.js');

function rod(id,z,height=160,x=0,width=32) {
  return {id,kind:'box',size:[width,32,height],position:[x,0,z+height/2],rotation:[0,0,0]};
}
const recipe = (...parts) => ({name:'test',version:1,unit:'mm',parts});

test('orders three segments by world elevation and reports largest seam without mutation', () => {
  const r = recipe(rod('a',324),rod('b',0),rod('c',161));
  const copy = structuredClone(r);
  const matrix = [1,0,0,0,0,-1,0,0,0,0,-1,0,55,80,510,1];
  const {segments,warnings} = analyze(r,matrix);
  assert.deepEqual(warnings,[]);
  assert.equal(segments.length,1);
  assert.deepEqual(segments[0].ids,['a','c','b']);
  assert.equal(segments[0].gap,3);
  assert.match(segments[0].reason,/小縫.*3.00 mm/);
  assert.deepEqual(r,copy);
});

test('inclined contact survives part rotation and world translation', () => {
  const a = rod('low',0), b = rod('high',0);
  a.rotation = b.rotation = [0,20,0];
  const angle = Math.PI/9;
  b.position = [160*Math.sin(angle),0,80+160*Math.cos(angle)];
  const result = analyze(recipe(a,b),[0,1,0,0,-1,0,0,0,0,0,1,0,100,-30,40,1]);
  assert.deepEqual(result.segments.map(s=>s.ids),[['low','high']]);
  assert.equal(result.segments[0].gap,0);
});

test('rejects seat, rail, foot plug, offset, step, large gap and crossing', () => {
  const a = rod('low',0);
  for (const b of [
    {...rod('seat',160),size:[460,480,40]},
    {...rod('rail',160),size:[320,32,32]},
    rod('plug',-15,15),rod('offset',160,160,18),rod('step',160,160,0,56),
    rod('far',165), {...rod('cross',40),rotation:[0,30,0]},
    {...rod('kink',160),rotation:[0,24,0]}
  ]) assert.deepEqual(analyze(recipe(a,b)).segments,[],b.id);
});

test('point contact at tapered tips is insufficient', () => {
  const tip = (id,z,angle) => ({id,kind:'mesh',position:[0,0,z],rotation:[angle,0,0],
    vertices:[[-16,-16,-80],[16,-16,-80],[16,16,-80],[-16,16,-80],
      [-16,-16,60],[16,-16,60],[16,16,60],[-16,16,60],[0,0,80]],
    faces:[[0,1,2],[0,2,3],...[0,1,2,3].flatMap(i=>{
      const j=(i+1)%4;
      return [[i,j,j+4],[i,j+4,i+4],[i+4,j+4,8]];
    })]});
  assert.deepEqual(analyze(recipe(tip('a',80,0),tip('b',240,180))).segments,[]);
});

test('ambiguous branches and incomplete geometry produce warnings', () => {
  for (const r of [recipe(rod('a',0),rod('b',160),rod('c',160)),recipe(rod('a',0),null)]) {
    const result = analyze(r);
    assert.deepEqual(result.segments,[]);
    assert.ok(result.warnings.length);
  }
});

const fixture = path.resolve(__dirname,'../outputs/v1.3.0-blind/ekenaeset/clean/clean.recipe.json');
test('clean reference detects front and rear shafts only', {skip:!fs.existsSync(fixture)}, () => {
  const r = JSON.parse(fs.readFileSync(fixture,'utf8'));
  const {segments} = analyze(r);
  assert.deepEqual(segments.map(s=>s.ids),[['part_07','part_14'],['part_11','part_12']]);
  assert.ok(segments.every(s=>s.gap===0));
});
