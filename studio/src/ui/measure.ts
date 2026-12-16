// Cooldown sweeps, fits and the next material card.
import { inferColumns, parseCsv, parseCsvTrace } from
  '../data/csv'
import type { ColumnMap } from '../data/csv'
import { sheetFrom } from '../data/inverse'
import type { Observed } from '../data/inverse'
import { flatten, pole } from '../data/pole'
import type { Stress } from '../data/simulate'
import {
  averageRepeats, resonances, selectBand, splitSweeps
} from '../data/sweep'
import type { Sweep } from '../data/sweep'
import {
  ImportError, MAX_BYTES, parseTouchstone
} from '../data/touchstone'
import type { Trace1 } from '../data/touchstone'
import type { Learned } from '../data/uncertainty'
import type { Curve } from '../draw/traces'
import { C } from '../draw/view'
import { hashJson, sha256 } from '../io/digest'
import { FIT_GATES } from '../kernel/abi'
import type { CircleFit } from '../kernel/physics'
import * as Cmd from '../model/commands'
import type { ChannelModel, Study } from '../model/derive'
import { property } from '../model/provenance'
import type {
  Channel, FitRecord, MaterialCard, Project, Property, Run
} from '../model/schema'
import { eng, trim } from '../model/units'
import type { CardView } from './build'
import {
  badge, check, choose, entry, kv, segmented
} from './controls'
import { button, h } from './dom'
import type { Child } from './dom'
import { newId } from './store'
import type { Live, Store } from './store'

export const CHANNEL: Record<Channel, string> =
  { witness: 'Spectator', device: 'Device' }
export const CHANNELS: readonly Channel[] = ['witness', 'device']

// Newest sweep of this chip.  A branch keeps the sweeps of its
// parent as records, never as its own data.
export function lastRun(p: Project, c: Channel): Run | null {
  const from = p.parent?.revision ?? -1
  const l = p.runs.filter(r => r.channel === c && r.revision > from)
  return l[l.length - 1] ?? null
}

export function lastFit(p: Project, c: Channel): FitRecord | null {
  const r = lastRun(p, c)
  const l = p.fits.filter(f => f.runId === r?.id)
  return l[l.length - 1] ?? null
}

// ----- one fit -----

const sweeps = new WeakMap<Run, Sweep[]>()

export function sweepsOf(r: Run): Sweep[] {
  let s = sweeps.get(r)
  if (!s) {
    s = splitSweeps({
      f: Float64Array.from(r.f_Hz), re: Float64Array.from(r.re),
      im: Float64Array.from(r.im), R0: r.R0_ohm, synthetic: false,
      channel: null, runId: null, notes: []
    })
    sweeps.set(r, s)
  }
  return s
}

// The longest monotone sweep of a file.
export function mainSweep(r: Run): Sweep {
  return sweepsOf(r).reduce((a, b) =>
    b.rows.length > a.rows.length ? b : a)
}

export function gateList(bits: number): string[] {
  return FIT_GATES.filter((_, i) => bits & (1 << i))
}

// The stored record of a fit, with every reason it failed.
export function fitRecord(
  id: string, r: Run, z: CircleFit, rows: Float64Array
): FitRecord {
  const gates = gateList(z.gates)
  if (z.status !== 0) gates.push('The fit did not converge')
  const n = rows.length / 3
  const width = z.f0 / z.Ql
  if (resonances(rows, width).length > 1) {
    gates.push('More than one resonance in this band')
  }
  const sc = Math.sqrt(z.covFit[18] as number)
  const at = (i: number): number =>
    Math.sqrt(Math.max(0, z.covOut[7 * i] as number))
  // A bound replaces Qi when the loss is not resolved.
  const weak = 2 - z.Cr <= 3 * sc
  const ki = z.ki
  const top = (ki ?? 0) + 2 * Math.max(at(5),
    sc / 2 * 2 * Math.PI * width)
  return {
    id, runId: r.id, runHash: r.hash, channel: r.channel,
    synthetic: r.origin === 'synthetic', f0: z.f0, Ql: z.Ql,
    Qex: z.Qex, Qi: weak ? null : z.Qi,
    QiLower: weak && top > 0 ? 2 * Math.PI * z.f0 / top : null,
    ke: z.ke, ki: weak ? null : ki, tau: z.tau,
    rms: z.rms / Math.hypot(z.Br, z.Bi), gates,
    sigma: [0, 1, 2, 3, 4, 5].map(at),
    covOut: Array.from(z.covOut), good: gates.length === 0,
    band: [rows[0] as number, rows[3 * n - 3] as number]
  }
}

