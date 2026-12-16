# 4.  Binary masks and release rules

## 4.1  Output contract

Flat GDSII, one library and one structure per file.  Write actual
bytes to a Blob of type application/octet-stream.  Library name
QUILL.  Cell MOTHER or PATCH.  No text, paths, transforms, arrays,
references, external units, or private records.  The units are one
micrometer per user unit (1e-6 m) and one nanometer per database
unit (1e-9 m).  XY values are signed nm.  A 5 mm die spans 5000000.
Use a fixed creation and modification time of 2000-01-01 00:00:00
for reproducible binary output.  Put the real UTC generation time,
code and deck versions, mother hash and orientation in the manifest.

| GDS layer / datatype | ADS name | File and meaning | Transfer |
|---|---|---|---|
| 1/0 | BASE | Mother retained superconducting film, launches, ground with true cutouts, witness, coupon and physical marks | Positive metal.  Invert only through approved lithography tone. |
| 2/0 | HOLE_GUIDE | Mother accepted pin cuts for inspection | Guide only, excluded from EM and printing.  Already absent in BASE. |
| 3/0 | MARK_GUIDE | Mother cross, key, check and vernier coordinates | Guide only.  Real shapes already on BASE. |
| 4/0 | HOST | Mother window perimeter as four inside strips 1 um wide | Guide |
| 5/0 | DICE | Mother edge border | Guide |
| 6/0 | PORT | Mother squares 2 um around port datums | Guide |
| 20/0 | OPEN_HBN | Patch dielectric openings | Positive removal, separate etch exposure |
| 21/0 | BRIDGE | Patch superconducting metal, landings and vernier bars | Positive metal |
| 22/0 | GATE | Optional patch gate metal | Positive metal, separate qualified step |
| 23/0 | MILL | Optional restricted contact-clean apertures | Positive process opening.  Omit if self-aligned to 21. |
| 24/0 | REF | Patch registration outlines of mother marks | Guide only, no second printing of mother marks |

Ensure the photo or resist polarity is a tool property.  Do not
conflate it with material present or removed.  Store a per-exposure
print whitelist.  The guides remain visible in review, never in
the job deck.  Every file includes only nonempty layers.  Global
dimensions and origin stay identical on both passes.  A patch
must carry the exact mother SHA-256 in its sidecar.

### Canonical polygons

Carry a net-tagged rectangle/strip model until after topology checks.
For Manhattan positive and negative rectangles sort all y endpoints.
Sweep active x intervals by half-open slabs [yj,yj+1).  Accumulate
positive coverage counts for conductor and ground, and separate
keepout and cut counts.  The printing predicate is
(conductor OR (field AND NOT clearance)) AND NOT cut.  Subtract
cross/key cuts before adding positive isolated markers.  A cut into
a signal is legal only if explicitly assigned to an allowed pin band.
Union active intervals, extend identical spans vertically until they
change.  Use sorted events and a balanced interval set or compressed
x segment tree to avoid a scan of all holes per slab.  No zero-area
output.  This produces disjoint rectangles even for multiply connected
ground.  Slab seams are legal same-net edges.  Perform width and
spacing checks on the reconstructed union, never an individual seam.

Normalize every simple polygon by removing sequential duplicates and
strictly redundant collinear vertices, checking no edge backtracks,
orienting counterclockwise and rotating to the lexicographically
least (x,y) vertex.  Sort by layer, datatype, bounding box then full
vertex list.  Reject duplicates.  Append the first coordinate once.
At least 3 distinct vertices, **4..200 total XY pairs** per boundary,
so at most 199 unique vertices.  This is a conservative compatibility
profile.  The linked translator manual allows 600, while a single
even u16 record only has space for floor((65534-4)/8)=8191 pairs.
Do not emit extended XY.  Split long wires between stored cross
sections and cancel internal seams in validation.  No arbitrary
vertex truncation.  Use the sweep for Manhattan shapes, otherwise
reject unsplittable outlines.  Point contacts do not establish nets.

### Byte grammar

