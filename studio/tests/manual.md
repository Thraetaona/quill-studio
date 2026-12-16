# Checks that need a person

`npm test` covers everything that a machine can decide here.  These
do not count as done until somebody writes a result and a date.

| # | Check | Result |
|---|---|---|
| 1 | New student finishes the first-minute practice loop | open |
| 2 | Firefox and Safari | open |
| 3 | A real touch screen | open |
| 4 | High contrast and a screen reader | open |
| 5 | 200% zoom | open |
| 6 | Frame rate on the lab computer | open |
| 7 | A real stamp photo against metrology | open |
| 8 | A known reflection standard | open |
| 9 | A real witness and device pair | open |
| 10 | ADS 2027 import | open |
| 11 | GDS in a second reader | open |
| 12 | The runner on real instruments | open |
| 13 | Traveler against the tool owners' rules | open |

## How

1. **First minute.**  Give a new student only `dist/index.html`,
   with the network off.  Say nothing.  They pass if they reach
   "Start Chip #2" without help.  Write where they stopped.
2. **Other browsers.**  Open the file in each.  Do the practice run
   with Ctrl+S, close, reopen the file, and export both masks.  The
   mask digests must equal those from Edge.
3. **Touch.**  Pinch, pan with two fingers, press and hold for the
   6x lens, and place the four crosses.  No page scroll or stray
   click may occur.  On a phone the plot shrinks to a small line
   while two fingers move.
4. **Contrast.**  Turn on a Windows contrast theme.  Every button,
   slider and selected part must stay visible.  With Narrator or
   NVDA, an edit, an undo and a failed fit must each be spoken.
5. **Zoom.**  At 200% every control must be reachable by scrolling,
   with nothing cut off.
6. **Frame rate.**  Record ten seconds of slider and wire dragging
   with the browser's performance tool.  The plan asks for a 95th
   percentile below 12 ms of main-thread work and at most 18 ms
   between frames.
7. **Photo.**  Register one real photo.  Measure four features that
   were not clicked with a calibrated microscope.  Each residual
   must be inside the stated overlay budget.
8. **Standard.**  Load a sweep of a resonator whose f0, Ql and Qex
   are known from another fit.  Compare within the stated errors.
9. **Pair.**  Load both sweeps of one cooldown.  Read the card's
   intervals before any point value, and check that the Practice
   label is absent.
10. **ADS.**  Follow the README in the bundle.  Check the layer map,
    the pins, the port impedance, and that ground is drawn once.
    Compare the simulated phase with the page.
11. **GDS.**  Open both files in KLayout or gdstk.  Cell names, the
    layer list and the bounding boxes must equal the manifest.
12. **Instruments.**  First run the rehearsal.  Then use a 50 ohm
    load in place of the fridge, with the pump source off and
    disconnected.  Pull the network cable in the middle of a sweep.
    Both outputs must be off and finished sweeps must be kept.
13. **Traveler.**  The owner of each tool signs the recipe page.
    Chemistry, temperature and time must come from their rules.

A working page does not certify a mask, a fitted material, an
amplifier at 6 T or an unattended instrument run.
