# 7.  Implementation contract

## 7.1  Lock the toolchain

| Option | Local setup and strengths | Cost |
|---|---|---|
| AssemblyScript asc | npm compiler, one lockfile and language family.  A fixed f64/i32 arena, no object exchange and no external linker.  Tested here. | It has its own type system, memory runtime and pointer safety obligations.  Unmanaged kernels need explicit bounds tests. |
| rustc wasm32-unknown-unknown | Good checked slices and numerical libraries.  A cdylib with raw exports can build without wasm-pack or a C compiler. | At inspection rustup listed only x86_64-pc-windows-msvc.  Requires installing the matching target and maintaining Rust/Cargo plus npm, target caches and two languages. |

**Use AssemblyScript, strict TypeScript, Canvas 2D, native DOM, Vite,
Vitest and fflate.**  Keep the numerical and geometric routines in
Wasm.  TS owns provenance, command history, UI, typed I/O, GDS
encoding and parsing.  No React, server, CDN, WebGPU, Python in the
browser, dynamic library download, shared memory, service worker or
native geometry tool required.  The browser remains an engineering
workbench.  Instrument drivers and full-wave simulations run on the
machines that have them.

The [tested package.json](harness/package.json) and
[lockfile](harness/package-lock.json) are normative.  Exact dependencies
are fflate 0.8.4 plus devDependencies assemblyscript 0.28.21,
typescript 5.9.3, @types/node 24.19.5, vite 7.3.8 and vitest 4.1.12.
Use the supplied [strict config](harness/tsconfig.json),
[Wasm config](harness/asconfig.json), [Vite config](harness/vite.config.mjs)
and [single-file builder](harness/build.mjs).  Preserve assertions.
Keep kernel source ASCII and code lines within 72 columns.  No
unversioned dependency substitutions.  npm test compiles the kernel
then runs Vitest.  npm run build compiles it, runs tsc --noEmit and
writes dist/index.html.  Run both on a clean installation.

The present handoff contains a proof of build in harness only.
During implementation copy package/config files to the new app,
replace the probe body with the dispatcher, retain the AGM test
as a production kernel test, and replace the probe entry point.
Do not create application files in the research tree outside the
specified ignored library path.

### Future app tree

```text
quantum_research_pdfs/jj_builder_library/studio/
  package.json  package-lock.json  tsconfig.json  asconfig.json
  vite.config.mjs  build.mjs  index.html  README.md
  assembly/
    index.ts  abi.ts  math.ts  complex.ts  qr.ts  roots.ts
    cpw.ts  device.ts  circuit.ts  pump.ts  thermal.ts
    homography.ts  route.ts  offset.ts  predicates.ts  circle.ts
  src/
    main.ts  theme.css  keys.ts
    model/
      schema.ts  commands.ts  history.ts  derive.ts  provenance.ts
      presets.ts  materials.ts  deck.ts  migrations.ts
    kernel/
      abi.ts  pack.ts  host.ts  jobs.ts  worker.ts  fallback.ts
    layout/
      mother.ts  cells.ts  patch.ts  pins.ts  regions.ts
      topology.ts  rules.ts  issueActions.ts
    ui/
      shell.ts  bench.ts  inspector.ts  strip.ts  export.ts
      build.ts  stamp.ts  measure.ts  traveler.ts  a11y.ts
    draw/
      view.ts  die.ts  microscope.ts  traces.ts  chain.ts
    data/
      touchstone.ts  csv.ts  simulate.ts  inverse.ts  uncertainty.ts
    io/
      project.ts  zip.ts  digest.ts  gdsWrite.ts  gdsRead.ts
      readback.ts  ads.ts  traveler.ts  cryo.ts  runner.ts
    assets/
      sources.json  recipes.json  decks.json  stories.json
      requirements.txt  run.py  profile.json
  tests/
    fixtures/  kernel.test.ts  geometry.test.ts  route.test.ts
    stream.test.ts  import.test.ts  inverse.test.ts
    scenarios.test.ts  release.test.ts  portable.test.ts
    runner_test.py  manual.md
  kernel.wasm               generated
  dist/index.html           generated
```

