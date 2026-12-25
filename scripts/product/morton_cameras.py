"""Scoring cameras for Morton, solved once from pixels picked by hand on the four maker photos
and the official overall size. No model of any kind enters. Camera convention is the one of
photo_match.py: [azimuth, tilt, distance, focal px, centre x, centre y] at 1500 px, scale 1.
Chair frame: x mirrored (the chair's +x is image right in the front photo), front is -y, z up.
Usage: python -B scripts/product/morton_cameras.py [--out FILE]"""
import argparse,json
from pathlib import Path
import numpy as np
root=Path(__file__).resolve().parents[2]
W,D,H=539.75,546.1,755.65
VIEWS={'back':('work/dining051/fullMorton-0.src',np.pi),'reverse':('work/dining051/fullMorton-1.src',-.6),
  'side':('work/dining051/fullMorton-2.src',-np.pi/2),'front':('work/dining051/fullMorton-3.src',0)}
# feature: {view: {side: pixel}}; side +1 / -1 is the chair's +x / -x member of a mirrored pair.
PIXELS={
 # centre of the lowest dark row of each leg
 'front_foot':{'front':{1:(1110,1452),-1:(377,1450)},'back':{1:(416,1212),-1:(1087,1212)},'reverse':{1:(1230,1322),-1:(678,1452)},'side':{-1:(1208,1452)}},
 'rear_foot':{'front':{1:(1052,1226),-1:(434,1225)},'back':{1:(361,1450),-1:(1133,1452)},'reverse':{1:(785,1160),-1:(269,1263)},'side':{-1:(408,1451)}},
 # outer front end of each short arm of the top rail
 'arm_tip':{'front':{1:(1196,172),-1:(304,172)},'back':{1:(247,110),-1:(1253,110)}},
 # lower end of the front apron where it meets each front leg
 'front_apron':{'front':{1:(1037,796),-1:(456,795)},'reverse':{1:(1135,726),-1:(695,796)}},
 # ends of the lower edge of the side rail, where it meets the rear and the front leg
 'side_rail_rear':{'reverse':{-1:(325,732)},'side':{-1:(490,835)}},
 'side_rail_front':{'reverse':{-1:(629,794)},'side':{-1:(1087,798)}},
 # where the front face edges of the centre slat meet the seat
 'slat_seat':{'front':{1:(815,586),-1:(674,586)},'reverse':{1:(620,576),-1:(512,589)}},
}
# Single points on the mirror plane.
CENTRE={'rail_top':{'front':(750,45),'back':(750,50)}}
def project(cam,P):
    az,el,dist,f,cx,cy=cam
    d=np.array([-np.sin(az)*np.cos(el),np.cos(az)*np.cos(el),-np.sin(el)]);r=np.array([np.cos(az),np.sin(az),0]);u=np.cross(r,d)
    q=P-(np.array([0,0,400])-d*dist);z=q@d
    return np.array([cx+f*(q@r)/z,cy-f*(q@u)/z])
def unpack(x):
    n=len(VIEWS);cams={v:x[6*i:6*i+6] for i,v in enumerate(VIEWS)};pts=x[6*n:].reshape(-1,3)
    return cams,pts
NAMES=list(PIXELS)+list(CENTRE)
def residuals(x):
    cams,pts=unpack(x);P=dict(zip(NAMES,pts));out=[]
    for name,views in PIXELS.items():
        for view,sides in views.items():
            for side,px in sides.items():
                out+=list((project(cams[view],P[name]*[side,1,1])-px)/4)
    for name,views in CENTRE.items():
        for view,px in views.items():out+=list((project(cams[view],P[name]*[0,1,1])-px)/6)
    # Official size: arm tips give the width, the rail top the height, feet and rail the depth.
    out+=[(P['arm_tip'][0]-W/2)/2,(P['rail_top'][2]-H)/2,P['front_foot'][2]/1,P['rear_foot'][2]/1]
    out+=[(P['front_foot'][1]-(-D/2+17))/6,(P['rail_top'][1]-(D/2-20))/25]
    # Ordinary product photography: near the labelled azimuth, low tilt, one shoot.
    el=np.mean([c[1] for c in cams.values()]);dist=np.mean([np.log(abs(c[2])) for c in cams.values()])
    for view,(_,az) in VIEWS.items():
        c=cams[view];out+=[(c[0]-az)/(.12 if view in ('reverse',) else .03),(c[1]-.17)/.08,(c[1]-el)/.02,
            (np.log(abs(c[2]))-dist)/.1,np.log(abs(c[2])/4800)/.35]
    return np.array(out)
def solve():
    x=[]
    for view,(_,az) in VIEWS.items():x+=[az,.17,4800,4800*.0017*1.0,750,750]
    for name in NAMES:
        x+={'front_foot':[220,-255,0],'rear_foot':[220,200,0],'arm_tip':[269,0,690],'front_apron':[200,-190,360],
            'slat_seat':[46,170,445],'side_rail_rear':[190,160,360],'side_rail_front':[190,-200,360],'rail_top':[0,250,755]}[name]
    x=np.array(x,float)
    for i in range(len(VIEWS)):x[6*i+3]=x[6*i+2]*1.7/3
    lam=1e-2
    r=residuals(x)
    for _ in range(300):
        J=np.empty((len(r),len(x)))
        for k in range(len(x)):
            h=1e-6*max(1,abs(x[k]));t=x.copy();t[k]+=h;J[:,k]=(residuals(t)-r)/h
        while True:
            A=J.T@J;step=np.linalg.solve(A+lam*np.diag(np.diag(A)+1e-9),-J.T@r);t=x+step;rt=residuals(t)
            if rt@rt<r@r:x,r=t,rt;lam=max(lam/5,1e-7);break
            lam*=8
            if lam>1e8:return x,r
        if np.abs(step).max()<1e-7:break
    return x,r
if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--out',default=str(root/'outputs/product-7/morton/cameras.json'));a=ap.parse_args()
    x,r=solve();cams,pts=unpack(x);P=dict(zip(NAMES,pts))
    errors={}
    for name,views in PIXELS.items():
        for view,sides in views.items():
            for side,px in sides.items():errors[f'{name} {view} {side:+d}']=round(float(np.linalg.norm(project(cams[view],P[name]*[side,1,1])-px)),1)
    res={'scale':1,'photos':{v:p for v,(p,_) in VIEWS.items()},'cameras':{v:[float(n) for n in c] for v,c in cams.items()},
      'method':'hand-picked pixels and the official size only, solved before and independently of any model',
      'pixels':{n:{v:{str(s):p for s,p in q.items()} for v,q in m.items()} for n,m in PIXELS.items()},
      'centre_pixels':CENTRE,'points_mm':{n:[round(float(v),1) for v in P[n]] for n in NAMES},
      'reprojection_px':errors}
    out=Path(a.out);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(res,indent=1),encoding='utf8')
    print(json.dumps({'cameras':res['cameras'],'points':res['points_mm'],'rms_px':float(np.sqrt(np.mean(np.array(list(errors.values()))**2))),
      'worst':sorted(errors.items(),key=lambda e:-e[1])[:8]},indent=1))
