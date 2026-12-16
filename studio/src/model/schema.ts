// ProjectV1.  One immutable tree.  Field names carry their units.
import type {
  Ampere, Farad, Henry, Hz, Kelvin, Meter, Nm, Ohm, Rad, Tesla,
  Watts
} from './units'

export type Stage = 'build' | 'stamp' | 'measure'

export type Kind =
  | 'design' | 'measured' | 'published-measured'
  | 'published-model' | 'calibrated' | 'calculated' | 'bound'
  | 'synthetic' | 'unknown'

// Provenance of one number.
export interface Property {
  value: number | null
  unit: string
  kind: Kind
  sourceIds: string[]
  conditions: string
  uncertainty: number | null
  validRange: [number, number] | null
  revision: number
}

export type DeckId = 'P' | 'E' | 'L'
export type PinKind = 'off' | 'optical' | 'fine'
export type PinShape = 'square' | 'staircase'

export interface Wafer {
  id: 'si-high' | 'si-lossy' | 'sapphire'
  er: number
  thickness_m: Meter
}

export interface Film {
  id: string
  thickness_m: Meter
  sheet_H: Henry
}

export interface Stack {
  wafer: Wafer
  film: Film
  bridge: Film
  layers: string[]
  deckId: DeckId
  patchDeckId: DeckId
  materialId: string
  // Metal may cross intact hBN.  A process assumption.
  crossDielectric: boolean
}

export interface Intent {
  target_Hz: Hz
  externalBW_Hz: Hz
  field_T: Tesla
  tilt_rad: Rad
  Zreq_ohm: Ohm
  // Which resonance is placed on the target.
  tuneTo: 'device' | 'control'
}

export interface LineSpec {
  W_nm: Nm
  S_nm: Nm
  // A fixed centerline length, or null to follow the target.
  l_nm: Nm | null
  // A fixed coupler id, or null for the automatic choice.
  couplerId: string | null
  R0_ohm: Ohm
  Lbond_H: Henry
  Qline: number
  Qmeasured: boolean
  eeOverride: number | null
  pins: PinKind
  pinShape: PinShape
  pinStrip: boolean
}

export interface Gate {
  enabled: boolean
  voltage_V: number
  Cgt_F: Farad
  Cgb_F: Farad
  Cg0_F: Farad
  Ggate_S: number
  // Measured critical current against gate voltage.
  table: { V: number; Ic_A: Ampere }[]
  filterChecked: boolean
  insulatorQualified: boolean
}

export interface Device {
  kind: 'jj' | 'strip' | 'short'
  cardId: string
  I1_A: Ampere | null
  I2_A: Ampere
  delta_rad: Rad
  Ib_A: Ampere
  CJ_F: Farad
  Rp_ohm: Ohm
  Rc_ohm: Ohm
  contact: 'superconducting' | 'normal' | 'measured'
  strip_H: Henry
  // Two-lead total until a patch is routed.
  trialLead_H: Henry
  area_m2: number
  side_m: Meter
  dSelf_m: Meter | null
  dFlux_m: Meter | null
  lambdaL_m: Meter | null
  flake_m: Meter | null
  fieldModel: 'none' | 'uniform'
}

export interface Probes {
  kelvin: 'short' | 'contact'
  gate: boolean
}

export type Offset = [Nm, Nm]

export interface Placement {
  dut: Offset
  witness: Offset
  coupon: Offset
}

export interface Package {
  bonds: { id: string; arc_m: Meter; returns: number }[]
  viaPitch_m: Meter
  erBoard: number
  fMax_Hz: Hz
  anchored: boolean
}

// Every number needed to regenerate the first mask exactly.
export interface MotherSpec {
  W_nm: Nm
  S_nm: Nm
  l_nm: Nm
  couplerId: string
  witness_l_nm: Nm
  witnessCouplerId: string
  deckId: DeckId
  pins: PinKind
  pinShape: PinShape
  pinStrip: boolean
  kelvin: 'short' | 'contact'
  gate: boolean
  placement: Placement
}

