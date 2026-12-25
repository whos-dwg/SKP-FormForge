"""Angle between the texture's grain direction on each face and the long direction of its part.

Usage: grain_angle.py RECIPE.json GRAIN.json REFERENCES.json [--out FILE]
REFERENCES names, per part id, how the long direction is defined for MEASUREMENT ONLY, written by
a person after looking at the part; the mapping itself never reads it.
  "axis"        principal axis of the part
  "curve"       tangent of a quartic fitted to all vertices along the principal axis
  "walls"       a rail loop or U: each face runs horizontally, across its own normal
  [x, y, z]     a chosen direction (boards), projected into each face
Faces whose normal is within 45 degrees of the long direction are end grain and listed apart."""
import argparse,json
from pathlib import Path
import numpy as np

def stats(angle,area):
    if not len(angle):return None
    order=np.argsort(angle);a,w=angle[order],area[order];c=np.cumsum(w)/w.sum()
    return {'median':round(float(a[np.searchsorted(c,.5)]),2),'p90':round(float(a[np.searchsorted(c,.9)]),2),'areaMm2':round(float(w.sum()))}

def measure(recipe,grain,references):
    result={};alls=[];ends=[]
    for part in recipe['parts']:
        if part['id'] not in grain:continue
        V=np.array(part['vertices'],float);F=np.array(part['faces']);T=V[F]
        uv=np.array(grain[part['id']],float)
        e1,e2=T[:,1]-T[:,0],T[:,2]-T[:,0];d1,d2=uv[:,1]-uv[:,0],uv[:,2]-uv[:,0]
        det=d1[:,0]*d2[:,1]-d1[:,1]*d2[:,0]
        normal=np.cross(e1,e2);area=np.linalg.norm(normal,axis=1)/2;normal/=np.maximum(2*area,1e-12)[:,None]
        good=(np.abs(det)>1e-12)&(area>1e-9)
        flow=(e1*d2[:,1:2]-e2*d1[:,1:2])/np.where(good,det,1)[:,None]
        flow/=np.maximum(np.linalg.norm(flow,axis=1),1e-12)[:,None]
        centre=T.mean(1);mean=(centre*area[:,None]).sum(0)/area.sum()
        q=centre-mean;axis=np.linalg.eigh((q*area[:,None]).T@q)[1][:,-1]
        rule=references.get(part['id'],'axis')
        if rule=='axis':ref=np.tile(axis,(len(F),1))
        elif rule=='curve':
            side=np.linalg.svd(np.eye(3)-np.outer(axis,axis))[0][:,:2]
            t=(V-mean)@axis;ref=np.tile(axis,(len(F),1))
            for k in range(2):
                fit=np.polyfit(t,(V-mean)@side[:,k],4)
                ref=ref+np.polyval(np.polyder(fit),(centre-mean)@axis)[:,None]*side[:,k]
        elif rule=='walls':
            run=np.cross(normal,[0,0,1.]);flat=np.linalg.norm(run,axis=1)<.5
            lo,hi=V.min(0),V.max(0)
            for i in np.where(flat)[0]:
                dist=[min(centre[i,k]-lo[k],hi[k]-centre[i,k]) for k in (0,1)]
                run[i]=(0,1,0) if dist[0]<dist[1] else (1,0,0)
            ref=run
        else:ref=np.tile(np.array(rule,float),(len(F),1))
        ref=ref/np.linalg.norm(ref,axis=1)[:,None]
        end=np.abs((ref*normal).sum(1))>.7
        tangent=ref-normal*(ref*normal).sum(1)[:,None]
        tangent/=np.maximum(np.linalg.norm(tangent,axis=1),1e-12)[:,None]
        angle=np.degrees(np.arccos(np.clip(np.abs((tangent*flow).sum(1)),0,1)))
        angle[~good]=90
        side=~end&(area>1e-9)
        result[part['id']]={'rule':rule,'side':stats(angle[side],area[side]),'end':stats(angle[end&good],area[end&good])}
        alls.append((angle[side],area[side]));ends.append((angle[end&good],area[end&good]))
    join=lambda l:stats(np.concatenate([a for a,_ in l]),np.concatenate([w for _,w in l]))
    return {'parts':result,'side':join(alls),'end':join(ends)}

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('recipe');ap.add_argument('grain');ap.add_argument('references');ap.add_argument('--out')
    a=ap.parse_args()
    load=lambda p:json.loads(Path(p).read_text(encoding='utf8'))
    result=measure(load(a.recipe),load(a.grain),load(a.references))
    if a.out:Path(a.out).write_text(json.dumps(result,indent=1,ensure_ascii=False),encoding='utf8')
    for k,v in result['parts'].items():print(k,v['rule'],v['side'],'end',v['end'])
    print('ALL side',result['side'],'end',result['end'])
