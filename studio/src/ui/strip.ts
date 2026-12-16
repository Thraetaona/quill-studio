// The lower strip.  Numbers, one linked plot and the next action.
import { decibel, drawPlot, phase } from '../draw/traces'
import type { Curve, Plot, View } from '../draw/traces'
import { C, size } from '../draw/view'
import type { ChannelModel, Study } from '../model/derive'
import { blockers } from '../layout/rules'
import { eng, trim } from '../model/units'
import { badge } from './controls'
import { button, h } from './dom'
import type { Child } from './dom'
import {
  CHANNEL, CHANNEL_COLOR, CHANNELS, compare, cooldown, lastFit,
  lastRun, learnedNow, pairProblems, shown, startNext
} from './measure'
import { PORT_NAME } from '../model/schema'
import {
  acceptWires, confirmSquares, expected, MARK_NAMES, nextMark,
  outlines, wantedPorts
} from './stamp'
import type { Live, Store } from './store'

const GHz = (f: number, n = 4): string =>
  (f / 1e9).toFixed(n - 1) + ' GHz'

const signed = (df: number): string => {
  const a = Math.abs(df)
  const t = a >= 1e6 ? trim(a / 1e6, 4) + ' MHz'
    : a >= 1e3 ? trim(a / 1e3, 3) + ' kHz' : trim(a, 3) + ' Hz'
  return (df < 0 ? '\u2212' : '+') + t
}

// Why the standing wave is gone, in one plain sentence.
export function deathNote(l: Live, s: Study): string {
  const m = s.device.mode
  if (l.p.device.contact === 'normal' && (!m || m.kc > m.ke)) {
    return 'Most of the wave never comes back from the contact.'
  }
  if (!m && s.junctionReason) return s.junctionReason + '.'
  if (!m) return s.device.reason + '.'
  return ''
}

function measured(s: Store, l: Live): Child {
  const c = s.ui.channel
  const r = lastRun(l.p, c)
  const f = lastFit(l.p, c)
  const m = (l.wired ?? l.s)[c].mode
  const row = (name: string, v: string): Child =>
    h('div', { class: 'small' }, h('span', { class: 'soft' },
      name + ' '), v)
  if (!r || !f) {
    return [
      h('small', { class: 'soft' }, CHANNEL[c] + ', model only'),
      h('div', { class: 'big' }, m ? GHz(m.f0) : 'No resonance'),
      r ? h('div', { class: 'small red' },
        (s.fitErrors.get(r.id) ?? 'Fitting') + '.') : null
    ]
  }
  return [
    h('small', { class: 'soft' }, CHANNEL[c] + ', ' +
      (f.synthetic ? 'practice fit ' : 'fit '), f.synthetic
      ? badge('Practice', 'synthetic') : null),
    h('div', { class: 'big' }, GHz(f.f0, 5)),
    row('Port Q', f.Qex === null ? 'unknown' : trim(f.Qex, 4)),
    row('Internal Q', f.Qi !== null ? trim(f.Qi, 4)
      : f.QiLower !== null ? 'above ' + trim(f.QiLower, 2)
        : 'unknown'),
    m ? row('From the model', signed(f.f0 - m.f0)) : null,
    f.good ? null : h('div', { class: 'small red' },
      f.gates[0] + '.')
  ]
}

function numbers(s: Store, l: Live): Child {
  if (l.p.activeStage === 'measure') return measured(s, l)
  const now = l.wired ?? l.s
  const m = now.device.mode
  const old = l.wired ? l.s.device.mode
    : s.before?.study.device.mode ?? null
  const note = deathNote(l, now)
  const built = l.p.patch.accepted && l.s.leadSource === 'routed'
  const pump = now.pump
  const row = (name: string, v: string): Child =>
    h('div', { class: 'small' }, h('span', { class: 'soft' },
      name + ' '), v)
  return [
    h('small', { class: 'soft' }, built ? 'As built, predicted'
      : l.rough ? 'Estimate while you drag' : 'If wired as drawn'),
    h('div', { class: 'big' }, m ? GHz(m.f0) : 'No resonance'),
    row('Target', GHz(l.p.intent.target_Hz) +
      (l.p.intent.tuneTo === 'control' ? ' (spectator)' : '')),
    note ? h('div', { class: 'small red' }, note) : null,
    m && old && Math.abs(m.f0 - old.f0) > 1
      ? row(l.wired ? 'From 100 pH trial' : 'From before',
        signed(m.f0 - old.f0)) : null,
    l.wired && l.patch?.lead_H ? row('Both wires',
      eng(l.patch.lead_H, 'H', 4)) : null,
    m ? row('Passive width', eng(m.kappa / (2 * Math.PI), 'Hz', 3))
      : null,
    m && pump.bandwidth_Hz ? row('Pumped width',
      eng(pump.bandwidth_Hz, 'Hz', 3) + ' at ' +
      trim(pump.gain_dB as number, 3) + ' dB') : null
  ]
}

