# 1.  The bench

The first screen is an actual working chip.  A student drags the end of
a wire.  Its old position remains as a pencil line and the measured or
predicted resonance stays visible underneath.  The distance between two
peaks is the cost of the extra wire.  That comparison is the organizing
interaction throughout the app.

## The first minute

Open on **QuILL Chip #1**, with the unpatched window magnified in a
small movable lens.  The unbuilt section is dashed.  A dotted response
says "If wired as drawn".  The solid curve labeled "As built" appears
only for the corresponding physical configuration or imported data.

| Time | What the student does | What changes immediately |
|---|---|---|
| 0-8 s | Choose the diode story from the chip name. | The resonance loses its phase turn.  The card says "Most of the wave never comes back from the contact." |
| 8-18 s | Tap "Change substrate", then "Bridge the contact". | The first action helps the line.  The second restores the standing wave.  Overlay the old and new complex reflection at the same scale. |
| 18-26 s | Drag frequency to 5.5 GHz.  Tap "Stamp & Wire". | Meander teeth move.  Freeze the mother revision.  The same host window fills the canvas. |
| 26-41 s | Pick the practice image.  Tap four glowing crosses, then two exposed tabs. | Each tap locks under the cursor.  Two bridges grow from their actual pads.  The estimated shift changes with each bend. |
| 41-49 s | Drag one elbow toward a bubble.  Release, then tap "Route around it". | Red dashed candidate never replaces the valid wire.  Show the added length and predicted shift. |
| 49-60 s | Tap "Measure & Learn", then "Simulate cooldown" and "Compare". | Two independent synthetic sweeps draw.  Show the recovered parameters, their uncertainty, and a reversible draft for Chip #2. |

Offer this as a replayable, skippable practice run.  The 60 seconds
are a usability target.  A fabricated sample never inherits the
practice clicks, synthetic measurements or simulated approvals.

## Fixed shell

Desktop reference is 1440 by 900 CSS px.  Use an 8 px spacing grid.
Top bar 64 px.  From left to right show chip name and revision menu,
three connected stage buttons, Undo, Inspector, Export.  The canvas
runs from x=0 to the right edge, y=64 to y=700.  A left floating dock
at (24,88) is 232 px wide.  A 200 px persistent lower strip shows
frequency/target, one large linked plot and a single next action.
Inside it reserve 256 px for numbers, 232 px for the action and the
rest for the graph.  The central object fits the uncovered area with
a 48 px margin.  No permanent property grid.

```text
QuILL Chip #1    Build --- Stamp & Wire --- Measure   Undo  i  Export
+----------------------------------------------------------------------+
| Field   0 T             __________________________                   |
| Film    Nb             |   o--||--/\/\/\----o    |   How it changed  |
| Line    5.5 GHz        |                          |   + contact      |
| Device  4 ML           |   o--||--/\/\/\---[+]   |   - old wire      |
| Probes  2 + DC         |__________________________|                  |
| Fridge  15 mK                  1 mm                                  |
|                       [ This wire misses the tab.   Snap ]           |
+----------------------------------------------------------------------+
| 5.50 GHz target   |   reflection phase vs frequency    | Stamp & Wire|
| 5.46 predicted    |         before ...   now ___       |             |
+----------------------------------------------------------------------+
```

Show just the selected card's controls.  The drawing has priority.
Build exposes three sliders with continuous drag, quantized commit and
typed entry.  Frequency 4-8 GHz, step 1 MHz.  "Port bandwidth" is
kappa_ex/(2 pi), logarithmic 0.02-80 MHz, 1% keyboard step.  Field is
the intended magnitude 0-6 T, step 0.01 T.  Angle lives in Inspector.
The field changes the tilt budget and evidence immediately.  Move the
resonance only if a selected field model specifies how.  Keep separate
readouts for target, realizable passive linewidth and pumped bandwidth.
Offer "Tune line to target" only before the first mask is frozen.

