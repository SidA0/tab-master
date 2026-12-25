"""Develop analytic plane/cylinder sheets and refold saved cuts. Inches throughout.

The neutral-axis model is geometric, not a springback or press simulation. A
successful reconstruction does not authorize a radius/stock substitution.
"""
import json,math,hashlib,subprocess,argparse
from pathlib import Path
import numpy as np
import shapely as sh
from concurrent.futures import ProcessPoolExecutor,as_completed
from shapely import Polygon
from manifold3d import Manifold,OpType
from geometry import loadbrep,mesh,solid,surfaces,portion,section
from features import bends,metrics
from profiles import save_dxf,read_dxf

TOL=.00004
CHORD=.000002

def union(parts):
    return Manifold.batch_boolean(parts,OpType.Add) if parts else Manifold()

def project(model,A,b,n,h):
    M=np.vstack([A.T,n]);shift=np.r_[b,-h]
    return model.transform(np.column_stack([M,shift]))

def planar(g):
    g=sh.set_precision(g,1e-8)
    if g.geom_type!='Polygon' or not g.is_valid or g.is_empty:
        raise ValueError('Developed region is not one closed polygon: '+g.geom_type)
    return sh.orient_polygons(g)

def half(n,h,L=10000):
    n=np.array(n);n/=np.linalg.norm(n);d=np.array([-n[1],n[0]]);c=n*h
    return Polygon([c-d*L,c+d*L,c+d*L+n*L,c-d*L+n*L])

def patch_for(piece,profile,d,reduction):
    # Partition by tangent planes; expand only enough to include the prescribed
    # material added at openings that cross a patch boundary.
    g=profile.intersection(piece['g'].buffer(reduction/2+TOL,quad_segs=32))
    if piece['kind']=='plane':
        p=piece['node']
        for ei in p['edges']:
            e=d['edges'][ei];n=-e['d0'] if p['id']==e['parent'] else e['d1']
            a=n@p['A'];h=e['origin']@n+p['b']@a
            g=g.intersection(half(a,h))
    else:
        e=piece['edge'];n=e['dv'];h=e['uv']@n
        g=g.intersection(half(n,h)).intersection(half(-n,-h-e['theta']*e['R']))
    return g

def refold(d,profile,reduction=0,angle_error=0):
    t=d['t'];models=[];patches=[]
    for piece in d['pieces']:
        g=patch_for(piece,profile,d,reduction)
        patches.append(g)
        if g.is_empty:continue
        if piece['kind']=='plane':
            p=piece['node'];A=p['A'];n=p['n'];h=p['p']@n
            origin=-p['b']@A.T+n*(h-t)
            M=np.column_stack([A,n])
            if abs(np.linalg.det(M)-1)>1e-8:raise ValueError('Reflected flange frame')
            models.append(section(g).extrude(t).transform(np.column_stack([M,origin])))
        else:
            e=piece['edge'];r=e['c']['r'];theta=e['theta'];R=e['R'];uv=e['uv'];dv=e['dv'];da=e['da']
            count=math.ceil(theta/(2*math.acos(1-CHORD/(r+t))))
            for j in range(count):
                low=j/count*theta*R;high=(j+1)/count*theta*R
                strip=g.intersection(half(dv,uv@dv+low)).intersection(half(-dv,-uv@dv-high))
                if strip.is_empty or strip.area<1e-14:continue
                def fold(point):
                    xy=np.array(point[:2])-uv;alpha=(xy@dv)/R*(1+angle_error);rho=r+point[2]
                    return e['origin']+(xy@da)*e['axis']+rho*(math.cos(alpha)*e['n0']+math.sin(alpha)*e['d0'])
                models.append(section(strip).extrude(t).warp(fold))
    partition=sh.union_all(patches)
    if not profile.difference(partition.buffer(TOL)).is_empty:raise ValueError('Refold partition does not cover the saved drawing')
    return union(models)

def serialized(g):
    return [[np.asarray(r.coords).tolist() for r in [p.exterior,*p.interiors]] for p in sh.get_parts(g) if p.geom_type=='Polygon']

def write_stl(path,model):
    m=model.to_mesh64();p=np.asarray(m.vert_properties)[:,:3];tri=p[np.asarray(m.tri_verts)]
    normals=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]);normals/=np.maximum(np.linalg.norm(normals,axis=1,keepdims=True),1e-20)
    data=np.zeros(len(tri),dtype=[('normal','<f4',(3,)),('vertices','<f4',(3,3)),('attribute','<u2')]);data['normal']=normals;data['vertices']=tri
    path.write_bytes(b'Tab Master geometric refold; inches; REVIEW ONLY'.ljust(80,b' ')+np.uint32(len(tri)).tobytes()+data.tobytes())

