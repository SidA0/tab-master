# Tab Master

Browser-local STEP AP214 classifier for FSAE frame tabs. Import a multi-body STEP file, inspect and correct each body's classification and thickness, view each solid alone or in its original assembly position, then export body and grouped stock CSVs, a ZIP of independent STEP solids, or a ZIP of 2D flat-face DXFs sorted by form and stock thickness. The source file stays on your device.

The numbered assembly drawing keeps every body in its source CAD coordinates. Assign each body a unique part number, then download a paginated SVG drawing ZIP and its `part-index.csv`. Each sheet shows 12 numbered locations with the rest of the bodies as gray context. The drawing list, inventory, STEP and DXF filenames, and CSV indexes show both the editable part number (`P`) and immutable source body number (`S`). Click a drawing balloon to inspect that body in the interactive 3D assembly viewer. Both views open from +X, +Y, +Z with Z up and a right-handed camera; the SVG outlines are projected body envelopes, so verify the actual geometry and any left/right naming in CAD.

The Tutorial page includes one bent seat-pan tab from the example STEP and an interactive 3D preview. The workspace can load that example directly, so the import, review, and export flow can be tried without another file.

## Local run

Requires Node.js 20 or newer. Run `npm run dev` and open `http://127.0.0.1:4173/`. Import `27-BDY-CHA-Tabs.STEP` in the page. The 3D view can take several seconds to build after import.

## GitHub Pages

Create the `tab-master` repository and push this project to its `main` branch. In repository Settings → Pages, select **GitHub Actions** as the source. The included workflow deploys `dist/` to `https://sida0.github.io/tab-master/`. The site uses relative asset URLs, so the repository path works without changes.

## Detection limits

The classifier uses exact analytic STEP surfaces. It recognizes planar sheet walls, cylindrical sheet bends, and concentric cylindrical tube walls. It does not unfold sheet metal or measure quantities beyond body counts. Named weldnuts and geometry without a reliable wall pair are placed in Review. All dimensions and categories should be checked in source CAD before fabrication.

The ZIP has one analytic STEP solid per file, grouped under `Flat-Sheet`, `Bent-Sheet-Metal`, `Tube`, or `Needs-Review`, then by stock or wall thickness. Body coordinates match the source assembly. The 3D preview is a triangulated display of those solids; it does not change the STEP geometry. Third-party CAD, ZIP, and viewer libraries and their licenses are included in `dist/vendor/`.

The separate flat-face ZIP contains a 2D DXF of the larger face in the strongest opposing broad-face pair for each eligible sheet body. The contours are in inches and include holes and the coped edge; circles and spline edges are traced to approximately 0.0005 in. Flat sheet bodies with a matching broad-face pair are grouped by stock thickness. When no such pair is found, the largest planar face is exported under `Review-Required` for CAD inspection. Bent sheet and uncertain bodies also go there because one face is not an unfolded blank and uncertain geometry may not be a tab. Tube bodies are listed in `not-exported.csv` because their cross section is not a flat blank. `face-index.csv` records each generated DXF, face size, selection basis, and opposite STEP face. Inspect each preview and compare it with the source CAD before ordering cuts.

The **Reduce hole diameter by** field adds a reaming allowance to every closed internal DXF contour. Enter a diameter reduction in inches (for example, `0.005` makes a nominal 0.250 in round hole approximately 0.245 in). The 2D preview, individual DXF, and flat-face ZIP use the same setting. Each hole boundary is offset inward by half the entered diameter reduction; the outer cut profile and all STEP solids remain unchanged. The ZIP index and README record the setting. A collapsed or otherwise invalid offset stops export with an error instead of silently omitting a hole. Check the vendor's cut tolerance and minimum hole size before choosing the allowance, and verify final hole size after reaming.

The part type column uses the selected broad face as a clue: a sheet body with an internal cutout is labeled `Tab`; one without a cutout is labeled `Gusset / stringer`. Tube and uncertain bodies remain `Review`. This is a heuristic because tabs can lack holes, and a hole alone does not prove a part's function. Inspect the 3D body and 2D face, then use the Part type field to choose Tab, Gusset, Stringer, or Review. The chosen label appears in the body CSV and the STEP and DXF ZIP indexes; it does not alter the stock-thickness folder layout.
