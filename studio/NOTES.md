# Build notes

Working log for whoever continues this folder.  The spec is
`../studio_plan` and is read-only.  Never run its scripts in place,
they rewrite their own reference files.

## Kernel

- `assembly/layout.ts` is generated from `src/kernel/abi.ts` by
  `layout.mjs`.  Change the schema only there.
- Op 9, third column: `sigmaMax = sigma * sqrt(lmax) + place/3`.
  Three times it is the spec's 3 sigma plus placement budget.
- Op 13 with status 0 puts a bit mask of failed quality gates in
  the detail slot (FIT_GATES in `abi.ts`).
- Op 8 detail is a reason code from MODE_REASON.
- A job sequence must rise.  An equal sequence only continues a
  live op 10 or op 13 job with identical descriptors.

## Files that chapter 7 does not list

- `source.mjs` gives the version and one digest of all sources.
- `layout.mjs` writes the kernel's table of offsets.
- `src/kernel/physics.ts` names the kernel calls.  `executor.ts`
  picks the worker or the page thread.
- `src/data/pole.ts` holds the isolated-pole curve, see below.
- `src/ui/choices.ts` lists what a carried card offers.
- `tests/browser.ts` talks to Edge, `tests/hands.ts` clicks and
  types like a person.

## Arithmetic that is not in the kernel

Modes, reflections, line constants, gain, noise, fits, maps and
routes come from the kernel.  TypeScript keeps these:

- `pole.ts`: the curve 1 - c / (1 + i u), to draw a finished fit
  and to make practice sweeps.  The kernel's fit has the same form
  inside, so this is the one formula that exists twice.
- `inverse.ts`: the search around the kernel's mode solver, its
  starting guess, the loss law f^n, and `sheetFrom`, which solves
  the wave speed for the sheet inductance.
- `derive.ts`, `measure.ts`: attenuation from line Q, pi f/(v Q),
  and back.
- `rules.ts`, `issueActions.ts`: the ground via spacing limit, one
  twentieth of a wavelength.
- `pins.ts`: hole pitch from hole density.
- Unit changes: rate over 2 pi, dB, degrees, field components.

## Choices the spec leaves open

- While a wire is dragged, `sketchLead` estimates its inductance
  from the last real route.  The worker's answer replaces it.
- Rule 06 repairs the coupler first.  If the best stock coupler is
  already in place, it moves the request to what that one gives.
- The launch taper clears the wider metal of the step before, or a
  narrow slot would short it to ground.
- A contact or bend outside the 200 um window is blocked by "the
  window border".  It is not an exception.
- The mask check also refuses vertices off the tool grid.
- The GDS reader wants the exact bytes of the 1 nm unit record.
- A real sweep has temperature 0 until a person types one, which
  means unknown.  A pair with an unknown temperature is refused.
- A new branch ignores the sweeps of the frozen chip.
- Practice sweeps share one attenuation, so the card math uses loss
  power 0 for them and 1 for real ones.  The other law gives the
  systematic range.
- The sheet inductance is learned from the wave speed (`sheetFrom`).
- Every commit passes the same parser as an opened file.  So
  whatever is in the history can be saved and reopened.
- Numbers in a file are bounded well outside any real chip.  The
  bounds stop a bad file from freezing the page.
- A carried card snaps to a choice at 12 px and holds it to 18.
  Choices that newly break a rule are marked and lose ties.  On a
  phone a vertical touch scrolls the sheet instead, so cards are
  tapped there.
- The plot shrinks to a small line during a pinch only below 760 px,
  where the plan describes the bottom sheet.
- Below 560 px the top bar has two rows.

## Runner

- NaN and infinity are refused before any limit is compared.
- The receiver path, the gate voltage and the temperature are part
  of the approval.  Telemetry is compared with all of them.
- Averaging is set and read back.  The wait polls the event status
  register, so the guard runs while a sweep is in progress.
- After an interruption a pump-off sweep without its pump-on
  partner is measured again.
- VISA command names were checked on Keysight's help pages.  They
  never ran on an instrument.

## Traps

- Never pipe a heredoc into `python -` here.  It hangs.
- Run Python with `-B`, or it writes cache folders.
- After an edit in `assembly`, run `npm run kernel` before vitest.
- `tests/portable.test.ts` builds the page in memory.  It reports
  whether `dist/index.html` is the same build.

## Status

- [x] Kernel, 14 operations, all reference values
- [x] Build, Stamp & Wire, Measure & Learn, Inspector, Export
- [x] All 16 suites of chapter 7, and the runner test
- [x] Whole practice run by mouse, by keyboard and from a file URL
- [ ] Checks that need a person, see `tests/manual.md`
