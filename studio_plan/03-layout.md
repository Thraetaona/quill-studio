# 3.  Two masks, one coordinate frame

## Coordinates and process assumptions

The following coordinates are a proposed floor plan.  No publication
specifies the QuILL mask.  Use micrometers in this chapter and signed
integer nm internally.  Origin at the lower left of the 5000 by 5000
die, +x right, +y up, component side viewed from above.  Convert
once by rounding to nearest nm with half ties away from zero.
Never round a transformed point before the final projection.
Retain raw pixel vertices.  No implicit mask mirror, scaling, stage
offset, recentering or reticle placement.  Require explicit
substrate-side orientation and the asymmetric key mark in the review.

Provisional process profiles for simulation only, in um.

| Profile | Draw grid | Min line / space | 3-sigma placement budget | Use |
|---|---:|---:|---:|---|
| P optical | 0.10 | 2 / 2 | 1 | Bulk film etch |
| E fine | 0.005 | 0.10 / 0.10 | 0.15 | E-beam patch, fine pinning |
| L direct | 0.25 | 2 / 2 | 1.5 | Large contacts only |

Grid is a construction constraint on tool inputs.  Every exported
coordinate is on the 1 nm database grid.  Enforce the selected
address grid too.  Snap the negative and positive edges before
rechecking feature widths.  If a selected pair of grids conflicts,
snap shared reference locations to the least common grid.  Confirm
all limits, polarity and overlay with an actual process deck before
a fabrication release.  P cannot expose 300 nm holes.  Different
passes may use different tools.

## 3.1  Mother stamp

Use two independent end-coupled reflection ports.  A spectator with
its own launch avoids depending on a notch-to-reflection conversion.
Use the channel label on the connector and the source file.  For
local row coordinates use y = Y + y_local with Y=1250 for DUT and
3750 for witness.

1. Metal field is the square [80,4920]^2.  Dicing annotation is four
   10-wide strips along the die edges on a nonprinting layer.  Keep
   all active polygons at least 80 from the die edge.  Four coarse
   crosses centered at (200,200), (4800,200), (4800,4800), (200,4800)
   have full span 100 and arm width 10.  Cut their silhouettes out
   of ground.  Add a 15 square key cut 68 to the right of the NW
   cross.  Keep at least 30 clear of all coarse marks.
2. In each row draw the signal launch rectangle [120,320] by
   [-80,80].  Use a 20-section staircase taper from x=320 to 720,
   each interval 20 wide.  On interval j=1..20 set the full width to
   160+(W-160)j/20 and the slot to 80+(S-80)j/20.  Round half-width
   to the tool grid.  Lead at width W from 720 to x=790.  Reserve
   paired ground landing squares of side 120 centered (220,+/-260).
   Ground metal there is continuous.  Use actual EM extraction for
   a launch sign-off.  Reference-plane reduction is in ch. 2.
3. The coupling cell has a left bus from x=790 to 800 and a right
   bus from 903.3 to 913.3.  For N=1..8 make 2N fingers, alternating
   left and right by index j starting at zero.  Centers have
   y_local=(j-(2N-1)/2)6.6.  Width 3.3 along y.  Left fingers span
   x=800..900 and right fingers 803.3..903.3.  Make each bus height
   max(W,(4N-1)3.3), centered.  Use one common y shift of +0.05
   for the finger set on the 0.1 grid and round bus bounds outward
   to contain it.  This preserves finger width and space.  Clear all
   ground in the cell bounding box expanded by max(S,10).
   For very weak coupling use opposing blunt ends separated by
   10,20,30 or 50 centered at x=850, signal width W throughout
   the cell, with the same keepout.  The open-end electrical datum
   remains x=913.3 for a finger cell.  For a blunt gap start the
   resonator at x=850+gap/2 and count the straight extension.
4. Use this starting lookup from GO pp. 2-3, Fig. 1 and Table II.
   For N=1..8, Cc in fF is [3.98,11.3,18.0,26.4,35.4,42.9,48.6,56.4].
   For gaps in ascending order use [0.44,0.38,0.32,0.24].
   These were simulated values on a different stack.  The table is
   a monotone design seed.  Store an override keyed by final cell
   geometry hash, substrate, film, ground clearance, package and
   port definition from EM or measurements.  Never interpolate a
   fractional finger.  Disable candidates violating the deck.