export interface Mother {
  status: 'draft' | 'frozen'
  revision: number
  spec: MotherSpec | null
  geometryHash: string | null
  gdsHash: string | null
}

export type Pt = [number, number]
export type Port = 'T' | 'B' | 'G'
export const PORT_NAME: Record<Port, string> =
  { T: 'top', B: 'bottom', G: 'gate' }

export interface Stamp {
  source: 'none' | 'practice' | 'photo'
  scene: 'first' | 'bubble' | 'gate' | null
  imageHash: string | null
  width: number
  height: number
  quarterTurns: 0 | 1 | 2 | 3
  mirrored: boolean
  // TL, TR, BR, BL in chip orientation.
  marks_px: Pt[]
  key_px: Pt | null
  checks_px: Pt[]
  sigma_px: number
}

export interface Trace {
  id: string
  role: 'top' | 'bottom' | 'hbn' | 'bubble' | 'gate-tip'
  points_px: Pt[]
}

export interface Patch {
  motherHash: string | null
  imageHash: string | null
  traces: Trace[]
  // Chosen contact center in photo pixels, one per port.
  targets: Partial<Record<Port, Pt>>
  // Chip nm relative to the window center.
  waypoints: Record<Port, Pt[]>
  width_nm: Nm
  opening_nm: Nm
  capture_nm: Nm
  // Set when the routed pair replaced the trial lead value.
  accepted: boolean
}

export interface FridgeNode {
  id: string
  label: string
  T_K: Kelvin
  dB: number
  part: string
}

export interface Fridge {
  nodes: FridgeNode[]
  probe_W: Watts
  duty: number
  limit_n: number
  limitsId: string | null
  capacity_W: (number | null)[]
}

export interface PumpState {
  kind: 'off' | '4wm' | '3wm'
  gOverKappa: number
  calibrationId: string | null
}

export type Channel = 'witness' | 'device'

export interface Run {
  id: string
  channel: Channel
  origin: 'synthetic' | 'imported' | 'calibrated'
  name: string
  hash: string
  count: number
  R0_ohm: Ohm
  f_Hz: number[]
  re: number[]
  im: number[]
  T_K: Kelvin
  field_T: Tesla
  revision: number
  motherHash: string | null
  stress: string[]
  note: string
}

export interface FitRecord {
  id: string
  runId: string
  runHash: string
  channel: Channel
  synthetic: boolean
  f0: Hz
  Ql: number
  Qex: number | null
  Qi: number | null
  QiLower: number | null
  ke: number | null
  ki: number | null
  tau: number
  rms: number
  gates: string[]
  sigma: number[]
  covOut: number[]
  good: boolean
  band: [Hz, Hz]
}

export interface MaterialCard {
  id: string
  parentId: string | null
  name: string
  synthetic: boolean
  terminalL_H: Property
  seriesR_ohm: Property
  lineV: Property
  lineAlpha: Property
  Ic_A: Property
  traceHashes: string[]
  fitIds: string[]
  motherHash: string | null
  applied: boolean
}

export interface TravelerStep {
  id: string
  state: 'proposed' | 'ready' | 'running' | 'passed' | 'held' |
    'failed'
  started: string | null
  elapsed_s: number
  observed: string
  operator: string
}

export interface Traveler {
  mode: 'practice' | 'rehearsal' | 'approved'
  steps: TravelerStep[]
}

export interface Lineage {
  id: string
  revision: number
  motherHash: string | null
}

export interface Project {
  schema: 1
  id: string
  name: string
  storyId: string
  revision: number
  parent: Lineage | null
  purpose: 'design-study' | 'practice'
  activeStage: Stage
  intent: Intent
  stack: Stack
  line: LineSpec
  device: Device
  gate: Gate
  probes: Probes
  placement: Placement
  package: Package
  mother: Mother
  stamp: Stamp
  patch: Patch
  fridge: Fridge
  pump: PumpState
  runs: Run[]
  fits: FitRecord[]
  cards: MaterialCard[]
  traveler: Traveler
  assumptions: string[]
  acknowledged: string[]
}

// ----- validation of untrusted JSON -----

export class SchemaError extends Error {}

type Check = (x: unknown, at: string) => void

