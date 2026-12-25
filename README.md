# Tab Master

[Workspace](https://sida0.github.io/tab-master/) · [Order review](https://sida0.github.io/tab-master/index.html#order) · [Tutorial](https://sida0.github.io/tab-master/tutorial.html)

Tab Master separates solid bodies in AP214 STEP files, locates them on an FSAE chassis, and prepares flat-cut orders. It uses inches internally. The browser, local CAD checker, and private job ZIP run on your computer. No part geometry or prices are sent to a vendor by this application.

## Quick start

1. In **Workspace**, open a STEP or STP file up to 200 MiB. Inspect the form, thickness and application of each body. Assign a material to all tabs or change one part. The stock breakdown and exported lists follow your selections.
2. Open **Order review**. A browser import shows a preliminary stock and feature screen. For an existing verified job, choose **Open checked job** and select its original job ZIP. The site checks the source mapping, CAD decisions, units recorded in the audit, drawing hashes and quantities before enabling supplier exports.
3. For a new verified package, use the local version below. Enter the reduction **across** each closed opening. A value of `0.005` moves each side inward 0.0025 in. Use zero to preserve nominal openings. The STEP solids stay unchanged.
4. Inspect **Solid checks, stock differences and review queues**. Use the overlay to compare the smaller face, cut and projected outline. Check the selected body alone or on the chassis. The default camera looks from +X, +Y, +Z with +Z up. Both the 3D view and the location sheets use a right-handed basis.
5. Choose the supplier selection, then **Download cut ZIP**. Upload only its DXFs, once per drawing, with the quantity shown in `Quantities.csv`. A split package sends shared profiles to SendCutSend. Vendor-specific alternatives can contain overlapping parts. Check units, approved condition, actual stock, openings, kerf, tolerances and vendor warnings before purchase.

## Independent CAD check

Use Node.js 22 or later and 64-bit Python 3.12. On Windows, extract [the project](https://github.com/SidA0/tab-master/archive/refs/heads/main.zip) and run `Start-Tab-Master.cmd`. This creates an isolated environment, installs the pinned dependencies and starts the same site with local verification. Open [the local page](http://127.0.0.1:4173/index.html#order), choose the original STEP and select **Run solid check**. Leave the window open. A large assembly can take several minutes.

To set up another platform or a custom Python installation, use these commands from the repository root.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r audit/requirements.txt
node server.js --audit
```

On Windows, use `.venv\Scripts\python.exe` in place of `.venv/bin/python`. A prepared interpreter can also be selected with the `TABMASTER_PYTHON` environment variable. To use the static workspace only, run `node server.js`. The optional checker binds to 127.0.0.1 and requires a same-origin request. A completed job is downloaded once. Keep the ZIP private. Do not place jobs in `dist` or commit cache folders.

If the local port is already occupied, the launcher tries the next available port instead of stopping or closing the existing server. Open the address printed in its terminal; it may be 4174 or higher rather than 4173. Set `TABMASTER_PORT` to choose a different starting port.

## What the checks cover

- **Inventory and placement.** A STEP entity index follows nested product placements, repeated instances, products with duplicate names and solids with voids. The checker correlates each occurrence to a separate OCCT import by volume, center and face count, then compares vertices and samples along edges in assembly coordinates. Mixed chassis assemblies containing CHA-TAB products use those groups as the main scope. Extra tab-named products appear for review. Other product occurrences remain in `Assembly.csv`. Frame tubes are context. Open surface models have no solid thickness.
- **Form and material.** Opposed sheet planes, bend pairs, coaxial tube walls and hardware are distinguished. A closed cutout suggests a tab and an unpierced sheet suggests a gusset or stringer. Check that inference against the model. Non-flat parts stay on hold. The bend review includes radius, angle, span, adjacent flanges and available tooling. A single flange cannot serve as a developed blank.
- **Flat blanks.** Project the complete solid through the sheet thickness, including regions extending beyond either broad face. Generate closed inch contours, retain recognized circles, offset internal contours, then audit and parse the saved DXF. A second, finer triangulation checks the full footprint, both faces, openings and 3D material differences after extrusion at CAD thickness. The 0.000040 in reconstruction limit is a numerical bound. It is independent of vendor laser tolerance. Both pierced tabs and gussets retain the full projected outline, with extra stock at coped edges for fitting. Collapsed cutouts, recesses, steps and any loss of coverage beyond the bound stay out of the supplier package.
- **Supplier screen.** The [SendCutSend 4130 table](https://sendcutsend.com/materials/4130-chromoly/#details) and [OSH Cut sheet catalog](https://app.oshcut.com/catalog/sheet) are transcribed in [the dated rules](dist/stock-4130.json). The same limits run in the browser and audit. Checks cover nominal stock, bounding dimensions, openings, bridges, walls, narrow waists, slots, tips, notches, short segments and forming constraints. Nominal rounding is limited to 0.0005 in. Review any difference from CAD. Other materials stay on hold until rules are available.
- **Heat.** Local indicators flag thin sections and slender tips. A half-thickness web test checks how much of a tip projects beyond a rounded core. The thin-section test asks whether a circle as wide as the thickness fits anywhere inside the part. These are estimates. Actual supplier feedback is shown separately when supplied in a private job. Severe and extreme OSH Cut warnings are excluded by default. You can hold any drawing manually.
- **Quote comparison.** Enter post-nesting subtotals, gift balance, discount, and uncovered fees. Use matching quantities and material specifications. The calculator shows cash due and economic cost with credit valued at face value. A saved job may carry separate, reconciled alternatives. A new geometry check cannot obtain current vendor feedback or prices. The tool does not sign in, redeem a coupon, submit an order or accept supplier warnings.

## Identify loose parts

**Identify parts** ranks distinct drawings by measured long and short dimensions. Filter by gauge and number of openings. Confirm with the full-size receiving PDF printed on US Letter at actual size. Verify both 1-inch rulers. Label the bag and each individual piece.

- **T** identifies a unique cut drawing. **Q** is the ordered quantity. The final filename number is stock thickness in thousandths of an inch.
- **P** in an audited job identifies the original source body. Interchangeable blanks can share one T number. A flip note indicates that the blank must be turned over for that position.
- **L** is the corresponding location page. The location plot uses a ring and crosshair on the part. Check the assembly coordinates for left and right.
- Tick off individual pieces, add a bin or inspection note, and save the job ZIP to carry this state forward. Reopen that copy. **Decisions CSV** reflects the current session. The original measurement reports and prices stay fixed to the verified job.

Workspace STEP files use the editable P number and immutable S source number. Match S to the checked job's P if the workspace numbers have changed. The STEP ZIP also contains the original product-local solids and a placement sidecar. Workspace DXFs are for preview. The full job's internal `audit/` directory includes held drawings for inspection. Never submit that directory to a vendor.

## Regression tests

The standard test is the private 12.24 tab-order STEP with a 0.005 in opening reduction. Keep it outside the repository. Use an empty destination and a separate cache per run. These commands exercise the native checker, website CAD modules, right-handed location drawings, vendor stock and order gates.

```sh
.venv/bin/python audit/run.py path/to/standard.STEP private-orders/checked --standard --cache .audit/baseline
node --max-old-space-size=4608 audit/browser-test.mjs path/to/standard.STEP .audit/baseline
node audit/test-order.mjs private-orders/checked/Tab-Master-job.zip
node audit/test-bends.mjs .audit/baseline/job.json
node audit/test-unfold-job.mjs private-orders/checked/Tab-Master-job.zip
```

For an arbitrary STEP omit `--standard`. Use `--reduction 0.005` to set the diameter reduction. The optional cache contains private geometry. The standard test deliberately tries a smaller gusset section, an unmodified slot, a shifted cut, and altered job entries. A passing test confirms that unacceptable parts were held. It does not release every source body.

For legacy multi-body tests install the development dependency with `npm ci`, then run `node test.mjs path/to/tabs.STEP path/to/dyn.STEP`. GitHub Pages publishes only the `dist` directory.

## Bent-tab DFM

The Bent-tab DFM view lists stock, radius, angle, bend span, flange reach, local wall consistency, full-width die support and opening clearance. The native audit projects each planar flange for proposed reduced-opening, wall, bridge, neck and channel checks. The support test is a conservative full-contact screen, not a press-brake simulation.

The local checker now develops connected plane/cylinder sheets using an explicit neutral-axis K-factor (default 0.45). It merges coplanar flange fragments, checks source-volume coverage and flat self-overlap, retains the full through-thickness outline, and reduces every closed opening by half the entered amount on each side. It reopens the saved inch DXF and refolds it into the source coordinates. Through-thickness consistency, outline and hole offsets, nominal source coverage, and added reaming stock are checked. Unsupported solids and failed checks remain held. The numerical bounds are recorded separately from fabrication tolerances.

Use **Cut overlay**, **Refold**, **Body**, and **Chassis** to compare results. The refold viewer uses the original right-handed assembly transform and +Z-up camera. Changing the opening reduction or K-factor requires another native check. The online site can inspect an existing checked job; geometric unfolding runs locally.

**Bend-revisions.pdf/CSV** lists proposed stock, radius, minimum flange extension/carrier and hole-to-die-zone changes for every part and supplier. Stock substitutions are explicit design changes, never silently applied. SCS minimum whole-part size is distinct from maximum bend span. OSH minimum flange support is measured from the developed bend centerline; SCS's formed-flange value uses the outside formed dimension. Coplanar source-face fragments are combined before flange checks.

**Unfold-review.zip** contains passing geometric DXFs, refold STL meshes (inches, product-local), the checks and source-linked manifest. DXFs contain only cut contours; the manifest records bend lines and angles. These are review artifacts, not complete supplier forming instructions. Supplier revision proposals have not been applied to them. **Bent-review.zip** still contains original formed STEP files with nominal holes. Both are separate from laser-ready packages.

Reliefs, press access and sequence, backgauge contact, springback, grain/condition and cracking require supplier review. A geometric round trip does not establish tooling acceptance or structural adequacy. In particular, a 0.005-inch pilot-hole reduction does not prevent forming distortion inside a die zone. Preserve bolt centers and mounting planes when reviewing proposed changes; regenerate the blank and repeat verification after changing stock or bend radius.

CLI: add `--bend-k 0.45` to `audit/run.py`. `audit/test_unfold.py CACHE` checks a real standard bent part and deliberately rejects unchanged holes, a smaller outline, a translated cut, a missing opening, a reflected basis, an incorrect bend angle and a collapsed pilot opening.

The 12.24 regression requires 200 successful flat backtests, including 88 coped pierced tabs and 89 gussets. It checks 119 reduced openings and rejects smaller gusset and pierced-tab sections. Current stock rules allow 75 pieces at both suppliers and another 95 at OSH Cut, before vendor warning holds.