5. From that datum (x0,0) run to (2510,0).  Insert at most five
   rectangular upward excursions.  For j=0..4 the upward and
   downward legs have x=1080+260j and x+130.  Traverse in increasing
   x.  For requested length l in um define E=(l-(2510-x0))/2.
   If E=0 draw straight.  Otherwise choose the largest m<=5 with
   60<=E/m<=850.  Use the first m excursions, heights nearest equal,
   distribute residual grid ticks one per earliest leg pair.  Total
   physical length is horizontal span plus twice the sum of heights.
   Round E to the tool grid and compare adjacent choices.  If no
   m fits, return the nearest legal length plus mismatch.  Include
   exact straight base length.  No length invented by view smoothing.
   Use W-wide horizontal/vertical rectangles to the centerline
   vertices joined with W squares, butt ends.  Clearance dilation
   per side S by square kernel.  Verify nonconsecutive centerlines
   separated by W+2S+max(10,deck.minLine).  Require EM bend/end
   correction before asserting absolute frequency accuracy.
6. DUT host center O=(2580,1250), window O+[-100,100]^2.  Remove
   mother ground throughout the window.  T landing is the 24 square
   at O+(-70,0), touching and overlapping the signal end.  B landing
   is the 24 square at O+(70,0) with a ground tongue x=70..110,
   y=-10..10 relative to O.  Union the tongue into the ground field.
   No T-to-B connection before stamping.  For the witness row omit
   the window, contacts and fine marks.  End the CPW ground clearance
   flush at x=2510, extend the strip 5 into ground to guarantee a
   continuous short.  Its electrical short is at x=2510.  Match
   electrical length to the DUT (adjust E for different x0).  Model
   any calibrated difference in end effects and coupling separately.
7. At O+(+/-80,+/-80) add four **positive**, isolated crosses with
   span 20 and width 3 inside the cleared window.  Make a 5 square
   key centered at O+(-61,80).  No bridge may use a mark as a via.
   Provide independent check targets O+(0,80) and O+(-45,-80)
   as 6 squares.  Keep all marker shapes 5 clear of routes.
   Two verniers compare passes locally outside the window.  Clear
   90 by 38 boxes centered at O+(0,153) and O+(153,0), rotating
   the second pattern 90 degrees including its box.  In box-local
   axes mother bars j=-5..5 centered (6j,-7) with width 2, height
   10 (14 at j=0).  Patch bars at ((6+d)j,7) with the same dimensions,
   d=0.1 for E and 0.5 for L.  In a common unrotated axis the
   matching bar j indicates offset -jd.  Record range and ambiguity.
   Add bars to the actual metal and to annotation only as guides.
8. Optional gate mode adds an isolated 24 square at O+(0,-70).
   Lead width 6 runs down x=2580 from y=1180 to 260 into a 160
   square at y=200.  Reserve a choke bay x=2700..3500,
   y=400..850.  The direct line is a layout study until an EM-checked
   filter replaces the portion y=450..800 with ports at those two
   endpoints.  A selected filter is a pinned polygon cell plus
   tabulated admittance and applicable band.  Require no in-band
   parasitic pole including the pump.  Use BS pp. 5-6 for motivation.
9. Four-wire coupon is independent of the resonator.  In the east
   bay centered D=(4050,2500), remove a 200 square of ground.
   Make a 10-wide bridge from local x=-70 to +70 at y=0 with
   24 square terminals.  For signs a,b in {-1,+1} place a 160
   square pad at D+(a 420,b 230).  Route an 8-wide track from the
   pad to (a 170,b 230), (a 170,b 40), (a 70,b 40), then (a 70,0).
   Top pair forces current, bottom pair senses voltage.  Keep
   12 clearance to ground.  The default metal short measures the
   film and tests continuity.  "Contact coupon" removes the bridge
   and requires a separately registered, like-processed flake and
   two bridges.  Repeat local marks translated by D-O.  Never
   subtract film-short resistance as a measured JJ contact loss.
