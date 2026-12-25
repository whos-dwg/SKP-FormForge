const {zoomAt,fit,defaults}=require('../extension/autosad_furniture_studio/ui/board.js');
const {Revisions,editVertices}=require('../extension/autosad_furniture_studio/ui/revisions.js');
for(let i=0;i<100;i++){
 const v={x:i-40,y:60-i,zoom:1+i/50}, r=zoomAt(v,400,500,.2+i/20);
 if(Math.abs((400-r.x)/r.zoom-(400-v.x)/v.zoom)>1e-9||
    Math.abs((500-r.y)/r.zoom-(500-v.y)/v.zoom)>1e-9)throw Error('zoom anchor');
}
let count=0;function ok(v){if(!v)throw Error('failure '+count);count++}
 const v=new Revisions((recipe,m)=>{if(!recipe.p)throw Error("invalid");return {recipe:JSON.parse(JSON.stringify(recipe)),root_transform:m}});
 for(let p=1;p<=48;p++)v.add({recipe:{p}});
 ok(v.entries.length===40);ok(v.current.seq===48);ok(v.list[39].seq===9);
 v.link(v.current,true);ok(v.canAccept);v.activate(4);ok(!v.canAccept);v.activate(39);ok(!v.canAccept);
 v.link(v.current);v.confirm();ok(v.current.accepted&&!v.canAccept);
 let data=v.serialize();data[3].recipe={};try{v.load(data,null)}catch(e){ok(e.message==="invalid")}
 ok(v.entries[3].recipe.p===12&&v.current.accepted);
 v.load(v.serialize(),{recipe:{p:11}});ok(v.current.seq===11&&!v.canAccept);v.add({recipe:{p:66}});ok(v.current.seq===49&&v.entries[38].seq===48);
 let pts=editVertices([[5,2,1],[15,6,7]],{center:[10,4,4],size:[10,4,6]},[20,8,3],[11,3,1]);
 ok(JSON.stringify(pts)==='[[1,-1,-0.5],[21,7,2.5]]');if(count!==12)throw Error('assertions');
