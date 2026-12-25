"""Create a printable order guide and reconciled quote comparison, if quotes were supplied."""
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from reportlab.lib.utils import simpleSplit
from guides import (label,rule,page,patch,pdf,batches,path,pid,ink,muted,blue,red,copper,sea,soft,W)
from report import read, BASE
from shapely import Polygon

def cents(value):
    return int((Decimal(str(value))*100).quantize(Decimal(1),rounding=ROUND_HALF_UP))

def money(c):
    return f'\u0024{c/100:,.2f}'

def main_price(q,name):
    raw=cents(q['sets'][name]['net'])
    if name.startswith('scs'):return raw
    return int((Decimal(raw)*(100-Decimal(str(q['percent'])))/100).quantize(Decimal(1),rounding=ROUND_HALF_UP))

def check_quotes(q,job):
    if q.get('format')!='tab-master-quotes/1' or q['source']!=job['sha256']:raise ValueError('Prices belong to another job.')
    def shared(b):return b['release']=='Both'
    def exclusive(b):return b['release']=='OSH Cut'
    def all_osh(b):return shared(b) or exclusive(b)
    def low(b):return not hot(q,b['key'])
    tests=dict(scsShared=shared,oshShared=shared,oshOnly=exclusive,oshAll=all_osh,
        oshReduced=lambda b:exclusive(b) and low(b),oshLowAll=lambda b:all_osh(b) and low(b))
    if 'scsReduced' in q['sets'] or any(shared(b) and not low(b) for b in job['orders']):tests['scsReduced']=lambda b:shared(b) and low(b)
    if set(q['sets'])!=set(tests) or not 0<=q['percent']<=100 or q['credit']<0:raise ValueError('Check the quote options.')
    for name,pred in tests.items():
        t=q['sets'][name]
        target={b['key']:b for b in job['orders'] if pred(b)}
        scs=name.startswith('scs')
        if t['vendor']!=('SendCutSend' if scs else 'OSH Cut') or not t['url'].startswith('https://app.sendcutsend.com/' if scs else 'https://app.oshcut.com/'):
            raise ValueError('Wrong supplier in quotes.')
        cost=qty=0
        for item in t['rows']:
            b=target.pop(item['key'],None)
            if not b or item['sha256']!=b['sha256'] or item['qty']!=b['qty'] or item['total']<0:
                raise ValueError('Price does not match a unique verified drawing.')
            qty+=b['qty'];cost+=cents(item['total'])
        if target or qty!=t['pieces'] or cost!=cents(t['standard']) or cost-cents(t['saving'])!=cents(t['net']):raise ValueError('Check quote totals for '+name)

def hot(q,key):return q and q['warnings'].get(key,{}).get('heat') in ('severe','extreme')
def route(b,q):
    if b['release']=='Hold':return 'Hold'
    if hot(q,b['key']):return 'Heat review'
    return 'SendCutSend' if b['release']=='Both' else b['release']
def link(c,x,y,label_text,url):
    label(c,x,y,label_text,10,blue,True)
    width=c.stringWidth(label_text,'Helvetica-Bold',10)
    rule(c,x,y-2,x+width,y-2,blue,.4)
    c.linkURL(url,(x,y-4,x+width,y+12),relative=0,thickness=0)
def text(c,x,y,value,w=726,size=10,tint=muted,lead=14):
    for s in simpleSplit(value,'Helvetica',size,w):
        label(c,x,y,s,size,tint);y-=lead
    return y

def head(c,y,cols):
    patch(c,28,y-7,W-56,22,ink)
    for x,t in cols:label(c,x,y,t,9,'#ffffff',True)
def row(c,y,cols,highlight=False,size=10):
    if highlight:patch(c,28,y-7,W-56,22,soft)
    for x,t,*colors in cols:label(c,x,y,t,size,colors[0] if colors else ink,bool(colors))
def trade(q):
    for title,rem,whole in [('High heat excluded','oshReduced','oshLowAll'),('All quoted parts','oshOnly','oshAll'),('Shared parts only',None,'oshShared')]:
        paid=main_price(q,'scsReduced' if title=='High heat excluded' and 'scsReduced' in q['sets'] else 'scsShared')
        used=min(paid,cents(q['credit']))
        osh=main_price(q,rem) if rem else 0
        solo=main_price(q,whole)
        total=paid+osh;cash=total-used
        yield dict(scenario=title,pieces=q['sets'][whole]['pieces'],sendcutsend=paid/100,osh_cut_after_discount=osh/100,credit_used=used/100,
            remaining_credit=(cents(q['credit'])-used)/100,split_cash=cash/100,split_total=total/100,all_osh_after_discount=solo/100,
            split_cash_saved=(solo-cash)/100,all_osh_value_saved=(total-solo)/100,discount_percent=q['percent'],as_of=q['asOf'])

