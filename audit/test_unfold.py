"""Adversarial tests against a real bent body from the 12.24 standard STEP."""
import json,tempfile,sys
from pathlib import Path
import shapely as sh
import shapely.affinity
from shapely import Polygon
from unfold import develop,verify,refold,loadbrep,save_dxf,check_interior,CHORD

def run(root):
    job=json.loads((root/'job.json').read_text());z=json.loads((root/'survey.json').read_text())
    row=next(r for r in job['rows'] if r['index']==230)
    d=develop(loadbrep(root/(str(row['id'])+'.brep')),z[str(row['id'])],row['thickness'],.45)
    def rejects(fn,why):
        try:fn()
        except (ValueError,AssertionError):print('Rejected:',why,flush=True);return
        raise AssertionError('Accepted '+why)
    with tempfile.TemporaryDirectory() as td:
        file=Path(td)/'test.dxf'
        result=verify(d,file,.005,.45)
        assert result['status']=='Pass' and result['holes']==1
        print('Pass: real saved DXF, closed pilot opening, source partition and refold',flush=True)
        nominal=d['outline']
        for g,label in [(nominal,'nominal hole without pilot allowance'),(nominal.buffer(-.01),'smaller outer section'),(sh.affinity.translate(nominal,.01,0),'shifted developed cut'),(Polygon(nominal.exterior),'lost opening')]:
            save_dxf(file,g,[None]*len(g.interiors))
            rejects(lambda:verify(d,file,.005,.45,reuse=True),label)
        d['nodes'][0]['A'][:,0]*=-1
        rejects(lambda:refold(d,nominal),'reflected flange basis')
        d['nodes'][0]['A'][:,0]*=-1
        wrong=refold(d,nominal,angle_error=-.05)
        assert (d['original']-wrong).volume()>d['original'].surface_area()*CHORD*2
        print('Rejected: 5% bend-angle error by source-volume comparison',flush=True)
        rejects(lambda:verify(d,file,.5,.45),'collapsed pilot opening')
    print('PASS unfold regression and seven negative controls',flush=True)
if __name__=='__main__':run(Path(sys.argv[1]))