async function fitRun(
  s: Store, r: Run, band: readonly [number, number] | null
): Promise<{ z: CircleFit; rows: Float64Array }> {
  const rows = selectBand(mainSweep(r), band)
  const z = await s.x.submit('fit', r.revision,
    { rows, prior: null, robust: false }, 'fit-' + r.channel)
  return { z, rows }
}

const words = (e: unknown): string =>
  e instanceof Error ? e.message : String(e)

// Fit one run and keep the record in the project.
export async function refit(s: Store, r: Run): Promise<void> {
  const band = s.ui.band[r.channel] ?? null
  s.fitErrors.delete(r.id)
  try {
    const { z, rows } = await fitRun(s, r, band)
    const p = s.history.project
    if (!p.runs.includes(r)) return
    s.fits.set(r.id, z)
    const f = fitRecord(newId('f'), r, z, rows)
    s.commit('fit', 'Fit the ' + CHANNEL[r.channel].toLowerCase(),
      Cmd.addFit(p, f))
  } catch (e) {
    s.fits.delete(r.id)
    s.fitErrors.set(r.id, words(e))
    s.say(words(e))
    s.onChange()
  }
}

// After a project is opened the fitted curves are rebuilt.
const asked = new WeakSet<Run>()

export function wantFits(s: Store): void {
  for (const c of CHANNELS) {
    const r = lastRun(s.history.project, c)
    const f = lastFit(s.history.project, c)
    if (!r || !f || s.fits.has(r.id) || s.fitErrors.has(r.id) ||
      asked.has(r)) continue
    asked.add(r)
    fitRun(s, r, f.band).then(({ z }) => {
      s.fits.set(r.id, z)
      s.onChange()
    }, (e: unknown) => {
      s.fitErrors.set(r.id, words(e))
      s.onChange()
    })
  }
}

// ----- practice cooldown -----

export const STRESS: [Stress, string][] = [
  ['second-pole', 'A second resonance'],
  ['spike', 'One bad sample'],
  ['ripple', 'A cable ripple']
]

export async function cooldown(s: Store): Promise<void> {
  const l = s.now()
  const p = s.history.project
  const model = l.wired ?? l.s
  s.set({ busy: 'Cooling down', error: '' })
  const runs: Run[] = []
  const fits: FitRecord[] = []
  const curves: [string, CircleFit][] = []
  const errors: [string, string][] = []
  const full = s.ui.full
  const stress = s.ui.stress as Stress[]
  try {
    for (const c of CHANNELS) {
      const m = model[c]
      const index = p.runs.filter(r => r.channel === c).length
      const t = await s.x.submit('simulate', p.revision, {
        channel: c, line: m.line, load: m.load,
        topology: m.topology, mode: m.mode, full, stress,
        runIndex: index, points: 1601
      }, 'simulate-' + c)
      const bytes = new Uint8Array(3 * 8 * t.f.length)
      for (const [i, a] of [t.f, t.re, t.im].entries()) {
        bytes.set(new Uint8Array(a.buffer, a.byteOffset,
          a.byteLength), i * 8 * t.f.length)
      }
      const r: Run = {
        id: newId('r'), channel: c, origin: 'synthetic',
        name: 'Practice ' + CHANNEL[c].toLowerCase() + ' ' +
          (index + 1), hash: await sha256(bytes), count: t.f.length,
        R0_ohm: m.line.R0, f_Hz: Array.from(t.f),
        re: Array.from(t.re), im: Array.from(t.im), T_K: 0.015,
        field_T: p.intent.field_T, revision: p.revision,
        motherHash: p.mother.geometryHash, stress: [...stress],
        note: t.note
      }
      runs.push(r)
      if (!t.usable) {
        errors.push([r.id, 'No usable resonance'])
        continue
      }
      try {
        const { z, rows } = await fitRun(s, r, null)
        curves.push([r.id, z])
        fits.push(fitRecord(newId('f'), r, z, rows))
      } catch (e) {
        errors.push([r.id, words(e)])
      }
    }
  } catch (e) {
    s.fail(e)
    return
  }
  const now = s.history.project
  if (now.id !== p.id) {
    s.set({ busy: '' })
    return
  }
  for (const [k, v] of curves) s.fits.set(k, v)
  for (const [k, v] of errors) s.fitErrors.set(k, v)
  s.ui = { ...s.ui, busy: '', band: {}, cursor: null, card: 'fit' }
  s.commit('run', 'Simulate cooldown', {
    ...now, runs: [...now.runs, ...runs],
    fits: [...now.fits, ...fits]
  })
}

// ----- imported sweeps -----

export interface Answer {
  channel?: Channel | null
  map?: ColumnMap | null
  average?: boolean
}