A single implementation of each formula.  TypeScript has no shadow
physics except independent tests.  Pin source hashes and verify
them when a local library is linked.  Strip machine-specific absolute
paths from portable project metadata.  Use user-selected local files
to resolve external references.

### Offline build and portability

The Windows x64 [dependency seed](offline-win-x64.zip) holds only
integrity-addressed npm package payloads for this lock and machine.
Expand to a local directory, set npm_config_cache to its absolute
path, then use the steps in [the entry point](README.md).  A clean
offline ci install was repeated using only those payloads.  On
another build platform prime that platform's optional binaries with
one normal npm ci.  No dependency installation is needed to **run**
the HTML build.

Compile all CSS as strings via ?inline and inject a style node.
Inline all assets and templates, no off-origin fonts.  Generate
a classic IIFE with no ES module imports left at runtime.  The
compiler output kernel.wasm is base64-injected at build time via
__WASM_B64__.  Instantiate a byte array with WebAssembly.instantiate.
Never depend on fetch(file:), streaming MIME, cross-origin isolation
or persistent storage.  Build the worker first as a separate in-memory
IIFE using the same Vite API and inlineDynamicImports.  Inject its
source as a JS string constant in the main build.  Use a Blob
Worker URL, post transferable copies of numeric inputs, revoke
after ready.  On blocked workers create the same host in the main
thread and schedule bounded chunks.  If Wasm itself is unavailable
explain the requirement and allow project inspection and saving.
No remote fallback.  Assert single chunk, no URL/asset emissions and
escape any closing script literal in the payload.  The harness runs
only the single-thread probe.  Worker build and browser testing
belong to implementation.

Support the latest two tested desktop Chromium and Firefox releases
and test Safari where available.  Report actual versions, capability
checks and file-origin behavior.  A hosted copy of the same HTML
works too.  Keyboard, touch and download behavior on restricted lab
machines are acceptance checks, never assumed universal.

## 7.2  State, revision and files

An immutable command reducer owns a single source of truth.  Use
branded TS number types Nm, Hz, RadPerSec, Kelvin, Tesla, Henry,
Farad, Ohm, Meter and Watts at boundaries.  All JSON names include
units or refer to a schema field with a fixed unit.  Parse unknown
inputs into validated discriminated unions.  A draft may contain
unknowns with reason codes.  Require bounded arrays and finite
numbers, immutable ids and references to existing objects.

```text
ProjectV1
  schema=1, id, name, revision, parent?, purpose, activeStage
  intent {target_Hz, externalBW_Hz, field_T, tilt_rad}
  stack {wafer, layers[], processIds[], deckId, materialId}
  line {W_nm,S_nm,l_nm,geometryId,couplerId,bondSetId}
  device {kind,cardId,Tnet,Bnet,Gnet?,bias,fieldMapId?}
  probes {witness,kelvin,gate?,markers[],ports[]}
  package {box,bonds[],vias[],anchors[],calibrationIds[]}
  mother {status, revision, geometryHash?, gdsHash?, cells[]}
  stamp {imageHash?, orientation, marks_px[], checks_px[]}
  patch {motherHash, traces_px[], targets[], paths[], openings[]}
  fridge {nodes[], directedEdges[], limitsId?, telemetryId?}
  pump {kind,detunings_rad_s[],drive,calibrationId?}
  sweep {planId?, channelMap[], referencePlane, limitsId?}
  runs[], fits[], materials[], citations[], traveler[], issues[]
  events[], assumptions[], evidence[], assets[]
```

A property record is {value,unit,kind,sourceIds,conditions,uncertainty,
validRange,revision}.  kind is design, measured, published-measured,
published-model, calibrated, calculated, bound, synthetic or unknown.
Store signed field direction and branch.  Design values may be edited.
Observations are append-only with parent links.  Record assumed zero
parasitics explicitly.  A fitted value retains data hash, algorithm
version, uncertainty and residual status.  Every synthetic dependency
propagates synthetic status.  A bound cannot become an equality by
serialization.

