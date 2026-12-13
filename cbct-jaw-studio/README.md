# CBCT Jaw Studio

The browser and Flutter versions include local automatic alignment and geometric separation. Extract the browser package and open `cbct-jaw-studio/index.html` for the synthetic demo. Keep the files together. The optional neural model runs in the Windows desktop package.

## Windows offline AI

1. **On the prepared computer**, double-click `Start Offline AI.cmd` in the folder above this README. Keep the console open. If the browser does not open, paste the displayed 127.0.0.1 address into a browser on this computer.
2. **On a fresh Windows x64 PC**, extract the full AI package to a short, writable path on a local drive. Run `Setup Offline AI.cmd` once with internet access to fetch portable Python and the PyTorch runtime. Allow several GB for the download and installed files. Use the start command for offline sessions. The GPU path was tested on an RTX 4070. CPU mode can take much longer.
3. Import a complete CBCT volume. Review orientation, bite and curve. In **Oral scans**, load each matching arch separately. Check the proposed 3D overlay from several angles, then click **Use proposed fit**. Skip the oral files to work from CBCT alone.
4. Choose **Tooth studio → Run offline AI** for both arches. Full mode uses mirrored views and may take several minutes on a GPU. You can instead choose **ToothSeg · quick** from the menu for a single pass of both networks. **Original AI** runs only the earlier classifier. **Geometric** uses no neural model. Switching methods keeps each method’s edits in memory for the current surface. Changing the source or registration can clear edits. Changing the curve or bite requires new inference. A new study clears the session.
5. Choose **Stop AI** to interrupt processing after the current calculation. Earlier completed results remain available until you close or reload the tab. To stop the local service, press Ctrl+C in the console. The viewer sends cropped intensity data and the bite level to its own temporary loopback address on this computer. It does not send DICOM headers, oral scans or images to a remote service. Processing is in memory. The viewer does not control operating system storage, browser extensions or sync tools. Keep any sensitive files and exports in approved storage outside synced folders.

### How automatic alignment works

No landmarks are needed for a successful match. For each arch the viewer tests four orientations from principal axes and refines the rigid fit with trimmed iterative closest point matching. It compares sampled CBCT points near the bite with the oral surface samples in millimetres. It never rescales or reflects the scan. Coverage is the fraction of sampled CBCT points within 1.5 mm of an oral sample. Trimmed RMS uses the closest 90%. Both are fit diagnostics. A symmetric or unrelated arch can give a plausible score. Check identity, arch, side and orientation independently. Weak matches block acceptance. Review the surface threshold, arch and bite, then retry **Auto align** or use the manual tools.

### How AI estimates are used