def order_page(c,job,q,pages):
    rows=job['rows'];orders=job['orders']
    ready=[b for b in orders if route(b,q) not in ('Hold','Heat review')]
    quoted=[b for b in orders if b['release']!='Hold']
    units=lambda a:sum(b['qty'] for b in a)
    page(c,job,'4130 steel   /   Cut list','Order review',1,pages,'Private job. Use only the selected supplier list for quoting. Archive drawings include held geometry.')
    stats=[(len(rows),'TAB CANDIDATES'),(sum(r['type']=='Flat' for r in rows),'FLAT BODIES'),
           (units(quoted),'QUOTED PIECES' if q else 'ELIGIBLE PIECES'),(units(ready),'DEFAULT PIECES')]
    for i,(n,name) in enumerate(stats):
        x=29+184*i
        label(c,x,505,n,22,ink if i!=3 else sea,True)
        label(c,x,489,name,9,muted,True)
    title=f"{len(ready)} profiles for {units(ready)} parts"
    label(c,29,458,title,14,ink,True)
    label(c,762,458,'One set   /   inches   /   as cut',10,copper,True,True)
    head(c,430,[(36,'Stock'),(141,'Profiles'),(237,'SendCutSend'),(369,'OSH Cut'),(478,'Heat hold'),(601,'Included pieces')])
    groups=sorted(set(b['stock'] for b in quoted))
    for i,stock in enumerate(groups[:6]):
        group=[b for b in quoted if b['stock']==stock]
        counts=Counter()
        for b in group:counts[route(b,q)]+=b['qty']
        row(c,407-22*i,[(36,f"{stock:.3f} in"),(141,sum(not hot(q,b['key']) for b in group)),(237,counts['SendCutSend']),(369,counts['OSH Cut']),(478,counts['Heat review']),(601,counts['SendCutSend']+counts['OSH Cut'],sea)],i%2==0)
    if len(groups)>6:label(c,36,276,'Additional gauges are in Quote-ready.csv.',9,muted)
    if not groups:label(c,36,395,'No flat drawing passed both the geometry and stock checks.',10,red,True)
    y=min(305,407-22*min(len(groups),6)-14)
    label(c,29,y,'What stays out of the order',13,ink,True);y-=23
    counts=Counter(r['type'] for r in rows)
    geometry=sum(r['type']=='Flat' and not r.get('check',{}).get('passed') for r in rows)
    stock=sum(r.get('check',{}).get('passed',False) and r['dfm']['release']=='Hold' for r in rows)
    info=[
        ('Flat geometry',f'{geometry} held. Tabs and gussets use the full projected outline. Coped edges retain extra stock for fitting. See Inspection.pdf.'),
        ('Stock and scope',f'{stock} more flat bodies passed geometry and stayed on hold. Check the stock and scope reasons in Parts.csv.'),
        ('Other processes',f"{counts['Bent']} bent, {counts['Composite']} multi-section, {counts['Tube']} tube and {counts['Hardware']} hardware. Use the original CAD for these."),
        ('Supplier review',f"{units(quoted)-units(ready)} pieces held for severe or extreme heat. Review every vendor warning before purchase." if q else 'Live vendor feedback is unavailable. Verify heat, narrow tips, actual gauge and quoted dimensions.')]
    for name,detail in info:
        label(c,29,y,name,10,copper,True);y=text(c,153,y,detail,601,9.5)-7
    label(c,29,y-12,'Receiving and installation',13,ink,True)
    y=text(c,29,y-33,'Match the T number on the file or bag to Receiving.pdf. Print at actual size and verify both 1-inch rulers. Compare the outline, gauge and openings. Label each piece with its P number and follow the L reference to Locations.pdf.')-5
    text(c,29,y,'For loose parts, open the job ZIP in Order review and use Identify parts. Measure the long and short dimensions, then compare the outline. Identical blanks can share a T number. Turn over only the members marked on the template.')
    c.showPage()

