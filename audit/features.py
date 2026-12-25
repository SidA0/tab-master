"""Measure the cut file, not the original holes, against the tooling envelope."""
import json,math
import numpy as np
import shapely as sh
from shapely import Polygon
from geometry import surfaces,faces_of,loadbrep,IN
from convert import explore
from OCP.TopAbs import TopAbs_VERTEX,TopAbs_EDGE,TopAbs_WIRE
from OCP.TopoDS import TopoDS
from OCP.BRep import BRep_Tool
from OCP.BRepTools import BRepTools

def bounds(g):
    pts=np.array(sh.oriented_envelope(g).exterior.coords)
    return sorted(np.linalg.norm(np.diff(pts,axis=0),axis=1)[:2].tolist())

def gauge_for(spec,t):
    if not t:return None
    cols=spec['columns']
    row=min(spec['rows'],key=lambda row:abs(row[0]-t))
    return dict(zip(cols,row)) if abs(row[0]-t)<=.0005001 else None

def metrics(g,t,rules):
    """Actual perimeter, closed-cut and bridge dimensions plus morphology at the applicable rule."""
    inside=[Polygon(x) for x in g.interiors]
    w,h=bounds(g)
    hole=min((bounds(p)[0] for p in inside),default=None)
    edge=min((p.distance(g.exterior) for p in inside),default=None)
    bridge=min((a.distance(b) for i,a in enumerate(inside) for b in inside[:i]),default=None)
    def clearance(limit):
        r=max(1e-6,limit-.00001)/2
        small=g.buffer(-r,quad_segs=8)
        split=small.is_empty or len([x for x in sh.get_parts(small) if x.area>1e-8])>1
        widthFails=any(len(sh.get_parts(p.buffer(-r,quad_segs=8)))!=1 or p.buffer(-r,quad_segs=8).is_empty for p in inside)
        # An outside channel narrower than the cutter closes under dilation.
        expanded=Polygon(g.exterior).buffer(r,quad_segs=8)
        trapped=len(expanded.interiors)>0
        # Local narrow tips and notches can disappear even without disconnecting.
        opened=small.buffer(r,quad_segs=8)
        closed=g.buffer(r,quad_segs=8).buffer(-r,quad_segs=8)
        tip=not opened.is_empty and not opened.buffer(1.2*r,quad_segs=8).covers(g)
        notch=not g.buffer(1.2*r,quad_segs=8).covers(closed)
        return dict(split=bool(split),tip=bool(tip),narrowHole=bool(widthFails),trapped=bool(trapped),notch=bool(notch))
    # Geometric heat indicators only. A narrow tip has a short conduction path
    # through a very small section. This is not a prediction of cutting temperature.
    r=t/4
    core=g.buffer(-t/2,quad_segs=24)
    opening=g.buffer(-r,quad_segs=24).buffer(r,quad_segs=24)
    reach=float(sh.distance(sh.points(np.asarray(g.exterior.coords)),opening).max()) if not opening.is_empty else None
    details={}
    for code in ['osh','scs']:
        stock=gauge_for(rules[code],t)
        if not stock:continue
        walls=clearance(stock.get('bridge',stock['wall']))
        slots=clearance(stock.get('channel',stock['minHole']))
        heat='Thin throughout' if core.is_empty else 'Long tip' if reach is not None and reach>=t else 'Slender tip' if walls['tip'] else None
        details[code]=dict(neck=walls['split'],tip=walls['tip'],slot=slots['narrowHole'],channel=slots['trapped'],notch=slots['notch'],heatReview=heat)
    return dict(width=w,length=h,area=g.area,perimeter=g.length,pierces=1+len(inside),minHole=hole,minEdge=edge,minBridge=bridge,aspect=h/w,features=details,tipReach=reach,thinThroughout=bool(core.is_empty))

def _points(shape):
    return np.array([BRep_Tool.Pnt_s(TopoDS.Vertex(v)).Coord() for v in explore(shape,TopAbs_VERTEX)])/IN

def bends(shape,z,t):
    """Adjacency-based available flange reach, hole spacing and actual bend axes from source faces."""
    ps,cs=surfaces(shape)
    fs=faces_of(shape)
    info=[]
    for bend in z['conc']:
        if abs(bend['wall']-t)>.00001 or bend['angle']<1:continue
        inside=next(c for c in cs if c['face']==bend['i'])
        axis=inside['n'];origin=inside['p']
        outer=fs[bend['o']]
        edges=list(explore(outer,TopAbs_EDGE))
        faceData=[]
        for p in ps:
            if abs(p['n']@axis)>1e-6:continue
            face=fs[p['face']]
            if not any(e.IsSame(f) for e in edges for f in explore(face,TopAbs_EDGE)):continue
            radial=abs((p['p']-origin)@p['n'])
            if abs(radial-t-bend['r'])>1e-5:continue
            tangent=np.cross(axis,p['n'])
            reach=abs((_points(face)-origin)@tangent).max()
            out=BRepTools.OuterWire_s(face)
            gap=min((abs((_points(w)-origin)@tangent).min() for w in explore(face,TopAbs_WIRE) if not w.IsSame(out) and len(_points(w))),default=None)
            faceData.append(dict(face=p['face'],reach=reach,outer90=reach+bend['r']+t,holeToTangentVertex=gap))
        info.append(dict(radius=bend['r'],angle=bend['angle'],span=np.ptp((_points(outer)-origin)@axis),flanges=faceData))
    return info