function bad(at: string, why: string): never {
  throw new SchemaError(at + ' ' + why)
}

export function num(lo = -Infinity, hi = Infinity): Check {
  return (x, at) => {
    if (typeof x !== 'number' || !Number.isFinite(x)) {
      bad(at, 'must be a finite number')
    }
    if (x < lo || x > hi) bad(at, 'is out of range')
  }
}

function int(lo = -5e9, hi = 5e9): Check {
  const n = num(lo, hi)
  return (x, at) => {
    n(x, at)
    if (!Number.isInteger(x)) bad(at, 'must be an integer')
  }
}

function text(max = 4000): Check {
  return (x, at) => {
    if (typeof x !== 'string' || x.length > max) {
      bad(at, 'must be short text')
    }
  }
}

const bool: Check = (x, at) => {
  if (typeof x !== 'boolean') bad(at, 'must be true or false')
}

function one(...v: readonly string[]): Check {
  return (x, at) => {
    if (typeof x !== 'string' || !v.includes(x)) {
      bad(at, 'has an unsupported value')
    }
  }
}

function opt(c: Check): Check {
  return (x, at) => { if (x !== null) c(x, at) }
}

function list(c: Check, max: number): Check {
  return (x, at) => {
    if (!Array.isArray(x) || x.length > max) {
      bad(at, 'must be a short list')
    }
    for (const [i, v] of (x as unknown[]).entries()) {
      c(v, at + '[' + i + ']')
    }
  }
}

// Every field must be present and no unknown field may be.
function shape(f: Record<string, Check>, partial = false): Check {
  return (x, at) => {
    if (typeof x !== 'object' || x === null || Array.isArray(x)) {
      bad(at, 'must be an object')
    }
    const o = x as Record<string, unknown>
    for (const key of Object.keys(o)) {
      if (!Object.hasOwn(f, key)) bad(at + '.' + key, 'is unknown')
    }
    for (const [key, c] of Object.entries(f)) {
      if (!Object.hasOwn(o, key)) {
        if (partial) continue
        bad(at + '.' + key, 'is missing')
      }
      c(o[key], at + '.' + key)
    }
  }
}

const hash: Check = (x, at) => {
  if (typeof x !== 'string' || !/^[0-9a-f]{64}$/.test(x)) {
    bad(at, 'must be a SHA-256 digest')
  }
}
const pos = num(0)
const pt: Check = (x, at) => {
  list(num(-1e7, 1e7), 2)(x, at)
  if ((x as unknown[]).length !== 2) bad(at, 'must be a point')
}
const offset = pt
const film = shape({
  id: text(), thickness_m: num(1e-10, 1e-5), sheet_H: num(0, 1e-8)
})
// Narrower than any tool here, and wider than any die.
const cut = int(100, 1e6)
// The stock couplers of layout/cells.ts.
const stock = one('F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8',
  'B10', 'B20', 'B30', 'B50')
const deck = one('P', 'E', 'L')
const pins = one('off', 'optical', 'fine')
const pinShape = one('square', 'staircase')
const kelvin = one('short', 'contact')
const placement = shape({
  dut: offset, witness: offset, coupon: offset
})
const property = shape({
  value: opt(num()), unit: text(40),
  kind: one('design', 'measured', 'published-measured',
    'published-model', 'calibrated', 'calculated', 'bound',
    'synthetic', 'unknown'),
  sourceIds: list(text(80), 64), conditions: text(),
  uncertainty: opt(num(0)), validRange: opt(list(num(), 2)),
  revision: int(0)
})

// A property whose value must also make physical sense.
function amount(lo: number, hi: number): Check {
  const value = opt(num(lo, hi))
  return (x, at) => {
    property(x, at)
    value((x as Property).value, at + '.value')
  }
}

