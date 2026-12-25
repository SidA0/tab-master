"""Local formed-face measurements. This is not an unfold or a press-brake simulation."""
import numpy as np
import shapely as sh
from shapely import Polygon,LineString
from geometry import mesh,surfaces
from features import bends,metrics,gauge_for

def measure_bends(shape,z,t,rules,reduction):
    result=bends(shape,z,t)
    if not result:return result
    v,tr,ids=mesh(shape,quality=.000003)
    planes,cylinders=surfaces(shape)
    candidates=[c for c in z['conc'] if abs(c['wall']-t)<=.00001 and c['angle']>=1]
    for item,bend in zip(result,candidates):
        cyl=next(c for c in cylinders if c['face']==bend['i'])
        axis,origin=cyl['n'],cyl['p']
        bendpts=v[np.unique(tr[ids==bend['o']])]
        lo,hi=np.min((bendpts-origin)@axis),np.max((bendpts-origin)@axis)
        item['wall']=bend['wall']
        for flange in item['flanges']:
            p=next(p for p in planes if p['face']==flange['face'])
            tangent=np.cross(axis,p['n'])
            points=v[np.unique(tr[ids==p['face']])]
            if np.mean((points-origin)@tangent)<0:tangent=-tangent
            xy=np.column_stack(((v-origin)@axis,(v-origin)@tangent))
            polygons=[Polygon(a) for a in xy[tr[ids==p['face']]]]
            g=sh.union_all([a for a in polygons if a.area>1e-14])
            if not g.is_valid or g.geom_type!='Polygon':
                flange['measurementError']='Planar flange could not be reconstructed'
                continue
            opposite=[q for q in planes if q['n']@p['n']<-.99999999 and abs(abs((q['p']-p['p'])@p['n'])-t)<.00001]
            flange['opposedThickness']=bool(opposite)
            holes=[Polygon(r) for r in g.interiors]
            tangentLine=LineString([(lo,0),(hi,0)])
            flange['holeToBend']=min((h.distance(tangentLine) for h in holes),default=None)
            cut=g
            if holes:
                reduced=[h.buffer(-reduction/2,quad_segs=64) for h in holes]
                flange['collapsedOpening']=any(h.is_empty or h.geom_type!='Polygon' for h in reduced)
                if not flange['collapsedOpening']:cut=Polygon(g.exterior).difference(sh.union_all(reduced))
            else:flange['collapsedOpening']=False
            flange['cutMetrics']=metrics(cut,t,rules)
            flange['support']={}
            for code in ['scs','osh']:
                stock=gauge_for(rules[code],t)
                if not stock or abs(item['angle']-90)>.01:continue
                tools=[(stock['radius'],stock['formedFlange90'])] if code=='scs' else stock['bendRadiusSupport90']
                tool=next((x for x in tools if abs(x[0]-item['radius'])<=.0005),None)
                if not tool:continue
                depth=tool[1]-item['radius']-t
                if depth<=0 or hi-lo<1e-9:continue
                line=LineString([(lo,depth),(hi,depth)])
                # Conservative full-width contact screen. Vendor-specific allowable
                # contact fractions and tooling collisions remain unverified.
                contact=g.buffer(.000003).intersection(line).length
                band=sh.box(lo,0,hi,depth)
                flange['support'][code]=dict(depth=depth,span=hi-lo,fraction=min(1,contact/(hi-lo)),
                    openingInBand=any(h.intersection(band).area>1e-10 for h in holes))
    return result
