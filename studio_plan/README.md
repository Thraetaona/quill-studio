# QuILL 2D Quantum Studio

**Implementation specification v1 for the browser workbench.**
Build one chip, use its actual placement to design the second mask,
then use the cold measurement to improve the next design.  Start
with the working scene in chapter 1.  The persistent comparison
between the old and new response is the main interaction.

This folder is the design handoff.  It includes a small working
build probe, offline dependencies and independent numerical tests.
It does not contain the finished CAD application, production masks,
machine-approved recipes or an instrument authorization.

## Read in this order

| Chapter | Decision it owns |
|---|---|
| [1. The bench](01-experience.md) | First minute, interaction states, visual system, accessibility, five presets and their defaults |
| [2. Physics](02-physics.md) | SI units, CPW, exact termination, energy, CPR, pump, compression, thermal and squeezing calculations |
| [3. Layout](03-layout.md) | Dimensioned 5 mm mother, control and DC coupon, microscope scenes, alignment, routing and overlay |
| [4. Stream and rules](04-stream-and-rules.md) | GDSII bytes, layer polarity, independent parser, connectivity and 18 sourced physical checks |
| [5. Readback](05-readback.md) | Touchstone/CSV, complex one-port circle fit, uncertainty, constrained inverse and card update |
| [6. Lab](06-lab.md) | ADS 2027, traveler, wiring and measurement runner contracts |
| [7. Implementation](07-implementation.md) | Toolchain, exact files, state, binary ABI, work scheduling, milestones and acceptance tests |
| [8. Evidence](08-evidence.md) | Page-level source key, installed and external references.  [32-file hash index](sources.json) |

All output from this planning task stays in
`quantum_research_pdfs/jj_builder_library/studio_plan/`.  The intended
future application directory is its sibling `studio/`, only when
implementation is separately authorized.  Preserve the active
research checkout.  No Git operations or tracked-file edits are
necessary to follow this design.

## Decisions that matter

- Ship a single local HTML file with embedded Wasm.  Use the tested
  AssemblyScript and strict TypeScript configuration.  Full-wave
  extraction, nonlinear sign-off and instrument access have explicit
  handoffs.  The browser works disconnected.
- Make one passive DUT and one separately addressable reflection
  witness plus a four-terminal DC coupon.  A direct short, a
  superconducting flake strip and a Josephson device are different
  terminations.  Never infer a critical current for all three.
- Preserve separate evidence classes all the way into the exported
  files.  The 50 ohm contact and lossy silicon are an illustrative
  counterfactual.  The 0.2 mohm bridge is a chosen scenario near
  an experimental upper bound.  A 6 T resonator motivates a design
  trial.  None establishes a working high-field flake amplifier.
- Use the full complex reflection including the load at any
  resistance.  Expose phase because a strong reflection resonance
  can have negligible amplitude contrast.  Correct the factor of
  two between a notch and a one-port reflection circle.
- A passive measurement gives escape fraction.  The finite-pump
  monitored entanglement rate follows Eq. `eq:rext` of the supplied
  manuscript.  Infer a contact-specific resistance or Ic only with
  independent information.  Preserve effective values and bounds.
- Freeze the first mask.  The photo, calibration, route, electrical
  prediction, second mask and process traveler all carry its digest.
  A change of mother design creates a new branch.

## First implementation slice

Copy the harness sources and configs into the future application.
Replace the probe entry point.  Implement op 14, then ops 1-5,
the Q default, the diode comparison, Undo and a linked reflection
plot.  Before drawing any decorative detail, make the following
reference case agree with [bench.json](checks/bench.json).  Continue
through the ordered milestones in chapter 7.

For Q at 5.5 GHz with hypothetical 100 pH total leads, the modeled
line is 50.77764 ohm with v=112031937 m/s.  From the specified
coupler catalog the nearest choice is 4+4 fingers, 26.4 fF.  The
snapped 4361.3 um line has five teeth with heights 276.5, 276.5,
276.5, 276.4 and 276.4 um.  The predicted DUT frequency is
5.50000143 GHz with external width 15.2261 MHz.  The shorted
spectator of equal length with 1+1 fingers is at 6.388665 GHz.
The computed participation is 0.13931.  The compensated pump trial
g/kappa=0.40 gives 13.12 dB signal-only gain.  All are model
outputs.  The published devices have their own test conditions.

## Reproduce the handoff checks

Run from this directory in PowerShell.  The included
[Windows x64 npm seed](offline-win-x64.zip) contains 49 package
payloads verified against [package-lock.json](harness/package-lock.json).
It contains no account configuration or install logs.  It is for
building on this architecture.  The portable result needs no npm.

```powershell
$seed = Join-Path (Get-Location).Path '.quill-cache'
Expand-Archive -LiteralPath 'offline-win-x64.zip' `
    -DestinationPath $seed -Force
$env:npm_config_cache = $seed
$env:npm_config_offline = 'true'
Push-Location -LiteralPath 'harness'
npm ci --offline --ignore-scripts --no-fund --no-audit
npm test
npm run build
Pop-Location
```

The [probe HTML](harness/dist/index.html) exists only to establish
Wasm, ZIP and local bundle plumbing.  It displays K(0.5).  The
[package](harness/package.json) and [main entry](harness/src/main.ts)
show exactly what was tested.  npm ci replaces node_modules in the
probe directory.  Use an isolated shell for the environment settings.

```powershell
$py = '..\..\..\.venv\Scripts\python.exe'
$env:OPENBLAS_NUM_THREADS = '1'
& $py -B checks\golden.py
& $py -B checks\bench.py
& $py -B checks\fit.py
```

- [golden.py](checks/golden.py) writes [reference values](checks/golden.json)
  and the [binary rectangle](checks/rect.gds).  Optional `--gdstk`
  requires that independent reader only for the external check.
- [bench.py](checks/bench.py) checks the chosen coupler, snapped
  length, mode energy versus dissipated power, simple gain and
  compression proxy, 81 camera points and nine integrated squeezing
  budgets.  Its direct linear solve checks noiseless geometry.  The
  production solver additionally needs conditioning and check marks.
- [fit.py](checks/fit.py) writes [two-channel recovery results](checks/fit.json)
  and [witness](checks/witness.s1p) and [device](checks/device.s1p)
  fixtures.  These are synthetic, never measurements.

## Verification status

The build probe passed two Vitest tests and strict checking on
Windows, Node 26.7.0 and npm 11.19.0.  A clean install from the
included ZIP reproduced identical single-file output.  The bundle
also executed in Node with a minimal document stub and a failing
network fetch.  This was not a browser compatibility test.

The Python references ran with the existing NumPy and SciPy
environment.  All 64 fitted synthetic sweeps passed the 1% target.
Worst error was about 0.0722%.  A temporary isolated gdstk 1.0.3
reader independently verified the test rectangle, units and bbox.
The installed ADS documentation, shipped example netlist, source
pages and current manuscript were inspected.  The full browser
product, mask release checks on an actual chip, real-photo overlay,
60 FPS, ADS simulation, process qualifications and live hardware
tests remain implementation or lab acceptance work.

For reproducibility the offline archive SHA-256 is

```text
825cd8cdc9c2609dab178b5d5d68dcf318120f68b6f86dd6568a32e7a18b690e
```