Commands are typed and serializable.  Each carries id, baseRevision,
kind, before and after values.  Preview is ephemeral.  Commit uses
compare-and-swap on baseRevision and records one inverse patch.
Undo/redo make fresh monotonically increasing revisions.  Checkpoint
every 50 actions.  Prior exports retain their own immutable history.
FreezeMother stores snapped geometry and digest plus registration
frame.  Any later mother edit forks a new branch.  Reuse a stamp
only when its mother hash and frame match.  A new deck, image or
orientation invalidates registration and routing.  A changed route
invalidates predicted electrical results, masks and associated
traveler review.  A changed pump never invalidates the measured
pump-off trace.  A new card is never applied retroactively.

Compute in this order.  Intent + stack -> calibrated cross section
and device -> coupler/length -> frozen geometry -> registration and
patch -> actual electrical model -> DRC and exports.  Full-rate
prediction after a patch never calls synthesis on a frozen mother.
Hash each input tuple to cache results.  Separate measured, simulated
and proposed series keyed by run id.  Workers reply with {jobId,
revision,inputHash,kind,status,payload}.  Drop stale responses even
if a previous revision was undone back to the same values.

Save .quill as a ZIP with manifest, project.json, event log and
raw/<sha256> files for original photos, traces and calibration data.
No executed code on project load.  Reject absolute and traversing
paths, duplicate names, unsupported schema, hash mismatch, cyclic
references, >512 entries or >256 MiB uncompressed.  Inspect declared
sizes first and enforce limits during streaming decompression.
Retain opened bytes read-only until validation completes.  Canonical
hash input uses recursively sorted object keys, array order, UTF-8,
finite JSON numbers and -0 normalized to 0.  Use SubtleCrypto SHA-256
when available, otherwise a bundled tested SHA-256 implementation.
IndexedDB autosave is optional, permission failures visible.  A
visible dirty dot and explicit Save work under file:// even if all
storage is denied.  Never upload flake images or measurements.

## 7.3  Binary ABI v1

Use one instance per executor and one synchronous call at a time.
Fixed 512 pages = 33554432 bytes.  Use the supplied aligned
base() after static data, require base<=65536.  No dynamic memory
allocation in kernels, no managed AS strings, arrays or objects
across the boundary.  Use raw load/store and stack locals.  With
runtime stub never allocate in a repeated kernel.  A startup audit
fails on unexpected imports, allocator use or memory growth.
Only optional import env.abort(i32,i32,i32,i32) throws and discards
the failed instance.  Exports are

```text
memory: WebAssembly.Memory
abi() -> i32                   returns 1
base() -> i32                  aligned to 16
run(op:i32) -> i32             status, never a pointer
```

All offsets below are **bytes relative to base**, little-endian.
Use JS DataView with true, independent of host endianness.  Clear
the first 1024 bytes before a new job.  Use fixed windows.  Host
must validate output lengths before reading them.

```text
[0, 256)               64 u32 header slots
[256, 1024)            reserved zero
[1024, 4194304)        packed inputs
[4194304, 8388608)     packed outputs
[8388608, 32505856)    scratch, 23 MiB
```

Header slots 0..7 are magic 0x514c4c31, ABI=1, op, job sequence,
status, detail index, warning bits and output validity mask.
Slots 8..39 contain eight input descriptors.  Slots 40..63 contain
six output descriptors.  Descriptor is [offset,count,stride,type]
in u32 words, count in rows, stride **in bytes**, type 1=f64,
2=i32, 3=u32, 4=u8.  Structure-of-arrays per descriptor or fixed
numeric rows only.  Every offset is 8-aligned and every count fits
the stated window.  Use u64 before adding offset+count*stride.
Unused descriptors are all zero.  Stride equals the exact row width,
no row padding.  Output count is capacity on entry and used rows on
success.  Reject cross-window, overlapping, overflowed or unexpected
buffers, inconsistent counts, NaN and invalid options before writes.
Set a bit for each valid output descriptor.  For optional scalar
groups put availability in the op-specific integer flags.  Do not
consume stale bytes.  No strings or JSON in Wasm memory.