10. Build the ground from the field **minus** union of trace and
    pad clearance envelopes, coupler bays, windows, mark cuts and
    accepted holes.  Include trace width in the envelope.  Expand
    non-CPW pads by 20 unless a larger slot is specified.  Add back
    hot conductors, tongues, shorts and positive marks.  Preserve
    net and role provenance through the operation.  All printing
    layer 1 polygons mean retained film.  No secondary layer with
    opposite winding is used to make a hole.

## 3.2  Pinning as geometry

Standard optical demo uses optional 3 um square antidots on a 12 um
square pitch in ground bands 12..36 um from the outside of each CPW
slot.  This is a design exercise.  KK p. 4 describes 100 nm diameter
density tests with >=1 um film-edge clearance.  The 6 T example on
p. 5 instead uses 300 nm diameter and 1.2 holes/um^2, hexagonal
lattice, 22 nm NbTiN.  Do not mix the two experiments.

For the high-field sketch use an explicit fine-tool variant.  Set
pitch a=sqrt(2/(sqrt(3)rho)).  Candidate centers are
(i a+(j mod 2)a/2, j a sqrt(3)/2) relative to the die origin.
Use ground bands 1..5 um beyond the slot and optional center-strip
interior where clearance allows.  Round centers to the tool grid.
Use 0.30 um **square** cuts for the Manhattan mask, label the shape
change and recompute removed area.  To approximate the reported
circles offer the following certified-grid staircase alternative.
For rows of thickness one fine grid spanning [-r,r], keep only
symmetric intervals whose farthest corner lies within r, rounding
half-span inward.  Merge equal rows.  Validate the resulting minimum
neck, required tool resolution, contour and area.  If the deck rejects
the staircase, keep the square study or require a foundry circle
cell.  Never substitute a shape silently.  The 6 T configuration is
a study even if the geometry passes.

Enumerate rectangles in a bounding grid per straight section, dedupe
by snapped center, then test **entire cut** against the final metal
before holes.  Enforce edge distance max(1,deck.minLine) and at
least deck.minLine between cuts.  Exclude within 30 of bends,
terminations, tapers, IDC, windows, pads, straps, marks or dicing.
Never punch slots, clear dielectric or disconnected islands.  Count
accepted holes and effective band area independently.  Show realized
density including exclusions.  Generate on a worker at commit,
use a clipped stipple preview during drag.  If fine features exceed
the optical pass require a separate qualified exposure or remove
them.  Do not export an optically unresolved claim.

## 3.3  Playable microscope

Canvas is 1536 square pixels.  Use local um coordinates in the host.
Define photo center by pixel centers and the test camera

```text
den = 1 + 0.00018 x - 0.00011 y
u = 768 + (6.10 x - 0.32 y)/den
v = 768 - (0.28 x + 6.18 y)/den
```

Draw mother metal, marks and the translucent flakes through this
transform.  Use desaturated slate substrate, warm silver pads,
lavender hBN, cyan and copper tab edges.  A 1.2 px soft focus,
radial lighting falloff 12%, and seeded +/-3 RGB-count grain make
alignment legible.  Save an exact hidden truth map for tests.  Never
use it in a real import.  Use xorshift32 shifts 13,17,5, unsigned
right shift, state normalized to u32 after each draw, u=state/2^32.
For polygons generate eight offsets with x,y components in
[-1,1] each from successive draws on the four rectangle corners and
four side midpoints in cyclic order.  Take convex hull, then rotate
around the center.  The overlap is the active junction.  Exposed
tab openings must lie outside that overlap.

| Scene / seed | Top and bottom rectangle centers, sizes in um | Extra |
|---|---|---|
| First stamp / 17 | (-12,4) 36x20 at +6 deg, (12,-4) 36x20 at -5 deg | hBN 80x54 centered, targets (-23,4),(23,-4) |
| Bubble / 71 | As above with +12 and -9 deg | Bubble centered (-46,2), radius 9.  Force a detour. |
| Gate / 211 | Same as first with +4 and -4 deg | Side-gate tip (0,-22), 10 wide reserved corridor below.  Extra keepout (+48,+10), radius 8. |

