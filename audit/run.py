"""Run an independent local CAD audit from the Tab Master site or the command line."""
import argparse,hashlib,json,os,subprocess,sys,tempfile
from pathlib import Path
from collections import Counter
BASE=Path(__file__).resolve().parent.parent
def run():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('destination',type=Path)
    parser.add_argument('--reduction',type=float,default=.005)
    parser.add_argument('--bend-k',type=float,default=.45,help='Neutral-axis K-factor for geometric bent-part review, not a supplier approval.')
    parser.add_argument('--cache',type=Path)
    parser.add_argument('--standard',action='store_true',help='Require the complete 12.24 baseline and run regression guards.')
    a=parser.parse_args()
    if not 0<=a.reduction<=.25:parser.error('Invalid diameter allowance.')
    if not 0<a.bend_k<=.5:parser.error('Invalid bend K-factor.')
    src=a.source.resolve();out=a.destination.resolve()
    if not src.is_file() or src.suffix.lower() not in ('.stp','.step'):parser.error('Choose a local STEP or STP file.')
    if out.exists() and any(out.iterdir()):parser.error('Choose a fresh destination so old release files cannot mix with new ones.')
    if (BASE/'dist') in out.parents or out==BASE/'dist':parser.error('Keep private results outside the website.')
    with tempfile.TemporaryDirectory(prefix='tab-master-') as td:
        root=a.cache.resolve() if a.cache else Path(td)
        def stage(label,script,*extra):
            print('STAGE '+label,flush=True)
            base=['node','audit/prepare.mjs',src,root] if script=='prepare' else [sys.executable,'-u','audit/'+script+'.py',root,*extra]
            subprocess.run(base,cwd=BASE,check=True)
        stage('Indexing products and analytic STEP solids','prepare')
        stage('Checking separate B-rep bodies','convert')
        stage('Importing the untouched assembly','convert',src,'--match')
        placements=json.loads((root/'placements.json').read_text())
        if not all(p['matched'] and p['orientation_checked'] for p in placements):raise ValueError('Independent assembly placement checks failed.')
        stage('Measuring sheet, sleeve and bend geometry','survey')
        stage('Projecting the complete outer silhouette','geometry')
        stage('Reading saved DXFs and re-thickening each placement','backtest',str(a.reduction))
        stage('Checking the vendor tables','report')
        stage('Unfolding bent sheets and refolding saved DXFs','unfold','--k',str(a.bend_k))
        stage('Preparing the chassis locator','scene')
        if a.standard:
            stage('Running the 12.24 regression suite','regression')
            subprocess.run(['node','audit/test-bends.mjs',str(root/'job.json')],cwd=BASE,check=True)
            stage('Testing bent-part rejection controls','test_unfold')
        stage('Preparing full-scale receiving and inspection sheets','guides',out)
        stage('Verifying export hashes and packaging files','packet',out)
        print('Complete',out/'Tab-Master-job.zip')
if __name__=='__main__':run()