const PROJECT = shape({
  schema: (x, at) => { if (x !== 1) bad(at, 'is unsupported') },
  id: text(80), name: text(200), storyId: text(40),
  revision: int(0),
  parent: opt(shape({
    id: text(80), revision: int(0), motherHash: opt(hash)
  })),
  purpose: one('design-study', 'practice'),
  activeStage: one('build', 'stamp', 'measure'),
  intent: shape({
    target_Hz: num(1e9, 2e10), externalBW_Hz: num(1e3, 1e9),
    field_T: num(0, 20), tilt_rad: num(0, 1.6),
    Zreq_ohm: num(1, 1000), tuneTo: one('device', 'control')
  }),
  stack: shape({
    wafer: shape({
      id: one('si-high', 'si-lossy', 'sapphire'), er: num(1, 100),
      thickness_m: num(1e-5, 1e-2)
    }),
    film, bridge: film, layers: list(text(200), 32),
    deckId: deck, patchDeckId: deck, materialId: text(80),
    crossDielectric: bool
  }),
  line: shape({
    W_nm: cut, S_nm: cut, l_nm: opt(int(1, 1e8)),
    couplerId: opt(stock), R0_ohm: num(1, 1000),
    Lbond_H: num(0, 1e-7), Qline: num(1, 1e9), Qmeasured: bool,
    eeOverride: opt(num(1, 100)), pins, pinShape, pinStrip: bool
  }),
  device: shape({
    kind: one('jj', 'strip', 'short'), cardId: text(80),
    I1_A: opt(num(-1, 1)), I2_A: num(-1, 1),
    delta_rad: num(-10, 10), Ib_A: num(-1, 1), CJ_F: num(0, 1e-9),
    Rp_ohm: num(1e-3, 1e15), Rc_ohm: num(0, 1e6),
    contact: one('superconducting', 'normal', 'measured'),
    strip_H: num(0, 1e-6), trialLead_H: num(0, 1e-6),
    area_m2: num(1e-18, 1e-6), side_m: num(1e-9, 1e-3),
    dSelf_m: opt(pos), dFlux_m: opt(pos), lambdaL_m: opt(pos),
    flake_m: opt(pos), fieldModel: one('none', 'uniform')
  }),
  gate: shape({
    enabled: bool, voltage_V: num(-1000, 1000), Cgt_F: pos,
    Cgb_F: pos, Cg0_F: pos, Ggate_S: pos,
    table: list(shape({ V: num(), Ic_A: pos }), 1000),
    filterChecked: bool, insulatorQualified: bool
  }),
  probes: shape({ kelvin, gate: bool }),
  placement,
  package: shape({
    bonds: list(shape({
      id: text(40), arc_m: pos, returns: int(0, 100)
    }), 64),
    viaPitch_m: pos, erBoard: num(1, 100), fMax_Hz: pos,
    anchored: bool
  }),
  mother: shape({
    status: one('draft', 'frozen'), revision: int(0),
    spec: opt(shape({
      W_nm: cut, S_nm: cut, l_nm: int(1, 1e8),
      couplerId: stock, witness_l_nm: int(1, 1e8),
      witnessCouplerId: stock, deckId: deck, pins, pinShape,
      pinStrip: bool, kelvin, gate: bool, placement
    })),
    geometryHash: opt(hash), gdsHash: opt(hash)
  }),
  stamp: shape({
    source: one('none', 'practice', 'photo'),
    scene: opt(one('first', 'bubble', 'gate')),
    imageHash: opt(hash), width: int(0, 1e5), height: int(0, 1e5),
    quarterTurns: int(0, 3), mirrored: bool,
    marks_px: list(pt, 4), key_px: opt(pt), checks_px: list(pt, 2),
    sigma_px: num(0, 100)
  }),
  patch: shape({
    motherHash: opt(hash), imageHash: opt(hash),
    traces: list(shape({
      id: text(80),
      role: one('top', 'bottom', 'hbn', 'bubble', 'gate-tip'),
      points_px: list(pt, 4096)
    }), 64),
    targets: shape({ T: pt, B: pt, G: pt }, true),
    waypoints: shape({
      T: list(pt, 64), B: list(pt, 64), G: list(pt, 64)
    }),
    width_nm: int(10, 1e5), opening_nm: int(10, 1e5),
    capture_nm: int(10, 1e5), accepted: bool
  }),
  fridge: shape({
    nodes: list(shape({
      id: text(40), label: text(80), T_K: num(0, 1000),
      dB: num(0, 200), part: text(400)
    }), 32),
    probe_W: num(0, 10), duty: num(0, 1), limit_n: num(0, 1e6),
    limitsId: opt(text(80)), capacity_W: list(opt(pos), 32)
  }),
  pump: shape({
    kind: one('off', '4wm', '3wm'), gOverKappa: num(0, 10),
    calibrationId: opt(text(80))
  }),
  runs: list(shape({
    id: text(80), channel: one('witness', 'device'),
    origin: one('synthetic', 'imported', 'calibrated'),
    name: text(300), hash, count: int(0, 1e6), R0_ohm: pos,
    f_Hz: list(num(), 1e6), re: list(num(), 1e6),
    im: list(num(), 1e6), T_K: pos, field_T: pos,
    revision: int(0), motherHash: opt(hash),
    stress: list(text(40), 8), note: text()
  }), 64),
  fits: list(shape({
    id: text(80), runId: text(80), runHash: hash,
    channel: one('witness', 'device'), synthetic: bool,
    f0: num(), Ql: num(), Qex: opt(num()), Qi: opt(num()),
    QiLower: opt(num()), ke: opt(num()), ki: opt(num()),
    tau: num(), rms: num(), gates: list(text(200), 16),
    sigma: list(num(), 8), covOut: list(num(), 36), good: bool,
    band: list(num(), 2)
  }), 64),
  cards: list(shape({
    id: text(80), parentId: opt(text(80)), name: text(200),
    synthetic: bool, terminalL_H: amount(0, 1e-6),
    seriesR_ohm: amount(0, 1e6), lineV: amount(1e6, 299792458),
    lineAlpha: amount(0, 1e6), Ic_A: amount(0, 1),
    traceHashes: list(hash, 8), fitIds: list(text(80), 8),
    motherHash: opt(hash), applied: bool
  }), 64),
  traveler: shape({
    mode: one('practice', 'rehearsal', 'approved'),
    steps: list(shape({
      id: text(40),
      state: one('proposed', 'ready', 'running', 'passed', 'held',
        'failed'),
      started: opt(text(40)), elapsed_s: pos, observed: text(),
      operator: text(120)
    }), 64)
  }),
  assumptions: list(text(400), 64),
  acknowledged: list(text(80), 256)
})

