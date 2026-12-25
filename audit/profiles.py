"""Generate laser DXFs from the full silhouette, then read the saved drawing as independent input."""
import math
from itertools import permutations
from pathlib import Path
import numpy as np
import shapely as sh
from shapely import Polygon,Point,affinity
import ezdxf
from ezdxf import units
from ezdxf.math import bulge_to_arc

# A drawing is much finer than the laser. No kerf correction is applied.
ARC_ERR=.000002
READ_SAG=.000002
def quad(radius,err=READ_SAG):
    return max(8,math.ceil(math.pi/4/math.acos(1-min(err/radius,1))))
def circle(c,r):
    return Point(c).buffer(r,quad_segs=quad(r))
def erode(a,reduction):
    if reduction<0 or not math.isfinite(reduction) or reduction>.25:raise ValueError('Enter a diameter reduction from 0 to 0.250 inches.')
    ext=Polygon(a['shadow'].exterior)
    holes=[];circles=[]
    for i,(ring,h) in enumerate(zip(a['shadow'].interiors,a['circles'],strict=True)):
        if h:
            r=h['r']-reduction/2
            if r<=0:raise ValueError(f'Hole {i+1} closes at this reduction.')
            g=circle((h['x'],h['y']),r)
            circles.append(dict(x=h['x'],y=h['y'],r=r))
        else:
            g=Polygon(ring)
            if reduction:g=g.buffer(-reduction/2,quad_segs=32)
            circles.append(None)
        if g.is_empty or g.geom_type!='Polygon' or len(g.interiors) or not g.is_valid:
            raise ValueError(f'Internal contour {i+1} would split or disappear.')
        holes.append(g.exterior.coords)
    p=Polygon(ext.exterior,holes)
    if not p.is_valid or p.is_empty:raise ValueError('Invalid cut topology.')
    return sh.orient_polygons(p),circles

def fit(seq):
    """Return the bulge for an ordered line or circular arc, or None. Never fit across a long straight seam."""
    if len(seq)<3:return 0.
    a=seq-seq[0];b=a[-1];len2=b@b
    if len2<1e-18:return None
    d=a[:,0]*b[1]-a[:,1]*b[0]
    if np.abs(d).max()<=math.sqrt(len2)*1e-7 and np.min(np.diff(a@b))>=-1e-12:return 0.
    mid=len(a)//2;h=a[mid]
    if abs(d[mid])<1e-14:return None
    cen=np.array([h@h*b[1]-len2*h[1],len2*h[0]-h@h*b[0]])/(2*d[mid])
    rad=np.linalg.norm(cen)
    if rad<.00005 or rad>500 or abs(np.linalg.norm(a-cen,axis=1)-rad).max()>ARC_ERR:return None
    v=a-cen
    rot=np.diff(np.unwrap(np.arctan2(v[:,1],v[:,0])))
    angle=rot.sum()
    if abs(angle)>math.pi+.0000002 or abs(angle)<1e-6 or (rot*np.sign(angle)<-1e-7).any():return None
    if (1-math.cos(abs(rot).max()/2))*rad>.000017:return None
    return math.tan(angle/4)

def compress(ring):
    """Coalesce adjoining analytic arcs and straight runs. Preserve corners and exact closure."""
    points=np.array(ring.coords)
    if len(points)<4:raise ValueError('Degenerate cut profile.')
    # Cut a periodic run at its most distinct corner.
    p=points[:-1]
    t=np.roll(p,-1,axis=0)-p
    t/=np.maximum(np.linalg.norm(t,axis=1,keepdims=True),1e-15)
    i=np.argmin((t*np.roll(t,1,axis=0)).sum(axis=1))
    pts=np.vstack([p[i:],p[:i+1]])
    out=[];a=0;end=len(pts)-1
    while a<end:
        step=1;low=a+1;bulge=0.
        while low<end:
            high=min(end,low+step)
            q=fit(pts[a:high+1])
            if q is None:
                while low+1<high:
                    k=(low+high)//2
                    q=fit(pts[a:k+1])
                    if q is None:high=k
                    else:low=k;bulge=q
                break
            low=high;bulge=q;step*=2
        out.append([*pts[a],bulge]);a=low
    if len(out)<2:raise ValueError('No valid contour in DXF.')
    return out

def save_dxf(path,profile,circles):
    doc=ezdxf.new('R2000',units=units.IN)
    doc.header['$MEASUREMENT']=0
    doc.header['$INSUNITS']=1
    m=doc.modelspace()
    for ring,c in zip([profile.exterior,*profile.interiors],[None,*circles],strict=True):
        if c:m.add_circle((c['x'],c['y']),c['r'])
        else:m.add_lwpolyline(compress(ring),format='xyb',close=True)
    xmin,ymin,xmax,ymax=profile.bounds
    doc.set_modelspace_vport(height=(ymax-ymin)*1.15,center=((xmin+xmax)*.5,(ymin+ymax)*.5))
    doc.saveas(path)