def check_interior(d):
    extra=0.;bound=0.;eps=CHORD*4;t=d['t']
    for p in d['pieces']:
        g=p['g'];m=p['flat'];edges=[]
        for depth in [eps,t-eps]:
            face=portion(m.slice(depth))
            absent=g.difference(face)
            for region in sh.get_parts(absent):
                if region.buffer(-TOL).is_empty:continue
                if region.distance(d['outline'].exterior)>TOL:
                    raise ValueError('Closed recess or inconsistent opening through the sheet thickness')
                edges.append(region)
        core=g.difference(sh.union_all(edges)).buffer(-TOL)
        test=section(core).extrude(t-2*eps).translate([0,0,eps])
        extra+=max(0,(test-m).volume());bound+=m.surface_area()*CHORD*2
    if extra>bound:raise ValueError('Refold would fill an interior pocket or a thickness step')
    return extra,bound

def verify(d,path,reduction,k,reuse=False):
    interior,interior_limit=check_interior(d)
    nominal=d['outline'];holes=[]
    for ring in nominal.interiors:
        h=Polygon(ring).buffer(-reduction/2,quad_segs=64)
        if h.is_empty or h.geom_type!='Polygon' or not h.is_valid:raise ValueError('An undersized opening collapses or splits')
        holes.append(h)
    target=planar(Polygon(nominal.exterior).difference(sh.union_all(holes)))
    if not reuse:save_dxf(path,target,[None]*len(target.interiors))
    saved,_=read_dxf(path)
    outer=float(saved.exterior.hausdorff_distance(nominal.exterior))
    hole_errors=[]
    remaining=[Polygon(h) for h in saved.interiors]
    if len(remaining)!=len(holes):raise ValueError('Saved DXF opening count changed')
    for h in holes:
        match=min(remaining,key=lambda x:x.hausdorff_distance(h));remaining.remove(match)
        hole_errors.append(float(match.boundary.hausdorff_distance(h.boundary)))
    if len(saved.interiors)!=len(holes) or outer>TOL or max(hole_errors,default=0)>TOL:raise ValueError('Saved DXF does not retain the outline and exact opening allowance')
    nominal_model=refold(d,nominal)
    cut_model=refold(d,saved,reduction)
    source=d['original'];missing=max(0,(source-nominal_model).volume());added=max(0,(nominal_model-source).volume())
    # A chord-error surface shell bounds numerical volume loss. Geometry outside
    # this bound is a real failure, never relabeled as permissible feathering.
    allowance=source.surface_area()*CHORD*2
    if missing>allowance:raise ValueError(f'Refold loses {missing:g} in3 of source, over {allowance:g} numerical allowance')
    lost=max(0,(nominal_model-cut_model).volume())
    if lost>allowance:raise ValueError('Undersizing unexpectedly removed material from the nominal refold')
    write_stl(path.with_suffix('.stl'),cut_model)
    return dict(status='Pass',k=k,reduction=reduction,t=d['t'],holes=len(holes),outlineError=outer,holeError=max(hole_errors,default=0),
        missingIn3=missing,numericVolumeLimit=allowance,edgeStockIn3=added,reamStockIn3=max(0,(cut_model-nominal_model).volume()),
        partitionMissing=max(0,d['partitionMissing']),partitionOverlap=max(0,d['partitionOverlap']),interiorIn3=interior,interiorLimit=interior_limit,
        nominal=serialized(nominal),cut=serialized(saved),sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        stlSha256=hashlib.sha256(path.with_suffix('.stl').read_bytes()).hexdigest(),
        bends=[dict(angle=math.degrees(e['theta']),radius=e['c']['r'],allowance=e['R']*e['theta'],
                    center=(e['uv']+e['dv']*e['theta']*e['R']/2).tolist(),axis=e['da'].tolist()) for e in d['edges']])