Status 0 OK, 1 malformed ABI, 2 invalid domain, 3 no convergence,
4 unstable, 5 singular or rank deficient, 6 capacity, 7 no route,
8 no isolated mode, 9 insufficient information, 10 more work.
Detail index identifies the bad field, primitive or sample.
Warning bits from low to high are extrapolated, approximate,
fit suspect, weak identifiability, uncalibrated, near threshold,
branch change and partial.  A trap invalidates only that job and
recreates the instance.  Keep the last valid result visibly stale.

### Operation catalog

Rows below are f64 in physical SI unless prefixed I for i32, U for
u32 or B for u8.  A semicolon in a code block separates descriptors
in order.  A star means a variable number of equal-width rows.
One-row controls use the declared order exactly.  Implement one TS
schema for packing, emit layout constants for AS at build time and
test offsets independently against hand-constructed buffers.  Use
the formulas and failure semantics in chs. 2, 3 and 5.

```text
01 CPW
 in  W,S,Hs,t,er,LsqC,LsqG,eeOverride
 out ee,CperM,LmPerM,gc,gg,LkPerM,Z,v,alphaK
02 CPR
 in  I1,I2,delta,Ib,CJ,phiPrev,PhiEff,area,dSelf,lambdaL,dFilm;
     U(fieldTrial,hasPrev,hasSelf,hasFilm)
 out phi0,D1,D2,D3,LJ,IcPlus,IcMinus,wp,LambdaP,lambdaJ;
     U(hasWp,hasPearl,hasLambdaJ)
03 LEADS
 in  (length,width,thickness,Lsheet)*; Lpads,signedMutualSum
 out Lgeom,Lkin,Llead
04 MODE
 in  line; load; U(topology,action); fTarget,minL,maxL,stepL
 out l,f0,kappa,ke,ki,kc,Ql,Qex,Qi,Ltot,p,phiZpf,g3,g4,K;
     U(hasQex,hasQi,hasJJ,hasK)
05 REFLECTION
 in  line; load; U(topology); (f_Hz)*
 out (realS,imagS)*
06 GAIN
 in  ks,ki,kes,kei,DeltaS,DeltaI,gRe,gIm,psi; (Omega)*
 out (rRe,rIm,tRe,tIm,Gsignal,Gpsi,Gmin,Gmax)*
07 COMPRESSION
 in  ks,ki,kes,kei,DeltaS,DeltaI,gRe,gIm,psi;
     omegaSignal,Omega,Kss,Ksi,Kis,Kii; U(kind)
 out peakGain,peakOmega,BW_Hz,GBP_Hz,P1_W;
     U(hasBandwidth,hasCrossing)
08 CHAIN
 in  f_Hz,Tin,Pin_W,duty; (T,A_dB)*
 out (nOut,Pout_W,Pheat_W)*
09 REGISTER
 in  (u,v,x_nm,y_nm)[4]; (u,v)*; sigma_px,placement_nm
 out H[9]; Hinv[9]; (x_nm,y_nm,sigmaMax_nm)*; cond
10 ROUTE
 in  I(x0,y0,step,nx,ny,sx,sy,tx,ty); B(edgeMask)*;
     B(nearMask)*; U(workLimit,resume)
 out I(ix,iy)*; cost_um; U(expanded,firstBlockedIndex)
11 OUTLINE
 in  I(x_nm,y_nm)*; I(width_nm,grid_nm,chamfer_nm)
 out I(x_nm,y_nm)*; length_m
12 PAIRS
 in  I(ax,ay,bx,by,cx,cy,dx,dy,required_nm)*
 out U(class,needsExact)*; (minDistanceSquared_nm2)*
13 CIRCLE
 in  (f_Hz,re,im)*; loDelay_s,hiDelay_s; U(usePrior,robust)
 out f0,Ql,Qex,Qi,ke,ki,tau,theta,Br,Bi,m,Cr,Ci,rms,corr;
     covFit[64]; covOut[36]; (fitRe,fitIm)*; U(validFields)
14 AGMK
 in  (k)*
 out (K)*
```

