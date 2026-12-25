"""Vector receiving templates, cut overlays and right-handed placement drawings."""
import math,json,sys,itertools
from pathlib import Path
from collections import Counter
import numpy as np
import shapely as sh
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import landscape,letter
from reportlab.pdfbase import pdfmetrics
from profiles import read_dxf
from report import read
from scene import read_scene
from geometry import CrossSection,portion
W,H=landscape(letter)
ink='#10232d';muted='#445f68';line='#c7d4d6';copper='#ab511f';sea='#096863';red='#a02d27';blue='#25638c';soft='#edf3f4'
def label(c,x,y,s,size=10,color=ink,bold=False,right=False,maxw=None):
    font='Helvetica-Bold' if bold else 'Helvetica'
    value=str(s)
    if maxw and pdfmetrics.stringWidth(value,font,size)>maxw:
        while value and pdfmetrics.stringWidth(value+'...',font,size)>maxw:value=value[:-1]
        value+='...'
    c.setFont(font,size);c.setFillColor(HexColor(color))
    (c.drawRightString if right else c.drawString)(x,y,value)

def rule(c,x,y,X,Y,tint=line,width=.6):
    c.setStrokeColor(HexColor(tint));c.setLineWidth(width);c.line(x,y,X,Y)

def patch(c,x,y,w,h,tint):
    c.setFillColor(HexColor(tint));c.rect(x,y,w,h,fill=1,stroke=0)

def page(c,job,title,section,i,n,footer):
    label(c,28,H-27,'TAB MASTER     /     '+section.upper(),9,copper,True)
    label(c,W-28,H-27,job['file']+'     /     '+job['sha256'][:10].upper(),9,muted,False,True,430)
    label(c,28,H-56,title,21,ink,True)
    label(c,W-28,H-52,f'{i:02}     /     {n:02}',11,muted,True,True)
    rule(c,28,H-68,W-28,H-68,ink,1)
    rule(c,28,42,W-28,42)
    label(c,28,25,footer,9,muted,False,False,W-192)

def path(c,rings,x,y,scale=1,stroke=ink,fill=None,width=.6,dash=None):
    c.saveState()
    c.setLineJoin(1);c.setLineWidth(width);c.setStrokeColor(HexColor(stroke))
    if fill:c.setFillColor(HexColor(fill))
    if dash:c.setDash(*dash)
    p=c.beginPath()
    for ring in rings:
        if not len(ring):continue
        p.moveTo(x+ring[0][0]*scale,y+ring[0][1]*scale)
        for u,v in ring[1:]:p.lineTo(x+u*scale,y+v*scale)
        p.close()
    c.drawPath(p,stroke=1,fill=int(bool(fill)),fillMode=0)
    c.restoreState()
def points(g):return [np.asarray(r.coords)[:-1] for r in [g.exterior,*g.interiors]]
def pdf(dest,name,title):
    c=canvas.Canvas(str(dest/(name+'.pdf')),pagesize=(W,H),pageCompression=1)
    c.setTitle('Tab Master | '+title);c.setAuthor('Tab Master')
    return c
def batches(ls,n):
    for start in range(0,len(ls),n):yield ls[start:start+n]
def pid(i):return f'P{i:03}'
def warning(q,k):
    if not q:return ''
    info=q['warnings'].get(k)
    return (info['heat'].title()+' heat'+(' / narrow tip' if info['narrow'] else '')) if info else ''
