"""Stock frame, full-solid shadow and independent solid differences. All working units are inches."""
from pathlib import Path
import math,json,sys
import numpy as np
import shapely as sh
from shapely import Polygon
from manifold3d import Manifold,Mesh64,CrossSection
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.TopLoc import TopLoc_Location
from OCP.BRep import BRep_Tool
from OCP.TopAbs import TopAbs_REVERSED
from convert import loadbrep
from survey import faces_of,surfaces,IN

CHORD=0.00001
def mesh(s,quality=CHORD,angular=.035):
    m=BRepMesh_IncrementalMesh(s,quality*IN,False,angular,False)
    if not m.IsDone():raise ValueError('Cannot tessellate source shape.')
    vert=[];tri=[];facets=[]
    offset=0
    for i,f in enumerate(faces_of(s)):
        loc=TopLoc_Location()
        sub=BRep_Tool.Triangulation_s(f,loc)
        if not sub or not sub.NbTriangles():raise ValueError('Missing face triangulation.')
        T=loc.Transformation()
        pts=np.array([sub.Node(j+1).Transformed(T).Coord() for j in range(sub.NbNodes())])/IN
        ids=np.array([sub.Triangle(j+1).Get() for j in range(sub.NbTriangles())])+offset-1
        if f.Orientation()==TopAbs_REVERSED:ids=ids[:,::-1]
        vert.append(pts);tri.append(ids);facets.extend([i]*len(ids));offset+=len(pts)
    v=np.vstack(vert);tr=np.vstack(tri)
    # Share OCCT seam vertices. Never heal through a physical gap.
    _,k,ix=np.unique(v.round(9),axis=0,return_index=True,return_inverse=True)
    tr=ix[tr]
    keep=np.all(np.diff(np.sort(tr,axis=1),axis=1)!=0,axis=1)
    return v[k],tr[keep],np.array(facets)[keep]

def solid(v,tri):
    model=Manifold(Mesh64(np.ascontiguousarray(v,dtype=np.float64),np.ascontiguousarray(tri,dtype=np.uint64)))
    if model.is_empty() or model.volume()<=0:raise ValueError('Non-watertight mesh '+str(model.status()))
    return model

def uvw(pts,n):
    n=np.array(n);n=n/np.linalg.norm(n)
    x=np.eye(3)[np.argmin(abs(n))]
    x-=x.dot(n)*n;x/=np.linalg.norm(x)
    y=np.cross(n,x)
    base=np.stack([x,y,n],axis=1)
    t=pts@base
    corners=np.asarray(sh.oriented_envelope(sh.MultiPoint(t[:,:2])).exterior.coords)[:4]
    d=np.diff(corners,axis=0);e=d[np.argmax(np.linalg.norm(d,axis=1))]
    if e[0]<-1e-8 or abs(e[0])<1e-8 and e[1]<0:e=-e
    c,s=e/np.linalg.norm(e)
    base=base@np.array([[c,-s,0],[s,c,0],[0,0,1]])
    origin=base@(pts@base).min(axis=0)
    return (pts-origin)@base,base,origin

def contours(g):
    return [np.array(r.coords)[:-1] for r in [g.exterior,*g.interiors]]
def section(g):
    if g.is_empty:return CrossSection()
    return CrossSection([p for poly in sh.get_parts(g) if poly.geom_type=='Polygon' for p in contours(sh.orient_polygons(poly))])
def portion(cs):
    rings=cs.to_polygons()
    if not len(rings):return Polygon()
    parts=[Polygon(p) for p in rings if len(p)>2]
    # A source shadow must be connected. A face may consist of several islands.
    outers=[p for p in parts if p.exterior.is_ccw]
    holes=[p for p in parts if not p.exterior.is_ccw]
    return sh.union_all(outers).difference(sh.union_all(holes))
def face_shadow(pt,tri,facets,idx,reverse=False):
    arr=pt[tri[np.isin(facets,idx)],:2]
    if reverse:arr=arr[:,::-1,:]
    return portion(CrossSection(list(arr)))
def radius_info(s,base,origin):
    # Center lines of circular cuts normal to the sheet.
    ps,cs=surfaces(s)
    out=[]
    for c in cs:
        if abs(c['n']@base[:,2])<.999999999:continue
        p=(c['p']-origin)@base
        out.append(dict(x=float(p[0]),y=float(p[1]),r=float(c['r']),inside=c['rev'],face=c['face']))
    return out
def ring_circle(r,candidates):
    xy=np.asarray(r.coords)[:-1]
    for c in candidates:
        p=np.array([c['x'],c['y']])
        rad=c['r']
        if np.max(np.abs(np.linalg.norm(xy-p,axis=1)-rad))<2e-6 and abs(Polygon(r).area-math.pi*rad**2)<.0001:
            return c
    return None
def is_sleeve(z):
    # A short tube may have an enclosing axial plane pair. Its stock is set by the radial wall.
    a=z['best']
    return bool(z['conc'] and (not z['pairs'] or (a and a['holes']==1 and a['holes2']==1 and z['planes']==2 and z['conc'][0]['angle']>=179.999 and z['cylinders']<=4 and a['t']>z['conc'][0]['wall'])))