All integers big-endian.  A record begins [u16 length including
header, u8 record type, u8 payload type].  Minimum 4, even length,
maximum 65534.  Payload types are 00 none, 02 signed i16, 03 signed
i32, 05 REAL8, 06 ASCII.  Names use upper case A-Z, digits and
underscore, 1..32 bytes, with a single zero pad only for odd lengths.
Numbers in the code column are hex type then payload type.  Emit
in this exact order.

| Record | Code | Length bytes | Payload |
|---|---|---:|---|
| HEADER | 0002 | 6 | i16 600 = 02 58 |
| BGNLIB | 0102 | 28 | year, month, day, hour, minute, second twice, 12 i16 |
| LIBNAME | 0206 | 10 | 51 55 49 4c 4c 00 |
| UNITS | 0305 | 20 | REAL8 1e-3 followed by REAL8 1e-9 |
| BGNSTR | 0502 | 28 | same two timestamps |
| STRNAME | 0606 | 4+padded name length | MOTHER or PATCH |
| BOUNDARY | 0800 | 4 | start repeated group |
| LAYER | 0d02 | 6 | i16 layer |
| DATATYPE | 0e02 | 6 | i16 zero |
| XY | 1003 | 4+8n | n closed pairs of i32 x,y |
| ENDEL | 1100 | 4 | end repeated group |
| ENDSTR | 0700 | 4 | empty |
| ENDLIB | 0400 | 4 | empty, no trailing bytes |

Use TS DataView with littleEndian=false.  Pre-count bytes with checked
arithmetic, limit 128 MiB per mask in the portable profile, allocate
once, and require final cursor exactly length.  If exceeded return
a visible capacity error, never skip a hole or export a partial mask.

### REAL8

The sign bit is bit 7 of byte 0.  The low seven bits are exponent
E biased by 64.  Bytes 1..7 are the unsigned 56-bit integer M in
big-endian order.  Value = (-1)^sign (M/2^56) 16^(E-64).  Nonzero
mantissas satisfy 2^52 <= M < 2^56.  Zero is eight zero bytes.
Use binary64 input rounded by the JS parser first, the same policy
as [the Python fixture](checks/golden.py).  Serialize M via BigInt
to avoid 32-bit JS shifts.  No IEEE-754 payload in the file.

```text
encode(x)
  reject nonfinite
  if x==0 return eight zeros
  y=abs(x), E=64
  while y>=1       y=y/16, E=E+1
  while y<1/16     y=y*16, E=E-1
  M=roundTiesEven(y*2^56)
  if M==2^56       M=2^52, E=E+1
  reject E outside [0,127]
  emit (x<0 ? 128 : 0) OR E, then M from high to low
```

Scaling a normalized binary64 by powers of two is exact here.
Reject underflow and overflow.  Decode noncanonical zero and any
nonzero with leading mantissa nibble zero as format errors.  UNITS
first value is db_unit_m/user_unit_m.  For the second value,
rounding the *exact decimal rational* 1/10^9 to 56 bits would end
in 53.  Studio's binary64 input convention gives **54**.  Compare
golden output byte for byte.  Allow independently sourced streams
only under a separate import policy.

```text
 0       0000000000000000
 1       4110000000000000
-0.5     c080000000000000
 1e-3    3e4189374bc6a7f0
 1e-9    3944b82fa09b5a54
UNITS    00 14 03 05 3e 41 89 37 4b c6 a7 f0
                     39 44 b8 2f a0 9b 5a 54
```

[rect.gds](checks/rect.gds) is a 172 byte fixture, QUILL/TEST,
layer 1, bounding box (-1,2)..(999,502) nm, area 500000 nm^2.
Its SHA-256 is in [golden.json](checks/golden.json).  It deliberately
uses a negative coordinate to exercise signed decoding.  It passes
the independent gdstk readback.  It is not a die.

## 4.2  Independent readback

Build a TS finite-state reader in its own module.  Do not call writer
code or trust an accompanying manifest for geometry.  Read the
length before advancing.  Check type, payload tag, length, bounds,
sequence, dates, encoding, allowed layer, exactly one top cell and
at least one boundary.  Reject truncated odd lengths, duplicate
records, zero length, unsupported syntax, wrong units, open contours,
nonpositive area, repeated internal vertices, out-of-frame production
coordinates, trailing bytes or mismatched pass.  Limit allocations
before parsing.  Return typed polygons and indexed offending byte
offsets.  Resolve TEST only in test mode.