def receiving(root,dest,job,q,where):
    ready=sorted([g for g in job['orders'] if g['release']!='Hold'],key=lambda g:(g['stock'],g['key']))
    if not ready:return
    c=pdf(dest,'Receiving','Receiving templates')
    idx={r['index']:r for r in job['rows']}
    groups=[]
    for stock,group in itertools.groupby(ready,key=lambda b:b['stock']):
        part=[]
        for b in group:
            g,_=read_dxf(root/'readback'/(b['key']+'.dxf'))
            w=g.bounds[2]-g.bounds[0];h=g.bounds[3]-g.bounds[1]
            if w>5.25 or h>1.96:
                if part:groups.append((stock,part));part=[]
                groups.append((stock,[b]))
            else:
                part.append(b)
                if len(part)==3:groups.append((stock,part));part=[]
        if part:groups.append((stock,part))
    for num,(stock,items) in enumerate(groups,1):
        page(c,job,f'{stock:.3f} in   /   4130 steel','Receiving templates',num,len(groups),'Print US Letter at 100% (Actual Size). Check both 1 in rulers. Match the cut edge, count parts and label the bag.')
        rule(c,W-111,24,W-39,24,ink,.9)
        for x in (W-111,W-39):rule(c,x,20,x,28,ink,.9)
        label(c,W-88,29,'1 inch',8,ink,True)
        x=W-22
        rule(c,x,435,x,507,ink,.7)
        for y in [435,507]:rule(c,x-3,y,x+3,y,ink,.7)
        for j,b in enumerate(items):
            r=idx[b['members'][0]];m=r['metrics'];key=b['key']
            g,_=read_dxf(root/'readback'/(key+'.dxf'))
            x0,y0,x1,y1=g.bounds;w=(x1-x0)*72;h=(y1-y0)*72
            big=w>378 or h>141.12
            top=H-78-j*164;cy=top-81
            label(c,32,top-24,key,20,ink,True);label(c,107,top-22,'QTY   '+str(b['qty']),11,copper,True)
            label(c,32,top-44,r['role'],10,muted)
            label(c,32,top-61,f'{m["length"]:.4f} × {m["width"]:.4f} in',10,ink,True)
            label(c,32,top-78,f'{m["pierces"]-1} closed openings',9,muted)
            label(c,32,top-96,b['filename'],9,muted)
            label(c,32,top-116,b['release'],9,sea,True)
            warn=warning(q,key)
            if warn:label(c,32,top-134,warn,9,red,True)
            if big:
                if w>710 or h>325:
                    label(c,211,top-86,'Oversize profile. Use the DXF for a roll plot at 1 to 1.',12,red,True)
                else:path(c,points(g),W/2-(x1+x0)*36,230-(y0+y1)*36,72,ink,'#f4f6f6',.48)
            else:path(c,points(g),395-(x1+x0)*36,cy-(y0+y1)*36,72,ink,'#f4f6f6',.48)
            label(c,602,top-20,'PART   /   LOCATION SHEET',8,muted,True)
            for k,i in enumerate(b['members'][:6]):
                y=top-43-k*17;row=idx[i]
                c.setStrokeColor(HexColor(muted));c.setLineWidth(.6);c.rect(603,y-1,9,9)
                label(c,621,y,pid(i),10,ink,True)
                label(c,666,y,f'L{where[i]:02}',9,blue,True)
                if row['check']['flipped']:label(c,701,y,'Turn over',8,copper,True)
            if len(b['members'])>6:label(c,603,top-149,'Full list in Profiles.csv',8,muted)
            if not big:rule(c,28,top-158,W-28,top-158)
        c.showPage()
    c.save()
def assembly_maps(root):
    camera=np.array([[-1,1,0],[-1,-1,2],[1,1,1]],dtype=float)
    camera/=np.linalg.norm(camera,axis=1,keepdims=True)
    assert np.allclose(np.cross(camera[0],camera[1]),camera[2]) and np.linalg.det(camera)>.999999
    context=[];bodies={};box=[]
    for r,p,tr in read_scene(root):
        xy=(p@camera[:2].T)
        pts=xy[tr];d=pts[:,1]-pts[:,0];e=pts[:,2]-pts[:,0]
        g=portion(CrossSection(list(pts[d[:,0]*e[:,1]-d[:,1]*e[:,0]>0]))).simplify(.02)
        rings=[points(z) for z in sh.get_parts(g) if z.geom_type=='Polygon' and z.area>1e-7]
        if r['context']:context.extend(rings)
        else:bodies.setdefault(r['index'],[]).extend(rings)
        box.append([*xy.min(axis=0),*xy.max(axis=0)])
    b=np.array(box)
    return camera,context,bodies,(*b.min(axis=0)[:2],*b.max(axis=0)[2:])
def locations(root,dest,job):
    camera,context,bodies,bb=assembly_maps(root)
    c=pdf(dest,'Locations','Chassis locations')
    rows=sorted(job['rows'],key=lambda r:(r.get('order','Z'),r['index']))
    if not rows:return {}
    x0,y0,x1,y1=bb;s=min(372/(x1-x0),152/(y1-y0))
    x=198-(x0+x1)*s*.5;y=78-(y0+y1)*s*.5
    c.beginForm('Chassis',0,0,396,156)
    for rings in context:path(c,rings,x,y,s,'#9eafb2','#e8eeef',.31)
    for shapes in bodies.values():
        for rr in shapes:path(c,rr,x,y,s,'#a5b4ba','#bacacb',.25)
    c.endForm()
    loc={}
    for n,group in enumerate(batches(rows,3),1):
        page(c,job,'Chassis locations','Locator   /   L'+str(n).zfill(2),n,math.ceil(len(rows)/3),'Viewed from +X, +Y, +Z with +Z up. The target marks the selected body. Coordinates are centers of mass in inches.')
        for j,r in enumerate(group):
            i=r['index'];loc[i]=n;top=H-75-j*164
            c.saveState();c.translate(23,top-158);c.doForm('Chassis')
            for ring in bodies[i]:path(c,ring,x,y,s,copper,'#d26b33',1)
            for pos in r['positions']:
                u,v=camera[:2]@np.array(pos);ax=x+u*s;ay=y+v*s
                c.setStrokeColor(HexColor(red));c.setLineWidth(1.35);c.circle(ax,ay,7.2)
                for direction in [1,-1]:
                    rule(c,ax+direction*5,ay,ax+direction*11,ay,red,.9)
                    rule(c,ax,ay+direction*5,ax,ay+direction*11,red,.9)
            c.restoreState()
            label(c,433,top-25,pid(i),17,ink,True)
            label(c,502,top-23,r.get('order','No cut profile'),11,copper,True)
            label(c,W-30,top-22,r['dfm']['release'],10,sea if r['dfm']['release']!='Hold' else red,True,True)
            label(c,433,top-47,r['group'].split('<')[0].rstrip('_'),10,muted,True,False,323)
            label(c,433,top-64,r['name'],9,muted,False,False,320)
            t=r['thickness']
            label(c,433,top-87,r['type']+'   /   '+r['role']+(f'   /   {t:.5f} in' if t else ''),10,ink,True,False,317)
            for k,(axis,val) in enumerate(zip('XYZ',r['positions'][0])):
                label(c,433+k*97,top-112,axis,9,blue,True)
                label(c,448+k*97,top-112,f'{val:+.4f}',10,ink)
            label(c,433,top-137,'STEP #'+str(r['id'])+'     /     '+str(r['occurrences'])+' placement(s)',9,muted)
            rule(c,28,top-160,W-28,top-160)
        c.showPage()
    c.save()
    return loc