// ----- plot -----

function band(m: ChannelModel, n: number): [number, number] | null {
  if (!m.mode) return null
  const w = n * m.mode.f0 / m.mode.Ql
  return [m.mode.f0 - w, m.mode.f0 + w]
}

export function buildRange(now: Study, old: Study | null):
  [number, number] {
  const a = band(now.device, 6)
  // A state without a pole shows the whole requested band.
  if (!a) return [4e9, 8e9]
  const b = old ? band(old.device, 2.5) : null
  if (old && !b) return [4e9, 8e9]
  return [
    Math.max(1e9, Math.min(a[0], b?.[0] ?? a[0])),
    Math.min(1.2e10, Math.max(a[1], b?.[1] ?? a[1]))
  ]
}

// Uniform samples plus a dense cluster on every resonance.
function grid(
  r: readonly [number, number], list: readonly ChannelModel[],
  n: number
): Float64Array {
  const f = new Set<number>()
  for (let i = 0; i <= n; i++) {
    f.add(r[0] + (r[1] - r[0]) * i / n)
  }
  for (const m of list) {
    if (!m.mode) continue
    const w = m.mode.f0 / m.mode.Ql
    for (let i = -80; i <= 80; i++) {
      const x = m.mode.f0 + w * 8 * Math.sinh(i / 27) /
        Math.sinh(80 / 27)
      if (x > r[0] && x < r[1]) f.add(x)
    }
  }
  return Float64Array.from(f).sort()
}

export class Strip {
  readonly s: Store
  canvas: HTMLCanvasElement | null = null
  private plot: Plot | null = null
  private view: View = 'phase'
  private memo: { key: unknown[]; v: Curve[] } =
    { key: [], v: [] }

  constructor(s: Store) { this.s = s }

  attach(c: HTMLCanvasElement): void {
    if (this.canvas === c) return
    this.canvas = c
    c.addEventListener('pointermove', e => {
      const p = this.plot
      if (!p || this.view === 'circle') return
      const b = c.getBoundingClientRect()
      const x = e.clientX - b.left
      if (x < p.box.x || x > p.box.x + p.box.w) return
      this.s.set({
        cursor: p.range[0] + (x - p.box.x) / p.box.w *
          (p.range[1] - p.range[0])
      })
    })
    c.addEventListener('pointerleave', () => {
      if (this.s.ui.cursor !== null) this.s.set({ cursor: null })
    })
  }

