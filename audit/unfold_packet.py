"""Private, traceable bent-part review worksheets and geometric artifacts."""
import hashlib,json,zipfile
from xml.sax.saxutils import escape
from reportlab.platypus import SimpleDocTemplate,Paragraph,Spacer,PageBreak
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.colors import HexColor
from reportlab.graphics.shapes import Drawing,PolyLine,String
from shapely import Polygon,LineString
import shapely as sh

def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()

def validate(row,job,root):
    u=row['unfold']
    if u['source']!=job['sha256'] or u['reduction']!=job['reduction'] or u['k']!=job['bendK']:raise ValueError('Stale bend check')
    if u['status']!='Pass':return []
    if not (u['outlineError']<=u['tolerance'] and u['holeError']<=u['tolerance'] and u['missingIn3']<=u['numericVolumeLimit'] and u['interiorIn3']<=u['interiorLimit'] and u['partitionMissing']<=1e-8 and u['partitionOverlap']<=1e-8):raise ValueError('Unfold geometry gate failed')
    files=[root/'unfold'/u['filename'],root/'unfold'/u['filename'].replace('.dxf','.stl')]
    for f,sha in zip(files,[u['sha256'],u['stlSha256']],strict=True):
        if digest(f)!=sha:raise ValueError('Unfold bytes changed '+str(f))
    return files

def graphic(u):
    d=Drawing(500,170)
    if u['status']!='Pass':return d
    ring=u['nominal'][0][0];xs=[p[0] for p in ring];ys=[p[1] for p in ring]
    x,y=min(xs),min(ys);scale=min(480/(max(xs)-x),150/(max(ys)-y))
    for key,color,dash in [('cut','#ab511f',None),('nominal','#25638c',[3,2])]:
        for poly in u[key]:
            for ring in poly:
                points=[v for p in ring for v in [10+(p[0]-x)*scale,10+(p[1]-y)*scale]]
                d.add(PolyLine(points,strokeColor=HexColor(color),strokeWidth=.7,strokeDashArray=dash))
    g=Polygon(u['cut'][0][0],u['cut'][0][1:]);span=max(max(xs)-x,max(ys)-y)*4
    for i,b in enumerate(u['bends'],1):
        cx,cy=b['center'];dx,dy=b['axis']
        # The analytic axis origin can be far from the contour. Use its projection
        # through the blank center to span the entire part, without moving the line.
        along=((g.centroid.x-cx)*dx+(g.centroid.y-cy)*dy);cx+=along*dx;cy+=along*dy
        lines=g.intersection(LineString([(cx-span*dx,cy-span*dy),(cx+span*dx,cy+span*dy)]))
        for line in sh.get_parts(lines):
            if line.geom_type!='LineString':continue
            d.add(PolyLine([v for a,b in line.coords for v in [10+(a-x)*scale,10+(b-y)*scale]],strokeColor=HexColor('#096863'),strokeWidth=.6,strokeDashArray=[3,2]))
        mid=lines.centroid
        if not mid.is_empty:d.add(String(10+(mid.x-x)*scale,14+(mid.y-y)*scale,'B'+str(i),fontSize=8,fillColor=HexColor('#096863')))
    return d

