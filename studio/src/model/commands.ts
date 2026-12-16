// Pure edits of a project.  settle() applies the invalidation
// rules once, so no caller can forget them.
import { buildMother, geometryHash } from '../layout/mother'
import { canonical } from '../io/digest'
import { coupler } from '../layout/cells'
import { film, wafer } from './presets'
import { EMPTY_PATCH, EMPTY_STAMP } from './presets'
import type {
  FitRecord, MaterialCard, MotherSpec, Patch, Port, Project, Pt,
  Run, Stamp, Stage, Trace, Wafer
} from './schema'
import type { Study } from './derive'

const same = (a: unknown, b: unknown): boolean =>
  a === b || canonical(a) === canonical(b)

// Inputs that shape the first mask.
function maskInputs(p: Project): unknown {
  const { R0_ohm, Lbond_H, Qline, Qmeasured, eeOverride, ...line } =
    p.line
  void [R0_ohm, Lbond_H, Qline, Qmeasured, eeOverride]
  return {
    f: p.intent.target_Hz, bw: p.intent.externalBW_Hz,
    tune: p.intent.tuneTo, wafer: p.stack.wafer,
    film: p.stack.film, deck: p.stack.deckId, line,
    probes: p.probes, placement: p.placement
  }
}

function photo(s: Stamp): unknown {
  return [s.source, s.imageHash, s.width, s.height]
}

function pose(s: Stamp): unknown {
  return [s.quarterTurns, s.mirrored]
}

function clicks(s: Stamp): unknown {
  return [s.marks_px, s.key_px, s.checks_px, s.sigma_px]
}

export interface Settled { project: Project; forked: boolean }

export function settle(
  a: Project, b: Project, newId: () => string
): Settled {
  let q = b
  let forked = false
  if (a.mother.status === 'frozen' && q.mother === a.mother &&
    q.id === a.id && !same(maskInputs(a), maskInputs(q))) {
    q = fork(q, a, newId())
    forked = true
  }
  if (!same(photo(a.stamp), photo(q.stamp)) ||
    !same(pose(a.stamp), pose(q.stamp))) {
    // Raw pixels refer to one image in one orientation.
    q = {
      ...q,
      stamp: {
        ...q.stamp,
        marks_px: same(clicks(a.stamp), clicks(q.stamp)) ? []
          : q.stamp.marks_px,
        key_px: same(clicks(a.stamp), clicks(q.stamp)) ? null
          : q.stamp.key_px,
        checks_px: same(clicks(a.stamp), clicks(q.stamp)) ? []
          : q.stamp.checks_px
      },
      patch: {
        ...q.patch, targets: {},
        traces: same(a.patch.traces, q.patch.traces) ? []
          : q.patch.traces,
        waypoints: { T: [], B: [], G: [] }, accepted: false,
        imageHash: q.stamp.imageHash
      }
    }
  } else if (!same(a.stamp.marks_px, q.stamp.marks_px) &&
    q.stamp.checks_px.length) {
    // A new registration needs fresh independent checks.
    q = {
      ...q, stamp: { ...q.stamp, checks_px:
        same(a.stamp.checks_px, q.stamp.checks_px) ? []
          : q.stamp.checks_px }
    }
  }
  if (a.stack.patchDeckId !== q.stack.patchDeckId) {
    q = {
      ...q, stamp: { ...q.stamp, checks_px: [] },
      patch: { ...q.patch, accepted: false }
    }
  }
  const route = (p: Project): unknown => {
    const { accepted, ...rest } = p.patch
    void accepted
    return [rest, clicks(p.stamp), p.stack.crossDielectric,
      p.stack.bridge]
  }
  if (q.patch.accepted && a.patch.accepted &&
    !same(route(a), route(q))) {
    q = { ...q, patch: { ...q.patch, accepted: false } }
  }
  if (a.patch.accepted !== q.patch.accepted &&
    q.traveler.mode === 'approved') {
    q = { ...q, traveler: { ...q.traveler, mode: 'rehearsal' } }
  }
  return { project: q, forked }
}

// A new branch that cites the frozen one and starts unfrozen.
export function fork(
  next: Project, from: Project, id: string
): Project {
  return {
    ...next, id,
    parent: {
      id: from.id, revision: from.revision,
      motherHash: from.mother.geometryHash
    },
    mother: {
      status: 'draft', revision: from.mother.revision + 1,
      spec: null, geometryHash: null, gdsHash: null
    },
    stamp: { ...EMPTY_STAMP }, patch: { ...EMPTY_PATCH },
    activeStage: 'build'
  }
}

