"""Supplier revision worksheets. These are proposals, never automatic CAD edits."""
import math

def plans(row,rules):
    answer={};t=row['thickness']
    for code in ['scs','osh']:
        table=rules[code]
        available=[dict(zip(table['columns'],r)) for r in table['rows']]
        available=[r for r in available if code=='scs' or r['bendRadiusSupport90']]
        # Prefer a gauge at least as thick as CAD. Thinning is not an implicit fix.
        stock=min((r for r in available if r['stock']>=t-.0005001),key=lambda r:r['stock'],default=None)
        actions=[];details=[]
        unfold=row.get('unfold')
        if unfold and unfold['status']!='Pass':
            actions.append('Geometry hold: '+unfold.get('error','Unverified development')+'. Rebuild or independently validate this sheet-metal solid before submitting a developed blank; preserve the largest section and fixed mounting holes.')
        if stock is None:
            answer[code]=dict(status='Custom process required',actions=['No supported non-thinner forming stock. Ask for custom tooling or form locally.']);continue
        s=stock['stock'];k=stock['k'] if code=='scs' else table['k']
        thickness_change=abs(s-t)>.0005001
        if thickness_change:
            actions.append(f'Revise stock from {t:.6f} to {s:.3f} in ({(s/t-1)*100:+.2f}%). Recheck fit, welds and structural requirements; this is not a stock-tolerance substitution.')
            actions.append('If the CAD thickness must be retained, use a supplier with matching stock and tooling, or obtain a laser-cut blank and form it locally with a validated setup.')
        else:actions.append(f'Use nominal {s:.3f} in 4130; confirm gauge rounding and actual sheet thickness.')
        for i,b in enumerate(row.get('bends',[]),1):
            angle=b['angle'];rad=b['radius'];tools=[(stock['radius'],stock['formedFlange90'])] if code=='scs' else stock['bendRadiusSupport90']
            radius,formed=min(tools,key=lambda x:abs(x[0]-rad))
            theta=math.radians(angle);setback=((radius+s)-(rad+t))*math.tan(theta/2)
            ba=theta*(radius+k*s)
            if abs(radius-rad)>.0005:
                actions.append(f'B{i}: change inside radius {rad:.6f} → {radius:.3f} in. With outside face planes fixed, the tangent shifts {setback:+.5f} in on each flange; preserve bolt centers and recheck the adjoining geometry.')
            elif thickness_change:actions.append(f'B{i}: rebuild the bend for the new thickness, preserving outside mounting planes and bolt centers.')
            if code=='scs' and angle>stock['maxAngle']:actions.append(f'B{i}: {angle:g}° exceeds the {stock["maxAngle"]:g}° tooling limit; redesign the angle or use a different forming process.')
            for j,f in enumerate(b.get('flanges',[]),1):
                # Flat flange dimensions are measured from the bend centerline.
                required=stock['flatFlange90'] if code=='scs' and angle<=90.00001 else formed if abs(angle-90)<.01 else None
                reach=f['reach']-setback+ba/2
                extension=max(0,required-reach) if required is not None else None
                gap=f.get('holeToBend')
                hole_to_line=gap-setback+ba/2 if gap is not None else None
                die=table.get('forming',{}).get(f'{s:.3f}',{}).get('die')
                move=max(0,die/2-hole_to_line) if die and hole_to_line is not None else None
                support=f.get('support',{}).get(code) if code=='scs' else None
                same=abs(radius-rad)<=.0005 and not thickness_change and abs(angle-90)<.01
                contact=support['fraction'] if same and support else None
                detail=dict(bend=i,flange=j,sourceRadius=rad,targetRadius=radius,angle=angle,sourceSpan=b['span'],
                    tangentShift=setback,bendAllowance=ba,currentReachFromNewLine=reach,minimumFlatFlange=required,
                    minimumExtension=extension,openingToNewBendLine=hole_to_line,dieHalfWidth=die/2 if die else None,
                    minimumBendLineShiftFromOpening=move,sourceContactFraction=contact)
                details.append(detail)
                if extension and extension>1e-5:actions.append(f'B{i}/F{j}: extend the flange or add removable support by at least {extension:.5f} in in the reach direction. Keep the original hole positions and remove the carrier only after forming.')
                if contact is not None and contact<(.9999 if s>=.187 else .60):actions.append(f'B{i}/F{j}: measured support is {contact*100:.1f}%. Add a carrier/straight reference edge and obtain supplier approval of contact; a relief cut alone can reduce support further.')
                if move and move>1e-5:actions.append(f'B{i}/F{j}: the opening enters the proposed SCS die zone by {move:.5f} in. Move the bend away from the fixed bolt opening by at least this amount and recheck fit, or obtain a different forming setup. The pilot allowance does not protect against bend distortion.')
                if required is None:actions.append(f'B{i}/F{j}: supplier must verify support for the {angle:g}° bend; the published 90° flange table is insufficient.')
        if code=='osh':actions.append('Confirm die-zone clearance and tooling contact in OSH Cut’s simulation; the public catalog does not establish a distortion-free pilot-hole allowance.')
        if row.get('unfold',{}).get('status')=='Pass':
            u=row['unfold'];g=u['metrics']
            if code=='scs' and (g['width']<table['bendMin'][0] or g['length']<table['bendMin'][1]):
                actions.append(f"Current developed envelope {g['width']:.4f} x {g['length']:.4f} in is below the {table['bendMin'][0]} x {table['bendMin'][1]} in whole-part forming minimum. Recheck after the radius change; a removable carrier or a different forming process may be necessary.")
        actions.append(f"Keep every closed opening {row['bendReduction']:.3f} in smaller across in the developed cut. Regenerate and repeat the refold check after any radius, stock, carrier or bend-line change.")
        actions.append('Verify bend reliefs, sequence, backgauge access, carrier removal, springback and cracking with the supplier. Geometry checks do not establish structural adequacy.')
        if row['scope']!='primary':actions.insert(0,'This body is outside the main tab groups. Confirm that it belongs in the order.')
        answer[code]=dict(status='Design revision / supplier review',stock=s,k=k,thicknessChange=thickness_change,actions=actions,bends=details)
    return answer