def classify(r,z):
    if 'weldnut' in r['name'].lower():return 'Hardware'
    if is_sleeve(z):return 'Tube'
    if z['best']:return 'Flat'
    if z['conc'] and z['pairs'] and any(abs(c['wall']-z['pairs'][0]['t'])<1e-5 and c['angle']>1 for c in z['conc']):return 'Bent'
    return 'Composite'

def register_planes(s,p,b,o,q,tri,facets):
    """Combine all split coplanar faces. Trim curves from STEP can deviate slightly
    from the exact plane. Correct only vertices belonging to a proven plane."""
    ps,_=surfaces(s);sides=[[],[]];drift=0.
    for row in ps:
        dot=row['n']@b[:,2]
        if abs(dot)<.9999999999:continue
        k=int(dot>0);h=p['t']*k
        if abs((row['p']-o)@b[:,2]-h)>1e-6:continue
        ix=np.unique(tri[facets==row['face']])
        drift=max(drift,abs(q[ix,2]-h).max())
        if drift>.00004:raise ValueError('Planar trim is outside reconstruction tolerance.')
        q[ix,2]=h;sides[k].append(row['face'])
    return sides[1],sides[0],float(drift)

def inspect_sheet(s,p,quality=CHORD):
    v,tri,f=mesh(s,quality)
    q,b,o=uvw(v,p['n'])
    # Reference the analytic broad faces. A spline at a feathered edge can extend past a plane.
    bottom=next(x['p'] for x in surfaces(s)[0] if x['face']==p['b'])
    bottom=(bottom-o)@b[:,2]
    q[:,2]-=bottom
    o+=bottom*b[:,2]
    height=q[:,2].max()-q[:,2].min()
    if abs(height-p['t'])>.00004:raise ValueError(f'Outside sheet planes by {height-p["t"]:.6f} in')
    q[abs(q[:,2])<1e-7,2]=0
    q[abs(q[:,2]-p['t'])<1e-7,2]=p['t']
    upper,lower,_=register_planes(s,p,b,o,q,tri,f)
    model=solid(q,tri)
    shadow=portion(model.project())
    top=face_shadow(q,tri,f,upper)
    bot=face_shadow(q,tri,f,lower,True)
    for desc,g in [('top',top),('bottom',bot),('shadow',shadow)]:
        if (desc=='shadow' and g.geom_type!='Polygon') or not g.is_valid or g.is_empty:raise ValueError(f'{desc} is {g.geom_type}, {sh.is_valid_reason(g)}, area {g.area}')
    radii=radius_info(s,b,o)
    circles=[ring_circle(r,radii) for r in shadow.interiors]
    return dict(v=q,tr=tri,facets=f,model=model,base=b,origin=o,shadow=shadow,top=top,bot=bot,radii=radii,circles=circles)

def job(t):
    root,r,z,props=t;idx=r['index'];eid=str(r['id'])
    typ=classify(r,z);p=z['best']
    d=dict(index=idx,type=typ)
    if typ!='Flat':return d
    try:
        a=inspect_sheet(loadbrep(root/(eid+'.brep')),p)
        out=a['shadow'];m=a['model'];u=a['top'];l=a['bot']
        d.update(t=p['t'],area=out.area,holes=len(out.interiors),nonnormal=sum(c is None for c in a['circles']),upper=u.area,lower=l.area,verts=len(a['v']),volume=m.volume(),verr=m.volume()-props['volume'],extra=out.area*p['t']-props['volume'],edge=out.area-min(u.area,l.area))
        np.savez(root/'mesh'/str(idx),v=a['v'],tr=a['tr'],facets=a['facets'],base=a['base'],origin=a['origin'],radii=json.dumps(a['radii']),circles=json.dumps(a['circles']),top=u.wkb_hex,bot=l.wkb_hex,shadow=out.wkb_hex)
    except Exception as err:
        d['error']=str(err)
    return d
def load_mesh(root,index):
    with np.load(root/'mesh'/f'{index}.npz') as f:
        a={k:f[k] for k in ['v','tr','facets','origin','base']}
        for k in ['top','bot','shadow']:a[k]=sh.from_wkb(str(f[k]))
        for k in ['radii','circles']:a[k]=json.loads(str(f[k]))
    a['model']=solid(a['v'],a['tr'])
    return a

def main():
    from concurrent.futures import ProcessPoolExecutor
    from collections import Counter
    root=Path(sys.argv[1])
    (root/'mesh').mkdir(exist_ok=True)
    ic=set(map(int,sys.argv[2:]))
    data=json.loads((root/'source.json').read_text())
    survey=json.loads((root/'survey.json').read_text())
    props=json.loads((root/'solids.json').read_text())
    tasks=[(root,r,survey[str(r['id'])],props[str(r['id'])]) for r in data['catalog'] if r['scope']!='reference' and (not ic or r['index'] in ic)]
    if ic:
        for t in tasks:print(job(t))
        return
    with ProcessPoolExecutor(max_workers=4) as pool:
        res=list(pool.map(job,tasks))
    (root/'geometry.json').write_text(json.dumps(res,indent=1))
    print(Counter(r['type'] for r in res),Counter(r.get('error','OK') for r in res).most_common(10))
    print('non circular',[(r['index'],r['nonnormal']) for r in res if r.get('nonnormal')])
if __name__=='__main__':main()