  private curves(l: Live): { v: Curve[]; range: [number, number] } {
    const s = this.s
    if (l.p.activeStage === 'measure') {
      const all = CHANNELS.map(c => ({ c, x: shown(s, l, c) }))
      return {
        v: all.flatMap(({ c, x }) => x.curves.filter(q =>
          x.run ? q.name !== 'Model' : true).map(q => ({
          ...q, color: q.name === 'Model' || q.dots
            ? CHANNEL_COLOR[c] : q.color,
          name: CHANNEL[c] + ', ' + q.name.toLowerCase()
        }))),
        range: [Math.min(...all.map(q => q.x.range[0])),
          Math.max(...all.map(q => q.x.range[1]))]
      }
    }
    const now = l.wired ?? l.s
    const old = l.wired ? l.s : s.before?.study ?? null
    const range = buildRange(now, old)
    const built = l.p.patch.accepted &&
      l.s.leadSource === 'routed'
    const key = [now.device, old?.device ?? null, range[0],
      range[1], built]
    if (!key.every((x, i) => x === this.memo.key[i])) {
      const f = grid(range, old ? [now.device, old.device]
        : [now.device], s.preview ? 80 : 400)
      const mk = (
        m: ChannelModel, name: string, color: string,
        dash: number[], width: number
      ): Curve => ({
        f, z: s.curve(m, f), name, color, dash, width, dots: false
      })
      const can = (m: ChannelModel): boolean =>
        m.reason === '' || m.load.LJ > 0 || m.topology !== 1
      const v: Curve[] = []
      if (old && can(old.device)) {
        v.push(mk(old.device, l.wired ? 'With the 100 pH trial'
          : 'Before', '#6B7F86', [7, 5], 1.6))
      }
      if (can(now.device)) {
        v.push(mk(now.device, built ? 'As built, predicted'
          : 'If wired as drawn', C.blue, built ? [] : [2, 4], 2.4))
      }
      this.memo = { key, v }
    }
    return { v: this.memo.v, range }
  }

  paint(l: Live): void {
    if (!this.canvas) return
    const { g, w, h: high } = size(this.canvas)
    if (w < 40 || high < 40) return
    const { v, range } = this.curves(l)
    const small = w < 260
    this.view = this.s.ui.plot
    const t = l.p.intent.target_Hz
    if (v.length === 0) {
      g.fillStyle = C.soft
      g.textAlign = 'center'
      g.font = '13px system-ui, sans-serif'
      g.fillText('No device model to plot yet.', w / 2, high / 2)
      this.plot = null
      return
    }
    if (high < 60) {
      this.plot = null
      spark(g, v, range, this.view === 'magnitude', w, high)
      return
    }
    this.plot = drawPlot(g, {
      x: small ? -46 : 6, y: small ? 0 : 26,
      w: small ? w + 58 : w - 12, h: small ? high + 30 : high - 26
    }, this.view, v, range, {
      cursor: this.s.ui.cursor, marks: l.p.activeStage ===
        'measure' ? [] : [{ f: t, name: 'Target', color: C.green }],
      legend: w >= 380
    })
  }
}

// The same curves without axes, under their name.
function spark(
  g: CanvasRenderingContext2D, v: readonly Curve[],
  range: readonly [number, number], mag: boolean,
  w: number, high: number
): void {
  const y = v.map(c => mag ? decibel(c.z) : phase(c.z))
  let lo = Infinity
  let hi = -Infinity
  for (const a of y) {
    for (const q of a) {
      lo = Math.min(lo, q)
      hi = Math.max(hi, q)
    }
  }
  const x0 = 84
  const k = (high - 12) / Math.max(1e-9, hi - lo)
  for (const [n, a] of y.entries()) {
    const c = v[n]
    if (!c) continue
    g.strokeStyle = c.color
    g.lineWidth = 1.5
    g.setLineDash(c.dash)
    g.beginPath()
    for (const [i, q] of a.entries()) {
      g.lineTo(x0 + (w - x0 - 8) * ((c.f[i] ?? 0) - range[0]) /
        (range[1] - range[0]), 6 + (hi - q) * k)
    }
    g.stroke()
  }
  g.setLineDash([])
  g.fillStyle = C.soft
  g.textAlign = 'left'
  g.textBaseline = 'middle'
  g.font = '13px system-ui, sans-serif'
  g.fillText(mag ? 'Magnitude' : 'Phase', 8, high / 2)
}

// ----- next action -----

export interface Action {
  label: string
  note: string
  run: (() => void) | null
}

