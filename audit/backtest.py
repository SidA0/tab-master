"""Read saved DXFs, extrude them and take solid differences in every source body's stock frame."""
from pathlib import Path
import hashlib,json,sys,traceback
from concurrent.futures import ProcessPoolExecutor
from collections import Counter
import numpy as np
import shapely as sh
from shapely import Polygon
from geometry import load_mesh,loadbrep,register_planes,section,portion,solid,CHORD,mesh,face_shadow,CrossSection
from profiles import erode,aligned,congruent,save_dxf,read_dxf
from placement import transform
from scipy.optimize import linear_sum_assignment

LIMIT=.00004   # inch, reconstruction tolerance, never the laser cut tolerance
FINE=.000003
def outer(p):return sh.union_all([Polygon(g.exterior) for g in sh.get_parts(p)])
def hd(a,b):return float(sh.hausdorff_distance(a.boundary,b.boundary))
def match_holes(expected,observed):
    holes0=[Polygon(r) for r in expected.interiors];holes1=[Polygon(r) for g in sh.get_parts(observed) for r in g.interiors]
    if len(holes0)!=len(holes1):raise ValueError('Changed hole count.')
    if not holes0:return []
    d=np.array([[a.centroid.distance(b.centroid) for b in holes1] for a in holes0])
    r,c=linear_sum_assignment(d)
    return [holes1[i] for i in c]
def matrix_world(r,a,local):
    # A turned-over blank is a proper 3D rotation. Preserve the real hand of assembly coordinates.
    m=np.eye(4);m[:2,:2]=local[:2,:2];m[:2,3]=local[:2,2]
    if np.linalg.det(local[:2,:2])<0:
        m[2,2]=-1;m[2,3]=a['thickness']
    base=np.eye(4);base[:3,:3]=a['base'];base[:3,3]=a['origin']
    return [(transform(path)@base@m).tolist() for path in r['paths']]

def fine_check(root,r,p,a):
    """Re-read the B-rep. Fine triangulation is separate from the mesh used by the exporter."""
    src=loadbrep(root/(str(r['id'])+'.brep'))
    v,tr,f=mesh(src,FINE)
    q=(v-a['origin'])@a['base']
    q[abs(q[:,2])<1e-7,2]=0
    q[abs(q[:,2]-p['t'])<1e-7,2]=p['t']
    topIds,botIds,drift=register_planes(src,p,a['base'],a['origin'],q,tr,f)
    m=solid(q,tr)
    # Independent of Manifold.project(): union every outward, positive projected triangle.
    pts=q[tr,:2]
    d=pts[:,1]-pts[:,0];e=pts[:,2]-pts[:,0]
    dot=d[:,0]*e[:,1]-d[:,1]*e[:,0]
    shadow=portion(CrossSection(list(pts[dot>1e-17])))
    top=face_shadow(q,tr,f,topIds);bot=face_shadow(q,tr,f,botIds,True)
    if bot.area>top.area:top,bot=bot,top
    for geom in [shadow,top,bot]:
        if not geom.is_valid or geom.is_empty:raise ValueError('Invalid verification shadow.')
    # Separate oblique outer wall sweeps from internal material losses. Flat landings
    # and blind pockets do not qualify as edge feathering.
    side=(~np.isin(f,topIds+botIds))&(abs(dot)>1e-15)
    z=q[tr,2]
    terrace=side&(np.ptp(z,axis=1)<1e-8)
    ledge=float(np.sum(np.abs(dot[terrace]))/2)
    inclined=side&~terrace
    swept=portion(CrossSection([t if n>0 else t[::-1] for t,n in zip(pts[inclined],dot[inclined])]))
    return m,q,shadow,top,bot,swept,ledge,drift

