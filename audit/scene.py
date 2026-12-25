"""Portable, display-only mesh in inches. No geometry is read back from this preview."""
import sys,json,re
import numpy as np
from pathlib import Path
from geometry import loadbrep,mesh
from placement import transform

def make_scene(root):
    src=json.loads((root/'source.json').read_text())
    manifest=[]
    with (root/'scene.bin').open('wb') as file:
        for row in src['catalog']:
            context=row['scope']=='reference'
            if context and not re.search(r'(?:CHA[-_])?Frame(?:\b|_)|Chassis(?:\b|_)',row['group'],re.I):continue
            shape=loadbrep(root/(str(row['id'])+'.brep'))
            v,tr,facets=mesh(shape,.002 if context else .00045,.23)
            for i,path in enumerate(row['paths']):
                m=transform(path);p=(v @ m[:3,:3].T)+m[:3,3]
                manifest.append(dict(index=row['index'],id=row['id'],instance=i+1,context=context,offset=file.tell(),vertices=len(p),triangles=len(tr)))
                file.write(p.astype('<f4').tobytes());file.write(tr.astype('<u4').tobytes())
    (root/'scene.json').write_text(json.dumps(manifest))
    print('Assembly viewer',len(manifest),'solids,',sum(d['context'] for d in manifest),'context bodies')
def read_scene(root):
    b=(root/'scene.bin').read_bytes()
    rows=json.loads((root/'scene.json').read_text())
    for r in rows:
        n=r['vertices']*3
        p=np.frombuffer(b,dtype='<f4',offset=r['offset'],count=n).reshape(-1,3)
        t=np.frombuffer(b,dtype='<u4',offset=r['offset']+4*n,count=r['triangles']*3).reshape(-1,3)
        yield r,p,t
if __name__=='__main__':make_scene(Path(sys.argv[1]))
