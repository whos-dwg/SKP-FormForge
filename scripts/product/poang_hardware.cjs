'use strict';
// Extract only the six exposed stud surfaces of the known, measured model.
// A shared perimeter is intentional. No duplicate faces, caps or invented shafts.
function splitStuds(recipe) {
  const parts=[],hardware=[],retained={};
  for(const p of recipe.parts) {
    if(!['part_03','part_04'].includes(p.id)){parts.push(p);continue}
    const points=p.vertices.map(v=>v.map((x,k)=>x+p.position[k]));
    const edge=p.id==='part_03'?332:335.5;
    const caps=[[0,60],[180,330],[540,670]].map(([min,max])=>{
      const tips=points.filter(([x,y,z])=>Math.abs(x)>edge&&z>min&&z<max);
      if(tips.length<15||tips.length>70)throw Error('unexpected stud location');
      const center=[1,2].map(k=>(Math.min(...tips.map(t=>t[k]))+Math.max(...tips.map(t=>t[k])))/2);
      return {center,faces:[]};
    });
    const body=[];
    p.faces.forEach((face,i)=>{
      const xyz=face.map(j=>points[j]);
      const x=xyz.reduce((s,v)=>s+Math.abs(v[0]),0)/3;
      const cap=x>edge-.5&&caps.find(({center:[y,z]})=>{
        const d=xyz.map(v=>Math.hypot(v[1]-y,v[2]-z));
        return Math.max(...d)<15 && d.reduce((s,r)=>s+r,0)<30;
      });
      (cap?cap.faces:body).push(i);
    });
    function subset(indices,props) {
      const ids=[...new Set(indices.flatMap(i=>p.faces[i]))];
      const newIndex=new Map(ids.map((v,k)=>[v,k]));
      const vertices=ids.map(i=>points[i]);
      const position=[0,1,2].map(k=>(Math.min(...vertices.map(t=>t[k]))+Math.max(...vertices.map(t=>t[k])))/2);
      return {...p,...props,position,vertices:vertices.map(t=>t.map((x,k)=>x-position[k])),
        uvs:ids.map(i=>p.uvs[i]),faces:indices.map(i=>p.faces[i].map(j=>newIndex.get(j)))};
    }
    retained[p.id]=body;
    parts.push(subset(body,{}));
    for(const {faces} of caps){
      if(faces.length<30||faces.length>120)throw Error('unexpected stud area');
      const id='stud_'+String(hardware.length+1).padStart(2,'0');
      hardware.push(subset(faces,{id,name:'Hardware '+id,color:[151,149,145],material_group:'Hardware'}));
    }
  }
  if(hardware.length!==6)throw Error('six studs required');
  return {recipe:{...recipe,parts:parts.concat(hardware)},retained};
}
module.exports={splitStuds};
