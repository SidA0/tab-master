"""Correlate each occurrence with the untouched source file's independently imported solids."""
import json,sys
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment
def frame(axis):
    v,z,x=np.array(axis,dtype=float)
    z/=np.linalg.norm(z)
    x-=np.dot(x,z)*z;x/=np.linalg.norm(x)
    m=np.eye(4);m[:3,:3]=np.stack([x,np.cross(z,x),z],axis=1);m[:3,3]=v
    return m
def transform(path):
    m=np.eye(4)
    for a,b in path:m=m@frame(a)@np.linalg.inv(frame(b))
    if abs(np.linalg.det(m[:3,:3])-1)>1e-8:raise ValueError('Invalid placement')
    return m
def audit(folder):
    data=json.loads((folder/'source.json').read_text())
    src=json.loads((folder/'solids.json').read_text())
    full=json.loads((folder/'assembly.json').read_text())
    def vec(m,r):
        return [*(m@np.array([*r['com'],1]))[:3],r['volume'],r['faces']]
    raw=[];ids=[]
    for row in data['catalog']:
        for i,path in enumerate(row['paths']):
            m=transform(path)
            raw.append(vec(m,src[str(row['id'])]))
            ids.append((row,i+1))
    A=np.array(raw);B=np.array([vec(np.eye(4),r) for r in full])
    if A.shape!=B.shape:raise RuntimeError('Assembly count differs.')
    cost=np.max(np.abs(A[:,None]-B[None,:])/(np.array([1e-5,1e-5,1e-5,1e-6,.001])+np.abs(A[:,None])*1e-7),axis=2)
    rows,cols=linear_sum_assignment(cost)
    res=[];fails=0
    for i,j in zip(rows,cols):
        r,k=ids[i]
        err=np.abs(A[i]-B[j])
        ok=bool(cost[i,j]<=1)
        if not ok:
            fails+=1
            if fails<9:print(r['index'],r['group'],A[i],B[j],err)
        res.append(dict(index=r['index'],id=r['id'],occurrence=k,assemblyIndex=int(j+1),group=r['group'],name=r['name'],scope=r['scope'],valid=src[str(r['id'])]['valid'],faces=int(A[i,4]),volume=A[i,3],x=A[i,0],y=A[i,1],z=A[i,2],center_error_in=max(err[:3]),volume_error_in3=err[3],matched=ok))
    (folder/'placements.json').write_text(json.dumps(res,indent=1))
    print('placements',len(res),'unmatched',fails,'max position and volume deltas',np.max(abs(A[rows]-B[cols]),axis=0))
if __name__=='__main__':audit(Path(sys.argv[1]))
