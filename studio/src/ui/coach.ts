// The practice run.  Each step waits for the real state, so a
// person can do it by hand or let the app show it.
import * as Cmd from '../model/commands'
import type { Pt } from '../model/schema'
import { compare, cooldown, lastRun, learnedNow } from './measure'
import {
  acceptWires, confirmSquares, expected, outlines, pickScene,
  practiceTarget, putContact, putMark
} from './stamp'
import type { Live, Store } from './store'

export interface Step {
  say: string
  done: (l: Live, s: Store) => boolean
  show: (s: Store) => void | Promise<void>
}

const contacts = (l: Live): number =>
  Object.keys(l.p.patch.targets).length

// A bend placed inside the bubble, in chip nm.
const INTO_BUBBLE: Pt = [-46000, 2000]

export const STEPS: Step[] = [
  {
    say: 'Open the diode story from the chip name.  Its resonance ' +
      'has no phase turn.',
    done: l => l.p.storyId === 'diode' || l.p.activeStage !==
      'build',
    show: s => s.openStory('diode')
  },
  {
    say: 'Most of the wave never comes back from the contact.  ' +
      'First tap Change substrate.',
    done: l => l.p.stack.wafer.id !== 'si-lossy',
    show: s => void s.commit('fix', 'Change substrate',
      Cmd.fixSubstrate(s.history.project), true)
  },
  {
    say: 'The line is quiet now, yet the wave still dies.  Tap ' +
      'Bridge the contact.',
    done: l => l.p.device.contact !== 'normal',
    show: s => void s.commit('fix', 'Bridge the contact',
      Cmd.fixContact(s.history.project), true)
  },
  {
    say: 'The standing wave is back.  Drag Frequency to 5.5 GHz ' +
      'and watch the teeth move.',
    done: l => Math.abs(l.p.intent.target_Hz - 5.5e9) < 2e6,
    show: s => void s.commit('edit', 'Frequency 5.5 GHz',
      Cmd.setTarget(s.history.project, 5.5e9))
  },
  {
    say: 'Tap Stamp & Wire.  It freezes the first mask.',
    done: l => l.p.activeStage !== 'build' &&
      l.p.mother.status === 'frozen',
    show: s => s.freeze()
  },
  {
    say: 'Pick the practice photo with the bubble.',
    done: l => l.p.stamp.source !== 'none',
    show: s => pickScene(s, 'bubble')
  },
  {
    say: 'Tap the four glowing crosses.  Hold to magnify.',
    done: l => l.p.stamp.marks_px.length === 4,
    show: s => {
      const l = s.now()
      const i = l.p.stamp.marks_px.length
      const at = expected(l, i)
      if (at) putMark(s, i, at, 30, true)
    }
  },
  {
    say: 'Tap Confirm the squares.  They check the map with marks ' +
      'it has not used.',
    done: l => l.p.stamp.checks_px.length === 2,
    show: s => confirmSquares(s, s.now())
  },
  {
    say: 'Tap the two exposed tabs.  A bridge grows from each pad.',
    done: l => contacts(l) >= 2,
    show: s => {
      if (s.history.project.patch.traces.length === 0) outlines(s)
      for (const p of ['T', 'B'] as const) {
        const at = practiceTarget(s.history.project, p)
        if (at && !s.history.project.patch.targets[p]) {
          putContact(s, s.now(), at, 10)
        }
      }
    }
  },
  {
    say: 'Drag the left wire into the bubble.  The old wire stays ' +
      'as a pencil line.',
    done: l => l.patch !== null && !l.patch.ok &&
      l.p.patch.waypoints.T.length > 0 ||
      l.p.activeStage === 'measure',
    show: s => void s.commit('route', 'Bend a wire',
      Cmd.setWaypoints(s.history.project, 'T', [INTO_BUBBLE]))
  },
  {
    say: 'A red candidate never replaces a valid wire.  Tap Route ' +
      'around it.',
    done: l => l.patch?.ok === true,
    show: s => {
      const i = s.now().issues.find(x => x.id === '10')
      if (i) s.applyFix(i)
    }
  },
  {
    say: 'Tap Measure & Learn.',
    done: l => l.p.activeStage === 'measure',
    show: s => acceptWires(s)
  },
  {
    say: 'Tap Simulate cooldown.  Two separate practice sweeps ' +
      'draw.',
    done: l => lastRun(l.p, 'device') !== null &&
      lastRun(l.p, 'witness') !== null,
    show: s => cooldown(s)
  },
  {
    say: 'Tap Compare.  The spectator fixes the line, so the rest ' +
      'is the device.',
    done: (l, s) => learnedNow(s, l) !== null,
    show: s => compare(s)
  }
]

let at = 0

export function restart(): void { at = 0 }

export function progress(l: Live, s: Store): number {
  while (at < STEPS.length && STEPS[at]?.done(l, s)) at++
  return at
}