def decode(points):
    xy=[]
    for i,(x,y,b) in enumerate(points):
        e=points[(i+1)%len(points)]
        if math.hypot(e[0]-x,e[1]-y)<1e-9:raise ValueError('Zero length DXF segment.')
        xy.append([x,y])
        if not b:continue
        center,a,z,r=bulge_to_arc((x,y),e[:2],b)
        start=a if b>0 else z
        sweep=4*math.atan(b)
        n=math.ceil(abs(sweep)/2/math.acos(1-min(1,READ_SAG/r)))
        for k in range(1,n):
            angle=start+k*sweep/n
            xy.append([center.x+r*math.cos(angle),center.y+r*math.sin(angle)])
    return xy

def read_dxf(path):
    doc=ezdxf.readfile(path)
    if doc.units!=units.IN:raise ValueError('DXF must declare inch units.')
    audit=doc.audit()
    if audit.has_errors or audit.has_fixes:raise ValueError('DXF audit found structural errors or repairs.')
    rings=[];segments=0;shortest=float('inf')
    for e in doc.modelspace():
        if e.dxf.layer!='0':raise ValueError('Only the cut layer is permitted.')
        if e.dxftype()=='CIRCLE':
            if e.dxf.center.z!=0 or e.dxf.radius<=0:raise ValueError('Invalid circle.')
            g=circle(e.dxf.center.xy,e.dxf.radius)
            segments+=1
        elif e.dxftype()=='LWPOLYLINE':
            if not e.closed or e.dxf.elevation!=0:raise ValueError('Open or nonplanar DXF loop.')
            pts=e.get_points('xyb')
            g=Polygon(decode(pts))
            segments+=len(pts)
            lengths=np.linalg.norm(np.roll(np.asarray(pts)[:,:2],1,axis=0)-np.asarray(pts)[:,:2],axis=1)
            shortest=min(shortest,lengths.min())
        else:raise ValueError('Unexpected entity in cut file.')
        if g.is_empty or not g.is_valid or g.area<=1e-12:raise ValueError('Empty, crossed or degenerate DXF loop.')
        rings.append(g)
    if not rings:raise ValueError('No cuts.')
    rings.sort(key=lambda p:-p.area)
    g=Polygon(rings[0].exterior,[r.exterior for r in rings[1:]])
    if g.is_empty or not g.is_valid:raise ValueError('DXF has duplicate, nested or disjoint contours.')
    return sh.orient_polygons(g),dict(entities=len(rings),segments=segments,shortest=shortest if math.isfinite(shortest) else None)

def aligned(g,m):
    return affinity.affine_transform(g,[m[0,0],m[0,1],m[1,0],m[1,1],m[0,2],m[1,2]])
def rigid_2d(Q,source,target):
    m=np.eye(3);m[:2,:2]=Q;m[:2,2]=target-Q@source
    return m
def congruent(ref,test,tol=.000022):
    """Recover a rigid placement of a cut blank on a source. Reversals mean turning unmarked sheet over."""
    if len(ref.interiors)!=len(test.interiors) or abs(ref.area-test.area)>tol*max(1,ref.length):return None
    c0=np.array(ref.centroid.coords[0]);c1=np.array(test.centroid.coords[0])
    transforms=[np.array([[a,0],[0,b]])[:,cols] for cols in ([0,1],[1,0]) for a in (1,-1) for b in (1,-1)]
    # Bounding directions can drift for a nearly circular shape. Include the principal direction to the farthest point.
    def axes(g,c):
        pts=np.asarray(g.exterior.coords)-c
        lens=np.linalg.norm(pts,axis=1)
        if max(lens)-min(lens)<tol:return []
        ix=np.flatnonzero(lens>max(lens)-tol)
        return [np.array([[x,-y],[y,x]])/lens[i] for i in ix[:5] for x,y in [pts[i]]]
    for A in axes(ref,c0):
        for B in axes(test,c1):
            transforms.extend([B@A.T,B@np.diag([1,-1])@A.T])
    for Q in transforms:
        m=rigid_2d(Q,c0,c1)
        g=aligned(ref,m)
        if np.max(abs(np.array(g.bounds)-test.bounds))>tol:continue
        if g.symmetric_difference(test).area>tol*ref.length:continue
        if sh.hausdorff_distance(g.boundary,test.boundary)<tol:return m
    return None