def develop(shape,z,t,k):
    v,tr,ids=mesh(shape,quality=CHORD,angular=.015)
    original=solid(v,tr);ps,cs=surfaces(shape);pm={p['face']:p for p in ps};cm={c['face']:c for c in cs}
    measurements=bends(shape,z,t)
    candidates=[c for c in z['conc'] if abs(c['wall']-t)<=.00001 and c['angle']>=1]
    t=cm[candidates[0]['o']]['r']-cm[candidates[0]['i']]['r']
    candidates=[dict(c,r=cm[c['i']]['r']) for c in candidates]
    nodes=[];face_node={}
    for b in measurements:
        for f in b['flanges']:
            p=pm[f['face']]
            node=next((a for a in nodes if a['n']@p['n']>1-1e-9 and abs((a['p']-p['p'])@p['n'])<1e-6),None)
            if node is None:
                node=dict(n=p['n'],p=p['p'],faces=[],edges=[],id=len(nodes));nodes.append(node)
            node['faces'].append(f['face']);face_node[f['face']]=node['id']
    edges=[]
    for c,b in zip(candidates,measurements,strict=True):
        links=list(dict.fromkeys(face_node[f['face']] for f in b['flanges']))
        if len(links)!=2:raise ValueError('Bend does not have two distinct tangent planes')
        e=dict(c=c,links=links,id=len(edges),axis=cm[c['i']]['n'],origin=cm[c['i']]['p'])
        edges.append(e)
        for i in links:nodes[i]['edges'].append(e['id'])
    if not nodes or len(edges)!=len(nodes)-1:raise ValueError('Sheet adjacency is not a connected tree')
    base=max(nodes,key=lambda n:sum(pm[i]['area'] for i in set(n['faces'])))
    n=base['n'];x=np.eye(3)[np.argmin(abs(n))];x=x-(x@n)*n;x/=np.linalg.norm(x)
    base['A']=np.stack([x,np.cross(n,x)],axis=1);base['b']=-base['p']@base['A']
    visited={base['id']};queue=[base['id']]
    for i in queue:
        parent=nodes[i]
        for ei in parent['edges']:
            e=edges[ei];j=next(j for j in e['links'] if j!=i)
            if j in visited:continue
            child=nodes[j];a=e['axis'];o=e['origin'];r=e['c']['r'];n0=parent['n'];n1=child['n']
            angle=math.atan2(a@np.cross(n0,n1),n0@n1);theta=abs(angle);sign=1 if angle>0 else -1
            if abs(math.degrees(theta)-e['c']['angle'])>.0001:raise ValueError('Cylinder angle and tangent-plane normals disagree')
            d0=sign*np.cross(a,n0);d1=sign*np.cross(a,n1)
            da=a@parent['A'];dv=d0@parent['A'];uv=(o+(r+t)*n0)@parent['A']+parent['b'];R=r+k*t
            child['A']=np.outer(a,da)+np.outer(d1,dv)
            child['b']=uv+dv*theta*R-(o+(r+t)*n1)@child['A']
            e.update(parent=i,child=j,n0=n0,d0=d0,d1=d1,da=da,dv=dv,uv=uv,R=R,theta=theta)
            visited.add(j);queue.append(j)
    if len(visited)!=len(nodes):raise ValueError('Disconnected sheet graph')
    pieces=[];source_parts=[]
    for p in nodes:
        n=p['n'];h=p['p']@n
        cut=original.trim_by_plane(n,h-t-1e-8).trim_by_plane(-n,-h-1e-8)
        for ei in p['edges']:
            e=edges[ei];d=-e['d0'] if p['id']==e['parent'] else e['d1']
            cut=cut.trim_by_plane(d,e['origin']@d)
        flat=project(cut,p['A'],p['b'],n,h-t)
        g=portion(flat.project())
        pieces.append(dict(kind='plane',node=p,g=g,flat=flat,source=cut))
        source_parts.append(cut)
    for e in edges:
        o=e['origin'];d0=e['d0'];d1=e['d1'];a=e['axis'];n0=e['n0'];r=e['c']['r']
        cut=original.trim_by_plane(d0,o@d0).trim_by_plane(-d1,-o@d1)
        def unwrap(point):
            q=np.array(point)-o;u=q@a;rad=q-u*a
            theta=math.atan2(rad@d0,rad@n0)
            xy=e['uv']+u*e['da']+theta*e['R']*e['dv']
            return [*xy,np.linalg.norm(rad)-r]
        flat=cut.warp(unwrap)
        if flat.is_empty():raise ValueError('Cylindrical development failed')
        g=portion(flat.project())
        pieces.append(dict(kind='bend',edge=e,g=g,flat=flat,source=cut))
        source_parts.append(cut)
    # Every source volume must be assigned once, including trims and split faces.
    covered=union(source_parts);missing=(original-covered).volume()
    overlap=sum(m.volume() for m in source_parts)-covered.volume()
    if missing>1e-8 or overlap>1e-8:raise ValueError(f'Incomplete or overlapping source partition: {missing:g}, {overlap:g} in3')
    outline=planar(sh.union_all([sh.set_precision(p['g'],1e-8) for p in pieces]))
    # Boolean snap rounding can leave zero-width rings at a tangent seam. Only
    # remove sub-grid-width rings proven to lie on a known tangent boundary.
    seams=[(e['dv'],e['uv']@e['dv']+s) for e in edges for s in [0,e['theta']*e['R']]]
    real=[];slivers=[]
    for ring in outline.interiors:
        g=Polygon(ring);points=np.asarray(ring.coords)
        on_seam=any(np.max(abs(points@n-h))<CHORD for n,h in seams)
        if g.area<1e-10 and g.buffer(-5e-8).is_empty and on_seam:slivers.append(g.area)
        else:real.append(ring.coords)
    outline=Polygon(outline.exterior,real)
    area_overlap=sum(p['g'].area for p in pieces)-outline.area
    if any(not a['g'].intersection(b['g']).buffer(-TOL/2).is_empty for i,a in enumerate(pieces) for b in pieces[:i]):
        raise ValueError(f'Flat pattern overlaps itself by {area_overlap:g} in2')
    return dict(original=original,pieces=pieces,outline=outline,edges=edges,nodes=nodes,t=t,partitionMissing=missing,partitionOverlap=overlap,seamSlivers=slivers)

