/* The final acceptance rule is conjunctive. Candidate ordering only ranks
   diagnostics, and cannot promote a failure to an accepted result. */
(function(root){
  'use strict';
  const criteria=['components','proportions','junctions','sections','surfaces','weave'];
  const lowest=run=>Math.min(...run.reports.map(v=>v.iou));

  function gates(run) {
    const views=run.reports.map(v=>v.view);
    const side=run.reports.find(v=>v.view==='side'||v.view==='right');
    const coverage=views.length===4&&views.includes('front')&&views.includes('back')&&
      views.some(v=>v==='angle'||v==='reverse')&&!!side;
    const exactSide=!!side&&Math.abs(side.camera?.[0]-(side.view==='right'?1:-1)*Math.PI/2)<1e-10;
    const contour=coverage&&exactSide&&run.reports.every(v=>v.iou>=.90);
    const structure=run.quality?.pass===true;
    const review=run.review;
    const reviewed=!!review&&review.mesh_id===run.meshId;
    const noMajor=reviewed&&review.issues.every(x=>x.severity==='minor');
    const form=reviewed&&noMajor&&criteria.every(name=>review.checks[name]==='pass'||
      name==='weave'&&review.checks[name]==='na'&&!run.plan.parts.some(p=>p.kind==='weave'));
    return {coverage,exactSide,contour,structure,reviewed,form,pass:contour&&structure&&form};
  }

  function diagnosticOrder(a,b) {
    const rank=run=>{
      const g=gates(run);
      const blocking=run.review?.issues.filter(issue=>issue.severity!=='minor')||[];
      return [
        Number(!g.pass),Number(!g.reviewed),Number(!g.structure),
        run.quality?.total??1000,blocking.filter(issue=>issue.severity==='critical').length,
        Number(!g.form),blocking.length,Number(!g.contour),-lowest(run)
      ];
    };
    const x=rank(a),y=rank(b);
    for(let i=0;i<x.length;i++)if(x[i]!==y[i])return x[i]-y[i];
    return 0;
  }

  const api={gates,diagnosticOrder,lowest,criteria};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.ReviewQuality=api;
})(globalThis);