At widths below 1100 px collapse the dock to a 64 px icon rail with
text on focus.  Below 760 px move the cards to a draggable bottom
sheet with 88/300/80%-height stops.  Inspector replaces that sheet.
Minimize the plot to a labeled sparkline during two-finger movement.
At 200% zoom allow scrolling rather than clipping controls.

Use warm white #F6F6F2 around porcelain #FFFFFF surfaces, ink #162A32,
secondary #455C64, blue #135AA6 for the selected net, green #08674F
for confirmed connections, amber #884B05 for assumptions and red
#A12327 for blockers.  Ground is brushed silver #D3DCDE, cleared
substrate pale violet #ECE7F5.  Blue solid lines and amber dashed lines
always also carry names.  Use system-ui / Segoe UI, 15/22 px body,
13/18 annotations, 28/32 tabular numerals for the current observable.
Radii 16 px cards, 10 px controls.  Shadow 0 4px 16px #10272F10.
Selected objects lift by 2 px for 120 ms.  Zoom into a stage in 240 ms
with ease-out.  Honor reduced motion.  Never animate a numerical result
through fictitious intermediate values.

## Interaction contract

- Mouse wheel or pinch zoom about the pointer.  Space-drag, middle
  drag or two fingers pan.  Double click fits the selection, Home fits
  the die.  Hit radius is 12 CSS px or 22 for touch.  Buttons have
  44 px minimum hit boxes.  Canvas positions use the inverse view
  matrix and device pixel ratio exactly once.  Arrow keys nudge one
  active grid unit, Shift ten.  Alt suppresses attraction, never DRC.
- Click a part or press Enter in the equivalent DOM list to select.
  Drag a card onto its outlined socket to preview compatible choices.
  Release within 12 px to snap, with 18 px hysteresis.  Order ties by
  compatibility, distance, then persistent id.  Escape restores the
  preview's base.  Pointer capture ends in one transaction on release.
  Ctrl+Z / Ctrl+Shift+Z undo / redo whole actions including fixes.
  Announce committed changes, fit failures and units through a polite
  live region.  Every geometric gesture has a coordinate-field action.
- In Stamp, click TL, TR, BR, BL in chip orientation.  Leave small
  crosshair labels visible after registration.  A press-and-hold lens
  magnifies 6x with pixel coordinates.  In Trace, single clicks add
  vertices, Enter closes, Backspace removes one.  Click a marked
  contact to assign top, bottom or gate.  A short drag on empty space
  pans only in Pan mode.  Drag the route body to insert a waypoint.
  Double click it to remove.  A failed route highlights the obstruction.
- In Measure, drop on Witness or Device.  A single ambiguous import
  asks for the channel.  Select the frequency band by dragging, undo
  the selection by double click.  Link phase, magnitude, complex circle
  and residuals with one frequency cursor.  Touch a parameter to see
  what observation constrains it.  Dotted traces always say Model.
  Synthetic curves have a persistent Practice badge even after export
  and re-import.  Imported raw data are immutable.
- Tap or press I for the 392 px right Inspector.  Its four tabs are
  Values, Model, Process and Evidence.  Show SI value, entry unit,
  source and uncertainty beside the selected property.  Show the
  evaluated equation with substituted inputs, approximation flags,
  calibration range, mapped ADS parameter, process timer and original
  PDF page under their respective tabs.  Ctrl+K searches objects and
  commands.  Escape backs out one level.  Tab order follows the task.
- Surface the highest-severity actionable issue anchored to its part,
  then "+n more".  Show the affected measurement and the exact proposed
  edit before commit.  A successful repair leaves a temporary Undo
  action.  A broken design can be saved and explored.  The export
  sheet explains which deliverable is blocked and why.

## Five launch cards

Every initial value absent from a source is a **scenario**.  Store
source, sample, condition, unit, precision and whether it was measured,
inferred, simulated or chosen.  Never transplant a reported Qi into
a new geometry as a measured fact.

