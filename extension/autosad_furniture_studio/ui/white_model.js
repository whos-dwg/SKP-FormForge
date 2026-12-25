/* White inspection renders share the preview renderer and the candidate's
   exact triangles. Material, camera and marks alone change for inspection. */
(function(root) {
  'use strict';
  const angles={
    front:[-90,0],back:[90,0],side:[180,0],right:[0,0],oblique:[-51,26],
    rear:[125,32],top:[-90,90],bottom:[-90,-90],underside:[-126,-38]
  };

  function meshId(recipe) {
    const value=JSON.stringify(recipe.parts.map(p=>[p.id,p.vertices,p.faces,p.position,p.rotation]));
    let hash=2166136261;
    for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);
    return 'mesh_'+(hash>>>0).toString(36)+'_'+value.length.toString(36);
  }

  function closeups(quality,dims,prior=[]) {
    const fromPrior=prior.filter(x=>Array.isArray(x.at_mm)&&x.at_mm.length===3).map(x=>({
      at:x.at_mm,label:[x.part,x.mate].filter(Boolean).join(' / ')||'Previous review'
    }));
    const current=quality.issues.map(x=>({at:x.at_mm,label:[x.part,x.mate].filter(Boolean).join(' / ')}));
    const overview=[
      {at:[0,0,dims.seat-12],label:'Seat / frame'},
      {at:[0,dims.depth*.34,dims.seat+dims.height*.12],label:'Rear joints'},
      {at:[dims.width*.28,-dims.depth*.26,dims.seat*.68],label:'Front / underside'},
      {at:[0,dims.depth*.3,dims.height*.78],label:'Backrest detail'}
    ];
    const result=[];
    for(const mark of [...fromPrior,...current,...overview]){
      if(!result.some(o=>Math.hypot(...mark.at.map((v,i)=>v-o.at[i]))<dims.height*.12))result.push(mark);
      if(result.length>=4)break;
    }
    return result;
  }

  async function render(recipe,quality,dims,side,prior,progress=async()=>{}) {
    const tileW=482,tileH=426;
    const canvas=document.createElement('canvas'), view=new ModelViewport(canvas,{
      showDimensions:false,inspection:true,backgroundTop:'#faf9f6',backgroundBottom:'#dddcd8'
    });
    view.width=tileW;view.height=tileH;view.dpr=1;canvas.width=tileW;canvas.height=tileH;
    view.setRecipe({...recipe,parts:recipe.parts.map(p=>({...p,color:[231,229,222],opacity:1}))});
    const camera=view.camera.bind(view);
    const panels=[
      {role:'detail',name:'white_orthographic',label:'白模｜正、背、側、斜視',views:[
        ['front','Front'],['back','Rear'],[side==='right'?'right':'side',side==='right'?'Side +90°':'Side −90°'],['oblique','Front oblique']
      ]},
      {role:'top',name:'white_top_bottom',label:'白模｜俯、底及後斜視',views:[
        ['top','Top'],['bottom','Bottom'],['rear','Rear oblique'],['underside','Under frame']
      ]},
      {role:'bottom',name:'white_junctions',label:'白模｜局部接點',views:closeups(quality,dims,prior).map((x,i)=>[
        ['oblique','rear','underside','side'][i],x.label,x.at
      ])}
    ];
    try {
      const result=[];
      for(const panel of panels){
        const sheet=document.createElement('canvas');
        sheet.width=2*tileW;sheet.height=2*tileH;
        const ctx=sheet.getContext('2d');
        ctx.fillStyle='#f4f2ee';ctx.fillRect(0,0,sheet.width,sheet.height);
        for(const [i,[angle,title,at]] of panel.views.entries()){
          [view.yaw,view.pitch]=angles[angle].map(d=>d*Math.PI/180);
          view.camera=()=>{
            const c=camera();
            if(at){c.center=at;c.scale=tileW/(dims.height*.37);}
            return c;
          };
          view.render();
          const x=(i%2)*tileW,y=Math.floor(i/2)*tileH;
          ctx.drawImage(canvas,x,y);
          ctx.fillStyle='rgba(250,249,246,.94)';ctx.fillRect(x+1,y+1,tileW-2,28);
          ctx.fillStyle='#343133';ctx.font='600 13px "Segoe UI", sans-serif';
          ctx.fillText(title,x+11,y+19,tileW-22);
          ctx.strokeStyle='#e0ded8';ctx.strokeRect(x+.5,y+.5,tileW-1,tileH-1);
          if(at){
            const pt=view.project(at);
            ctx.strokeStyle='#bd542d';ctx.lineWidth=1.75;
            ctx.beginPath();ctx.arc(x+pt.x,y+pt.y,10,0,2*Math.PI);ctx.stroke();
            ctx.fillText(at.map(n=>Math.round(n)).join(', ')+' mm',x+11,y+tileH-10);
          }
        }
        const data=sheet.toDataURL('image/jpeg',.92).split(',')[1];
        if(!data)throw Error('白模渲染失敗。');
        result.push({name:panel.name+'.jpg',mime:'image/jpeg',view:panel.role,label:panel.label,data});
        await progress();
      }
      return result;
    }finally{view.destroy();}
  }

  root.WhiteModel={meshId,render};
})(globalThis);