```text
line = Z,v,alpha,l,R0,Lbond,Cc
load = Rc,Llead,LJ,CJ,Gp,D2,D3,Lstrip,Cgt,Cgb,Cg0,Ggate
```

- In 01 eeOverride=0 selects conformal mapping.  In 02 fieldTrial
  applies the signed sinc factors to unmodified input harmonics.
  Use zero-filled optional fields only where the flag says absent.
  In 03 signedMutualSum is multiplied by two.
- In 04/05 topology 0=ideal short, 1=JJ, 2=terminal strip,
  3=open.  Gp and Ggate are conductances.  For general gate data
  fold known passive lumped elements into this model when equivalent,
  otherwise use the complex-sweep ABCD path in a separate calibrated
  adapter, with the restriction in ch. 2.  action 0 analyzes
  given l, 1 synthesizes l.  kc is aggregate contact decay rate.
  op 07 kind 0=sidebands, 1=degenerate, 2=two-mode, use Kss for
  the first two.  For distinct center modes angles and rates are
  in rad/s, gRe and gIm are the complex coupling components.
- For 09 H matrices are row-major.  Additional independent check
  errors are computed in TS from the reported transformed positions.
  For 10 x0,y0 and step are nm.  ix,iy and start/target are node
  indices.  Masks are row-major j=iy*nx+ix.  Edge bits 0..3 mean
  forbidden E,N,W,S.  nearMask bits mark the same directions where
  the proximity surcharge applies.  No implicit diagonals.
  Give each node four arrival states.  Use 4*401^2*20 bytes for g,
  predecessor, heap index and heap state (8+4+4+4), fitting in
  scratch.  Limit a refined search to a 401 by 401 tile, centered
  on the failed corridor, keeping legal outer path sections fixed.
  Exhaustion returns no route, never a false global impossibility
  claim.  Resume only the same job and op, same instance and
  descriptor addresses with scratch retained.  Reinitialize after
  cancellation.  Limit initial work to 4096 popped states per call.
- For 11 include end sections, check n<=8192, discard an invalid
  chamfer and retry with chamfer=0.  For 12 class 0=disjoint,
  1=touch, 2=proper crossing, 3=collinear overlap.  Integer sign
  tests use i64 after enforcing die bounds.  TS rechecks squared
  distance comparisons in BigInt for all final near-edge decisions,
  especially equality.  Limit each batch to 65536 pairs.
- For 13 return row-major covariance of eight fitted parameters
  and of [f0,Ql,Qex,Qi,ke,ki].  validFields has one bit per first
  output scalar in listed order with optional entries disabled if
  unresolved.  The worker can finish a fit in its own event loop.
  For a workerless device chunk accumulated moments/QR rows into
  batches of 2048 with status 10 and a stored cursor.  For this op
  the unchanged job sequence implies resume.  A new sequence resets
  the cursor.  Dispatching any different op cancels the prior
  continuation on that instance.  Reserve a separate UI instance
  for small interactive solves.  Keep only as many instances as the
  machine can support.  The baseline is one foreground and one
  background instance.

### Latency and memory

On requestAnimationFrame paint from a stable frame snapshot.  Handle
pointer and layout work within 2 ms, foreground model within 3 ms,
canvas within 6 ms, reserve the rest of 16.67 ms for browser work.
Use device pixel ratio capped at 2 for preview, exact vector
geometry for export.  Pre-render ground, images and static cards.
Repaint only selected net, focus ring, plot and changed labels.
Memoize field-table slices, elliptic factors, obstacles and the
last converged pole.  During a drag use 161-point curves centered
on the latest pole and a local route.  Do not repeat an exhaustive
router or 512-draw calibration every frame.  Run exact redraw,
high-density pins, DRC, 1601-point traces, all candidate routes,
fits and export in worker jobs.  Coalesce pointer changes into the
newest request.  Label the last complete solution while pending.
Never interpolate fake numbers to meet frame time.

