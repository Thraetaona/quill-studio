# 6.  Export, make, cool and measure

Use one Export sheet.  A large "Save project" is always available.
Below it show the current stage's next artifact, its revision, its
readiness and a short list of blocking evidence.  "Review bundle"
is visibly marked DESIGN STUDY.  Production masks use the exact
filenames below only after the applicable pass checks.  Never mix a
frozen release with a new preview.  The separate simulation bundle
has a SIMULATION manifest and never contains a live approval.

```text
quill_<short-id>_r<revision>.zip
  manifest.json                 project.json
  masks/mother_chip.gds         masks/flake_bridge_patch.gds
  masks/layers.csv              masks/readback.json
  ads/quantumpro.gds            ads/layer.map
  ads/parameters.csv            ads/ports.csv
  ads/device.inc                ads/README.txt
  ads/mask-layers.map          optional mask catalog
  make/traveler.html            make/traveler.json
  make/wirebonds.csv            cryo/wiring.svg
  cryo/chain.csv                measure/run.py
  measure/plan.json             measure/requirements.txt
  measure/profile.json          measure/README.txt
  results/<run-id>/             evidence.json
```

For partial exports omit unavailable entries and give reasons in
manifest.json.  Never include a zero-byte mask.  Write UTF-8, LF,
locale-invariant numbers and RFC 4180 CSV quoting.  Escape HTML, SVG
and spreadsheet text inputs.  Whitelist paths from the schema.  Use
the browser's Blob download with a suggested file name, revoke URL
after download initiation.  Sort entries by path, use a fixed ZIP
timestamp for reproducible payloads and hash the actual uncompressed
bytes.  Manifest fields are version, design id, parent id, event
revision, source commit or build id, build digest, deck hash,
generated UTC, purpose, coordinate frame, assumptions, per-item
status, path, byte count, SHA-256 and dependencies.  Exclude manifest
itself from its file list.  An included real timestamp changes the
archive digest.  Mask bytes stay deterministic.

## 6.1  ADS 2027 contract

