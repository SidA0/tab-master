"""Write the traceable cut list. No source geometry or pricing goes into the public website."""
import csv,hashlib,json,sys,zipfile
from pathlib import Path
from collections import Counter
from report import read
from summary import route,reports
def safe(value):
    if isinstance(value,str) and value.startswith(('=','-','+','@','\t','\r')):return "'"+value
    return value
def csvfile(file,rows):
    rows=list(rows)
    keys=list(dict.fromkeys(k for row in rows for k in row))
    with file.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=keys)
        w.writeheader()
        w.writerows({k:safe(v) for k,v in row.items()} for row in rows)
def plan(job):
    index={r['index']:r for r in job['rows']}
    for b in job['orders']:
        group=[index[i] for i in b['members']]
        if sum(r['occurrences'] for r in group)!=b['qty'] or any(r['order']!=b['key'] for r in group):raise ValueError('Invalid body grouping.')
        if b['release']!='Hold':
            if not b['stock'] or any(r['scope']!='primary' or not r['check']['passed'] or r['dfm']['release']!=b['release'] or not r['matched'] or r['material']!='4130 steel' or not r['valid'] for r in group):raise ValueError('Invalid release '+b['key'])
            for r in group:
                chk=r['check']
                if chk['outlineError']>job['limit'] or chk['holeError']>job['limit'] or chk['uncoveredIn2']>1e-12 or chk['uncoveredIn3']>1e-10 or chk['interiorIn3']>1e-9 or chk['terraceIn2']>job['limit']**2:raise ValueError('Geometry gate failed '+b['key'])
        yield b,group
def bodyrow(r):
    loc=r['positions'][0]
    d=r['dfm'];g=r.get('metrics',{});c=r.get('check',{})
    return dict(part=f"P{r['index']:03}",profile=r.get('order'),scope=r['scope'],occurrences=r['occurrences'],material=r['material'],form=r['type'],role=r['role'],cad_in=r['thickness'],outside_diameter_in=r.get('outside'),stock_in=d['osh']['stock'] or d['scs']['stock'],vendor_screen=d['process'],quote_route=d['release'],geometry='Pass' if c.get('passed') else 'Hold' if c else 'Non-flat',hold_reasons=' | '.join(d['issues']),SCS_blocks=' | '.join(d['scs']['blocks']),OSH_blocks=' | '.join(d['osh']['blocks']),SCS_notes=' | '.join(d['scs']['notes']),OSH_notes=' | '.join(d['osh']['notes']),width_in=g.get('width'),length_in=g.get('length'),holes=c.get('holeCount'),min_opening_in=g.get('minHole'),min_edge_in=g.get('minEdge'),min_bridge_in=g.get('minBridge'),perimeter_in=g.get('perimeter'),bend_angles_deg=' '.join(str(b['angle']) for b in r.get('bends',[])),bend_radii_in=' '.join(str(b['radius']) for b in r.get('bends',[])),turned_over=c.get('flipped'),world_x_in=loc[0],world_y_in=loc[1],world_z_in=loc[2],step_entity=r['id'],assembly=r['group'],body=r['name'])
def stock_labels(job):
    for b,g in plan(job):
        x=g[0];m=x['metrics']
        yield dict(profile=b['key'],dxf=b['filename'],quantity=b['qty'],quote_route=b['release'],vendor_screen=b['process'],stock_in=b['stock'],cad_in=b['t'],material=x['material'],role=x['role'],width_in=m['width'],length_in=m['length'],openings=m['pierces']-1,source_ids=' '.join(f"P{r['index']:03}" for r in g),turn_over=' '.join(f"P{r['index']:03}" for r in g if r['check']['flipped']),sha256=b['sha256'])