// References that a shape check alone cannot see.
function references(p: Project): void {
  const unique = (ids: string[], at: string): void => {
    if (new Set(ids).size !== ids.length) bad(at, 'repeats an id')
  }
  unique(p.runs.map(r => r.id), 'runs')
  unique(p.fits.map(r => r.id), 'fits')
  unique(p.cards.map(r => r.id), 'cards')
  for (const r of p.runs) {
    if (r.f_Hz.length !== r.count || r.re.length !== r.count ||
      r.im.length !== r.count) bad('runs.' + r.id, 'has a gap')
  }
  for (const f of p.fits) {
    const r = p.runs.find(x => x.id === f.runId)
    if (!r || r.hash !== f.runHash) {
      bad('fits.' + f.id, 'refers to a missing trace')
    }
    if (r.origin === 'synthetic' && !f.synthetic) {
      bad('fits.' + f.id, 'dropped its synthetic origin')
    }
  }
  const seen = new Set<string>()
  for (const c of p.cards) {
    if (c.parentId !== null && !seen.has(c.parentId)) {
      bad('cards.' + c.id, 'has no earlier parent')
    }
    for (const id of c.fitIds) {
      const f = p.fits.find(x => x.id === id)
      if (!f) bad('cards.' + c.id, 'refers to a missing fit')
      else if (f.synthetic && !c.synthetic) {
        bad('cards.' + c.id, 'dropped its synthetic origin')
      }
    }
    seen.add(c.id)
  }
  if (p.mother.status === 'frozen' &&
    (!p.mother.spec || !p.mother.geometryHash)) {
    bad('mother', 'is frozen without its geometry')
  }
}

export function parseProject(x: unknown): Project {
  PROJECT(x, 'project')
  const p = x as Project
  references(p)
  return p
}