export function nextAction(s: Store, l: Live): Action {
  const { p } = l
  const st = p.activeStage
  if (st === 'build') {
    const b = p.mother.status === 'frozen' ? []
      : blockers(l.issues, 'M')
    const wait = b.length > 0 && b.every(i => i.state === 'pending')
    return {
      label: 'Stamp & Wire',
      note: b.length ? wait ? 'Checking the mask'
        : b[0]?.message ?? '' : p.mother.status === 'frozen'
        ? 'The first mask is frozen' : 'Freezes the first mask',
      run: b.length ? null : () => void s.freeze()
    }
  }
  if (st === 'stamp') {
    const go = 'Measure & Learn'
    if (p.stamp.source === 'none') {
      return {
        label: go, run: null, note: 'Pick a photo of the stamp'
      }
    }
    const n = nextMark(p)
    if (n <= 6) {
      const sure = n >= 4 && p.stamp.source === 'practice' &&
        expected(l, n) !== null
      return sure ? {
        label: 'Confirm the squares',
        note: 'Independent check of the map',
        run: () => confirmSquares(s, l)
      } : {
        label: go, run: null, note: 'Click the ' + MARK_NAMES[n]
      }
    }
    const roles = new Set(p.patch.traces.map(t => t.role))
    if (!roles.has('top') || !roles.has('bottom')) {
      return p.stamp.source === 'practice' ? {
        label: 'Use the practice outlines', note: '', run: () => {
          outlines(s)
          s.set({ tool: 'contact', trace: null })
        }
      } : {
        label: go, run: null, note: 'Outline both plates'
      }
    }
    const t = wantedPorts(p).find(x => !p.patch.targets[x])
    if (t) {
      return {
        label: go, run: null, note: 'Click the exposed ' +
          PORT_NAME[t] + (t === 'G' ? ' area' : ' plate')
      }
    }
    if (p.patch.accepted) {
      return {
        label: go, note: 'These wires are in use',
        run: () => s.go('measure')
      }
    }
    const fail = blockers(l.issues, 'P')
      .find(i => i.state === 'fail')
    return l.patch?.ok && !fail ? {
      label: go, note: 'Uses these wires', run: () => acceptWires(s)
    } : {
      label: go, run: null, note: l.patchBusy ? 'Routing'
        : fail?.message ?? 'The wires are not complete'
    }
  }
  const busy = s.ui.busy !== ''
  if (!CHANNELS.every(c => lastRun(p, c))) {
    return {
      label: 'Simulate cooldown', note: 'Two practice sweeps',
      run: busy ? null : () => void cooldown(s)
    }
  }
  const v = learnedNow(s, l)
  const card = p.cards[p.cards.length - 1]
  if (card && !card.applied && v) {
    return {
      label: 'Start Chip #2', note: card.synthetic
        ? 'From the practice card' : 'From the new card',
      run: () => startNext(s, card)
    }
  }
  if (v?.ok) {
    return {
      label: 'Update card', note: 'For Chip #2',
      run: () => s.set({ sheet: 'card', step: 'chip2' })
    }
  }
  const bad = pairProblems(p)
  return bad.length ? {
    label: 'Compare', note: bad[0] ?? '', run: null
  } : {
    label: 'Compare', note: v ? v.reasons[0] ?? ''
      : 'One line, one device',
    run: busy || v ? null : () => void compare(s)
  }
}

const VIEWS: [View, string][] = [
  ['phase', 'Phase'], ['circle', 'Circle'],
  ['magnitude', 'Magnitude']
]

export function stripView(s: Store, l: Live, t: Strip): Child {
  const a = nextAction(s, l)
  const now = l.wired ?? l.s
  const flat = l.p.activeStage !== 'measure' && !now.device.mode
  return h('section', { class: 'strip', 'aria-label': 'Result' },
    h('div', { class: 'numbers', 'aria-live': 'off' },
      numbers(s, l)),
    h('div', { class: 'plot' },
      h('div', { class: 'views', role: 'group',
        'aria-label': 'Plot' }, VIEWS.map(([v, n]) => button(n,
        () => s.set({ plot: v }), {
          class: 'tiny', 'aria-pressed': String(s.ui.plot === v)
        }))),
      h('canvas', {
        key: 'strip', role: 'img', 'aria-label': flat
          ? 'No usable resonance between 4 and 8 GHz'
          : 'Reflection of the device line against frequency',
        ref: e => t.attach(e as HTMLCanvasElement)
      })),
    h('div', { class: 'act' },
      button(a.label, () => a.run?.(), {
        class: 'main', disabled: a.run === null,
        'data-next': true
      }), a.note ? h('small', { class: 'soft' }, a.note) : null))
}