Shared editable scenario Q uses a 500 um Si wafer, er=11.7, Nb
200 nm, Lk=0.20 pH/square, width/gap 12/6 um, line Q=100000,
0.50 nH net series launch inductance, target 5.5 GHz and 15 MHz port
bandwidth.  Expect two separate one-port launches.  The spectator
uses the same line length and a permanent short, with a 1+1 finger
coupler for visibility.  Environment 15 mK, B=0, tilt=0.01 deg.  Until
a patch exists use a clearly hypothetical 100 pH two-lead total.
Device defaults are I1=2 uA, I2=0, delta=0, CJ=20 fF, Rp=10 Mohm,
aggregate Rc=0.2 mohm.  No internal DC bias.  Use a stiff four-wave
scenario with g/kappa=0.40 for preview at compensated detuning and
the calculated Kerr.  Pump off for passive and synthetic VNA sweeps.
See [physics](02-physics.md) for disabled states.

| Story shown in the picker | Overrides and point of the experiment |
|---|---|
| Dr. Yang's 2025 DC Diode at 5 GHz (Watch Why It Dies) | Start from the reference 5 GHz geometry, freeze length for the comparison.  Keep Y pp. 2,6 device stack.  Use hypothetical lossy Si Qline=25 and lumped normal feed-through Rc=50 ohm at the termination.  Separate Fix It pills set Qline=100000 with high-resistivity Si, then Rc=0.0002 ohm with modeled superconducting contacts.  Keep the reference Nb line fixed to isolate these effects.  Never say Yang measured 50 ohm or microwave Qi. |
| QuILL Chip #1: NbSe2/NiI2 5.5 GHz Mother Chip | Q plus top NbSe2 / four-layer NiI2 / bottom NbSe2 under hBN.  Independent DC coupon.  In Inspector offer a two-harmonic trial, I2=0.15 uA and delta=pi/3, flagged illustrative.  Require bridge coupon data for fabrication. |
| MIT Zaman 2025 NbSe2 Kinetic-Inductance Witness Chip | Z pp. 5,12,14-15.  High-resistivity Si, Al 250 nm.  In the separate published view show D6 at 10 mK, 3.9 by 8.6 um, 274 pH, K/(2 pi)=-1.7 Hz/photon.  Editable variant uses Lk,film=0.1 pH/square, terminal strip instead of JJ, bare control target 5.34 GHz.  No Ic or gain inference.  Identify the paper's S21/control architecture. |
| Grenoble Butseraen 2022 Gate-Tunable Graphene JPA | B pp. 2-5, BS pp. 4-6.  Published view uses the measured microstrip rates and Kerr in ch. 2, total 23.9 MHz damping, side gate, 15 V data point.  No drive command.  "Adapt to our CPW" forks Q with graphene, side gate and a blank Ic(Vg) table.  A 5.849 GHz design target is allowed.  Gate tuning needs measured knots.  Never render a CPW as a reconstruction of the published chip. |
| 6 T High-Field NbTiN Vortex-Pinned JPA | Kroll-inspired design study.  Q overridden to sapphire er=10 effective scalar trial, 22 nm NbTiN, trial sheet 4 pH/square, 6 T, 0.01 deg tilt.  KK pp. 4-5 experimental holes require a qualified fine tool.  Pinning and all junction, bridge, package and field maps remain unqualified.  Display the 1.047 mT perpendicular component.  Offer a passive field witness first. |

The published view is a read-only reference alongside the editable
variant.  Its "Use in design" command lists the copied fields and
their scope.  Missing CPR, sheet or gate data stay missing on that
branch.  The separate "Try Q assumptions" action enables a synthetic
what-if.  Store both views across project saves.

## Plot honesty

By default show phase and the complex-plane circle for a single
reflection port.  Show magnitude on tap, in dB of voltage.  At critical
coupling a deep dip appears.  A nearly lossless overcoupled resonator
can reflect almost unit magnitude through its entire phase turn.
Offer "Match the dip" which retargets Qex to Qi on a **new design**
using the discrete couplers.  Report the attainable mismatch.  Never
paint a transmission notch into S11.  Keep original and changed
frequency scales locked during comparison.  If no isolated pole
survives, display the full swept response and "No usable resonance".
Do not show a spurious fitted Qi or a squeezing number.