For die coordinates integer orientation cross products fit i64.
Use exact orientation signs, bounding boxes and on-segment tests.
Reject every nonadjacent intersection including touches, overlaps
and T junctions within a polygon.  Adjacent edges may share only the
common endpoint.  For each layer use a spatial bucket index, broad
phase by AABBs expanded by the rule distance, then segment tests,
containment and true distance.  For a point P projected inside AB,
test cross(B-A,P-A)^2 < d^2 |B-A|^2.  Otherwise use endpoint distance.
Use BigInt for squared cross products and total doubled shoelace area
if intermediates may exceed exact integer range.  Inclusive minimum
clearance permits equality.  Do not measure diagonal gaps by AABB.

Rebuild positive union and net connectivity from shared edges or area
overlap, never a single point.  Vertical transitions require actual
authorized metal overlap and a permitted opening.  Model the JJ as
a separate device connecting two ports, not a metal union.  Propagate
net identities from known pad seeds, reject wrong or disconnected
components, compare component counts, holes, bboxes, areas, layer
counts, canonical contours and clearances to the intended layout.
For Manhattan layers require zero XOR area by an independent vertical
x-sweep, also sampling every intended hole center.  For strips compare
the exact oriented edge multiset after splitting collinear joints and
cancelling opposite seams.  Run the geometry rules again on readback.
A mask export succeeds only when its own bytes satisfy these checks.
The external reader test complements the validator.

## 4.3  Eighteen physical rules

B means BLOCKER on the listed output.  W means WARNING with a
recorded disposition.  M is the mother, P the patch, R the RF claim,
T the traveler and L the live sweep.  A blocked RF claim never hides
the raw sweep.  Mask preview and project save remain available.
An approved process revision and verified mask readback are release
preconditions independent of these physical rules.

**Source discipline.**  Links support the device, mechanism or
example.  Unless explicitly identified as a published value, every
threshold, severity, coordinate and edit below is Studio policy.
They are not a Mines process design kit.  Dimensions are um unless
otherwise shown.  Each row is a single transaction.  Recompute the
full affected branch after each patch.  A request for a measurement
can set a pending step but can never invent a pass.

