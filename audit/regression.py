"""Independent baseline and negative controls for the 12.24 private standard test."""
from pathlib import Path
from collections import Counter
import hashlib,json,tempfile,sys
import numpy as np
import shapely as sh
from report import read
from packet import plan
from profiles import save_dxf,read_dxf,aligned
from geometry import load_mesh
from backtest import verify,LIMIT

STANDARD='28a49b2917268365ea92292a75332ecf3a9ef31afd151369f4e585db9f751530'

def require(ok,detail):
    if not ok: raise AssertionError(detail)
def regression(root):
    src=read(root,'source');job=read(root,'job')
    require(src['sha256']==job['sha256']==STANDARD,'This is not the 12.24 baseline.')
    require(job['reduction']==.005,'Use the 0.005 in baseline allowance.')
    require(len(src['catalog'])==547 and len(job['placements'])==652,'Inventory mismatch.')
    require(all(v['matched'] for v in job['placements']),'Unresolved placement.')
    require(all(v['orientation_checked'] and v['max_point_error_in']<=1e-5 and v['registration_points']>0 for v in job['placements']),'Independent boundary check failed.')
    require(len({v['assemblyIndex'] for v in job['placements']})==652,'Duplicate assembly placement.')
    require(Counter(r['type'] for r in job['rows'])==dict(Flat=200,Bent=30,Composite=10,Tube=8,Hardware=7),'Form mismatch.')
    require(sum(r['scope']=='primary' for r in job['rows'])==250,'Primary tab group mismatch.')
    checks=read(root,'backtest')['results']
    require(len({r['index'] for r in checks})==len(checks)==200,'One result is required for each flat solid.')
    require(sum(r['role']=='Gusset / stringer' for r in checks)==89,'Gusset count changed.')
    require(sum(r['passed'] for r in checks)==200,'Unexpected geometry disposition.')
    require(sum(bool(r['holeCount'] and r['feathered']) for r in checks)==88,'Coped pierced tab count changed.')
    for r in checks:
        require(r['issues']==[],'Unresolved differences at P'+str(r['index']))
        require(r['uncoveredIn2']<=1e-12 and r['uncoveredIn3']<=1e-10 and r['interiorIn3']<=1e-9,'Lost footprint or hidden void.')
        require(max(r['holeError'],r['outlineError'],r['planeError'])<=LIMIT,'Dimensional difference.')
        require(all(abs(np.linalg.det(np.array(t)[:3,:3])-1)<1e-8 for t in r['dxfToAssembly']),'Reflected assembly placement.')
    ops=[h for r in checks for h in r['measurement']]
    require(len(ops)==119 and sum(h['kind']!='Circle' for h in ops)==5,'Opening count changed.')
    require(all(abs(h['measuredReduction']-.005)<.00001 and h['offsetError']<=LIMIT for h in ops),'Incorrect allowance.')
    members=set()
    for b,g in plan(job):
        require(not (members&set(b['members'])),'Repeated body in multiple profiles.')
        members.update(b['members'])
        path=root/'readback'/(b['key']+'.dxf')
        require(b['sha256']==hashlib.sha256(path.read_bytes()).hexdigest(),'Cut drawing changed.')
        geom,_=read_dxf(path)
        for row in g:
            r=row['check']
            require(abs(geom.area*r['thickness']-r['prismIn3'])<1e-7,'Prism mismatch.')
    require(len(members)==200 and len(job['orders'])==103,'Missing or duplicate drawing.')
    require(Counter(r['dfm']['release'] for r in job['rows'])=={'Both':75,'OSH Cut':95,'Hold':85},'Check the stock screen and supplier rules.')
    print('PASS 652 placements, 255 candidates, 200 re-thickened profiles, 89 complete gussets and 119 opening reductions')
    props=read(root,'solids');survey=read(root,'survey')
    with tempfile.TemporaryDirectory() as tmp:
        def rejected(i,profile,expected):
            raw=next(r for r in src['catalog'] if r['index']==i)
            eid=str(raw['id']);p=survey[eid]['best'];target=Path(tmp)/'test.dxf'
            save_dxf(target,profile,[None]*len(profile.interiors))
            result=verify(root,raw,p,props[eid],target,np.eye(3),.005)
            require(not result['passed'] and expected in result['issues'],'Negative control accepted at '+str(i))
        # Choose an actual smaller section and an actual unmodified curved slot, not synthetic substitutions.
        small=next(r for r in checks if r['role']=='Gusset / stringer' and r['largeFaceIn2']-r['smallFaceIn2']>.01 and load_mesh(root,r['index'])['bot'].geom_type=='Polygon')
        i=small['index'];v=load_mesh(root,i)
        rejected(i,min([v['bot'],v['top']],key=lambda p:p.area),'DXF is smaller than a source section')
        pierced=next(r for r in checks if r['holeCount'] and r['largeFaceIn2']-r['smallFaceIn2']>.01 and load_mesh(root,r['index'])['bot'].geom_type=='Polygon')
        i=pierced['index'];v=load_mesh(root,i)
        rejected(i,min([v['bot'],v['top']],key=lambda p:p.area),'DXF is smaller than a source section')
        rejected(9,load_mesh(root,9)['shadow'],'Hole or offset mismatch')
        rejected(9,sh.affinity.translate(load_mesh(root,9)['shadow'],.01,.01),'DXF outline differs from projected solid')
        print('PASS rejected smaller gusset and pierced tab, nominal unshrunk slot and shifted profile')
if __name__=='__main__':regression(Path(sys.argv[1]))
