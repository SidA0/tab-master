"""Geometric sheet and tube checks in source coordinates. OCP lengths are mm."""
import json,sys
from pathlib import Path
import numpy as np
from collections import Counter,defaultdict
from OCP.TopAbs import TopAbs_FACE,TopAbs_VERTEX,TopAbs_REVERSED,TopAbs_WIRE
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Plane,GeomAbs_Cylinder
from OCP.BRep import BRep_Tool
from OCP.TopoDS import TopoDS
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from convert import loadbrep,explore
from itertools import combinations
IN=25.4
def faces_of(s):
    return [TopoDS.Face(f) for f in explore(s,TopAbs_FACE)]

def surfaces(s):
    planes,cylinders=[],[]
    for i,f in enumerate(faces_of(s)):
        sf=BRepAdaptor_Surface(f)
        typ=sf.GetType()
        if typ not in (GeomAbs_Plane,GeomAbs_Cylinder):continue
        q=GProp_GProps()
        BRepGProp.SurfaceProperties_s(f,q,1e-8)
        area=q.Mass()/IN**2
        geom=sf.Plane() if typ==GeomAbs_Plane else sf.Cylinder()
        point=np.array(geom.Location().Coord())/IN
        n=np.array(geom.Axis().Direction().Coord())
        rev=f.Orientation()==TopAbs_REVERSED
        row=dict(face=i,area=area,n=n,p=point,rev=rev)
        if typ==GeomAbs_Plane:
            row.update(n=-n if rev else n,holes=sum(1 for w in explore(f,TopAbs_WIRE))-1)
            planes.append(row)
        else:
            row.update(r=geom.Radius()/IN,angle=abs(sf.LastUParameter()-sf.FirstUParameter()))
            cylinders.append(row)
    planes.sort(key=lambda p:-p['area'])
    return planes,cylinders

def scan(s,vol):
    pts=np.array([BRep_Tool.Pnt_s(TopoDS.Vertex(v)).Coord() for v in explore(s,TopAbs_VERTEX)])/IN
    ps,cs=surfaces(s)
    pairs=[];conc=[]
    for a,b in combinations(ps,2):
        if a['n']@b['n']>-.999999999:continue
        n=a['n']
        gap=n@(a['p']-b['p'])
        if not .012<gap<=.50:continue
        proj=(pts-a['p'])@n
        off=max(proj.max(),-gap-proj.min())
        pairs.append(dict(a=a['face'],b=b['face'],t=round(gap,7),area=a['area'],area2=b['area'],holes=a['holes'],holes2=b['holes'],error=off,ratio=vol/gap/a['area'],n=n.tolist()))
    pairs.sort(key=lambda r:-(r['area2']*r['area'])**.5)
    for a,b in combinations(cs,2):
        if abs(a['n']@b['n'])<.99999999 or a['rev']==b['rev']:continue
        out,ins=(b,a) if a['rev'] else (a,b)
        if out['r']-ins['r']<.01:continue
        if np.linalg.norm(np.cross(a['n'],a['p']-b['p']))>.0001:continue
        conc.append(dict(r=round(ins['r'],6),wall=round(out['r']-ins['r'],6),angle=round(min(out['angle'],ins['angle'])*180/np.pi,3),area=ins['area'],i=ins['face'],o=out['face']))
    conc.sort(key=lambda row:-row['area'])
    good=[p for p in pairs if p['error']<.00001 and p['area2']>.01*p['area']]
    best=good[0] if good else None
    return {'planes':len(ps),'cylinders':len(cs),'largest':ps[0]['area'] if ps else 0,'pairs':pairs[:12],'best':best,'conc':conc[:10]}

def main():
    folder=Path(sys.argv[1])
    cat=json.loads((folder/'source.json').read_text())['catalog']
    props=json.loads((folder/'solids.json').read_text())
    results={}
    for r in cat:
        if r['scope']=='reference':continue
        eid=r['id'];raw=props[str(eid)]
        s=loadbrep(folder/f'{eid}.brep')
        results[eid]=scan(s,raw['volume'])
    (folder/'survey.json').write_text(json.dumps(results))
    groups=defaultdict(list)
    for row in cat:
        if row['scope']=='reference':continue
        v=results[row['id']];p=v['best'];pr=v['pairs'];c=v['conc']
        tag='sheet' if p else ('formed' if c and pr else 'round' if c else 'other')
        if 'Weldnut' in row['name']:tag='hardware'
        g=(row['group'].split('TAB-')[-1].split('_')[0][:12],tag,str(p['t'] if p else pr[0]['t'] if pr else c[0]['wall'] if c else '-'))
        groups[g].append((str(row['index'])+(':'+str(p['holes']) if p else '')+('!' if p and (abs(p['ratio']-1)>.002 or p['holes']!=p['holes2']) else '')))
    for k,v in sorted(groups.items()):print(*k,len(v),','.join(v))
if __name__=='__main__':main()