Benchmark on the specified machine at 1440x900, 60 Hz after warm-up.
Require p95 main-thread work <12 ms and p95 frame interval <=18 ms
during 10 seconds of slider and unobstructed endpoint drag, with
fresh preview numbers on each completed frame.  Show delayed work
after 100 ms.  For a complicated A* or fit permit async completion
with immediate pointer feedback and a pending badge.  Measure and
record p50/p95, dropped frames, heap delta and longest task.  Label
60 FPS a target until measured.  Bound working assets and provide
a capacity error and Save on low memory.

## 7.4  Milestones and release tests

Deliver vertical slices in order.  Each ends with a runnable
single-file build, passing unit tests and a saved project reopen.

1. **Foundation.**  Port the probe, ABI manifest, units, command
   log, source cards, three-stage shell, keyboard access and save.
   Add the exact single-resonator kernel, the Q card and the two
   independent diode fixes before cosmetic animation.
2. **Mother.**  Both launches, IDC, resonators, coupon, pin bands,
   marks, explicit ground, GDS writer and independent reader.
   Freeze the first pass and prove a later edit cannot mutate it.
3. **Stamp.**  Three practice cameras and real raster decode,
   independent checks, overlay budgets, tabs, full route and patch
   round trip.  Exercise all paths with a mouse and keyboard.
4. **Measure.**  S1P/CSV, simulation, circle fit, residuals,
   identifiability and Chip #2 branch.  Replay the oracle traces
   and deliberately failed states.
5. **Lab.**  Four export families, ADS layer and pin checks, cited
   traveler, wiring heat budget, generated dry-run Python, QCoDeS
   integration and adapter transcript tests.  Keep live approval
   outside project files.
6. **Release.**  Round trips, synthetic rehearsal, offline browser
   matrix, numerical tolerances, accessibility and performance.
   Qualify ADS, process and instruments independently.  Record
   skipped external checks explicitly.

### Required automated assertions

All relative tolerances below use abs(result-reference)/abs(reference)
unless an absolute value is specified.  Compare complex values by
magnitude of the difference.  Run on every build candidate.