def geometry_page(c,job,q,pages):
    page(c,job,'Where the blank differs from the STEP','Geometry verification',2,pages,'Tolerance here describes the comparison between computer models. It does not guarantee a finished cut dimension.')
    checks=[r for r in job['rows'] if r.get('order') and 'outlineError' in r.get('check',{})]
    pieces=sum(r['occurrences'] for r in checks)
    gs=[r for r in checks if r['role']=='Gusset / stringer']
    holes=[h for r in checks for h in r['check']['measurement']]
    readings=[h['measuredReduction'] for h in holes]
    label(c,29,516,'Import and independent readback',13,ink,True)
    npoints=sum(r.get('registration_points',0) for r in job['placements'])
    reg=f" Compared {npoints:,} boundary points." if npoints else ''
    text(c,29,496,f"{job['sourceCount']} solid definitions, {job['occurrences']} placements. Matched {sum(p['matched'] for p in job['placements'])} occurrences to a separate import of the original STEP.{reg} Reviewed {len(job['rows'])} candidates, including {sum(r['scope']=='additional' for r in job['rows'])} outside the main tab groups.")
    text(c,29,461,f"Read {len(job['orders'])} saved DXFs in inches and extruded them at CAD thickness for {pieces} placements. Each cut was compared against the solid, both broad faces and the full projected outline. Only the hole allowance and external feathering on tabs or gussets qualify.")
    passed=sum(r['check']['passed'] for r in checks)
    a=max((r['check']['outlineError'] for r in checks),default=0)
    lost=sum(r['check']['uncoveredIn3']>1e-10 for r in checks)
    label(c,29,417,f"{passed} geometry passes     /     {len(checks)-passed} holds     /     {sum(r['check']['passed'] for r in gs)} of {len(gs)} gussets passed",12,sea,True)
    if checks:text(c,29,397,f"Maximum outside deviation {a:.8f} in. Comparison tolerance {job['limit']:.6f} in. {lost} bodies have missing stock beyond tolerance.")
    else:text(c,29,397,'No flat drawing was available for an independent comparison. Refer to Parts.csv for the hold reasons.')
    profiles={b['key']:b for b in job['orders']}
    examples=[max(gs,key=lambda r:r['check']['rimIn3'],default=None),max((r for r in checks if r['check']['holeCount'] and r['check']['feathered']),key=lambda r:r['check']['rimIn3'],default=None)]
    for j,r in enumerate(examples):
        x=29+371*j
        patch(c,x,197,361,178,soft)
        if not r:
            label(c,x+13,287,'No matching example in this job',11,muted);continue
        b=profiles[r['order']];cut=b['cut'][0]
        label(c,x+13,353,pid(r['index'])+'   /   '+b['key']+'    '+r['role'],11,ink,True)
        ok=r['check']['passed'];label(c,x+344,353,'Geometry pass' if ok else 'Geometry hold',10,sea if ok else red,True,True)
        l,d,h,u=Polygon(cut[0]).bounds
        scale=min(320/(h-l),103/(u-d));cx=x+181-(h+l)*scale/2;cy=285-(u+d)*scale/2
        for rings in r['small']:path(c,rings,cx,cy,scale,'#688387','#cbd8da',.8)
        path(c,cut,cx,cy,scale,copper,None,1.9)
        for rings in r['shadow']:path(c,rings,cx,cy,scale,blue,None,.85,[3,2])
        label(c,x+13,213,f"Extra edge volume   {r['check']['rimIn3']:.6f} in³",9,ink)
    text(c,29,180,'Shading shows the smaller face. Copper traces the saved cut. Dashed blue follows the full STEP outline. See Inspection.pdf for all overlays.',size=9.5)
    y=152
    label(c,29,y,'Hole allowance and fit',13,ink,True);y-=21
    if readings:
        y=text(c,29,y,f"{len(holes)} closed openings, including {sum(h['kind']!='Circle' for h in holes)} shaped cutouts. Specified reduction {job['reduction']:.6f} in across the opening. Measured reductions range from {min(readings):.8f} to {max(readings):.8f} in. Inspect parts before reaming. Laser variation may consume the allowance.")-5
    y=text(c,29,y,'A nominal match allows up to 0.0005 in of gauge rounding. Verify mill variation, grade condition and actual stock before ordering. Review the source part and weld fit wherever a tab or gusset blank adds edge material.',size=9.5)
    rules=read(BASE/'dist','stock-4130')
    link(c,29,55,'SendCutSend 4130 limits',rules['scs']['source']);link(c,175,55,'OSH Cut sheet catalog',rules['osh']['source'])
    label(c,762,55,'Rule snapshot   '+job['rules'],9,muted,False,True)
    c.showPage()