def build(root,dest,job,csvfile):
    rows=[r for r in job['rows'] if r['type']=='Bent' and r.get('unfold')]
    if not rows:return
    files=[];records=[];revisions=[]
    for row in rows:
        u=row['unfold'];files+=validate(row,job,root)
        records.append(dict(part=f"P{row['index']:03}",body=row['name'],scope=row['scope'],**{k:v for k,v in u.items() if not isinstance(v,(dict,list))}))
        for code,p in row['bendPlan'].items():
            for b in p.get('bends',[]):revisions.append(dict(part=f"P{row['index']:03}",supplier=code,targetStock=p['stock'],supplierK=p['k'],**b,actions=' | '.join(p['actions'])))
    csvfile(dest/'Unfold-checks.csv',records);csvfile(dest/'Bend-revisions.csv',revisions)
    styles=getSampleStyleSheet();styles['BodyText'].fontSize=9;styles['BodyText'].leading=12
    P=lambda x,style='BodyText':Paragraph(escape(str(x)),styles[style])
    story=[P('Bent tabs: development and supplier revisions','Title'),P(job['file']),P('Source SHA-256: '+job['sha256']),Spacer(1,12)]
    passes=sum(r['unfold']['status']=='Pass' for r in rows)
    story+=[P(f'{len(rows)} bodies reviewed. {passes} geometric unfold/refold passes; {len(rows)-passes} geometry holds. All remain on manufacturing hold pending the listed revisions and tooling review.','Heading2'),
        P(f"Review model K={job['bendK']}; opening reduction {job['reduction']:.3f} in across each closed contour. No kerf compensation. All dimensions are inches. The larger through-thickness section is retained, including coped edges."),
        P('The saved DXF is reopened, checked for closed contours and hole allowance, partitioned and refolded into the source frame. Source coverage, self-overlap, thickness interiors, and nominal-versus-refold volume are checked. Numerical surface allowance is recorded per part; this is a geometric model, not a press or springback simulation.'),
        P('The refold STL is a review mesh in inches and product-local coordinates. The website applies its recorded right-handed assembly transform. Original STEP files retain nominal holes. Review DXFs contain cut contours only; bend locations, angles and allowance are recorded in the manifest. Do not submit them as complete forming instructions.'),
        P('Proposed supplier revisions preserve bolt centers and outside mounting planes where possible. They have NOT been applied to the review geometry. Any stock, radius, carrier or bend-line change requires new CAD, another refold check, and fit/structural review. No bent part is included in the laser-ready order ZIP.'),
        P('Sources: https://sendcutsend.com/materials/4130-chromoly/ ; https://sendcutsend.com/guidelines/bending/ ; https://sendcutsend.com/guidelines/bend-deformation/ ; https://app.oshcut.com/catalog/sheet'),PageBreak()]
    for i,row in enumerate(rows):
        u=row['unfold'];part=f"P{row['index']:03}"
        story+=[P(part+' / '+row['name'],'Heading1'),P(row['group']+' / '+row['scope']),P(f"CAD {row['thickness']:.6f} in; {len(row['bends'])} bends; geometric result: {u['status']}",'Heading2')]
        if u['status']=='Pass':
            story+=[graphic(u),P(f"Copper: saved cut. Blue dashed: nominal development. Not full scale. {u['holes']} openings reduced {u['reduction']:.3f} in. Outline error {u['outlineError']:.7f} in; hole-offset error {u['holeError']:.7f} in. Missing volume {u['missingIn3']:.8g} / limit {u['numericVolumeLimit']:.8g} in³. Added edge stock {u['edgeStockIn3']:.7g} in³; reaming stock {u['reamStockIn3']:.7g} in³.")]
        else:story.append(P('HOLD: '+u['error']))
        for code,p in row['bendPlan'].items():
            story.append(P(('SendCutSend' if code=='scs' else 'OSH Cut')+' / proposed changes','Heading2'))
            for action in p['actions']:story.append(P('• '+action))
        if i<len(rows)-1:story.append(PageBreak())
    def footer(c,d):
        c.setFont('Helvetica',8);c.drawString(36,20,'TAB MASTER / REVIEW ONLY / '+job['sha256'][:12]);c.drawRightString(576,20,str(d.page))
    SimpleDocTemplate(str(dest/'Bend-revisions.pdf'),rightMargin=36,leftMargin=36,topMargin=36,bottomMargin=40).build(story,onFirstPage=footer,onLaterPages=footer)
    with zipfile.ZipFile(dest/'Unfold-review.zip','w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('Manifest.json',json.dumps(dict(source=job['sha256'],k=job['bendK'],reduction=job['reduction'],rows=rows)))
        z.writestr('READ-ME.txt','REVIEW ONLY. No manufacturing approval.\nDXFs have cut contours only; see manifest for bend locations/angles. Holes are reduced by the recorded amount across each opening. STL units are inches, product-local. Supplier revision proposals have not been applied. Original bent STEP holes remain nominal.\n')
        for f in files:z.write(f,'Geometric-pass/'+f.name)
        for name in ['Unfold-checks.csv','Bend-revisions.csv','Bend-revisions.pdf']:z.write(dest/name,name)
    return files