| Suite | Required assertions |
|---|---|
| ABI | Validate all 14 layouts.  Misalignment, count overflow, malformed op, aliasing, invalid flags, zero-size rows, stale sequence, NaN and trap recovery.  Check memory identity after 10000 solves and scratch bounds with sentinels. |
| AGM and CPW | K(0)=pi/2, K(0.5)=1.685750354812596 within 2e-14, K(1) rejected.  Compare a modulus grid through 1-1e-10 to SciPy ellipk(k*k).  Match ch. 2 Q example in golden.json to 1e-9 relative.  Increasing positive sheet inductance lowers velocity. |
| GO | GO p. 3 Table I half wave 14.220 mm at 4.6846 GHz.  With reported fitted ee=5.05 compute 4.690784 GHz (<0.2%).  W/S=10/6.6 um ideal equations here give 58.097 ohm.  Preserve the paper's stated 59.7 ohm as a separate report.  Do not tune a magic constant.  Table II values and two-port conductance factor tested separately. |
| Z | Z p. 12 D6 from 5.34 to 4.79 GHz and ideal Z=50 ohm gives 0.27115 nH by Eq. (12), within 2% of reported 0.274.  274 pH times 3.9/8.6 gives 124.26 pH/square.  Preserve 2.8e4 and -1.7 Hz/photon as published, never fit those from one sweep. |
| A | A pp. 3-4 reports low-power Qi=260000 and r<=192 uohm.  Reproduce Eq. (2) with published circuit inputs when available.  For an independent ideal 50 ohm quarter-wave calculation with all loss assigned to r, pi Z/(4 Qi)=151.04 uohm.  No false equality to 192.  Check exact model converges to weak-loss slope and r=Z pure termination has no cavity. |
| B | B p. 3 rates reproduce ch. 2 Q values within 1e-6 relative of golden.json.  Store reported K/(2 pi)=-135 kHz, nonlinear damping 22 kHz, peak gain up to 22 dB, reported gain-bandwidth product 33 MHz and B pp. 4-5 compression -123 +/-3 dBm with separate conditions.  Never require a stiff-pump proxy to reproduce that measurement. |
| Circuit | Match golden passive complex reflection for both resistance cases to 1e-8 absolute, Ql to 1e-5 relative.  Test independent ABCD expression, passive abs(S11)<=1+1e-10, no manufactured resonance at matched load, kappa partition closure, ideal short, open, plasma and very high loss. |
| CPR and pump | At I2=Ib=0 recover LJ=phiB/I1, g3=0, K<0.  Test asymmetric roots, branch loss, sinc zeros, small-angle expansion, Pearl domain, lossless gain identity, coherent extrema, 3WM/4WM factors, threshold and K=0 compression unavailable. |
| Noise and PRA | Compare ch. 6 occupancy vector, no loss, infinite loss, equal temperature and zero-temperature limits.  Integrate -ln(Sminus) over positive offsets numerically after mapping Omega=kappa tan(t), compare closed form <1e-7.  At 1% internal loss limits 0.99 and 0.90. |
| Registration | Identity, rotation, perspective, off-center crop and each built-in scene.  Known H sampled over 81 points gives <0.01 nm exact forward error before snap and <=0.5 nm per axis after 1 nm rounding.  Fail duplicate, collinear, wrong order, mirror, key mismatch and perturbed independent marks despite perfect four-point fit. |
| Routing and DRC | Snapshot exact endpoints, lengths and stable tie choices on all scenes.  Force a buried overlap, gate short, narrow channel, bubble, off-grid miter and impossible path.  Vary tool profile, confirm blocked edges and full polygon checks.  For each of 18 ids test legal, equality, failing, repair, pending when evidence missing and undo. |
| GDS | Byte-match rect.gds including SHA-256.  Test signed coordinates, names, REAL8 carry/range/zero, record order, XY 4 and 200, reject 201, self-cross, duplicate, odd length, wrong units, early EOF and extra bytes.  For both masks verify exact XOR, bboxes, operative nets, hole count and patch-to-mother alignment, then intentionally displace a landing by 1 nm and detect the discrepancy.  External reader check off the critical build path. |
| Fit | Load RI, MA, DB and CSV versions of both seed-zero traces.  Require <1% error for each f0,Ql,Qex,Qi and <0.01 linewidth center error.  Repeat 32 documented seeds per channel.  Test factor two at critical coupling.  Reject unidentifiable, sparse, near-flat, two-pole, delay-aliased, baseline-ripple, magnitude-only and negative-loss cases. |
| Calibration | Reconstruct known synthetic excess L and aggregate R with constrained priors.  Vary CJ and lead together to prove nonuniqueness.  Disable Ic for unknown CPR.  Check parent immutability, trace hashes, synthetic inheritance, covariance, stale map, gate direction and bounds. |
| Exports | Compare layer.map to emitted EM layers, ensure no double ground fill, compare device include and table SI conversions, validate omitted assets, empty steps, invalid provenance, stale masks and interrupted traveler recovery.  Reopen the bundle with storage disabled and no network. |
| Runner | Python mock plus recorded responses.  Wrong ID, expired approval, manual switch, stale sensor, bad calibration band, excessive pump, output overload, partial pairs, instrument timeout, cancellation and interruption must leave both sources requested off and preserve completed traces.  Verify no I/O under dry run and no auto-resume. |

### Human acceptance

A new student should be able to complete the first-minute practice
loop from a double-clicked HTML file with no credentials or installer.
Check light/dark operating-system preferences, high contrast,
reduced motion, keyboard-only completion, touch, 200% zoom, and
Windows paths containing spaces.  Repeat after disabling network and
storage.  Review one real photo against independent metrology, one
known reflection standard, a real witness/device pair and the ADS
example import separately.  Log actual results.  A working demo
does not certify a mask, a fitted material, a 6 T amplifier or an
overnight instrument run.