BASKETS=dict(scsShared='SCS shared',scsReduced='SCS shared, reduced',oshShared='OSH shared',oshReduced='OSH exclusive, reduced',oshLowAll='OSH combined, reduced',oshOnly='OSH exclusive, all',oshAll='OSH combined, all')
def quote_page(c,job,q,pages):
    page(c,job,'Cash due and total value','Saved quotes',3,pages,'USD before shipping and tax. Each row compares the same number of pieces. The credit and discount are assumptions.')
    label(c,29,518,'Standard lead time   /   '+q['asOf'],12,ink,True)
    text(c,29,499,f"Assume {money(cents(q['credit']))} in SendCutSend gift cards and {q['percent']:g}% off the post-nesting OSH Cut subtotal. Cash excludes gift credit. Total value counts the credit at face value. Neither offer was redeemed. Check availability at checkout.")
    head(c,451,[(36,'Scenario'),(212,'Pcs'),(254,'SCS credit'),(345,'Split cash'),(438,'Split value'),(536,'All OSH Cut'),(633,'Credit left if split')])
    opts=list(trade(q))
    for i,d in enumerate(opts):
        row(c,427-i*23,[(36,d['scenario']),(212,d['pieces']),(254,money(cents(d['credit_used']))),(345,money(cents(d['split_cash'])),sea),(438,money(cents(d['split_total']))),(536,money(cents(d['all_osh_after_discount'])),ink),(633,money(cents(d['remaining_credit'])))],i%2==0)
    d=opts[0]
    summary=f"On {d['pieces']} pieces, "
    delta=cents(d['split_cash_saved']);value=cents(d['all_osh_value_saved'])
    summary+=('splitting saves ' if delta>=0 else 'one OSH Cut order saves ')+money(abs(delta))+' in cash. '
    summary+=('One OSH Cut order saves ' if value>=0 else 'Splitting saves ')+money(abs(value))+' when gift credit is valued at face value.'
    text(c,29,351,summary,tint=ink,size=10.6)
    label(c,29,312,'Open a saved alternative',13,ink,True)
    label(c,762,312,'Supplier subtotals before gift cards or promo codes',9,muted,False,True)
    head(c,286,[(36,'Quote link'),(248,'Profiles'),(333,'Pcs'),(409,'Standard'),(517,'Nesting saved'),(649,'Net')])
    for i,(name,title) in enumerate((k,v) for k,v in BASKETS.items() if k in q['sets']):
        y=261-20*i;t=q['sets'][name]
        row(c,y,[(248,len(t['rows'])),(333,t['pieces']),(409,money(cents(t['standard']))),(517,money(cents(t['saving']))),(649,money(cents(t['net'])),ink)],i%2==0)
        link(c,36,y,title,t['url'])
    text(c,29,124,'Split pricing uses SendCutSend for shared profiles and OSH Cut for the remaining profiles. For an OSH Cut-only order, use the combined cart. Its nesting discount was quoted on the complete basket. These carts are alternative quotes for overlapping parts.')
    if q.get('cartNote'):text(c,29,87,q['cartNote'],tint=red)
    text(c,29,55,'Check shipping and tax, confirm the OSH Cut discount applies after nesting and verify the quantity of every line before purchase.',size=9.5)
    c.showPage()