Default practice uses 4 um square edge-access windows centered on
the chosen exposed tab regions, 8 um capture pads, and 3 um bridge
width.  Annotate intentional hBN opening and protected active area
separately.  Real edge-contact openings require the measured stack
boundary and an approved etch cross section.  Do not infer flake
identity, layer number, buried edges or thermal stability from color.

## 3.4  Register the photo

Accept local PNG, JPEG, WebP or a browser-decodable still raster.
Reject SVG, animations, corrupt content and >64 megapixels with a
visible conversion message.  Apply orientation once at decode.
Show width, height, rotation and mirror toggles.  Work in full
decoded pixels independent of the CSS size.  Support calibrated lens
undistortion before mark selection.  Without it propagate distortion
as an unchecked systematic.  Store the image digest, crop and
orientation.  Changing any invalidates every derived coordinate.

Snap within 12 display px to the best local normalized correlation
of a dark or light cross on a 31 by 31 image patch, testing arm
spans 9,15,21,27 and thickness 1,3,5 at rotations -12..12 deg in
3 deg steps.  Subtract each patch mean, divide by RMS product and
sample count.  Use absolute correlation >=0.80, separated from the
next local maximum (>3 px away) by >=0.08.  Refine the peak by
quadratic interpolation on the three samples per axis with offsets
bounded to +/-0.5 px.  If uncertain leave the click and require
confirmation.  Manual alignment always works.  For real tab edges
use the nearest 3x3 Sobel luminance gradient maximum within 6 CSS px
above median plus 4 median absolute deviations.  Present a suggestion
only.  The user confirms the contact and active region.

For photo TL,TR,BR,BL associate the chip offsets (-80,+80),
(+80,+80),(+80,-80),(-80,-80) in um around O.  Convert destinations
to nm before solving.  Require four distinct points, convex cyclic
order, at least 30 px on each side, minimum altitude 15 px and
an orientation consistent with the north-west key.  The expected
sign flips once because image v grows downward.  Mirroring is an
explicit action and requires a fresh check.

Translate each point set to its centroid and multiply by sqrt(2)
divided by its RMS distance from that centroid.  Call the transforms
Timg and Tchip.  For each normalized pair (u,v) -> (x,y) add

```text
[u v 1 0 0 0 -u x -v x] h = x
[0 0 0 u v 1 -u y -v y] h = y
```

Here -u x denotes the single product -u*x.  Unknowns are the first
eight row-major entries of Hn, last entry 1.  Solve by scaled
partial-pivot elimination and back substitution.  Reject pivot
ratio <1e-12, infinity-norm condition >1e9, or any nonfinite result.
H=inv(Tchip) Hn Timg.  Invert with pivoting for the reverse map.
For a homogeneous point (X,Y,W)=H [u,v,1]^T return (X/W,Y/W).
Reject a denominator less than 1e-10 of the absolute row dot-product
scale or a sign change anywhere at the window corners.  Require
round-trip error <1e-4 px on marks and a 9x9 grid.  This checks
arithmetic.  Four pairs exactly determine H and cannot measure
registration accuracy.

Independently click both check squares or imported calibrated marks.
At each feature use J=(H[0:2,0:2]-[x,y]^T H[2,0:2])/W.  Perturb
each of eight measured mark coordinates by +/-0.25 px, refit and
central-difference the predicted position.  Concatenate those
derivatives with J in D.  With independent click sigma px (default
0.5 for practice), covariance is sigma^2 D D^T.  Local margin U is
3 sqrt(largest eigenvalue) plus max independent mark error plus
the deck placement budget.  Apply the worst U along the wire and
pads.  Require the two independent checks within the deck-specific
registration tolerance (practice 0.5 um) and every contact robust
to U.  Missing check marks permit practice and block real patch
release.  No change to the mother origin is allowed.

## 3.5  From clicks to printable bridge