export async function importTrace(
  s: Store, name: string, bytes: Uint8Array<ArrayBuffer>,
  a: Answer = {}
): Promise<void> {
  const ask = (
    why: 'channel' | 'columns' | 'repeat', header: string[] = []
  ): void => {
    s.set({
      busy: '', ask: {
        name, bytes, why, header, channel: a.channel ?? null,
        map: a.map ?? null, average: a.average ?? false
      }
    })
  }
  s.set({ busy: 'Reading ' + name, error: '', ask: null })
  try {
    if (bytes.length > MAX_BYTES) {
      throw new ImportError(0, 'The file is larger than 64 MiB')
    }
    const text = new TextDecoder('utf-8', { fatal: true })
      .decode(bytes)
    let t: Trace1
    if (/\.csv$/i.test(name)) {
      if (!a.map) {
        const head = parseCsv(text)[0] ?? []
        if (!inferColumns(head)) {
          ask('columns', head)
          return
        }
      }
      t = parseCsvTrace(text, a.map ?? undefined)
    } else if (/\.s\d+p$/i.test(name) && !/\.s1p$/i.test(name)) {
      throw new ImportError(0,
        'Only one-port reflection files can be fitted')
    } else t = parseTouchstone(text)
    if (a.average) t = averageRepeats(t)
    const channel = a.channel ?? t.channel
    if (!channel) {
      ask('channel')
      return
    }
    a.channel = channel
    if (new Set(t.f).size !== t.f.length) {
      let rising = true
      for (let i = 1; i < t.f.length; i++) {
        if (t.f[i] === t.f[i - 1]) rising = false
      }
      if (!rising) {
        ask('repeat')
        return
      }
    }
    const hash = await sha256(bytes)
    const p = s.history.project
    const r: Run = {
      id: newId('r'), channel,
      origin: t.synthetic ? 'synthetic' : 'imported', name, hash,
      count: t.f.length, R0_ohm: t.R0, f_Hz: Array.from(t.f),
      re: Array.from(t.re), im: Array.from(t.im),
      T_K: t.synthetic ? 0.015 : 0, field_T: t.synthetic
        ? p.intent.field_T : 0,
      revision: p.revision, motherHash: p.mother.geometryHash,
      stress: [], note: [
        ...t.notes.slice(0, 8), a.average
          ? 'Repeated frequencies averaged' : ''
      ].filter(Boolean).join('  ').slice(0, 3900)
    }
    const parts = sweepsOf(r)
    if (parts.length > 1) {
      r.note = (parts.length + ' sweeps in this file, the longest ' +
        'is fitted.  ' + r.note).slice(0, 3900)
    }
    s.assets.set(hash, { name, type: 'text/plain', bytes })
    s.ui = {
      ...s.ui, busy: '', channel, card: 'fit',
      band: { ...s.ui.band, [channel]: undefined }
    }
    if (s.commit('run', 'Import ' + name, Cmd.addRun(p, r))) {
      await refit(s, lastRun(s.history.project, channel) as Run)
    }
  } catch (e) {
    s.fail(e instanceof TypeError
      ? Error('This file is not UTF-8 text') : e)
  }
}

export async function importFile(
  s: Store, f: File, channel: Channel | null
): Promise<void> {
  if (f.size > MAX_BYTES) {
    s.fail(Error('The file is larger than 64 MiB'))
    return
  }
  await importTrace(s, f.name, new Uint8Array(
    await f.arrayBuffer()), { channel })
}

// Conditions a file cannot state by itself.
export function setCondition(
  p: Project, id: string, x: Partial<Pick<Run, 'T_K' | 'field_T'>>
): Project {
  return {
    ...p, runs: p.runs.map(r => r.id === id ? { ...r, ...x } : r)
  }
}

// ----- compare -----

export function pairProblems(p: Project): string[] {
  const out: string[] = []
  const runs = CHANNELS.map(c => lastRun(p, c))
  const fits = CHANNELS.map(c => lastFit(p, c))
  for (const [i, c] of CHANNELS.entries()) {
    const f = fits[i]
    if (!runs[i]) out.push('No ' + CHANNEL[c].toLowerCase() +
      ' sweep yet')
    else if (!f) out.push('The ' + CHANNEL[c].toLowerCase() +
      ' has no fit')
    else if (!f.good) out.push('The ' + CHANNEL[c].toLowerCase() +
      ' fit failed: ' + f.gates[0])
    else if (f.Qi === null) out.push('The ' +
      CHANNEL[c].toLowerCase() + ' loss is only a bound')
  }
  const [a, b] = runs
  if (a && b) {
    if (a.origin !== b.origin) {
      out.push('One sweep is practice data and one is not')
    }
    if (a.T_K === 0 || b.T_K === 0) {
      out.push('Enter the temperature of both sweeps')
    } else if (Math.abs(a.T_K / b.T_K - 1) > 0.05) {
      out.push('The two sweeps have different temperatures')
    }
    if (a.field_T !== b.field_T) {
      out.push('The two sweeps have different fields')
    }
    if (a.motherHash !== b.motherHash) {
      out.push('The two sweeps belong to different chips')
    }
  }
  return out
}

