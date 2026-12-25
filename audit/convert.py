"""Index an OCCT assembly separately from the AP214 catalog and cache each analytic solid."""
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import json, sys, os, time
from OCP.STEPControl import STEPControl_Reader
from OCP.IFSelect import IFSelect_RetDone
from OCP.TopAbs import TopAbs_SOLID,TopAbs_FACE
from OCP.TopExp import TopExp_Explorer
from OCP.BRepTools import BRepTools
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
from OCP.TopoDS import TopoDS,TopoDS_Shape
from OCP.BRep import BRep_Builder

def explore(shape,kind):
    it=TopExp_Explorer(shape,kind)
    while it.More():
        yield it.Current()
        it.Next()

def readfile(path):
    reader=STEPControl_Reader()
    if reader.ReadFile(str(path))!=IFSelect_RetDone or not reader.TransferRoots():
        raise ValueError('STEP read failure '+str(path))
    return list(explore(reader.OneShape(),TopAbs_SOLID))

def loadbrep(path):
    shape=TopoDS_Shape()
    if not BRepTools.Read_s(shape,str(path),BRep_Builder()):raise ValueError('BRep read failure '+str(path))
    return shape

def props(shape):
    q=GProp_GProps()
    BRepGProp.VolumeProperties_s(shape,q,1e-7)
    c=q.CentreOfMass()
    volume=q.Mass()/25.4**3
    bbox=Bnd_Box()
    BRepBndLib.AddOptimal_s(shape,bbox,False,False)
    corners=(*bbox.CornerMin().Coord(),*bbox.CornerMax().Coord())
    return dict(volume=volume,com=[v/25.4 for v in c.Coord()],bounds=[v/25.4 for v in corners],faces=sum(1 for f in explore(shape,TopAbs_FACE)))

def one(item):
    path,eid=item
    dest=path/(str(eid)+'.brep')
    if dest.exists():
        shape=loadbrep(dest)
    else:
        objs=readfile(path/'source'/(str(eid)+'.step'))
        if len(objs)!=1: raise ValueError(f'Solid {eid} has {len(objs)} solids on readback.')
        shape=objs[0]
        BRepTools.Write_s(shape,str(dest))
    return eid,dict(**props(shape),valid=BRepCheck_Analyzer(shape).IsValid())

def main():
    dest=Path(sys.argv[1])
    data=json.loads((dest/'source.json').read_text(encoding='utf-8'))
    if len(sys.argv)>2:
        from hashlib import sha256
        src=Path(sys.argv[2])
        if sha256(src.read_bytes()).hexdigest()!=data['sha256']:raise ValueError('STEP source changed after indexing.')
        shapes=readfile(src)
        print('full transfer',len(shapes),flush=True)
        result=[]
        for i,s in enumerate(shapes,1):
            result.append(props(s))
            if i%50==0:print('measured',i,flush=True)
        (dest/'assembly.json').write_text(json.dumps(result))
        print('OCCT full assembly complete',len(result),flush=True)
        if '--match' in sys.argv[3:]:
            from placement import audit
            from registration import inspect
            print('STAGE Matching every assembly occurrence',flush=True)
            audit(dest)
            print('STAGE Checking boundary positions and orientation',flush=True)
            inspect(dest,src,shapes)
        return
    tasks=[(dest,r['id']) for r in sorted(data['catalog'],key=lambda r:r['scope']=='reference')]
    raw={}
    with ProcessPoolExecutor(max_workers=4) as pool:
        for eid,result in pool.map(one,tasks):
            raw[eid]=result
            if len(raw)%50==0 or len(raw)==len(tasks):
                print('cached',len(raw),flush=True)
                (dest/'solids.json').write_text(json.dumps(raw))
if __name__=='__main__':main()