def inspections(root,dest,job,q):
    c=pdf(dest,'Inspection','Cut profile inspection')
    rows=[r for r in job['rows'] if r.get('order') and 'shadow' in r]
    profiles={b['key']:b for b in job['orders']}
    if not rows:return
    for pageNum,group in enumerate(batches(rows,4),1):
        page(c,job,'DXF against source geometry','Solid backtest',pageNum,math.ceil(len(rows)/4),'Blue dashed line is the solid outline. Copper is the cut. Gray shows the smaller face. Outline errors are in inches.')
        for j,r in enumerate(group):
            x=29+(j%2)*372;y=H-73-249*(j//2)
            z=r['check'];b=profiles[r['order']]
            label(c,x+6,y-18,pid(r['index'])+'   /   '+r['order'],13,ink,True)
            label(c,x+355,y-17,'Geometry pass' if z['passed'] else 'Geometry hold',10,sea if z['passed'] else red,True,True)
            cut=b['cut'][0];bb=sh.Polygon(cut[0]).bounds
            scale=min(321/(bb[2]-bb[0]),99/(bb[3]-bb[1]))
            xx=x+180-(bb[0]+bb[2])*scale/2;yy=y-82-(bb[1]+bb[3])*scale/2
            for rings in r['small']:path(c,rings,xx,yy,scale,'#8fa4a9','#dce5e7',.65)
            for rings in r['large']:path(c,rings,xx,yy,scale,'#829699',None,.65,[2,2])
            path(c,cut,xx,yy,scale,copper,None,1.5)
            for rings in r['shadow']:path(c,rings,xx,yy,scale,blue,None,.85,[3,2])
            label(c,x+7,y-150,'CAD  '+f"{r['thickness']:.6f} in     /     Outside error  {z['outlineError']:.7f}     /     Holes  {z['holeCount']}",9,ink)
            label(c,x+7,y-168,f"Missing past tolerance  {z['uncoveredIn3']:.7f} in³     /     Edge  {abs(z['rimIn3']):.6f} in³",9,muted)
            if z['measurement']:
                first=z['measurement'][0]
                detail=f"Opening 1    {first['nominal']:.5f} to {first['cut']:.5f} in     /     Max error  {z['holeError']:.7f}"
            else:detail=f"Extra coverage beyond larger face    {z['edgeArea']:.6f} in²"
            label(c,x+7,y-186,detail,9,muted)
            issue='  /  '.join(z['issues']) or ('Complete outside silhouette' if z['feathered'] else 'Prismatic profile')
            label(c,x+7,y-206,issue,9,red if not z['passed'] else sea,True,False,340)
            status=b['release']+('    /    '+warning(q,b['key']) if warning(q,b['key']) else '')
            if b['release']=='Hold' and b['process']=='Hold':status+='    /    Check stock and dimensions'
            label(c,x+7,y-224,status,9,muted,False,False,345)
            rule(c,x,y-238,x+355,y-238)
        c.showPage()
    c.save()

def main(root,dest):
    dest.mkdir(exist_ok=True,parents=True)
    job=read(root,'job')
    q=read(root,'quotes') if (root/'quotes.json').exists() else None
    if q and job['sha256']!=q['source']:raise ValueError('Prices belong to a different project.')
    where=locations(root,dest,job)
    receiving(root,dest,job,q,where)
    inspections(root,dest,job,q)
    print('Created drawings for',len(where),'bodies')
if __name__=='__main__':main(Path(sys.argv[1]),Path(sys.argv[2]))