1. Store traced polygons for top, bottom, hBN, active overlap,
   safe contact regions, bubbles, tears, existing metal and optional
   gate.  Intersect approved contact areas with their traces.  Demand
   the whole intended contact footprint inside the safe region under
   U, with an approved overlap into the correct exposed edge.  Only
   this net may enter its assigned port.  The rest of the hBN may
   carry insulated metal **only** if the selected stack allows it.
2. Route in the 200 square window with a 0.5 um centerline grid for
   E or L (401 by 401), refined to 0.25 locally on failure.  Use
   snapped terminal centers plus short legal axial escape segments,
   allowing port access solely in the assigned landing.  For a wire
   width w inflate forbidden shapes by w/2 + required spacing + U,
   the border by w/2 + U, and other wires by both half-widths plus
   spacing and their relative registration uncertainty.  Same-exposure
   wires share placement uncertainty, so do not add it twice.
   Include exposed foreign tabs, active overlap, marks, keepouts,
   foreign ground, contact windows and any unapproved crossing.
   Precompute a blocked edge bitmap by scan-line intervals or exact
   segment-to-shape distances.  A clear pair of nodes alone is
   insufficient.  The final polygon check is authoritative.
3. Try direct, horizontal-then-vertical and vertical-then-horizontal,
   taking the lowest legal cost.  Otherwise A* with state (node,last
   cardinal direction).  Cost in um is length + 6 per turn +
   0.25 times traveled length when residual clearance <2 um.  Use
   Manhattan distance as heuristic.  Avoid immediate reversal.
   Deterministic tie order by total, heuristic, y, x, E, N, W, S.
   Keep waypoints fixed.  Try both assignments of routing order for
   the fixed T and B endpoints, and all six permutations if G is
   present.  Choose minimum total cost then lexical net order.
   Never swap electrical endpoints.  If blocked, identify the first
   conflicting object from the best partial path.  Offer removal of
   user waypoints, never automatic removal of a physical keepout.
4. Remove collinear points.  At each 90 deg corner trim both incident
   segments by min(2w, previous length/3, next length/3), rounded
   down on the grid, and insert the 45 deg segment if the swept
   polygon is clear.  Otherwise retain the legal square corner.
   For uniform width form left and right contours by intersecting
   neighboring offset lines.  For a unit segment normal n the pair
   is n dot (x-v)=+/-w/2.  Horizontal and vertical offsets are
   half-width.  Diagonal lines x+/-y=c use an outward grid-rounded
   change of w/sqrt(2).  This preserves integral coordinates at
   cardinal/diagonal joins.  Use butt caps into the pad.  Stop a
   terminal axial segment on the outer edge of the capture pad,
   sharing a full-width edge.  Include the pad, with no double-dose
   area.  Require room for that final approach.  Compute length
   consistently between electrical reference centers, mark the pad
   approximation, update Llead, pole, p, K and proxy compression.
5. If a miter crosses a keepout, folds, leaves a sliver, or creates
   a spacing violation, retry Manhattan-only.  Join overlapping
   axial rectangles by the ch. 4 sweep.  Diagonal strips are separate
   simple polygons, sharing edges only.  Split long strips on common
   grid cross sections.  Verify at final snapped nm resolution.  If
   the requested tool disallows diagonals use Manhattan throughout.
6. Etch openings must be enclosed by the assigned capture metal by
   at least max(deck.minLine, U_relative) on every side as a trial
   unless the approved edge-contact cross section states otherwise.
   A side gate stays outside the electrode/active keepout.  A top
   gate may overlap only intact dielectric, with a separate metal
   level, documented dielectric thickness, leakage and breakdown
   qualification.  Neither crosses an opening.  Land a gate on its
   own tongue, never on the return.  Record the actual ordered
   etch, mill, deposit and gate exposures.  One patch file can
   carry several exposure layers.
7. A failed update preserves the last valid route only as a gray
   historical overlay.  Any output for the current invalid revision
   is disabled.  Cache static obstacle masks and common paths.
   Time-slice searches as in ch. 7.  Exact validation and new
   committed predictions must share a revision id.