def bent_review(root,dest,job):
    """Original formed solids for supplier review, never mixed with laser-ready DXFs."""
    rows=[r for r in job['rows'] if r['type']=='Bent']
    if not rows:return
    feedback=read(root,'bend-review') if (root/'bend-review.json').exists() else {}
    records=[]
    for r in rows:
        file=f"P{r['index']:03}-BENT-REVIEW.step"
        data=(root/'source'/f"{r['id']}.step").read_bytes()
        record=dict(part=f"P{r['index']:03}",file=file,quantity=r['occurrences'],material=r['material'],cad_in=r['thickness'],scope=r['scope'],status='Forming review required',hole_allowance_applied_in=0,
            SCS_blocks=' | '.join(r['dfm']['scs']['blocks']),OSH_blocks=' | '.join(r['dfm']['osh']['blocks']),
            bend_angles_deg=' | '.join(str(round(b['angle'],4)) for b in r.get('bends',[])),bend_radii_in=' | '.join(str(round(b['radius'],6)) for b in r.get('bends',[])),
            supplier_feedback=feedback.get(str(r['index']),''),sha256=hashlib.sha256(data).hexdigest())
        records.append(record)
    csvfile(dest/'Bent-review.csv',records)
    csvfile(dest/'Bend-DFM.csv',[dict(part=f"P{r['index']:03}",supplier=code,**check) for r in rows for code in ['scs','osh'] for check in r['dfm'][code].get('checks',[])])
    with zipfile.ZipFile(dest/'Bent-review.zip','w',zipfile.ZIP_DEFLATED) as z:
        z.write(dest/'Bent-review.csv','Bent-review.csv')
        z.write(dest/'Bend-DFM.csv','Bend-DFM.csv')
        z.writestr('READ-ME.txt','FORMING REVIEW ONLY\nOriginal formed STEP solids, in their product-local coordinates. Use the P number in Locations.pdf or the website to locate each part.\nThese are not developed blanks or approved manufacturing files. Holes in these original STEP files have NOT been undersized. The verified flat DXFs carry the selected reaming allowance.\nCheck stock, bend radii, contact, flange support, reliefs and the supplier unfold before ordering. Supplier radius substitutions change the geometry and require review.\n')
        for r,record in zip(rows,records):z.write(root/'source'/f"{r['id']}.step",record['file'])