def verify(root,r,p,props,filename,local,reduction):
    a=load_mesh(root,r['index']);t=p['t'];a['thickness']=t
    expected,circles=erode(a,reduction)
    g,meta=read_dxf(filename)
    cut=aligned(g,local)
    h0=match_holes(expected,cut)
    target=[Polygon(x) for x in expected.interiors]
    warnings=[];issues=[]
    m,q,shadow,top,bot,sweep,ledge,drift=fine_check(root,r,p,a)
    projected=outer(shadow);actual=outer(cut)
    holes=match_holes(expected,shadow)
    # A through hole must pierce both broad planes with the same unmodified outline.
    tops=match_holes(expected,top);bottoms=match_holes(expected,bot)
    hz=max([max(hd(u,z),hd(l,z)) for z,u,l in zip(holes,tops,bottoms)] or [0])
    hh=max([hd(h,o) for h,o in zip(target,h0)] or [0])
    measured=[]
    for i,(old,new,c) in enumerate(zip(holes,h0,circles)):
        ideal=old.buffer(-reduction/2,quad_segs=32) if reduction else old
        if ideal.geom_type!='Polygon' or ideal.is_empty:raise ValueError('Collapsed internal contour.')
        residual=hd(ideal,new)
        old_dim=sh.minimum_bounding_radius(old)*2 if c else sh.minimum_rotated_rectangle(old).length
        def widths(poly):
            pts=np.asarray(sh.oriented_envelope(poly).exterior.coords)
            return sorted(np.linalg.norm(np.diff(pts,axis=0),axis=1)[0:2])
        widths0=widths(old);widths1=widths(new)
        measured.append(dict(kind='Circle' if c else 'Slot / profile',nominal=2*c['r']+reduction if c else widths0[0],cut=2*sh.minimum_bounding_radius(new) if c else widths1[0],measuredReduction=old_dim-2*sh.minimum_bounding_radius(new) if c else widths0[0]-widths1[0],offsetError=residual))
    herr=max([hh,hz]+[x['offsetError'] for x in measured])
    if herr>LIMIT:issues.append('Hole or offset mismatch')
    delta=hd(projected,actual)
    if delta>LIMIT:issues.append('DXF outline differs from projected solid')
    covered=actual.buffer(LIMIT,quad_segs=12)
    gaps=[z.difference(covered).area for z in [projected,outer(top),outer(bot)]]
    if max(gaps)>1e-12:issues.append('DXF is smaller than a source section')
    zerr=max(drift,-float(q[:,2].min()),float(q[:,2].max())-t)
    if zerr>LIMIT:issues.append('Source extends outside sheet planes')
    meshError=abs(m.volume()-props['volume'])
    if meshError>max(1e-6,FINE*shadow.length*t*2):issues.append('Mesh volume mismatch')
    prism=section(cut).extrude(t)
    if prism.is_empty() or abs(prism.volume()-t*cut.area)>1e-7:raise ValueError('DXF extrusion volume mismatch.')
    missing=(m-prism).volume()
    added=(prism-m).volume()
    # Verify misses a second time after expanding ONLY by the numeric reconstruction bound.
    enlarged=section(cut.buffer(LIMIT,quad_segs=8)).extrude(t+2*LIMIT).translate((0,0,-LIMIT))
    outside=(m-enlarged).volume()
    if outside>1e-10:issues.append('3D stock misses CAD material')
    rim=shadow.area*t-m.volume()
    ream=sum(u.area-v.area for u,v in zip(holes,h0))*t
    residual=added-missing-ream-rim
    if abs(residual)>LIMIT*projected.length*t:issues.append('Unexplained solid difference')
    # Only a sloping external wall is eligible. A void, recess, internal step or
    # change below a sloped rim cannot be accepted solely by volume cancellation.
    feather=abs(rim)>max(1e-9,t*shadow.area*1e-8)
    interior=0.
    if feather:
        if sweep.is_empty:interior=abs(rim)
        else:
            allowed=sh.union_all([g for g in sh.get_parts(sweep) if g.distance(projected.boundary)<LIMIT])
            interiorGeometry=shadow.buffer(-LIMIT,quad_segs=8).difference(allowed.buffer(LIMIT,quad_segs=8))
            if not interiorGeometry.is_empty:
                interior=(section(interiorGeometry).extrude(t)-m).volume()
        # The full outer silhouette is an intentional machining blank for both
        # pierced tabs and gussets. Only external edge feathering is allowed.
        if ledge>LIMIT**2 or interior>1e-9:issues.append('Non-edge material difference')
    if not props['valid']:issues.append('Source solid failed B-rep validation')
    if not all(np.isfinite(x) for x in [delta,herr,added,missing,outside,rim,interior]):issues.append('Invalid measurement')
    if zerr>FINE:warnings.append('Trim vertices differ from the analytic stock plane within the reconstruction tolerance.')
    return dict(index=r['index'],passed=not issues,issues=issues,warnings=warnings,thickness=t,role='Tab' if target else 'Gusset / stringer',
        measurement=measured,holeCount=len(target),holeError=herr,outlineError=delta,uncoveredIn2=max(gaps),planeError=zerr,edgeArea=projected.difference(outer(top)).area,
        shadowIn2=projected.area,largeFaceIn2=outer(top).area,smallFaceIn2=outer(bot).area,cutIn2=cut.area,
        missingIn3=missing,extraIn3=added,uncoveredIn3=outside,feathered=feather,rimIn3=rim,reamIn3=ream,interiorIn3=interior,terraceIn2=ledge,netResidualIn3=residual,
        actualIn3=props['volume'],meshErrorIn3=meshError,prismIn3=prism.volume(),flipped=bool(np.linalg.det(local)<0),
        dxfToSheet=local.tolist(),dxfToAssembly=matrix_world(r,a,local),**meta)