The Windows engine uses both [ToothSeg checkpoints](https://zenodo.org/records/14893540) with an in-memory adaptation of the [published correction pipeline](https://github.com/MIC-DKFZ/ToothSeg). Review `tooth-ai/NOTICE.md` for model attribution and changes. Neither model downloads data during use.

- The first stage predicts tooth interiors and borders on a nominal 0.2 mm grid. Connected cores expand inside the foreground. The software removes small components and resamples individual masks to the nominal 0.3 mm classification grid.
- The second stage evaluates the 33 class probabilities inside each mask. Strong evidence for two classes can split a merged region. Strong background evidence can discard a region. Full mode checks discarded regions again with different tile spacing and no mirroring. Only an existing mask with supporting evidence can return. A region missed by both models needs manual review.
- The assignment stage uses the relative positions of teeth and class scores to propose a sequence along each jaw. A clear disagreement with the bite can change the estimated jaw. Repeated numbers can trigger an ordered alternative that allows gaps. The viewer flags these changes. Numbering can fail for partial arches, atypical dentition, oblique or cropped scans, incorrect orientation, missing teeth or metal artifacts. It uses 32 permanent tooth classes.
- The viewer retains an independent mask ID for each instance. Two instances can share a predicted tooth number without sharing a movement. The button numbers are local region IDs. Select each region to review **FDI estimate** and compare its original and proposed assignments. You can change the number or choose **Unknown**. **Restore AI** restores the proposal. Number edits affect the annotation only. Use the painting tools to correct the mask.
- **Check numbering gaps** lists unassigned numbers. These could reflect a missing tooth, anatomy beyond the scan or a detection error. Check actual image coverage and the opposite arch. For unresolved merged or missing regions, compare methods and use geometric split and merge controls if necessary. No missing root is generated from a tooth chart.
- The crop is limited to 80 million input voxels, 163 million border voxels and 48 million classification voxels. The viewer rejects excessive foreground or component counts. Device memory affects the inference window and may change results. Regions outside the crown review band, on the wrong side of the bite or spanning more than 50 mm are excluded. The displayed counts describe algorithm output.

Oral triangle centers near a predicted label can inherit that region within a 1.5 mm search radius. The optional oral check can reassign crown faces. CBCT-only mode extracts crown surfaces from labels. Root review samples the predicted regions up to 32 mm from the bite. Numbers follow the arch and do not establish clinical tooth identity. **?** indicates no crown match. **!** flags possible label, boundary or root problems. Check unflagged regions too. Compare masks with the scan, correct them or return to geometric separation. Only geometric mode uses boundary sliders and density re-estimation.

### Checking both scans together

Use **Oral scans** to load a matching full-arch STL and inspect the registration before accepting it. In **Tooth studio**, select **Oral surface** and run **ToothSeg · full** or **ToothSeg · quick**. **Check with aligned oral STL** is on by default. Turn it off to compare the CBCT-only assignment on the same mesh. Each check mode keeps separate edits in memory. Switching scans, changing alignment, editing the arch or bite or changing the surface may discard edits. The overlay and correction run locally.

The check compares near-bite oral triangle coverage, CBCT crown density, arch position and mask agreement. Detached crowns use mesh connectivity. For connected STL surfaces the viewer groups oral triangles using CBCT density boundaries. Weak registration or insufficient bilateral overlap disables the correction. Check the threshold, bite, curve, patient, arch and orientation before trusting any match.

- A supported oral crown between matches can become a flagged candidate if the neural model missed it. **Check roots** follows connected dense CBCT voxels for these crowns and matched crowns with no root mask. Existing AI-assigned root voxels are protected. Inspect every slice. If evidence runs out, the crown may remain unlinked. The oral surface alone supplies no root shape.
- A weak number can change when adjacent matched crowns support a sequence from a central incisor. The estimate can stay unknown. The check stops at a gap or a strong conflicting label. Choose the region to inspect the previous estimate and correct the proposed FDI number.
- A wide space with a captured deeper oral surface and little near-bite CBCT signal can appear as a possible gap. Compare it with **Check numbering gaps**. A gap cannot establish anatomical absence. Bridges, artifacts, gingiva, inaccurate alignment, partial coverage and crowded or unusual dentition can defeat these checks. No tooth is inserted just to fill a gap.

These are experimental review aids. In one generated example with both aligned STLs, the oral check changed three weak upper FDI proposals to their expected numbers. In a separate omission test the viewer recovered a deliberately hidden lower region. Those checks do not measure performance on patient studies.

### Synthetic verification

Run `tooth-ai/runtime/python.exe -B tooth-ai/test_correction.py` from the Windows package root for the six small regression checks. Run `tooth-ai/runtime/python.exe -B tooth-ai/phantom_test.py` with Node on PATH for a longer end-to-end comparison of all three network modes on the generated 28-tooth study.

One comparison on the RTX 4070 used memory-dependent windows under load. The synthetic reference is derived from the same equations used to create the demo. The test matches predicted regions to reference teeth one-to-one by whole-tooth overlap. The deeper region includes voxels more than 6 mm from the synthetic bite plane and is a proxy for roots. Each mean includes all 28 reference teeth. Unmatched reference teeth score zero. Extra predictions have no separate penalty. Dice runs from 0 for no overlap to 1 for identical masks. The number check compares the proposed IDs to the expected seven positions per quadrant for the phantom.

| Mode | Whole-tooth Dice | Deeper-region Dice | Expected numbers matched |
| --- | ---: | ---: | ---: |
| Original AI | 0.473 | 0.445 | 7 of 28 |
| Quick | 0.831 | 0.794 | 21 of 28 |
| Full | 0.859 | 0.802 | 26 of 28 |

The full run recovered five provisional masks on its second check and rejected two regions. It linked 14 upper and 12 lower crowns and roots when replayed with the example STLs. Two lower teeth were missed. All 26 labels required review. A separate full browser run proposed 28 regions, showing why a count alone cannot verify the result.

The browser and numerical checks can return different counts when available GPU memory changes. Unused GPU buffers are now released before sizing each network's windows. The comparison measures raw network and correction output before any oral mesh transfer or manual edits. No clinical validation, scanner-specific accuracy or patient outcomes were measured. Use only for research and teaching.

## Tooth studio

Open **Tooth studio → Check roots → Simulate movement** to try the synthetic study. Select a region, change the Y rotation and drag **Preview**. The selected crown and its estimated root move together in teal. Use **Both jaws** to see the two arches or **Selected tooth only** to inspect a single region. The left view remains fixed.

To try registration with matching files, choose **Load demo**, load `examples/lower.stl` and `examples/upper.stl` under their respective arches in **Oral scans**, and review **Use proposed fit** for each. You can also use **Use existing DICOM coordinates** to skip alignment. These files share the demo coordinates. The separate `examples/lower-before.stl` intentionally differs from the CBCT. Use that file for the scan pair demonstration. It is unsuitable for checking root alignment.

### Using an existing patient study

1. Load the complete CBCT first. Review the oriented slices, surface threshold, panoramic curve, bite level and automatic jaw masks. Use **Auto separate** if manual box mode is active. Confirm that each jaw contains the intended crown surfaces.
2. In **Oral scans**, load a matching upper or lower STL in millimetres and verify the scale. Inspect the automatic proposal and choose **Use proposed fit** if appropriate. For a manual fit, align three separated matching landmarks with the CBCT. Confirm the patient, arch, date and registration visually on both sides and at the front. A small landmark error alone cannot establish alignment. The viewer uses STL meshes up to 150,000 faces directly. Larger binary STLs under the file size limit are reduced locally when possible. Look for the reduced resolution label. Reduction can lose fine detail. OBJ, PLY and oversized STLs without a usable mesh remain point overlays only. Tooth studio can use the CBCT surface alone when a full oral mesh is unavailable.
3. Open **Tooth studio → Separate crowns**. Select the arch and check the surface source. For AI, follow the Windows instructions above. In geometric mode the tool samples thresholded CBCT cross sections along the editable curve and favors boundaries where the dense band narrows. A width estimate helps suppress extra cuts. The resulting intervals label triangles on the CBCT surface or the registered STL. Small detached pieces can be grouped by their centers. Colors and numbers identify estimated regions, without assigning clinical tooth numbers. A question mark indicates an empty region.
4. Review each region. Adjust depth, move the start or end, split a merged region or merge adjacent regions. Use **Paint selected** or **Paint fixed** on visible triangles and **Undo paint** to correct the last stroke. Switch back to **Rotate** to see hidden faces. Boundary edits clear paint and movements for this arch. Painting resets its movements. **Re-detect** estimates new boundaries. Changing the surface source, registration or jaw geometry can discard the estimates. Work is held in memory only.
5. Choose **Check roots** for the active arch. The left view shows the estimated tooth surfaces. The right view shows the CBCT with the estimated masks overlaid. Select a region, scroll over the slice or move **Depth from bite**, and inspect the full extent of each label. Toggle **Labels** to see the underlying grayscale image. Use **Paint selected** to assign voxels, **Erase** to remove them, or **Remove selected root mask** to unlink an estimate. **Undo** restores up to 20 edits. Painting affects the displayed slice of the resampled mask only. Adjust the density cutoff under **Re-estimate this arch** if necessary. Re-estimating discards its root corrections. Changing crown segmentation also clears them.
6. Open **Simulate movement**. The left view keeps the original position. Choose a region and enter shifts or rotations, or use **Illustrate alignment** to replace the current arch movements with a geometric example. This smooths neighboring centers and rotates some elongated surfaces toward the local arch direction. Review all values, drag the preview slider or select **Play movement**. **Both jaws** includes the other arch and its edits. **CBCT roots** toggles the root display. Movements use the oriented scan axes in millimetres and rotations around the crown region's vertex centroid in X, Y, Z order. The main viewer's rigid jaw movements remain separate.

### How the estimated roots are linked

In geometric mode the tool samples the oriented CBCT close to the estimated crown necks, then follows connected dense voxels away from the bite within each crown's nearest-center territory. The automatic cutoff is a heuristic based on the surface threshold and nearby density values. The search ends at 32 mm from the bite or the image boundary, whichever comes first. The viewer can group several branches under one crown. It hides fixed tissue in the linked view and smooths only the displayed root surface. The masks and source voxel values remain unchanged by that smoothing.

Each crown and all of its assigned root voxels share a region ID, rotation center and rigid transformation. The meshes remain separate. The comparison reports movement of the crown center and a sample on the deepest labeled slice. This sample is not an anatomical apex. A rotation about the crown center can produce a zero center displacement and a larger displacement at the root. Regions marked **!** need particular attention. They may have a missing estimate, a mask reaching a sampling boundary, disconnected voxels, no first-slice contact, or a lateral offset over 2 mm between crown and first-slice mask centers. This software warning threshold is unvalidated. The absence of warnings cannot establish correct anatomy.

**Research and education only.** The method can include bone or gingiva, truncate curved roots, merge adjacent roots or miss branches, especially with crowding, gaps, low contrast, metal or cropped anatomy. The linked movement is a geometric illustration and permits collisions. It cannot predict tissue response, occlusion, facial appearance or actual treatment results. For observed changes, compare recorded scans under **Patient view → Before & after scans**. [Published research on integrating CBCT roots and intraoral crowns](https://pmc.ncbi.nlm.nih.gov/articles/PMC9081076/) describes a separately evaluated approach. This prototype has no patient validation.

### Guard draft and desktop STL export

Open **Tooth studio → Guard draft** and choose **Upper** or **Lower** for the arch that receives the draft. Choose one of three inputs.

- **Synthetic bite pair** runs an example immediately. It uses the teaching geometry in `examples/upper.stl` and `examples/lower.stl`. It resets the sliders to illustrative values, including 1.2 mm simulated parallel separation, 0 mm target gap and 1.2 mm minimum wall. These are software test values only. The sample results in `examples/synthetic-upper-paired-guard-DRAFT-NOT-FOR-WEAR.stl` and `examples/synthetic-lower-paired-guard-DRAFT-NOT-FOR-WEAR.stl` are separate alternatives.
- **Open bite pair · two STLs** loads two full arches directly, independent of the CBCT, AI or simulated movements. Both STLs must already share a coordinate system from the same recorded bite in millimetres with +Z toward the upper jaw. The viewer retains their relative transform. It does not recover a bite from two unregistered scans. Each file is limited to 100 MB and 150,000 triangles. Inspect both together with **Opposing arch** and **Front**. Confirm the patient and recorded position independently. Rough checks on scale, overlap and orientation cannot establish either. Loading a different scan resets confirmation. Clearing the pair, changing guard input or closing the studio releases the imported pair. Use approved local storage outside synced folders.
- **Aligned STL · single arch** uses the original aligned oral mesh from the viewer, independent of tooth segmentation. If needed choose **Go to oral scans**, load and align the STL, then reopen Guard draft. This mode has no opposing or minimum wall check. The controls set a trim plane relative to the estimated bite and two approximate offsets in millimetres.

#### Paired simulation and review

Trial separation starts at zero for imported pairs. It separates the arches along Z in the simulation. It leaves the inputs and exported coordinate frame unchanged. Set the simulation values and select **Auto-adjust & check**. Releasing a slider also runs the calculation. The app projects the source surface onto a 0.25 mm grid, blocks undercuts along one axis, builds inner and outer envelopes and joins the rim. Adjustment preserves the cavity and changes outer heights by at most +0.5 or −0.65 mm. It clips opposing triangles against projected guard triangles to estimate the minimum axial gap and adjusts local heights against gap and sampled wall constraints.

#### Balance sides and check movements

This option starts enabled for paired inputs. For imported scans verify that +X points to the patient's left, −Y points forward and +Z points toward the upper arch. The algorithm approximates the midline by the midpoint of the shell's X bounds. An off-centre, rotated or incomplete arch can mislead the comparison. Check the shared bite, axes and centring before confirming.

1. Set **Forward travel**, **Travel per side** and **Extra opening at end**. Each direction begins at the trial bite. The lower jaw translates in a straight line with opening increasing linearly. Each direction has at least two samples beyond the bite, at most 1 mm apart horizontally. The default demonstration uses the trial bite and six movements at 1 and 2 mm forward, left and right, with zero extra opening. These choices are test settings only.
2. The solver shapes one outer surface against all sampled positions. For a lower guard the opposing mesh moves in the inverse direction in guard coordinates. At the trial bite the solver counts near-target vertices on both sides outside the middle 16% of the shell width. It tries bounded local relief on the side with more vertices and keeps the best count match, with repeated wall and gap checks. The arrows in **Bite proximity** compare counts immediately before and after this balancing step. The paired movement export requires at least 10 near-target vertices per side and 40–60% of that combined count on each side. These are software heuristics with no clinical validation. Equal counts can still cluster on a few anterior teeth.
3. Choose **Play steps** or select a position. The left panel shows the lower jaw moving relative to the upper jaw. The guard follows its own jaw. The right panel shows the selected gap map. The gap comparison uses the same pose before and after reshaping. Red buttons mark unresolved interference. Any failed position, insufficient bilateral proximity or sampled wall failure blocks motion export. Changing a parameter invalidates previous results.
4. The two separate sample files are `examples/synthetic-upper-motion-guard-DRAFT-NOT-FOR-WEAR.stl` and `examples/synthetic-lower-motion-guard-DRAFT-NOT-FOR-WEAR.stl`. Turning off **Balance sides & check movements** restores the original single-position analysis and its separate `-paired-` drafts. The controls under **Shell shape** apply to both modes.

Only the sampled translations are checked. Interference may occur between samples. The app does not model individual joint paths, tooth guidance, rotation, loading, contact timing or clinical balance. A static bite record does not capture these measurements. See the [review of digital occlusion technologies](https://pubmed.ncbi.nlm.nih.gov/37021739/).

#### Reading the maps

- **Bite gap** compares the closest gap before and after reshaping at the same trial separation. Negative means overlap. The map marks below-target areas red, near-target areas gold (up to 0.08 mm above target), larger gaps teal and missing opposing coverage grey. Counts are mesh vertices, with each vertex reflecting nearby triangle gaps. They do not measure tooth counts, pressure or contact area.
- **Wall thickness** samples nearest-surface distances at inner and outer vertices and outer triangle centres, excluding the rim. Red marks thin samples and blue highlights areas within 0.2 mm above the selected minimum. The minimum is a sampled estimate. Review **Inside**, **Side** and **On arch**. The viewer uses a 0.0001 mm numerical comparison tolerance. This tolerance does not describe measurement accuracy.
- Inadequate overlap or coverage, unresolved gap or thickness conflicts and absence of a near-target area block paired export. Inspect the maps and registration. A successful export still leaves physical fit, bite distribution, dynamic jaw movement and loading unverified. Scan gaps, clipping and grid spacing can cause bridging, missed surfaces or incomplete coverage.

**Desktop export.** The viewer checks footprint connectivity, edge orientation, closure and signed volume. It cannot rule out every self-intersection. **Save draft STL** opens the file picker where supported. **Download STL** provides a browser fallback. Both export the same binary mesh in the original shared frame for a bite pair or DICOM patient coordinates for a single aligned STL. STL does not encode units, maps, movement paths, trial separation or other settings. Coordinates assume mm. Changing parameters invalidates the file until recalculation. The Flutter wrapper hides browser downloads.

Run `node motion.test.js` for uneven bilateral geometry, unilateral coverage, movement-only collision, displacement direction, extra opening and both synthetic STL round trips.

**Do not wear a draft or use it for patient fabrication.** The tool does not validate insertion, retention, margin safety, opposing contacts, jaw relations, material suitability or manufacturing. A dental professional and qualified lab must use a validated workflow for an actual appliance. See the [FDA overview of design, material controls and device testing](https://www.fda.gov/medical-devices/3d-printing-medical-devices/process-3d-printing-medical-devices). The ZIP includes `examples/synthetic-upper-guard-DRAFT-NOT-FOR-WEAR.stl` and `examples/synthetic-lower-guard-DRAFT-NOT-FOR-WEAR.stl` for software review.

## Showing what happens after orthodontic treatment

1. Choose **Patient view → After orthodontics**. The left side shows a synthetic starting arch and the right shows an illustrated result. **Play** moves four lower front teeth into alignment. Scrub **Alignment progress** to stop at any position. The percentage describes the illustration and has no conversion to months of treatment.
2. Select **Show retainer** to illustrate a clear lower retainer in teal at the final position. Switch to **Front** or **Side** and use **Jaw opening**. The moving lower arch carries the teeth and retainer with it. Both examples share the same simplified hinge. Drag either view to rotate both and scroll to zoom.
3. Choose **Night guard** for a separate illustration of a protective guard for grinding. Open and close the jaw, then remove the guard to show the original bite. This example does not simulate permanent repositioning.
4. Choose **Before & after scans** to show two actual records of the same arch. Try `examples/lower-before.stl` on the left and `examples/lower.stl` on the right. Use STL, OBJ or PLY in millimetres up to 100 MB per file. STL files up to 150,000 triangles display as shaded surfaces. Larger binary STLs can display reduced surfaces. Other files display sampled points. The views share a scale and center each scan independently. Turn off **Link rotation** to orient each scan separately. Check the patient, arch, units and dates yourself. These views have no registration or measured displacement. **Clear pair** or closing Patient view clears the pair.
5. For a CBCT example, choose **Load demo** in the main viewer. In **Oral scans**, import `examples/upper.stl` and `examples/lower.stl` under their matching jaws. Choose **Use existing DICOM coordinates** after each import because these examples share the demo coordinates. For other files, verify alignment before applying movement. Enter the desired movement, then select **Patient view → Current study**. Each visible aligned oral scan follows its jaw. The camera stops when Patient view opens.

All three example files are synthetic teaching surfaces. They are unsuitable for appliance fabrication. The demonstration omits roots, periodontal response, joint mechanics, occlusal contacts and soft tissue changes. Neither a single CBCT nor the illustrated sequence provides an individual treatment forecast.

The offline teaching notes summarize the [AAO guide to retention](https://aaoinfo.org/whats-trending/what-to-expect-after-braces-removal/), [AAO overview of braces](https://aaoinfo.org/treatments/braces/), [NIDCR overview of bruxism](https://www.nidcr.nih.gov/health-info/bruxism) and a [systematic review of aligner rotation predictions](https://pubmed.ncbi.nlm.nih.gov/34176358/). The external articles require internet access.

## Reading a study

1. Choose **Open DICOM or ZIP** for a multi-frame file, a ZIP containing a scan, or several individual slices. **Open folder** reads subfolders too. The browser can only read the files or folder you select. A single 2D slice cannot supply the rest of a volume.
2. If the export includes several 3D series, choose one by series number, dimensions and frame count, then select **Load series**. Check the resulting dimensions against the source. A successful import clears the previous oral scans, movement and camera session.
3. Click or drag the crosshair in any slice to link all three planes. Scroll to browse slices, use Ctrl + scroll to zoom, and Shift + drag to pan. The square in a view's upper right expands it. Escape restores the grid. **Fit views** resets magnification, pan, rotation and front cut.
4. In **Oral scans**, load upper and lower STL, OBJ or PLY scans in millimetres. Review the automatic proposal or select three matching points per arch in the oral view and CBCT slices. Verify the alignment from several angles. The manual RMS value measures agreement at the selected points only.
5. Open **Panoramic** to check the estimated dental arch and inspect perpendicular sections. Select **Four views** to return to the reconstruction.
6. In **Movement**, review the two estimated masks. Select **Lower jaw** or **Upper jaw**, then choose **Landmark** and click a point in that region. Enter translations in mm and rotations in degrees. Each jaw retains its own settings and landmark. The shared slider previews both movements. The camera provides a separate local video preview.

## Panoramic and cross-sectional views

With **Crosshair** selected, drag the gold handles on the axial slice to trace the tooth centers, from patient right to left. The curve uses the oriented acquisition plane. Keep the handles in order. **Reset curve** restores the initial estimate. Choose an average or maximum intensity projection and set slab width in millimetres. A zero-width slab samples only the central curve.

Click the panorama or move its slider to select a position. Five sections sample perpendicular to the arch. Scroll to step along it, or click a section to recenter. The center section is green. Positions are distances from the start of the curve. Each section spans 36 mm from outside to inside. Sections beyond either endpoint are blank. The slices and reconstructions always show the original scan geometry.

## Automatic jaw estimates

The app estimates a bite level and arch from dense structures, then grows connected regions near the teeth using the surface threshold, bite level and spatial limits. The lower mask is teal and the upper mask is violet. Check both on the slices and use **Isolate selected jaw in 3D**. The masks can include nearby bone or miss teeth, posterior anatomy and joints, especially with metal, missing teeth, a cropped scan, tilt or closed bites. These are unvalidated estimates for visualization.

Adjust **Bite level** (distance from the inferior end of the oriented scan) and **Upper extent** (height above that level), or edit the arch before setting movements. Those edits and **Auto separate** reset both movements. **Manual box override** assigns a single box and its corresponding oral arch to the selected jaw. **Auto separate** restores both estimated regions using the current curve. Changing the 3D threshold also recomputes automatic masks. Opacity only changes blending.

## Display and measurements

**Display** provides automatic, dense tissue and full range window presets. Adjust width to change contrast and level to shift brightness. Auto uses sampled intensity percentiles. Slice images use the source voxel grid and physical aspect ratio, with interpolation when scaled. Labels follow patient orientation. Oblique acquisition planes remain oblique. Gray values use the stored rescale parameters and have no assumed HU calibration.

**Measure** uses two voxel centers to calculate straight-line distance in patient space. The points may lie in different planes. A line appears when both points are on the displayed slice. **Clear ruler** removes both.

The 3D view uses a shaded threshold surface. Drag to rotate and scroll to zoom. Adjust **Threshold** to change which intensities define the surface. **Front cut** clips the camera-facing side. Reduce **CBCT opacity** to see aligned oral scans through the surface. The display controls leave source voxels unchanged.

The app derives patient coordinates from DICOM Image Position, Image Orientation and Pixel Spacing. Slice separation is derived from positions. Positive X, Y and Z are left, posterior and superior for human scans. Box fields refer to voxel indices. Rotation uses the estimated mask centroid or manual box center in patient space and applies right-handed X, then Y, then Z rotations before translation.

For large or noisy scans, the 3D mesh uses an adaptive grid of up to 260 samples per axis. Fine structures may be lost. Oral scans use sampled vertices. Moving a region can expose open mesh boundaries. The displayed movement is a rigid simulation. Jaw tracking, anatomy-specific pivots, soft tissue prediction and occlusion analysis are outside this version's scope.

## Manual correction

Choose **Movement → Edit masks**. Use **Lower** or **Upper** to assign tissue, **Fixed** to exclude it from both moving regions, and **Restore** to return to the automatic estimate. Drag on any of the three slices. Brush diameter is measured in millimetres. Enable the 3D brush to include adjacent slices inside a sphere.

Inspect the result on all planes and use **Isolate selected jaw in 3D**. The threshold controls which tissue appears. Each stroke can be undone and redone within the bounded history. Clear edits also supports undo. Recomputing automatic masks keeps the overrides. A manual box temporarily bypasses them. Loading another scan or reloading clears the session.

Brush edits change region membership only. The original automatic pivot stays fixed when available. A manually assigned jaw with no automatic center uses its corrected surface centroid.

## Comparing movement

Enter jaw movements under **Movement**, then select **Compare 3D**. The original position is on the left. The right applies the preview percentage to both jaw movements and their aligned oral scans. Drag or scroll either view to rotate or zoom both. Both views share mask corrections, opacity, visibility and clipping. This comparison uses one scan and a simulated pose.

## Flutter integration

The Dart widget in `lib/cbct_jaw_studio.dart` embeds the JavaScript, HTML and CSS assets in a local WebView for Android and iOS. Copy the folder into your Flutter app as `packages/cbct-jaw-studio`. Merge this entry into the host application's existing `pubspec.yaml` dependencies.

```yaml
dependencies:
  cbct_jaw_studio:
    path: packages/cbct-jaw-studio
```

Run `flutter pub get` in the host project. Import the package and invoke this function from your hospital app's scan screen.

```dart
import 'package:cbct_jaw_studio/cbct_jaw_studio.dart';
import 'package:flutter/material.dart';

void openCbct(BuildContext context) {
  Navigator.of(context).push(
    MaterialPageRoute<void>(builder: (_) => const CbctJawStudioPage()),
  );
}
```

The mobile wrapper uses a file picker for scans or ZIP files. It hides camera, folder and browser fullscreen controls. Closing the route ends the session. Hospital database access and patient selection remain with the host. The wrapper needs a Flutter build and on-device checks for imports, gestures, memory use and back navigation.

## Import limits

The reader accepts DICOM Part 10 files in implicit or explicit VR little endian with uncompressed 8- or 16-bit grayscale pixels. It reads classic slices, enhanced multi-frame images with patient positions, and regular spatial stacks with a first position, orientation and positive Spacing Between Slices. The latter assumes increasing frame order along the slice normal. Slice thickness alone is insufficient. Series with inconsistent geometry, missing frame of reference or duplicate planes are rejected.

Use unencrypted ZIP archives with stored or deflated entries. ZIP packaging and DICOM pixel compression are separate. For JPEG, JPEG-LS, JPEG 2000 or RLE DICOM pixels, request an uncompressed export. Limits are 512 MB each for selected scan data and unpacked data, 160 million voxels and 32,768 frames per series. Available browser memory may impose a lower limit. Files are processed locally. Closing or reloading ends the session.

The offline reader uses dicom-parser and fflate. Their licenses are bundled in the vendor directory. Run `node import.test.js` for generated import fixtures, `node dental.test.js` for geometry, jaw estimates and opacity regression checks, and `node teaching.test.js` for the hinge, tooth positions and example STL geometry. Desktop Chrome checks used synthetic data with network name resolution disabled. Real scanner exports still need verification.

Run `node studio.test.js` for the synthetic crown count, orientation, movements, corrections, mesh closure and binary STL round trip. Run `node roots.test.js` for linked root movement, registered STL coordinates, unchanged neighbors, mask edits, branching, uneven voxel spacing and incomplete scans. The browser workflow was exercised locally in desktop Chrome with synthetic upper and lower STLs. No patient studies or fabricated devices were used for these tests.

Run `node registration.test.js` for known transforms and scale rejection. Run `node ai.test.js` for crop orientation, invalid labels, arch assignment, crown transfer and root linkage. Run `node fusion.test.js` for missed crowns, missing roots, protected AI labels, empty spaces, weak matches, dense binary mesh import and single-arch samples. Run `node bite.test.js` for both paired samples, STL readback, wall and clearance constraints, mismatched scans and blocked cases.

Research and education prototype. Clinical diagnosis and treatment planning require a validated workflow.

See `UPGRADE-PROMPT.md` for the follow-up prompt.