The local [JJ2/JJ3/JJ4 reference](file:///C:/Program%20Files/Keysight/ADS2027/doc/ads/Content/ads2027/ccq/JJ2,_JJ3,_JJ4.html)
and [DC SQUID table](file:///C:/Program%20Files/Keysight/ADS2027/doc/ads/Content/ads2027/ccq/DC_SQUID.html)
confirm Level, Ic, C, Rshunt and BetaC.  The installed
[amplifier example archive](file:///C:/Program%20Files/Keysight/ADS2027/examples/Quantum/Basic_JJ3_Amp_wrk.7zads)
contains `Basic_JJ3_Amp_wrk/parametricamplificationreflection_jj3_dc.net`.
Its JJ3 ordering is two electrical pins followed by the phase node.
The [amplifier guide](file:///C:/Program%20Files/Keysight/ADS2027/doc/ads/Content/ads2027/examples/Basic_Quantum_Amplifier.html)
shows the bias, S-parameter, pump and compression sequence.
The local deck ADS pp. 3,4,8,10 is an overview.

**Do not refill the CPW slots.**  Use a separate flattened EM copy
in precisely the same frame.  In Quantum Technology Library choose
Multi-Layer for independent jumper and gate levels.  Default roles
are described in [Quantum Artwork Layers](file:///C:/Program%20Files/Keysight/ADS2027/doc/ads/Content/ads2027/usrguide/Quantum_Artwork_Layers.html).
Studio already emits the entire retained metal.  In that copy add
the exact die rectangle [0,5000000]^2 nm on 90/0 as boundary and
the same rectangle as the keepout for each used level on 91,92,93.
The derived boundary minus keepout must be empty.  Copy 1,21,22
only, no guides, no etch windows mistaken for metal.  A single
level has neither 2_ nor 3_ lines.  Include an explicit declared
contact landing polygon list in ports.csv for vertical conductors.
Overlap in a top view alone never connects two metal levels.

The [GDSII translator](file:///C:/Program%20Files/Keysight/ADS2027/doc/ads/Content/ads2027/trans/GDSII_Stream_File_Translator.html)
documents layer, purpose, GDS layer and datatype.  Export an ASCII
file, one row per present pair with no header.  This is the
default map for the EM copy.  Bind each role to the selected ADS
library's actual purpose, e.g. P10 if required by that technology.
Do not assume drawing is the existing purpose on every site.

```text
cond drawing 1 0
2_cond drawing 21 0
3_cond drawing 22 0
boundary drawing 90 0
keepout drawing 91 0
2_keepout drawing 92 0
3_keepout drawing 93 0
```

For the separate mask-import catalog masks/layers.csv, use all role
names in ch. 4 with pass, purpose, material, z bottom/top, operation,
polarity and print flag.  A second file `ads/mask-layers.map` may be
generated directly from those names.  Do not load that map into a
different technology and assume it defines materials.

parameters.csv header is
`id,role,name,value_si,unit_si,display_value,ads_unit,source,status`.
Write round-trippable binary64 numeric text.  Include W, S, measured
centerline length, substrate thickness, er, loss tangent if known,
film thickness, Tc, lambdaL, T, B, Lsheet, Cc, Llead, Lbond,
Rc total, LJ, Ic, CJ, Rp, both rates, fitted uncertainty, gate
parasitics and applicability.  Unknown is a blank plus reason.
Use separate layer entries for mother, bridge, gate and flake.
The [kinetic example](file:///C:/Program%20Files/Keysight/ADS2027/doc/ads/Content/ads2027/examples/Modeling_of_Superconducting_Resonator_with_Kinetic_Inductance.html)
uses SupercondCPWSUB in circuit simulation and Superconductor
material in QuantumPro.  If a local London model is appropriate
invert Lsheet=mu0 lambda coth(t/lambda) monotonically for lambda
using bisection.  Do not add that sheet twice in EM and circuit.

ports.csv header is
`id,net,reference,layer,x_nm,y_nm,extent_nm,kind,plane,connects_to`.
Emit DUT_IN, REF_IN at launch pad centers with adjacent ground
reference, J_TOP and J_BOTTOM at independent inner bridge landing
planes, optional GATE and all via polygons as ordered vertex rows
with repeated via id.  Vias belong only at certified Ohmic overlaps
into the mother, never across the active stack.  A differential
junction port must have no metal short across it.

For one unbiased sinusoidal junction a concrete **netlist fragment**
from the Q example in ch. 1 follows.  Nodes CPW_END and RET are
defined by the surrounding circuit.  The third JJ3 terminal is a
phase monitor.  Leave it unloaded in the self-driven case.  Do not
ground this terminal by accident.  Emit ASCII numbers and explicit
units.  This is a design-specific include, not an entire simulator
analysis deck.

```text
C:QCC FEED RES_OPEN C=26.4 fF
R:QRC CPW_END N1 R=0.0002 Ohm
L:QLD N1 N2 L=100 pH
JJ3:QJ N2 RET PHIJ Level=1 Ic=2 uA C=20 fF Rshunt=10 MOhm BetaC=0
```

Generate only one representation for each part.  Analytical mode
uses a CPW block between RES_OPEN and CPW_END, explicit Cc and leads.
EM mode removes QCC and QLD if represented in the EM geometry,
connects R:QRC in series with the JJ between J_TOP and J_BOTTOM and
omits duplicated line and package effects.  With no shunt in the
Keysight JJ model use Rshunt=0 and BetaC=0.  A series Rc must never
be written as Rshunt.  A measured differential LJ at finite bias
is not automatically a sinusoidal Ic.  For I2 nonzero supply the
actual harmonic coefficients and bias in the table, an explicit
small-signal inductor fragment and a blocking note requiring a
validated nonlinear model.  For a simple strip emit the strip
inductance and loss, no JJ.  For a SQUID use the palette's DC_Squid
with **per-arm** Ic,C,Rshunt,BetaC or Asymmetric_DC_Squid with
suffixed 1/2 values.  Asymmetric_DC_Squid_L adds L1,L2 in nH.
Use two JJ4 elements and the L_Flux auxiliary loop for custom arms.
Flux phase difference is 2 pi times the flux-node voltage in the
ADS convention.  Supply a pin-role table and generate a native
SQUID subcircuit line only from an installed-version netlist
template verified for that symbol.  No unverified pin-order guess.

### Two-minute import target once a technology is prepared

1. Open a **new** project library with the selected technology and
   correct purposes.  File > Import > Design > GDSII Stream Format.
   Choose quantumpro.gds and Layers > Custom > layer.map.  See the
   [installed GDS example](file:///C:/Program%20Files/Keysight/ADS2027/doc/ads/Content/ads2027/examples/Starting_a_Quantum_Design_from_a_GDSII_File.html).
   Never overwrite an open production cell.
2. Verify 5000 um die, 200 um host, handedness, absent hole metal,
   empty derived fill, independent hot and ground nets, then add
   the physical z stack, contacts and ports.  Bind layer-specific
   inductive and dielectric properties.  The clock target is for
   geometry import.  Stack calibration and solver setup are separate.
3. Solve the passive structure in Momentum or QuantumPro with
   documented boundaries, package and return bonds.  Refine until
   successive meshes agree to <0.2% in f0 and <5% in Qex.  Extract
   the port network.  Compare frequency, participation and current
   crowding with the Studio estimate.  Record actual solver version,
   port impedances, convergence, reference planes and file hashes.
4. In ADS circuit simulation verify the DC branch and pump-off
   S-parameters first.  Sweep pump and signal with idler retained,
   increase mixing order and harmonics until gain changes <0.2 dB
   and input compression changes <0.5 dB.  Log convergence failures.
   A finite-voltage running state requires different treatment.  No
   simulated success becomes measurement or fabrication approval.
   These are acceptance targets, not sign-off performed by this plan.

## 6.2  Process traveler

Make one self-contained printable HTML with an adjacent JSON record.
Cards show a large verb, sample photo/diagram, the quantity to log,
one timer when meaningful, and Next.  Inspector reveals the source
page, tool id, revision, operator, setpoints, measured values and
pass/fail criterion.  Each record has id, dependencies, stack and
tool predicate, process revision, source, target range, approved
setpoint or null, observed value, units, start/stop UTC, elapsed
monotonic time, operator, attachments and disposition.  Transitions
are proposed -> ready -> running -> passed, held or failed.  A timer
only records elapsed time.  Tab suspension, reboot or interrupted
steps require elapsed-time reconciliation.  Save a new traveler
checkpoint, never edit a prior signed measurement.

Select **one** provenance chain per operation.  The published numbers
below populate a reference card.  They are not transferable settings
for an unqualified Mines tool.  Missing flows, bias, angle datum,
endpoint or material compatibility remain explicitly unknown.
A local approved recipe supersedes an example while preserving both.
Do not combine Zaman's mill duration with Antony's beam settings.
Never assume the NiI2 barrier survives an exposed-edge process.

| Step and condition | Reference parameters and control |
|---|---|
| 01 Receive wafer | Record die, wafer grade and lot, measured resistivity, oxide, orientation, thickness, film lot, Tc, R-square and witness baseline.  GO pp. 1-2 and Z pp. 5,23.  If the Yang story is selected show Y p. 6 Ti/Au 10/40 nm separately from the microwave variant. |
| 02 Pattern mother | Use deck-qualified photolithography and film etch.  Z pp. 5,23 gives Al 250 nm, high-resistivity Si, optical pattern, Transene Al wet etch and 5 mm dice.  No bath time inferred.  A p. 1 gives a 200 nm Nb route.  For NbTiN compare H pp. 50-51, an EBL example with Ar/Cl2 40/25 sccm, 1 Pa, ICP 100 W, RF 125 W, about 3 nm/s and 150% nominal removal time.  A different stack or resist needs its own coupon. |
| 03 Inspect and dice | Check actual CPW widths, open IDC, witness short, four-terminal continuity, dicing margin, mark visibility and hole web.  Measure sheet and overlay coupons.  Require post-dice clean sign-off before stamping. |
| 04 Transfer | Y pp. 2,6 reports hBN pickup, top NbSe2, NiI2, lower NbSe2 with PPC/PDMS and Ar glovebox H2O and O2 each below 1 ppm.  Z p. 23 uses below 0.1 ppm for encapsulated NbSe2.  Log both maxima, exposure, order and time.  The Yang process has no subsequent patterning.  Its microwave extension is a new qualification. |
| 05 Stamp control | BT pp. 80-83 Fig. 3.4 and p. 89 Table 3.1 give a graphene PPC example, 3 g in 20 mL anisole, spin 3750 rpm, 90 C bake 5 min, pickup 38-43 C, release to 140 C.  Never assert these are Yang's temperatures.  Record actual stage temperature, polymer lot, stack and bubble inspection. |
| 06 Register and open | Photograph the keyed chip, independently check registration and select a bubble-free region using optical and AFM evidence (BT pp. 84-85, BS p. 5).  For graphene BT p. 89 Table 3.2 reports sample O2 45 sccm, 0.07 mbar, 10 W, 10 s then CHF3/O2 20/2 sccm, 0.02 mbar, 15 W, 17 nm/min.  Alternative IN p. 149 A.2.1 gives CHF3/O2 40/4 sccm, 60 W, 60 mTorr and hBN 0.30-0.33 nm/s.  Keep chamber preparation separate from sample exposure.  Compute nominal time=measured thickness/measured rate, add only approved overetch. |
| 07 Contact and bridge | A p. 2 Fig. 1 reports rotating Ar+ 500 eV, 30 mA, 22.5 deg, about 9 nm/min, 45-60 s (6.75-9 nm nominal depth at that rate), then without vacuum break 3 nm Ti and typically 70-120 nm Al.  Preserve the reported angle and confirm the tool's zero.  At a real buried interface require an edge and damage coupon. |
| 07Z Alternative | Z pp. 24-25 uses O2/Ar/CHF3 to open edges, an optimized 105 s mill for that setup, Al deposition at 30 deg and 60 rpm, then **another** in-situ mill and normal deposition for the bridge.  No stated gas flows here.  Generate separate substeps and exposure masks if needed.  A two-file design is not necessarily a two-exposure process. |
| 07G Graphene | For BT p. 89 Table 3.2 the Ti/Al film is 5/60 nm at 0.5/0.1 nm/s, reported 4 deg, followed by lift-off.  Respect the separate pattern step in Table 3.3.  A NiI2 high-field contact uses none of these by default. |
| 08 Verify | Inspect edge coverage, overlay verniers, electrical isolation, coupon resistance, gate leakage and witness response.  Save micrographs before packaging.  Do not derive a GHz resistance from DC continuity. |
| 09 Package | Center in a fitted box.  Map pad ids to connectors, log actual loop lengths and returns.  BT p. 91 uses at least three wires per connection.  HU p. 5 explains V spread, mutual coupling and via pitch, W p. 2 the approximate length scale.  Review enclosure, slotline suppression, thermalization and field suitability including bond material. |

The portable traveler can advance simulated timers with a colored
Practice indicator.  Real steps use the local equipment procedure
and operator disposition.  A blank formulation for a novel high-field
bridge must generate a process-development coupon task, never an
invented recipe.  The browser does no gas, beam, cryostat or magnet
control.

## 6.3  Wiring on one sheet

The same chain graph draws the diagram, computes budgets and drives
the measurement export.  Nodes carry stage, directional ports,
insertion or return loss table versus frequency, power limits,
thermal anchor, component identifier, allowed vector field, sample
temperature and calibration provenance.  Edges are physical cables
with both endpoints, measured loss and connector type.  Validate a
directed path from each source through the selected device to the
receiver, including every unused port's termination.  Placing a
nonreciprocal element backwards breaks the graph.

| Plate | Input example | Reflected signal and other paths |
|---|---|---|
| 300 K | VNA source and separately gated pump, referenced clocks and calibrated combiner.  Count splitter loss once. | Receiver, room amplifier, switch controller, logging, source meters. |
| 50 K | Cable anchor and radiation intercept, 0 dB trial discrete attenuation. | Anchor return coax, DC pairs and shields. |
| 4 K | 20 dB attenuator and anchored filter. | Qualified low-noise amplifier, bias filter, measured gain and compression limit. |
| 100 mK | 20 dB attenuator and cable heat sink. | Anchor return and cold DC filtering. |
| 15 mK | 20 dB attenuator, band-appropriate IR filtering, routing through a circulator to the selected launch. | Reflection to isolation, pump rejection and output coax.  Light-tight package, grounded shields, four-wire DC and separate gate filtering. |

Arrows for a three-port circulator are source 1 -> DUT 2 -> output
3 -> 1.  Terminate spare ports at the recorded stage.  If the VNA
receives on port 2, its raw channel can be S21.  In that case require
a calibrated mapping of that receiver ratio to device reflection,
with switch-path calibration and reference plane in the manifest.
Never relabel arbitrary S21.  With known directivity d, reflection
tracking t and source match m, raw y=d+t S/(1-m S) implies
S=(y-d)/(t+m(y-d)).  Use complex arrays interpolated within their
calibrated band only, reject small denominators.  Otherwise use
a true calibrated reflection measurement.

At 5.5 GHz the ch. 2 idealized example gives stage occupations
1136.043, 1136.043, 25.8732, 0.334843, 0.00334845.  An equilibrium
15 mK load alone gives 2.27836e-8.  Include cable loss, thermal
gradients and source noise only when specified.  Sum average heat
per stage and check peak component and device-plane powers for all
simultaneous tones using watts.  Unknown cooling power or missing
attenuation at the **pump** frequency blocks live use.  Three-wave
pumping at 11 GHz needs a verified 11 GHz path even with a 5.5 GHz
signal.  Verify reverse leakage and output compression with gain.
KP pp. 6-9, BS pp. 3-4 and BT p. 91 motivate this drawing.

Show the field at the sample separately from fringe fields at
circulators, isolators, shields, amplifiers, switch and thermometers.
An intentional large field at the sample precludes assuming a closed
high-permeability shield around it.  Require component-specific
distance, orientation and qualification.  JA pp. 5-6 documents a
remote shield limitation.  Record cooldown history and magnet
alignment (ZO pp. 2-3).  No automatic magnet ramps or refrigerator
operation.  Keep cryogenic handling under the lab's own procedures.

## 6.4  Python export contract

Generate a **complete local Python runner** from a versioned,
reviewed template bundled as raw text.  No server or live browser
instrument bridge.  It accepts `python run.py --dry-run plan.json`
(default), `--verify` for static validation and `--live` with an
explicit approved local profile.  Dry run uses stdlib only, produces
both channels, pump-on/off data, event log and a replayable fixture.
Live mode uses PyVISA with a specified VISA backend.  A QCoDeS writer
is optional and mirrors every trace with Measurement and datasaver,
registering run, channel, pump frequency/power, probe power and
frequency as setpoints for real and imaginary receiver values.
Keep the raw files authoritative.  The adapter's tested Python,
PyVISA, QCoDeS and backend versions go in requirements.txt and the
manifest, independently of the npm lock.  Never guess a VISA address,
capability or concrete deployment version from the browser.

**Minimal typed interfaces.**  Numeric values below are SI unless the
field says dBm.  All live limits, tolerances and order constraints
come from a separate locally approved instrument profile.

```text
plan = {schema:1, runId, projectHash, calibrationHash, profileHash,
        channels:[{id, route, fStart_Hz, fStop_Hz, points, ifbw_Hz,
                   power_dBm, averages, referencePlane}],
        pump:{mode, f_Hz:[], level_dBm:[], settle_s},
        probeLevels_dBm:[], repetitions, deadlineUTC, limitsId,
        expectedTemperature_K, field_T:[x,y,z], gate_V}
profile = {modelId, adapterVersion, resources, idnPatterns,
           receiverKind, correctedData, routeMap, receiverMap,
           calibrations, allowedConditions, limits, timeouts,
           interlockSource, approvalId, validUntil}
connect(), identify(), all_off(), read_conditions()
route(channel), verify_route(), configure_vna(channel)
configure_pump(f_Hz, generator_dBm), enable_probe(), enable_pump()
verify_setpoints(), trigger_wait(), read_complex(), errors()
commit_trace(), checkpoint(), close()
```

Use a fixed allowlist of adapters keyed by model and firmware
family.  No executable commands from untrusted project files.
A supported Keysight PNA-style adapter may use a preconfigured,
calibrated channel and measurement number.  Check identity with
*IDN?, stop continuous triggering, set start and stop, points,
bandwidth and power, query them back, initiate a single sweep and
wait for completion.  Request ASCII complex pairs via the documented
`CALC1:MEAS1:DATA:SDAT?` on a supported model with `FORM:DATA ASC,0`
and PyVISA query_ascii_values.  Validate 2N finite entries in
real/imag order, the actual frequency vector, correction status and
measurement identity.  Use the [model documentation](08-evidence.md)
and saved hardware transcripts to validate every command including
sweep mode and trigger source.  Do not assume SCPI dialects match.
Source, switch and telemetry adapters need independent device
identity, limits, readback, RF-off and timeout tests.  An unknown
instrument supports rehearsal only.

**State machine.**

1. Parse schema, check unique run id, profile/plan and calibration
   digests, expiration, maximum count, time and disk estimate.
   Evaluate the full grid against device and generator limits, duty
   cycle, frequency range, line loss, component field/temperature and
   refrigerator allocations.  A desired device power Pchip_dBm maps
   to Pgen_dBm=Pchip_dBm+path_loss_dB(f).  Never clamp a live sweep
   into a different experiment.  Fail before enabling output.
2. Open resources exclusively with bounded I/O timeouts and verify
   all identities.  Require both sources off and verified before
   moving a switch.  Use a monitored independent equipment interlock
   for unattended runs.  Stale telemetry, missing shutdown assurance
   or a manual switch prevents unattended operation.  A manual profile
   produces separate attended channel runs.
3. Each repetition begins with a low-power pump-off spectator sweep
   and DUT sweep.  Validate conditions before and after every sweep
   and while waiting.  For each DUT pump frequency in plan order,
   step levels from low to high.  At each point acquire a paired
   pump-off trace and a pump-on trace with identical probe grid,
   then an optional fixed-frequency probe ladder from low to high
   at that pump point.  Check for compression, drift and unexpected
   oscillation.  Turn pump off and verify before changing routing or
   frequency.  End with a pump-off reference pair.  Keep every failed
   and retried attempt with its own id.
4. Recheck conditions and hardware status between operations.  On
   cancellation, deadline, mismatch, timeout, missing readback,
   stale interlock, overtemperature, error queue, unlocked reference
   or limit violation, stop issuing sweep commands.  In finally
   disable pump first, then probe, each independently with readback,
   save the fault and last successful point and close resources.
   An unverified RF-off result is an urgent operator fault.  Never
   restore an initially enabled output.  A software exception handler
   cannot cover PC power loss, so unattended service requires the
   independent shutdown path.
5. Write each completed trace to a new temporary file, flush, fsync
   and atomically rename.  Record UTC, monotonic timing, actual
   settings, calibration, temperatures, errors, device/room powers
   and SHA-256 in append-only events.jsonl.  Use raw.csv for measured
   receiver pairs and .s1p only for calibrated S11.  Checkpoint
   completed point ids.  Resume explicitly after off-state validation
   with matching digests.  Never replay an incomplete point as
   accepted.  Do not discard saturated or failed sweeps.
6. Calculate absolute gain from calibrated b_out/a_in.  Also report
   relative pump-on/off power ratio |S_on/S_off|^2, masking near-zero
   reference points.  These are different observables.  Use separate
   calibrated noise data for noise claims (M p. 1).  Require a
   phase-locked quadrature sweep for phase-sensitive gain at exact
   degeneracy.

Forecast time as sum over all planned acquisitions of measured sweep
time times averages plus settling and transfer, and show plan count
and expected bytes.  Refuse a plan beyond the approved deadline.
Mock timeouts and partial reads must exercise the identical cleanup
and logging path.  No hardware command is part of this specification
review.