function observed(f: FitRecord): Observed {
  const w = 2 * Math.PI * f.f0
  const c = (i: number): number => f.covOut[i] as number
  return {
    f0: f.f0, loss: (f.ki as number) / w, Qex: f.Qex,
    cov: [c(0), c(5) / w, c(30) / w, c(35) / (w * w)]
  }
}

export function pairKey(p: Project, m: Study): string {
  return hashJson([
    CHANNELS.map(c => lastFit(p, c)?.id ?? null), m.witness.line,
    m.device.line, m.device.load, p.device.kind, p.device.I2_A,
    p.device.Ib_A
  ])
}

export async function compare(s: Store): Promise<void> {
  const l = s.now()
  const p = s.history.project
  const m = l.wired ?? l.s
  const w = lastFit(p, 'witness')
  const d = lastFit(p, 'device')
  const bad = pairProblems(p)
  if (!w || !d || bad.length) {
    s.learnError = bad[0] ?? 'Two fits are needed'
    s.set({ card: 'learn' })
    return
  }
  s.learnError = ''
  s.set({ busy: 'Comparing the pair', card: 'learn' })
  const key = pairKey(p, m)
  try {
    const value = await s.x.submit('learn', p.revision, {
      inverse: {
        witness: observed(w), device: observed(d),
        lineW: m.witness.line, lineD: m.device.line,
        load: m.device.load, fixed: 'C',
        sinusoidal: p.device.kind === 'jj' && p.device.I2_A === 0,
        Ib: p.device.Ib_A, junction: p.device.kind === 'jj' &&
          m.junction !== null,
        // The practice model uses one attenuation for both lines.
        lossPower: w.synthetic ? 0 : 1
      },
      draws: 512, seed: 0x51c311, CJrange: 0.2, leadRange: 0.2
    })
    s.learned = { key, value }
    s.say('Comparison ready')
  } catch (e) {
    s.learned = null
    s.learnError = words(e)
  }
  s.set({ busy: '' })
}

export function learnedNow(s: Store, l: Live): Learned | null {
  return s.learned && s.learned.key ===
    pairKey(l.p, l.wired ?? l.s) ? s.learned.value : null
}

export interface Change {
  name: string
  from: string
  to: string
  range: string
}

const half = (x: { lo: number; hi: number }): number =>
  (x.hi - x.lo) / 2

// The new card keeps bounds as bounds and cites both traces.
export function makeCard(
  p: Project, v: Learned, id: string
): MaterialCard {
  const w = lastFit(p, 'witness') as FitRecord
  const d = lastFit(p, 'device') as FitRecord
  const run = lastRun(p, 'device') as Run
  const sim = w.synthetic || d.synthetic
  const kind = sim ? 'synthetic' : 'calculated'
  const where = eng(run.T_K, 'K', 3) + ', ' + run.field_T + ' T, ' +
    'near ' + trim(d.f0 / 1e9, 5) + ' GHz'
  const prop = (
    value: number | null, unit: string, sigma: number | null,
    note: string, bound = false
  ): Property => property(value, unit, bound ? 'bound' : kind, {
    uncertainty: sigma, conditions: where + (note ? '.  ' + note
      : ''), revision: p.revision, validRange: [d.band[0], d.band[1]]
  })
  const parent = p.cards[p.cards.length - 1] ?? null
  return {
    id, parentId: parent?.id ?? null,
    name: 'Chip #' + (p.cards.length + 2) + ' card',
    synthetic: sim,
    terminalL_H: prop(v.best.Lterm, 'H', half(v.Lterm),
      'Whole series inductance, leads included'),
    seriesR_ohm: v.best.bound
      ? prop(v.best.rUpper, 'ohm', null, 'Upper bound on all ' +
        'series loss', true)
      : prop(v.best.R, 'ohm', Math.max(half(v.R), v.Rsystematic
        ? half({ lo: v.Rsystematic[0], hi: v.Rsystematic[1] }) : 0),
      'All series loss together, not one contact'),
    lineV: prop(v.best.v, 'm/s', half(v.v),
      'Capacitance per length held at its design value'),
    lineAlpha: prop(v.best.alpha, '1/m', half(v.alpha), ''),
    Ic_A: v.best.Ic === null
      ? property(null, 'A', 'unknown', {
        conditions: 'Needs a bias sweep'
      })
      : prop(v.best.Ic, 'A', v.LJsystematic
        ? half({
          lo: v.best.Ic * (v.best.LJ as number) /
            v.LJsystematic[1],
          hi: v.best.Ic * (v.best.LJ as number) /
            v.LJsystematic[0]
        }) : v.Ic ? half(v.Ic) : null,
      'If the current-phase relation is a sine, with the stated ' +
        'CJ, Rp and leads'),
    traceHashes: [w.runHash, d.runHash], fitIds: [w.id, d.id],
    motherHash: p.mother.geometryHash, applied: false
  }
}

