# QuILL 2D Quantum Studio v1

One offline page that takes a microwave chip with a 2-D Josephson
junction from a story to a mask, a wired stamp, a measured pair and
the next chip.

## Open it

Double-click `dist/index.html`.  It is one file.  It needs no
server, no network, no installer and no account.  Save with Ctrl+S,
which downloads a `.quill` file.  Open that file again with Ctrl+O
or drop it on the page.

Tested in Edge 156 on Windows 11.  Not tested in Firefox or Safari,
see `tests/manual.md`.

## The three stages

1. **Build.**  Pick a story from the chip name at the top left.  The
   sliders, the cards and the drawing edit one chip.  Drag a card
   onto the chip to preview its choices.  A pill names the worst
   problem and the exact edit that fixes it.
2. **Stamp & Wire.**  This freezes the first mask.  Use a drawn
   practice photo or drop your own.  Click the four crosses, outline
   the flakes, click the contacts, and pull the wires.
3. **Measure & Learn.**  Drop the `.s1p` or `.csv` sweeps of the
   witness line and the device line, or simulate a cooldown.
   Compare the two, make a card, and start Chip #2 from it.

Words used on the page:

- **Witness** or **spectator**: a copy of the line that ends in a
  short, so it shows what the line alone does.
- **Ql, Qex, Qi**: quality factors, larger means less loss.  Ql
  counts all loss, Qex the loss into the port, Qi the loss inside
  the chip.
- **Coupler**: interlocked metal fingers that set how strongly the
  port drives the line.
- **Coupon**: a separate four-wire test piece for DC.
- **Practice**: made by the program, never measured.  The label
  survives export and reopening.

## Export

Six downloads, each with the reason if it is not ready:
`mother_chip.gds`, `flake_bridge_patch.gds`, an ADS 2027 bundle, the
Cleanroom Traveler, the Cryo Wiring sheet, and a Python measurement
package whose `run.py` rehearses by default and never opens an
instrument unless a person approves that exact run.

## Work on it

Built and tested with Node 26.7 and npm 11.19.

    npm ci
    npm test          all assertions, about a minute and a half
    npm run build     kernel, type check, dist/index.html
    npm run dev       live page while editing

The runner has its own test, with the Python environment of the
parent project:

    ..\..\..\.venv\Scripts\python.exe -B tests\runner_test.py

The tests read their reference values from `../studio_plan/checks`,
which is never written.

| Folder | Holds |
|---|---|
| `assembly` | The physics kernel, 14 operations, AssemblyScript |
| `src/kernel` | Its binary interface, the worker and the host |
| `src/model` | Project file, edits, history, units, materials |
| `src/layout` | Chip, patch, router and the 18 design rules |
| `src/data` | Sweep files, simulation, card arithmetic |
| `src/io` | GDS, ZIP, ADS, traveler, wiring, runner, `.quill` |
| `src/draw`, `src/ui` | Canvas drawing and the page itself |
| `src/assets` | Stories, sources, decks, recipes, `run.py` |
| `tests` | Vitest suites, the browser walk, the Python test |

`NOTES.md` records the decisions behind the code.

## What it does not claim

A finished export is a design, not a qualified process.  Decks,
sheet inductances and recipes marked trial or assumed need your own
numbers.  Nothing here was run on a real instrument, imported into
ADS or exposed in a cleanroom.  `tests/manual.md` lists every check
that still needs a person.
