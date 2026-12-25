"""Check orientation and position against independent STEP geometry in world coordinates."""
from pathlib import Path
from hashlib import sha256
import sys,json
import numpy as np
from scipy.spatial import cKDTree
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.TopAbs import TopAbs_EDGE,TopAbs_VERTEX
from OCP.TopoDS import TopoDS
from placement import transform
from convert import readfile,loadbrep,explore

TOL=1e-5  # reconstruction in inches
def landmarks(s):
    # A centroid alone cannot distinguish a mirror image or rotation about it.
    points=[BRep_Tool.Pnt_s(TopoDS.Vertex(v)).Coord() for v in explore(s,TopAbs_VERTEX)]
    seen=set()
    for raw in explore(s,TopAbs_EDGE):
        e=TopoDS.Edge(raw)
        if e in seen or BRep_Tool.Degenerated_s(e):continue
        seen.add(e)
        edge=BRepAdaptor_Curve(e)
        a=edge.FirstParameter();b=edge.LastParameter()
        for u in [.2,.5,.8]:
            points.append(edge.Value(a+(b-a)*u).Coord())
    if not points:return np.empty((0,3))
    return np.unique(np.asarray(points),axis=0)/25.4

def separation(a,b):
    if not len(a) or not len(b):raise ValueError('A solid has no independent registration points.')
    return max(float(cKDTree(a).query(b)[0].max()),float(cKDTree(b).query(a)[0].max()))

def inspect(root,original,assembly=None):
    read=lambda fname:json.loads((root/fname).read_text(encoding='utf8'))
    source=read('source.json')
    if assembly is None:
        if sha256(original.read_bytes()).hexdigest()!=source['sha256']:raise ValueError('Source changed before the registration check.')
        assembly=readfile(original)
    placements=read('placements.json')
    if len(placements)!=len(assembly):raise ValueError('Assembly occurrence count mismatch.')
    lookup={r['index']:r for r in source['catalog']}
    local={};bad=[]
    for i,v in enumerate(placements,1):
        r=lookup[v['index']];key=r['id']
        if key not in local:local[key]=landmarks(loadbrep(root/(str(key)+'.brep')))
        M=transform(r['paths'][v['occurrence']-1])
        a=local[key]@M[:3,:3].T+M[:3,3]
        b=landmarks(assembly[v['assemblyIndex']-1])
        d=separation(a,b)
        v.update(registration_points=len(a),max_point_error_in=d,orientation_checked=bool(d<=TOL))
        if not d<=TOL:bad.append((v['index'],v['name'],d))
        if i%50==0:print('registered',i,flush=True)
    if bad:raise ValueError('Assembly orientation or placement mismatch at '+str(bad[:4]))
    (root/'placements.json').write_text(json.dumps(placements,indent=1,allow_nan=False),encoding='utf8')
    print('Checked',sum(v['registration_points'] for v in placements),'boundary points, maximum error',max(v['max_point_error_in'] for v in placements),'in')
if __name__=='__main__':inspect(Path(sys.argv[1]),Path(sys.argv[2]))