export function cardChanges(
  p: Project, l: Study, c: MaterialCard
): Change[] {
  const old = p.cards.find(x => x.id === c.parentId) ?? null
  const row = (
    name: string, from: number | null, x: Property, unit: string
  ): Change => ({
    name, from: eng(from, unit, 4),
    to: (x.kind === 'bound' ? 'at most ' : '') +
      eng(x.value, unit, 4),
    range: x.uncertainty === null ? '' : '\u00b1 ' +
      eng(x.uncertainty, unit, 2)
  })
  const jj = p.device.kind === 'jj'
  return [
    row('Wave speed on the line', old?.lineV.value ?? l.cross.v,
      c.lineV, 'm/s'),
    row('Line loss', old?.lineAlpha.value ?? l.device.line.alpha,
      c.lineAlpha, '1/m'),
    row('Series inductance at the end', old?.terminalL_H.value ??
      l.lead_H + (jj ? l.junction?.LJ ?? 0 : p.device.strip_H),
    c.terminalL_H, 'H'),
    row('Series loss at the end', old?.seriesR_ohm.value ??
      p.device.Rc_ohm, c.seriesR_ohm, '\u03a9'),
    ...(c.Ic_A.value === null ? [] : [row('Critical current',
      old?.Ic_A.value ?? p.device.I1_A, c.Ic_A, 'A')])
  ]
}

export function createCard(s: Store): void {
  const l = s.now()
  const v = learnedNow(s, l)
  if (!v) return
  const p = s.history.project
  const c = makeCard(p, v, newId('m'))
  s.ui = { ...s.ui, sheet: null }
  s.commit('card', c.synthetic ? 'Add a practice card for Chip #2'
    : 'Update the material card', Cmd.addCard(p, c), true)
}

// A new branch that starts from one card.  The measured chip, its
// sweeps and the parent card stay in the history.
export function startNext(s: Store, c: MaterialCard): void {
  const p = s.history.project
  const l = s.now()
  const sheet = c.lineV.value === null ? null
    : sheetFrom(l.s.cross, c.lineV.value)
  if (sheet === null) {
    s.note('This wave speed needs a negative film inductance.  ' +
      'Check the cross section first.')
    return
  }
  const jj = p.device.kind === 'jj'
  const L = c.terminalL_H.value
  const lead = l.s.lead_H
  const next: Project = {
    ...p, name: 'QuILL Chip #2',
    stack: {
      ...p.stack, materialId: c.id,
      film: { ...p.stack.film, sheet_H: sheet }
    },
    line: {
      ...p.line, l_nm: null, couplerId: null,
      Qmeasured: !c.synthetic, Qline: c.lineAlpha.value
        ? Math.PI * p.intent.target_Hz /
          (c.lineV.value as number * c.lineAlpha.value)
        : p.line.Qline
    },
    device: {
      ...p.device, cardId: c.id,
      Rc_ohm: c.seriesR_ohm.value ?? p.device.Rc_ohm,
      contact: p.device.contact === 'normal' ? 'normal'
        : c.synthetic ? p.device.contact : 'measured',
      ...(jj && c.Ic_A.value !== null ? { I1_A: c.Ic_A.value }
        : {}),
      ...(p.device.kind === 'strip' && L !== null
        ? { strip_H: Math.max(0, L - lead) } : {}),
      trialLead_H: lead
    },
    cards: p.cards.map(x => x.id === c.id
      ? { ...x, applied: true } : x),
    assumptions: [
      ...p.assumptions.filter(x => !/^(Critical|Line Q)/.test(x)),
      (c.synthetic ? 'Practice card ' : 'Card ') + c.name +
        ' sets the film, the loss and the device'
    ]
  }
  s.ui = { ...s.ui, card: 'line', sheet: null }
  s.commit('fork', 'Start Chip #2', Cmd.fork(next, p, newId('q')),
    true)
}

// ----- curves -----

const line = (
  f: ArrayLike<number>, z: ArrayLike<number>, name: string,
  color: string, dash: number[] = [], width = 2, dots = false
): Curve => ({ f, z, name, color, dash, width, dots })

export interface Shown {
  run: Run | null
  fit: CircleFit | null
  error: string
  curves: Curve[]
  residual: Curve[]
  range: [number, number]
}

