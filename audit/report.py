"""Build the shared Tab Master job. Every cut references its own saved bytes and source occurrences."""
import sys,json,subprocess,hashlib
from pathlib import Path
from collections import Counter,defaultdict
from geometry import load_mesh,loadbrep,IN,mesh
from profiles import read_dxf,aligned
from features import metrics
from bend_features import measure_bends
from shapely import Polygon
import shapely as sh
import numpy as np
BASE=Path(__file__).resolve().parent.parent
def read(root,name):return json.loads((root/(name+'.json')).read_text(encoding='utf8'))
def loops(g):
    return [[list(map(lambda a:round(float(a),7),p)) for p in list(r.coords)[:-1]] for r in [g.exterior,*g.interiors]]
def display(g):
    return [loops(p.simplify(.00012,preserve_topology=True)) for p in sh.get_parts(g) if p.geom_type=='Polygon' and not p.is_empty]
def build(root):
    rules=read(BASE/'dist','stock-4130')
    src=read(root,'source');placements=read(root,'placements');geo=read(root,'geometry')
    survey=read(root,'survey');props=read(root,'solids');back=read(root,'backtest')
    orders=back['orders'];reduction=back['reduction']
    checks={r['index']:r for r in back['results']}
    # If readback fails for one copy, quarantine that entire profile and keep
    # an explicit reason on each source row. Unrelated drawings can still pass.
    usable=[]
    for b in orders:
        group=[checks[i] for i in b['members']]
        if all('dxfToSheet' in c for c in group):
            usable.append(b)
        else:
            for c in group:
                c.pop('debug',None)
                c['passed']=False
                c['issues'].append('Readback incomplete for this drawing group')
    orders=usable
    byIndex={i:b for b in orders for i in b['members']}
    geos={r['index']:r for r in geo}
    byPlacement=defaultdict(list)
    for r in placements:byPlacement[r['index']].append(r)
    actual={};stats={}
    for b in orders:
        key=b['key'];file=root/'readback'/(key+'.dxf')
        if hashlib.sha256(file.read_bytes()).hexdigest()!=b['sha256']:raise ValueError('DXF changed after verification '+key)
        g,meta=read_dxf(file)
        actual[key]=g
        stats[key]={**meta,**metrics(g,b['t'],rules)}
        b['cut']=display(g)
    rows=[]
    for raw in src['catalog']:
        if raw['scope']=='reference':continue
        i=raw['index'];eid=str(raw['id']);gm=geos[i];z=survey[eid];tp=gm['type'];solid=props[eid]
        positions=byPlacement[i]
        row={k:raw[k] for k in ['id','index','name','group','scope','occurrences']}
        row.update(type=tp,material=rules['material'] if tp!='Hardware' else 'Hardware',reduction=reduction if tp=='Flat' else 0,matched=bool(positions and all(r['matched'] for r in positions)),valid=solid['valid'],positions=[[p['x'],p['y'],p['z']] for p in positions],faces=solid['faces'],volume=solid['volume'],thickness=None)
        row['role']='Review'
        if tp=='Flat':
            row['check']=chk=checks[i]
            chk.pop('debug',None)
            row['thickness']=z['best']['t']
            row['role']=chk.get('role','Review')
            if not i in byIndex:row['check']['passed']=False
            if i in byIndex and 'dxfToSheet' in chk:
                b=byIndex[i];k=b['key'];a=load_mesh(root,i)
                row.update(order=k,metrics=stats[k])
                local=np.linalg.inv(np.asarray(chk['dxfToSheet']))
                top,bot=sorted([a['top'],a['bot']],key=lambda x:-x.area)
                row['large']=display(aligned(top,local));row['small']=display(aligned(bot,local))
                row['shadow']=display(aligned(a['shadow'],local))
        elif tp=='Tube':
            c=z['conc'][0]
            row.update(role='Tube / sleeve',thickness=c['wall'],outside=2*(c['r']+c['wall']))
        elif tp=='Hardware':row['role']='Weldnut'
        elif tp in ['Bent','Composite']:
            if z['pairs']:
                p=z['pairs'][0]
                row['thickness']=p['t']
                row['role']='Tab' if p['holes'] else 'Unpierced face'
                row['sections']=[dict(thickness=q['t'],area=q['area'],axis=q['n'],step=q['error']) for q in z['pairs'][:4]]
                if tp=='Bent':
                    row['bends']=measure_bends(loadbrep(root/f'{eid}.brep'),z,p['t'],rules,reduction)
                    row['bendReduction']=reduction
                    feedback=read(root,'bend-review') if (root/'bend-review.json').exists() else {}
                    row['bendFeedback']=feedback.get(str(i),'')
        rows.append(row)
    job=dict(format='tab-master/1',file=src['file'],sha256=src['sha256'],sourceCount=len(src['catalog']),placements=placements,
        occurrences=src['occurrences'],surfaces=src['surfaces'],unrepresented=src['unrepresented'],rows=rows,orders=orders,
        reduction=reduction,limit=back['limit'],fine=back['fine'])
    file=root/'job.json'
    file.write_text(json.dumps(job,allow_nan=False),encoding='utf8')
    subprocess.run(['node',str(BASE/'audit'/'screen.mjs'),str(file)],check=True)
    job=read(root,'job')
    for key in ['process','release']:
        print(key,'bodies',Counter(r['dfm'][key] for r in job['rows']),'flat profiles',Counter(g[key] for g in job['orders']))
    return job
if __name__=='__main__':build(Path(sys.argv[1]))