| ID / gate | Trigger and message | One-tap change | Evidence |
|---|---|---|---|
| 01 B M | Any printing shape outside [80,4920]^2 or any required die/key mark missing.  "This part meets the saw street." | Restore the affected stock cell transform and dicing guides.  If customized, clamp its translation to the nearest legal interval on each axis and recheck. | [Z p. 23](../quill_core_device_papers/pdfs/Zaman2025_Kinetic-Inductance-Few-Layer-NbSe-2-Two_arXiv-2511.08466.pdf#page=23) fabrication, [KO p. 3](../astra_layout_packaging/pdfs/Kopas_Mask_2204.07202.pdf#page=3) Table 1, [KT p. 49](../grok_phd_theses/pdfs/Kroll2019_PhDThesis_MagneticFieldHybridcQED.pdf#page=49) markers |
| 02 B M,P | Off-grid vertex, final union feature width or same-level foreign spacing below the selected deck.  "The tool cannot resolve this edge." | Snap shared centerlines and round widths up to the next even grid count meeting the deck.  For the IDC choose nearest legal Cc.  Reject the edit on a new short. | [GO p. 2](../astra_layout_packaging/pdfs/Goppl_CPW_0807.4094.pdf#page=2) Fig. 1, [H p. 51](../grok_phd_theses/pdfs/Haller2021_PhDThesis_MicrowaveJosephson.pdf#page=51) |
| 03 B M | Any shared copper path joining a launch across its coupling gap, a DUT hot lead to ground, an isolated DC coupon to RF, or a missing spectator short.  "The wrong pads are connected." | Regenerate the offending launch, clearance, end tongue or coupon from ch. 3 and rerun the port graph. | [A p. 3](../neon_fab_vdw/pdfs/Antony2021_High-quality-quantum-microwave-devices-vdW-superconductors_arXiv-2107.09147.pdf#page=3) Fig. 3, [KO p. 4](../astra_layout_packaging/pdfs/Kopas_Mask_2204.07202.pdf#page=4) Fig. 1 |
| 04 W R | Difference from the requested line impedance exceeds 10% or GA t/a>=0.05 or k>=0.8.  "This line needs a cross-section check." | At fixed W scan legal slots 2..30 at the deck grid and choose minimum impedance error then smallest change.  Keep a pending EM flag outside GA limits. | [GO p. 3](../astra_layout_packaging/pdfs/Goppl_CPW_0807.4094.pdf#page=3) Eqs. (2)-(5), [GA p. 70](../astra_layout_packaging/pdfs/Gao_Thesis_2008.pdf#page=70) Eq. (3.49) |
| 05 B M | No legal l, self-touching slots, or nonconsecutive leg pitch <W+2S+max(10,minLine).  "The line does not fit." | Repack with the ch. 3 tooth search.  If impossible, propose the nearest feasible length and display its achieved target on a fork. | [KO p. 5](../astra_layout_packaging/pdfs/Kopas_Mask_2204.07202.pdf#page=5) Fig. 2, [GO p. 3](../astra_layout_packaging/pdfs/Goppl_CPW_0807.4094.pdf#page=3) Table I |
| 06 W R | Realized external rate differs from intent by >15%, nearest f0 differs by >0.5%, or no calibration for this coupling cell.  "The coupler is an estimate." | Run the candidate and length search and pin the best cell.  Leave EM pending if uncalibrated. | [GO p. 3](../astra_layout_packaging/pdfs/Goppl_CPW_0807.4094.pdf#page=3) Table II, [GO p. 5](../astra_layout_packaging/pdfs/Goppl_CPW_0807.4094.pdf#page=5) coupling model |
| 07 B M | Hole enters forbidden band, has insufficient edge web, meets another cut, or is below tool minimum.  "These holes cut the current path." | Recompute the accepted lattice with the exclusions in ch. 3.  If none fit, set holes off, show removed count and invalidate the pinning assumption. | [KK p. 4](../quill_core_device_papers/pdfs/Kroll2018_Magnetic-field-resilient-superconducting-coplanar-waveguide-resonators_arXiv-1809.03932.pdf#page=4) Fig. 3, [KK p. 5](../quill_core_device_papers/pdfs/Kroll2018_Magnetic-field-resilient-superconducting-coplanar-waveguide-resonators_arXiv-1809.03932.pdf#page=5) Fig. 4, [BO p. 2](../astra_layout_packaging/pdfs/Bothner_Antidots_1101.3185.pdf#page=2) Fig. 1 |
| 08 B P | Four invalid fiducials, wrong key, missing two independent checks, maximum check error >deck tolerance or stale image digest.  "Check where the photo lands." | Clear suspect associations, retain traced raw pixels, mark registration pending and focus the first failed check.  Never synthesize a click on a real photo. | [BT p. 85](../grok_phd_theses/pdfs/Butseraen2022_PhDThesis_GrapheneJPA_Grenoble.pdf#page=85) local alignment, [KT p. 49](../grok_phd_theses/pdfs/Kroll2019_PhDThesis_MagneticFieldHybridcQED.pdf#page=49) |
| 09 B P | Protected overlap or foreign tab intersects inflated aperture, or metal enclosure <max(minLine,U_relative).  "The opening might expose both plates." | Choose the closest legal grid center within the approved tab, by squared distance then x,y.  Rebuild pad and wire.  With none, enter retrace mode. | [Z p. 14](../quill_core_device_papers/pdfs/Zaman2025_Kinetic-Inductance-Few-Layer-NbSe-2-Two_arXiv-2511.08466.pdf#page=14) Fig. 2, [BT p. 85](../grok_phd_theses/pdfs/Butseraen2022_PhDThesis_GrapheneJPA_Grenoble.pdf#page=85) Fig. 3.6 and etch |
| 10 B P | Missing route, path outside window, wire intersection, centerline clearance failure or incorrect metal overlap at a designated port.  "The bridge misses or shorts a pad." | Clear optional waypoints on the affected net, run the full deterministic order search and accept only a validated route. | [A p. 2](../neon_fab_vdw/pdfs/Antony2021_High-quality-quantum-microwave-devices-vdW-superconductors_arXiv-2107.09147.pdf#page=2) Fig. 1, [Z p. 5](../quill_core_device_papers/pdfs/Zaman2025_Kinetic-Inductance-Few-Layer-NbSe-2-Two_arXiv-2511.08466.pdf#page=5) window |
| 11 B P,R | Gate intersects opening, lacks insulating stack or independent terminal, or has no in-band transfer check through signal, idler and pump bands.  "The gate could short or drain the signal." | Disable optional G on a new variant, remove its path and all Vg-dependent predictions.  A required gate stays pending qualified routing and filter data. | [BS p. 5](../neon_fab_vdw/pdfs/Butseraen2022_Gate-tunable-graphene-JPA_NatNanotechnol-SI_41565_2022_1235_MOESM1_ESM.pdf#page=5) voltage taps and parasitic resonances, [BS p. 6](../neon_fab_vdw/pdfs/Butseraen2022_Gate-tunable-graphene-JPA_NatNanotechnol-SI_41565_2022_1235_MOESM1_ESM.pdf#page=6) Fig. S2 |
| 12 W R | Qline<10 times target Qex, lossy-Si study or uncharacterized dielectric.  "The substrate can absorb the resonance." | In design mode select high-resistivity Si, set scenario Qline=100000, recompute C' and keep comparison length fixed.  Preserve measured losses on the old branch. | [Z p. 5](../quill_core_device_papers/pdfs/Zaman2025_Kinetic-Inductance-Few-Layer-NbSe-2-Two_arXiv-2511.08466.pdf#page=5) film and controls, [GO p. 2](../astra_layout_packaging/pdfs/Goppl_CPW_0807.4094.pdf#page=2) substrate |
| 13 B R | No isolated stable passive pole, normal contact scenario, or inferred contact rate >=external rate.  "Too much power disappears at the joint." | Try the modeled superconducting bridge with total Rc=0.0002 ohm on a fork.  Flag as a hypothesis pending contact coupon.  Preserve the exact impedance calculation. | [Y p. 6](../quill_core_device_papers/pdfs/Yang2025_Field-resilient-supercurrent-diode-multiferroic-JJ_NatCommun-s41467-025-63698-3.pdf#page=6) Methods, [A p. 3](../neon_fab_vdw/pdfs/Antony2021_High-quality-quantum-microwave-devices-vdW-superconductors_arXiv-2107.09147.pdf#page=3) Eq. (2), [A p. 4](../neon_fab_vdw/pdfs/Antony2021_High-quality-quantum-microwave-devices-vdW-superconductors_arXiv-2107.09147.pdf#page=4) bound |
| 14 B R,L | Any requested field outside the tested envelope of film, contacts, flake, package, isolators or wiring, or abs(Bperp)>min(qualified limit,Bmatch) when using a pinning claim.  "This field is outside the tested stack." | Switch to a zero-field passive study.  Preserve requested field as intent.  Never command a magnet. | [KK p. 5](../quill_core_device_papers/pdfs/Kroll2018_Magnetic-field-resilient-superconducting-coplanar-waveguide-resonators_arXiv-1809.03932.pdf#page=5) Fig. 4, [ZO p. 3](../opus_cryo_measurement/pdfs/Zollitsch2019_Tuning-high-Q-resonators-magnetic-field-reorientation_AIPAdv_arXiv-1909.11020.pdf#page=3) tilt, [JA p. 6](../quill_core_device_papers/pdfs/Janssen2024_Magnetic-Field-Dependence-JTWPA-Cryoperm-6T-Integration_arXiv-2402.19398.pdf#page=6) Fig. 5 |
| 15 B R | Unstable CPR branch, max side/lambdaJ>0.2 for a local trial, unresolved thickness/focusing in a field claim or w0>0.5wp.  "A single small junction cannot describe this state." | Reset trial Ib to zero and recalculate the stable minimum.  Where spatial response is unknown switch to tabulated-only and queue a field or mode measurement. | [FR p. 1](../local_recovered/pdfs/FridmanGrynszpan2025_NbSe2_PearlLength_arXiv-2503.03815.pdf#page=1) thin-film limit, [SD p. 2](../quill_core_device_papers/pdfs/SchradeFatemi2023_Dissipationless-Nonlinearity-Quantum-Material-Josephson-Diodes_arXiv-2310.12198.pdf#page=2) Fig. 2, [D p. 1](../quill_core_device_papers/pdfs/Dvir2021_Planar-graphene-NbSe2-JJ-parallel-magnetic-field_arXiv-2106.11662.pdf#page=1) |
| 16 W T | Signal bond arc >1 mm, fewer than two local ground returns per launch, unmatched ground or package via pitch >vPCB/(20 fmax).  "The return path may ring." | Regenerate a shortest feasible bond drawing with two flanking returns and via pitch rounded down to the PCB grid.  Retain a package review if impossible. | [W p. 2](../astra_layout_packaging/pdfs/Wenner_Wirebonds_1011.4982.pdf#page=2), [HU p. 5](../astra_layout_packaging/pdfs/Huang_Package_2012.01438.pdf#page=5) wirebonds and via fence, [CH p. 2](../astra_layout_packaging/pdfs/Chen_Airbridges_1310.2325.pdf#page=2) |
| 17 B T | Stack or tool mismatched to the traveler, missing thickness/rate/endpoint qualification, exposure exceeds approved hold, or logged gas data exceed the selected limit.  "This recipe has no verified transfer." | Set mode to coupon rehearsal, invalidate dependent timed steps and show first missing qualification.  Actual violations require a disposition. | [Y p. 6](../quill_core_device_papers/pdfs/Yang2025_Field-resilient-supercurrent-diode-multiferroic-JJ_NatCommun-s41467-025-63698-3.pdf#page=6) glovebox, [A p. 2](../neon_fab_vdw/pdfs/Antony2021_High-quality-quantum-microwave-devices-vdW-superconductors_arXiv-2107.09147.pdf#page=2) mill, [Z p. 24](../quill_core_device_papers/pdfs/Zaman2025_Kinetic-Inductance-Few-Layer-NbSe-2-Two_arXiv-2511.08466.pdf#page=24) second bridge, [BT p. 89](../grok_phd_theses/pdfs/Butseraen2022_PhDThesis_GrapheneJPA_Grenoble.pdf#page=89) Table 3.2 |
| 18 B L | Missing calibration, unstable or unknown pumped state, line heat beyond any configured allocation, n_line above the chosen 0.01 target, unauthorized path or interlock not ready.  "The sweep is outside the verified setup." | Generate a pump-off dry run.  For a simulation only propose 20 dB each at 4 K, 100 mK and 15 mK, recompute n and heat and show remaining failures. | [KP p. 7](../opus_cryo_measurement/pdfs/Krinner2019_Engineering-cryogenic-setups-100-qubit-scale_EPJQT-6-2_arXiv-1806.07862.pdf#page=7) Eq. (3), [KP p. 9](../opus_cryo_measurement/pdfs/Krinner2019_Engineering-cryogenic-setups-100-qubit-scale_EPJQT-6-2_arXiv-1806.07862.pdf#page=9) load, [F p. 5](../quill_core_device_papers/pdfs/Frattini2018_Optimizing-Nonlinearity-Dissipation-SNAIL-JPA_arXiv-1806.06093.pdf#page=5) compression, [BS p. 4](../neon_fab_vdw/pdfs/Butseraen2022_Gate-tunable-graphene-JPA_NatNanotechnol-SI_41565_2022_1235_MOESM1_ESM.pdf#page=4) Fig. S1 |

For every geometry edit verify actual union width by opposing boundary
segments across material, gap by opposing segments across void, including
vertex-edge minima.  Exclude adjacent edges sharing a corner and same
boundary runs.  Check minimum bridges and reentrant necks, point
connections, isolated slivers and end caps.  Carry issue id, gate,
physical coordinates, measured value, threshold, units, source key,
proposed patch, revision, and old/new values.  Sort blockers first,
then stage and id.  On a frozen mother a repair always creates a fork.
An infeasible repair produces a pending state and the actual reason.
Never auto-acknowledge warnings, edit a raw measurement or assign
tool approval as a side effect.