def task(args):
    root,r,p,props,path,m,red=args
    try:return verify(root,r,p,props,path,m,red)
    except Exception as ex:
        return dict(index=r['index'],passed=False,issues=['Readback failed. '+str(ex)],debug=traceback.format_exc())
def groups(root,data,geo,reduction):
    cuts=[];fails=[]
    for rec in geo:
        if rec['type']!='Flat':continue
        i=rec['index']
        try:
            if rec.get('error'):raise ValueError(rec['error'])
            a=load_mesh(root,i)
            g,c=erode(a,reduction)
            for b in cuts:
                if abs(rec['t']-b['t'])>0.0000005:continue
                m=congruent(b['geom'],g)
                if m is not None:
                    b['members'][i]=m
                    break
            else:
                cuts.append(dict(key=f'T{i:03}',t=rec['t'],geom=g,circles=c,members={i:np.eye(3)}))
        except Exception as err:
            fails.append(dict(index=i,passed=False,issues=['Generation failed. '+str(err)]))
    return cuts,fails
def main():
    reuse='--reuse-dxf' in sys.argv
    if reuse:sys.argv.remove('--reuse-dxf')
    root=Path(sys.argv[1])
    red=float(sys.argv[2]) if len(sys.argv)>2 else .005
    data=json.loads((root/'source.json').read_text());props=json.loads((root/'solids.json').read_text())
    survey=json.loads((root/'survey.json').read_text())
    geo=json.loads((root/'geometry.json').read_text())
    dest=root/'readback';dest.mkdir(exist_ok=True)
    raw={r['index']:r for r in data['catalog']}
    if len(sys.argv)>3:geo=[g for g in geo if g['index'] in set(map(int,sys.argv[3:]))]
    cuts,fails=groups(root,data,geo,red)
    print('Profiles',len(cuts),'generation failures',fails,flush=True)
    orders=[];tasks=[]
    for b in cuts:
        path=dest/(b['key']+'.dxf')
        if not reuse:save_dxf(path,b['geom'],b['circles'])
        elif not path.is_file():raise ValueError('Missing saved DXF '+str(path))
        orders.append(dict(key=b['key'],t=b['t'],members=list(b['members']),sha256=hashlib.sha256(path.read_bytes()).hexdigest()))
        for i,m in b['members'].items():
            r=raw[i];eid=str(r['id'])
            tasks.append((root,r,survey[eid]['best'],props[eid],path,m,red))
    with ProcessPoolExecutor(max_workers=4) as pool:
        res=list(fails)
        for z in pool.map(task,tasks):
            res.append(z)
            if len(res)%25==0:print('read back',len(res),flush=True)
    if len(sys.argv)==3 or len(sys.argv)==2:
        (root/'backtest.json').write_text(json.dumps(dict(orders=orders,reduction=red,limit=LIMIT,fine=FINE,results=res),indent=1,allow_nan=False))
    print('Checked',len(res),Counter(', '.join(q['issues']) or 'Pass' for q in res))
    for r in res:
        if 'debug' in r:print(r['debug']);break
    for k in ['holeError','outlineError','interiorIn3','uncoveredIn3']:
        print(k,sorted([(round(r[k],10),r['index']) for r in res if k in r],reverse=True)[:3])
if __name__=='__main__':main()