// ----- build -----

export function setTarget(p: Project, f: number): Project {
  return {
    ...p, intent: { ...p.intent, target_Hz: f },
    line: { ...p.line, l_nm: null }
  }
}

export function setBandwidth(p: Project, bw: number): Project {
  return {
    ...p, intent: { ...p.intent, externalBW_Hz: bw },
    line: { ...p.line, couplerId: null }
  }
}

export function setField(p: Project, B: number): Project {
  return { ...p, intent: { ...p.intent, field_T: B } }
}

export function setTilt(p: Project, rad: number): Project {
  return { ...p, intent: { ...p.intent, tilt_rad: rad } }
}

export function setWafer(p: Project, id: Wafer['id'], Q: number):
  Project {
  return {
    ...p, stack: { ...p.stack, wafer: wafer(id) },
    line: { ...p.line, Qline: Q, Qmeasured: false }
  }
}

export function setFilm(p: Project, id: string): Project {
  return { ...p, stack: { ...p.stack, film: film(id) } }
}

// Same wafer name, same line, only the loss is replaced.
export function fixSubstrate(p: Project): Project {
  return setWafer(p,
    p.stack.wafer.id === 'sapphire' ? 'sapphire' : 'si-high', 1e5)
}

export function fixContact(p: Project): Project {
  return {
    ...p,
    device: {
      ...p.device, Rc_ohm: 2e-4, contact: 'superconducting'
    }
  }
}

export function setDevice(
  p: Project, d: Partial<Project['device']>
): Project {
  return { ...p, device: { ...p.device, ...d } }
}

export function setLine(
  p: Project, l: Partial<Project['line']>
): Project {
  return { ...p, line: { ...p.line, ...l } }
}

export function setProbes(
  p: Project, x: Partial<Project['probes']>
): Project {
  return { ...p, probes: { ...p.probes, ...x } }
}

export function setStage(p: Project, s: Stage): Project {
  return { ...p, activeStage: s }
}

export function freezeMother(
  p: Project, spec: MotherSpec, gdsHash: string | null
): Project {
  buildMother(spec)
  return {
    ...p,
    mother: {
      status: 'frozen', revision: p.mother.revision, spec,
      geometryHash: geometryHash(spec), gdsHash
    }
  }
}

// Retarget the port to the internal loss with stock couplers.
export function matchDip(p: Project, s: Study): Project {
  const m = s.device.mode
  if (!m || !(m.ki > 0)) return p
  return setBandwidth(p, m.ki / (2 * Math.PI))
}

export function couplerName(id: string): string {
  return coupler(id).label
}

// ----- stamp -----

export function setStamp(
  p: Project, s: Partial<Stamp>
): Project {
  return { ...p, stamp: { ...p.stamp, ...s } }
}

export function setPatch(
  p: Project, s: Partial<Patch>
): Project {
  return { ...p, patch: { ...p.patch, ...s } }
}

export function putTrace(p: Project, t: Trace): Project {
  const rest = p.patch.traces.filter(x => x.id !== t.id)
  return setPatch(p, { traces: [...rest, t] })
}

export function setTarget2(
  p: Project, port: Port, at: Pt
): Project {
  return setPatch(p, {
    targets: { ...p.patch.targets, [port]: at }
  })
}

export function setWaypoints(
  p: Project, port: Port, w: Pt[]
): Project {
  return setPatch(p, {
    waypoints: { ...p.patch.waypoints, [port]: w }
  })
}

// ----- measure -----

export function addRun(p: Project, r: Run): Project {
  return { ...p, runs: [...p.runs, r] }
}

// The newest fit of one run replaces the older one.
export function addFit(p: Project, f: FitRecord): Project {
  return { ...p, fits: [...p.fits, f] }
}

export function addCard(p: Project, c: MaterialCard): Project {
  return { ...p, cards: [...p.cards, c] }
}

// ----- warnings -----

export function acknowledge(p: Project, key: string): Project {
  if (p.acknowledged.includes(key)) return p
  return { ...p, acknowledged: [...p.acknowledged, key] }
}