def package(root,dest):
    dest.mkdir(exist_ok=True,parents=True)
    job=read(root,'job')
    from unfold_packet import build as unfold_packet
    unfold_files=unfold_packet(root,dest,job,csvfile) or []
    bent_review(root,dest,job)
    quote=read(root,'quotes') if (root/'quotes.json').exists() else None
    if quote and quote['source']!=job['sha256']:raise ValueError('Prices belong to another file.')
    warn=quote['warnings'] if quote else {}
    lines=list(stock_labels(job))
    by_id={r['index']:r for r in job['rows']}
    def thermal(r):
        m=r.get('metrics',{})
        return dict(local_heat_review=m.get('features',{}).get('osh',{}).get('heatReview'),tip_reach_in=m.get('tipReach'),thin_throughout=m.get('thinThroughout'))
    routes={b['key']:route(b,quote) for b in job['orders']}
    locations={r['index']:1+i//3 for i,r in enumerate(sorted(job['rows'],key=lambda r:(r.get('order','Z'),r['index'])))}
    for item in lines:
        k=item['profile']
        item.update(thermal(by_id[int(item['source_ids'].split()[0][1:])]))
        item['split_order']=routes[k]
        item['locations']=' '.join(f'L{locations[int(p[1:])]:02}' for p in item['source_ids'].split())
        if k in warn:item.update(OSH_heat=warn[k]['heat'],OSH_narrow=warn[k]['narrow'])
    csvfile(dest/'Parts.csv',[dict(**bodyrow(r),**thermal(r),split_order=routes.get(r.get('order'),'Hold'),location_page=locations[r['index']],OSH_heat=warn.get(r.get('order'),{}).get('heat'),OSH_narrow=warn.get(r.get('order'),{}).get('narrow')) for r in job['rows']])
    csvfile(dest/'Assembly.csv',job['placements'])
    csvfile(dest/'Profiles.csv',lines)
    csvfile(dest/'Geometry.csv',[dict(profile=r.get('order'),**{k:v for k,v in r['check'].items() if not isinstance(v,(list,dict))},issues=' | '.join(r['check']['issues']),notes=' | '.join(r['check'].get('warnings',[]))) for r in job['rows'] if 'check' in r])
    csvfile(dest/'Holes.csv',[dict(profile=r.get('order'),source=r['index'],contour=i+1,diameter_reduction_in=job['reduction'],**h) for r in job['rows'] for i,h in enumerate(r.get('check',{}).get('measurement',[]))])
    entries={}
    for b,g in plan(job):
        k=b['key'];file=root/'readback'/(k+'.dxf')
        data=file.read_bytes()
        if hashlib.sha256(data).hexdigest()!=b['sha256']:raise ValueError('DXF bytes changed '+k)
        entries[k]=data
    reports(job,quote,dest,csvfile)
    for vendor in ['SendCutSend','OSH Cut']:
        folder=dest/vendor.replace(' ','')
        if folder.exists() and any(p.name not in {r['dxf'] for r in lines if r['quote_route'] in ['Both',vendor]} for p in folder.rglob('*.dxf')):raise ValueError(f'Use a fresh output folder. {vendor} has stale files.')
        folder.mkdir(exist_ok=True)
        own=[r for r in lines if r['quote_route'] in ('Both',vendor)]
        csvfile(folder/'Quantities.csv',own)
        for r in own:
            high=vendor=='OSH Cut' and r.get('OSH_heat') in ('severe','extreme')
            sub=folder/('Heat-review' if high else 'Shared' if r['quote_route']=='Both' else 'Exclusive')/f"{r['stock_in']:.3f}"
            sub.mkdir(exist_ok=True,parents=True)
            (sub/r['dxf']).write_bytes(entries[r['profile']])
        if len(list(folder.rglob('*.dxf')))!=len(own):raise ValueError('Duplicate drawings in quote folder.')
        print(vendor,len(own),'profiles',sum(r['quantity'] for r in own),'pieces')
    with zipfile.ZipFile(dest/'Quote-ready.zip','w',zipfile.ZIP_DEFLATED) as z:
        ready=[r for r in lines if r['quote_route']!='Hold' and r.get('OSH_heat') not in ('extreme','severe')]
        csvfile(dest/'Quote-ready.csv',ready)
        z.write(dest/'Quote-ready.csv','Quantities.csv')
        for r in ready:z.writestr(f"{r['quote_route']}/{r['stock_in']:.3f}/{r['dxf']}",entries[r['profile']])
    with zipfile.ZipFile(dest/'Tab-Master-job.zip','w',zipfile.ZIP_DEFLATED) as z:
        z.write(root/'job.json','job.json')
        for f in unfold_files:z.write(f,'unfold/'+f.name)
        for name in ['Unfold-review.zip','Unfold-checks.csv','Bend-revisions.pdf','Bend-revisions.csv']:
            if (dest/name).exists():z.write(dest/name,name)
        for filename in ['scene.json','scene.bin','quotes.json']:
            if (root/filename).is_file():z.write(root/filename,filename)
        for key,data in entries.items():z.writestr('audit/'+key+'.dxf',data)
        for name in ['Parts.csv','Profiles.csv','Geometry.csv','Holes.csv','Assembly.csv','Quote-ready.csv','Receiving.pdf','Inspection.pdf','Locations.pdf','Readme.txt','Comparison.pdf','Quote-lines.csv','Costs.csv','Bent-review.zip','Bent-review.csv','Bend-DFM.csv']:
            if (dest/name).exists():z.write(dest/name,name)
    if quote:
        for name,basket in quote['sets'].items():
            for item in basket['rows']:
                b=next(b for b in job['orders'] if b['key']==item['key'])
                if b['release']=='Hold' or item['sha256']!=b['sha256'] or item['qty']!=b['qty']:raise ValueError('Quote line detached from the verified DXF.')
        with zipfile.ZipFile(dest/'Split-order.zip','w',zipfile.ZIP_DEFLATED) as z:
            for vendor in ['SendCutSend','OSH Cut']:
                sub=vendor.replace(' ','')
                for r in ready:
                    if r['split_order']==vendor:z.writestr(f"{sub}/{r['stock_in']:.3f}/{r['dxf']}",entries[r['profile']])
            z.write(dest/'Quote-ready.csv','Quantities.csv')
            for name in ['Receiving.pdf','Locations.pdf','Readme.txt','Comparison.pdf']:
                if (dest/name).exists():z.write(dest/name,name)
    print('Wrote',dest)
if __name__=='__main__':package(Path(sys.argv[1]),Path(sys.argv[2]))