export const CHANNEL_COLOR: Record<Channel, string> =
  { witness: C.green, device: C.blue }

let memo: { key: unknown[]; v: Shown } | null = null
const held = new Map<Channel, { key: unknown[]; v: Shown }>()

// Measured samples over their own baseline, the fit and the model.
export function shown(s: Store, l: Live, c: Channel): Shown {
  const r = lastRun(l.p, c)
  const z = r ? s.fits.get(r.id) ?? null : null
  const f = lastFit(l.p, c)
  const m = (l.wired ?? l.s)[c]
  const key = [r, z, f, m]
  memo = held.get(c) ?? null
  if (memo && memo.key.every((x, i) => x === key[i])) return memo.v
  const v = build(s, r, z, f, m, c)
  held.set(c, { key, v })
  return v
}

function spanOf(m: ChannelModel): [number, number] {
  if (!m.mode) return [4e9, 8e9]
  const w = 8 * m.mode.f0 / m.mode.Ql
  return [m.mode.f0 - w, m.mode.f0 + w]
}

function build(
  s: Store, r: Run | null, z: CircleFit | null,
  f: FitRecord | null, m: ChannelModel, c: Channel
): Shown {
  const color = CHANNEL_COLOR[c]
  const model = (lo: number, hi: number): Curve => {
    const x = Float64Array.from({ length: 401 }, (_, i) =>
      lo + (hi - lo) * i / 400)
    const q = m.mode
    return line(x, q ? pole(x, q.f0, q.Ql, 2 * q.ke / q.kappa, 0)
      : s.curve(m, x), 'Model', C.amber, [2, 4], 2)
  }
  if (!r) {
    const range = spanOf(m)
    return {
      run: null, fit: null, error: '', curves: [model(...range)],
      residual: [], range
    }
  }
  const sweep = mainSweep(r)
  const n = sweep.rows.length / 3
  const x = new Float64Array(n)
  const y = new Float64Array(2 * n)
  for (let i = 0; i < n; i++) {
    x[i] = sweep.rows[3 * i] as number
    y[2 * i] = sweep.rows[3 * i + 1] as number
    y[2 * i + 1] = sweep.rows[3 * i + 2] as number
  }
  const range: [number, number] = [x[0] as number,
    x[n - 1] as number]
  const name = r.origin === 'synthetic' ? 'Practice data'
    : 'Imported data'
  if (!z || !f) {
    return {
      run: r, fit: null, error: s.fitErrors.get(r.id) ?? '',
      curves: [line(x, y, name + ', raw', color, [], 1.5, true)],
      residual: [], range
    }
  }
  const b = {
    Br: z.Br, Bi: z.Bi, m: z.m, tau: z.tau, lo: f.band[0],
    hi: f.band[1]
  }
  const data = flatten(x, y, b)
  const a = x.findIndex(q => q >= f.band[0])
  const k = z.curve.length / 2
  const xf = x.subarray(a, a + k)
  const fitted = flatten(xf, z.curve, b)
  const diff = new Float64Array(2 * k)
  for (let i = 0; i < 2 * k; i++) {
    diff[i] = (data[2 * a + i] as number) - (fitted[i] as number)
  }
  return {
    run: r, fit: z, error: '', range, curves: [
      line(x, data, name, color, [], 1.5, true),
      line(xf, fitted, 'Fit', C.ink, [], 1.6),
      model(...range)
    ],
    residual: [line(xf, diff, 'Data minus fit', color, [], 1, true)]
  }
}

// ----- cards -----

function runRow(s: Store, r: Run): Child {
  const bare = r.origin === 'imported'
  return h('div', { class: 'rows', key: r.id },
    h('div', { class: 'row' },
      h('b', { class: 'small grow' }, CHANNEL[r.channel]),
      r.origin === 'synthetic' ? badge('Practice', 'synthetic')
        : badge('Imported')),
    h('p', { class: 'small soft' }, r.name + ', ' +
      r.count.toLocaleString('en-US') + ' points' +
      (r.stress.length ? ', stress test' : '')),
    bare ? [
      entry(s, {
        id: 'T-' + r.id, label: 'Temperature', unit: 'mK',
        value: r.T_K === 0 ? null : r.T_K * 1e3, min: 1,
        max: 300000, set: (p, v) =>
          setCondition(p, r.id, { T_K: v / 1e3 })
      }),
      entry(s, {
        id: 'B-' + r.id, label: 'Field', unit: 'T',
        value: r.field_T, min: 0, max: 20, set: (p, v) =>
          setCondition(p, r.id, { field_T: v })
      })
    ] : null)
}

export function pickTrace(c: Channel | null): void {
  const i = document.getElementById('trace-file') as
    HTMLInputElement | null
  if (!i) return
  i.dataset['channel'] = c ?? ''
  i.click()
}