def warning_pages(c,job,q,pages,warns):
    for number,group in enumerate(batches(warns,16),4):
        page(c,job,'Supplier warnings by drawing','OSH Cut review',number,pages,'Supplier messages are specific to the quoted drawings. Verify the finished profile against the print before use.')
        text(c,29,515,'Severe and extreme warnings remove a drawing from the default cut ZIP. Moderate warnings remain visible in the cut list. Check narrow edges and potential heat distortion on the vendor preview before deciding whether to proceed.')
        head(c,465,[(36,'Drawing'),(113,'Qty'),(159,'Stock'),(230,'Heat'),(328,'Narrow tip'),(431,'Split route'),(558,'Part numbers')])
        for i,b in enumerate(group):
            info=q['warnings'][b['key']];y=441-22*i
            row(c,y,[(36,b['key'],ink),(113,b['qty']),(159,f"{b['stock']:.3f} in"),(230,info['heat'].title(),red if hot(q,b['key']) else copper),(328,'Yes' if info['narrow'] else 'No'),(431,route(b,q)),(558,'   '.join(pid(k) for k in b['members'][:5]))],i%2==0)
        text(c,29,84,'Search any T or P number in Order review. The source ID and placement are also in Parts.csv. For heat review, keep the original profile on hold until the supplier confirms the process or a revised design passes a new check.')
        c.showPage()

def reports(job,q,dest,csvfile):
    if q:check_quotes(q,job)
    warnings=[b for b in job['orders'] if q and b['key'] in q['warnings']]
    warnings.sort(key=lambda b:(['extreme','severe','moderate'].index(q['warnings'][b['key']]['heat']),b['key']))
    pages=2+(1+(len(warnings)+15)//16 if q else 0)
    c=pdf(dest,'Comparison','Order and inspection summary')
    order_page(c,job,q,pages)
    geometry_page(c,job,q,pages)
    if q:
        quote_page(c,job,q,pages);warning_pages(c,job,q,pages,warnings)
        csvfile(dest/'Costs.csv',trade(q))
        orders={b['key']:b for b in job['orders']}
        def lines():
            for key,title in BASKETS.items():
                if key not in q['sets']:continue
                quote=q['sets'][key]
                for a in quote['rows']:
                    b=orders[a['key']]
                    yield dict(alternative=title,as_of=q['asOf'],vendor=quote['vendor'],profile=b['key'],DXF=b['filename'],stock_in=b['stock'],pieces=b['qty'],line_USD_before_nesting=a['total'],
                        OSH_heat=q['warnings'].get(b['key'],{}).get('heat'),basket_standard=quote['standard'],basket_discount_nesting=quote['saving'],basket_net=quote['net'],url=quote['url'],sha256=b['sha256'])
        csvfile(dest/'Quote-lines.csv',lines())
    c.save()
    ready=[b for b in job['orders'] if route(b,q) not in ('Hold','Heat review')]
    msg=[
        'TAB MASTER   /   4130 steel   /   '+job['file'],
        'STEP SHA-256   '+job['sha256'],'',
        'Open Comparison.pdf first. For an interactive review, open Tab-Master-job.zip in the Order review tab at https://sida0.github.io/tab-master/index.html#order .',
        'This private archive includes held drawings for inspection. Never send the full job ZIP or its audit folder to a vendor.',
        f"Default cut list   {len(ready)} drawings, {sum(b['qty'] for b in ready)} pieces, one set. Review every supplier warning first.",
        'Use Quantities.csv inside the selected cut ZIP. A T number identifies one unique drawing. The Q number is the quantity, and the last number is the sheet gauge in thousandths of an inch.',
        'Print Receiving.pdf at actual size on US Letter paper. Check both rulers. Mark each physical part or bag with its P number, then use the L page in Locations.pdf for the assembly position.',
        f"Closed openings reduced by {job['reduction']:.6f} inches across the opening. Check fit and actual reaming allowance before processing.",
        'Check CAD thickness against stock and mill tolerance. Tabs and gussets retain the full projected outline. Extra material at a coped edge may need fitting to the frame tube. Pockets and steps stay on hold.',
        'Parts.csv contains the disposition of every candidate. Profiles.csv maps T numbers to P numbers. Assembly.csv retains other placements as reference. Geometry.csv and Holes.csv contain measured errors.',
        'Inspection.pdf compares the full silhouette with the actual cut and the smaller face. These are model checks. The cut supplier makes the final manufacturability determination.'
    ]
    if q:msg.extend(['','Split-order.zip contains one copy of each included drawing grouped by vendor. Leave Heat-review drawings out of the default order.',
        'Supplier folders are alternative quote sets and contain overlapping profiles. Never combine these folders. Quote-lines.csv contains overlapping quotes and repeats basket totals on each line. Use Costs.csv for the trade.',
        q.get('cartNote',''),'No order has been placed. The discount code and gift cards have not been applied.'])
    (dest/'Readme.txt').write_text('\n'.join(msg)+'\n',encoding='utf8')