def worker(args):
    root,row,z,k,reduction=args
    try:
        d=develop(loadbrep(root/(str(row['id'])+'.brep')),z,row['thickness'],k)
        result=verify(d,root/'unfold'/f"P{row['index']:03}-UNFOLD-REVIEW.dxf",reduction,k)
        rules=json.loads((Path(__file__).resolve().parent.parent/'dist/stock-4130.json').read_text())
        result['metrics']=metrics(read_dxf(root/'unfold'/f"P{row['index']:03}-UNFOLD-REVIEW.dxf")[0],d['t'],rules)
        return dict(index=row['index'],**result)
    except Exception as err:return dict(index=row['index'],status='Hold',error=str(err))

def run(root,indices=None,k=.45):
    job=json.loads((root/'job.json').read_text(encoding='utf8'));survey=json.loads((root/'survey.json').read_text())
    results=[]
    output=root/'unfold';output.mkdir(exist_ok=True)
    tasks=[(root,row,survey[str(row['id'])],k,job['reduction']) for row in job['rows'] if row['type']=='Bent' and (not indices or row['index'] in indices)]
    with ProcessPoolExecutor(max_workers=3) as pool:
        for fut in as_completed([pool.submit(worker,args) for args in tasks]):
            item=fut.result();results.append(item)
            print({a:b for a,b in item.items() if a not in ['nominal','cut','bends']},flush=True)
    results.sort(key=lambda r:r['index'])
    (root/'unfold-test.json').write_text(json.dumps(results,indent=2),encoding='utf8')
    if indices:return results
    finish(root,results,k)
    return results

def finish(root,results,k):
    job=json.loads((root/'job.json').read_text(encoding='utf8'))
    from bend_plan import plans
    from placement import transform
    base=Path(__file__).resolve().parent.parent
    rules=json.loads((base/'dist/stock-4130.json').read_text())
    source=json.loads((root/'source.json').read_text());catalog={r['index']:r for r in source['catalog']}
    by_index={r['index']:r for r in results}
    job['bendK']=k
    for row in job['rows']:
        if row['type']!='Bent':continue
        result=by_index[row['index']]
        result.update(source=job['sha256'],k=k,reduction=job['reduction'],tolerance=TOL,model='analytic-plane-cylinder/1')
        if result['status']=='Pass':
            result['filename']=f"P{row['index']:03}-UNFOLD-REVIEW.dxf"
            result['placement']=transform(catalog[row['index']]['paths'][0]).tolist()
        row['unfold']=result
        row['bendPlan']=plans(row,rules)
    (root/'job.json').write_text(json.dumps(job,allow_nan=False),encoding='utf8')
    subprocess.run(['node',str(base/'audit/screen.mjs'),str(root/'job.json')],check=True)
    return results

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('root',type=Path);p.add_argument('indices',type=int,nargs='*');p.add_argument('--k',type=float,default=.45)
    a=p.parse_args()
    if not 0<a.k<=.5:p.error('K-factor must be greater than zero and at most 0.5')
    run(a.root,set(a.indices) or None,a.k)