function sweepsCard(s: Store, l: Live): Child {
  const runs = CHANNELS.map(c => lastRun(l.p, c))
    .filter((r): r is Run => r !== null)
  const t = s.ui.stress
  return [
    button('Simulate cooldown', () => void cooldown(s), {
      class: 'main', disabled: s.ui.busy !== ''
    }),
    check('Full circuit', s.ui.full, v => s.set({ full: v })),
    h('details', null, h('summary', { class: 'small' },
      'Practice faults'), STRESS.map(([id, name]) => check(name,
      t.includes(id), v => s.set({
        stress: v ? [...t, id] : t.filter(x => x !== id)
      })))),
    CHANNELS.map(c => h('div', { class: 'drop', key: 'drop-' + c },
      'Drop ' + CHANNEL[c].toLowerCase() + ' .s1p or .csv',
      button('Choose', () => pickTrace(c), { class: 'plain' }))),
    runs.map(r => runRow(s, r))
  ]
}

// Value with one standard deviation in matching digits.
export function withError(x: number, e: number): string {
  if (!(e > 0)) return trim(x, 6)
  const d = Math.max(1, Math.min(10, Math.ceil(Math.log10(
    Math.abs(x) / e)) + 2))
  return trim(x, d) + ' \u00b1 ' + trim(e, 2)
}

export function fitRows(f: FitRecord): Child {
  const e = (i: number): number => f.sigma[i] ?? 0
  return h('div', { class: 'rows' },
    kv('Frequency', withError(f.f0 / 1e9, e(0) / 1e9) + ' GHz',
      'From the center of the phase turn'),
    kv('Loaded Q', withError(f.Ql, e(1)),
      'From the width of the phase turn'),
    kv('Port Q', f.Qex === null ? 'unknown'
      : withError(f.Qex, e(2)), 'From the size of the circle'),
    f.Qi === null
      ? kv('Internal Q', f.QiLower === null ? 'unknown'
        : 'above ' + trim(f.QiLower, 2),
      'The loss is below what this sweep resolves')
      : kv('Internal Q', withError(f.Qi, e(3)),
        'From the gap between the circle and a unit circle'))
}

function fitCard(s: Store, l: Live): Child {
  const c = s.ui.channel
  const r = lastRun(l.p, c)
  const f = lastFit(l.p, c)
  const error = r ? s.fitErrors.get(r.id) : ''
  return [
    segmented<Channel>('Show', c, [['witness', 'Spectator'],
      ['device', 'Device']], v => s.set({ channel: v })),
    !r ? h('p', { class: 'small soft' }, 'No sweep yet.') : null,
    r?.origin === 'synthetic' ? badge('Practice', 'synthetic')
      : null,
    error ? h('p', { class: 'small red' }, error + '.') : null,
    f && !error ? fitRows(f) : null,
    f && !error ? f.gates.map(g => h('p', {
      class: 'small red'
    }, g + '.')) : null,
    f?.good && !error ? h('p', { class: 'small green' },
      'All fit checks pass.') : null,
    r ? h('p', { class: 'small soft' }, r.note) : null,
    r && s.ui.band[c] ? button('Use the whole sweep', () => {
      s.set({ band: { ...s.ui.band, [c]: undefined } })
      void refit(s, r)
    }, { class: 'plain' }) : null,
    r ? h('p', { class: 'small soft' },
      'Drag across a plot to fit a narrower band.') : null
  ]
}

const span = (
  x: { lo: number; hi: number }, unit: string
): string => eng(x.lo, unit, 4) + ' to ' + eng(x.hi, unit, 4)

export function learnRows(v: Learned): Child {
  const b = v.best
  return h('div', { class: 'rows' },
    kv('Wave speed', eng(b.v, 'm/s', 5), span(v.v, 'm/s')),
    kv('Line Q', trim(b.Qline, 4), 'Shared by both lines'),
    kv('End inductance', eng(b.Lterm, 'H', 4), span(v.Lterm, 'H')),
    b.bound
      ? kv('End loss', 'at most ' + eng(b.rUpper, '\u03a9', 3),
        'An upper bound on all series loss')
      : kv('End loss', eng(b.R, '\u03a9', 4), span(v.R, '\u03a9') +
        (v.Rsystematic ? '.  Other loss law: ' + span({
          lo: v.Rsystematic[0], hi: v.Rsystematic[1]
        }, '\u03a9') : '')),
    b.LJ !== null ? kv('Junction inductance', eng(b.LJ, 'H', 4),
      b.LJreason + (v.LJsystematic ? '.  With 20% on CJ and the ' +
        'leads: ' + span({
          lo: v.LJsystematic[0], hi: v.LJsystematic[1]
        }, 'H') : '')) : null,
    b.Ic !== null ? kv('Critical current', eng(b.Ic, 'A', 4),
      'Only if the current-phase relation is a sine') : null)
}

function learnCard(s: Store, l: Live): Child {
  const v = learnedNow(s, l)
  const bad = pairProblems(l.p)
  const c = l.p.cards[l.p.cards.length - 1]
  return [
    bad.length ? h('p', { class: 'small soft' }, bad[0] + '.')
      : null,
    s.learnError && !bad.length ? h('p', { class: 'small red' },
      s.learnError + '.') : null,
    button('Compare', () => void compare(s), {
      class: v ? 'plain' : 'main',
      disabled: bad.length > 0 || s.ui.busy !== ''
    }),
    v ? learnRows(v) : null,
    v && !v.ok ? v.reasons.map(x =>
      h('p', { class: 'small red' }, x + '.')) : null,
    v?.ok ? button('Update 2D Material Card for Chip #2', () =>
      s.set({ sheet: 'card', step: 'chip2' }), { class: 'main' })
      : null,
    c && !c.applied ? button('Start ' + c.name.replace(/ card$/, '') +
      ' from ' + (c.synthetic ? 'the practice card' : 'this card'),
    () => startNext(s, c), { class: 'fix' }) : null
  ]
}

export function measureCards(s: Store, l: Live): CardView[] {
  const n = CHANNELS.filter(c => lastRun(l.p, c)).length
  const f = lastFit(l.p, s.ui.channel)
  const v = learnedNow(s, l)
  return [
    {
      id: 'sweeps', title: 'Sweeps', value: n ? n + ' of 2' : '',
      body: () => sweepsCard(s, l)
    },
    {
      id: 'fit', title: 'Fit', value: f ? f.good
        ? trim(f.f0 / 1e9, 5) + ' GHz' : 'failed' : '',
      body: () => fitCard(s, l)
    },
    {
      id: 'learn', title: 'Learn', value: v
        ? eng(v.best.Lterm, 'H', 4) : '',
      body: () => learnCard(s, l)
    }
  ]
}

// ----- questions about one file -----

export function askSheet(s: Store): Child {
  const a = s.ui.ask
  if (!a) return null
  const go = (x: Answer): void => {
    void importTrace(s, a.name, a.bytes, {
      channel: a.channel, map: a.map, average: a.average, ...x
    })
  }
  if (a.why === 'channel') {
    return [
      h('p', null, 'Which line does ' + a.name + ' belong to?'),
      h('div', { class: 'row' }, CHANNELS.map(c =>
        button(CHANNEL[c], () => go({ channel: c }),
          { class: 'main' })))
    ]
  }
  if (a.why === 'repeat') {
    return [
      h('p', null, a.name + ' repeats some frequencies.  They can ' +
        'be averaged as complex numbers if every sweep used the ' +
        'same bias.'),
      h('div', { class: 'row' }, button('Average them', () =>
        go({ average: true }), { class: 'main' }),
      button('Cancel', () => s.set({ ask: null })))
    ]
  }
  const m: ColumnMap = a.map ?? {
    f: 0, a: 1, b: 2, fScale: 1e9, format: 'DB', angle: 'deg'
  }
  const put = (x: Partial<ColumnMap>): void =>
    s.set({ ask: { ...a, map: { ...m, ...x } } })
  const cols = a.header.map((t, i): [string, string] =>
    [String(i), (i + 1) + ': ' + (t || 'blank').slice(0, 40)])
  return [
    h('p', null, 'Say what the columns of ' + a.name + ' hold.'),
    choose('col-f', 'Frequency', String(m.f), cols,
      v => put({ f: Number(v) })),
    choose('col-u', 'Unit', String(m.fScale), [['1', 'Hz'],
      ['1000', 'kHz'], ['1000000', 'MHz'], ['1000000000', 'GHz']],
    v => put({ fScale: Number(v) })),
    choose('col-k', 'Kind', m.format, [
      ['RI', 'Real and imaginary'], ['MA', 'Magnitude and angle'],
      ['DB', 'Decibels and angle']], v => put({ format: v })),
    choose('col-a', 'First value', String(m.a), cols,
      v => put({ a: Number(v) })),
    choose('col-b', 'Second value', String(m.b), cols,
      v => put({ b: Number(v) })),
    m.format === 'RI' ? null : choose('col-g', 'Angle', m.angle,
      [['deg', 'Degrees'], ['rad', 'Radians']],
      v => put({ angle: v })),
    h('div', { class: 'row' }, button('Read the file', () =>
      go({ map: m }), {
      class: 'main', disabled: new Set([m.f, m.a, m.b]).size < 3
    }), button('Cancel', () => s.set({ ask: null })))
  ]
}
