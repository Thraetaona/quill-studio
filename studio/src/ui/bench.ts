// The main canvas.  It shows the chip, the photo or the plots, and
// turns pointer work into previews and single commits.
import { drawDie, drawLens, pickPart, polyline } from
  '../draw/die'
import { decibel, drawPlot, phase } from '../draw/traces'
import type { Frame, Plot, View } from '../draw/traces'
import { C, calm, Camera, FONT, scaleBar, size, tag } from
  '../draw/view'
import type { Box } from '../draw/view'
import { coupler, DIE, meander, rect, TEETH } from '../layout/cells'
import { LANDING, PAD } from '../layout/patch'
import type { PatchResult } from '../layout/patch'
import { mapPoint } from '../layout/register'
import type { Issue } from '../layout/rules'
import { snapEdge } from '../draw/microscope'
import * as Cmd from '../model/commands'
import { DECKS } from '../model/deck'
import { lengthRange } from '../model/derive'
import type { Port, Project, Pt } from '../model/schema'
import { eng, trim } from '../model/units'
import { CHANNEL, CHANNEL_COLOR, lastRun, refit, shown } from
  './measure'
import {
  closeTrace, expected, MARK_NAMES, MARK_SHORT, nextMark,
  practiceTarget, putContact, putMark, wantedPorts
} from './stamp'
import { choices, FAN, GAP, HOLD, ROW, SNAP, snap } from './choices'
import type { Choice } from './choices'
import type { CardId, Live, Store } from './store'

type G = CanvasRenderingContext2D

const PART_CARD: [RegExp, CardId][] = [
  [/^(line|coupler)/, 'line'], [/^launch/, 'fridge'],
  [/^(window|land|marks|vernier)/, 'device'],
  [/^(coupon|gate|short)/, 'probes'], [/^crosses/, 'film']
]

export const SOCKET: Partial<Record<CardId, string>> = {
  field: 'die', film: 'die', line: 'line-dut', device: 'window',
  probes: 'coupon', fridge: 'launch-dut'
}

export function cardOf(part: string): CardId | null {
  return PART_CARD.find(([r]) => r.test(part))?.[1] ?? null
}

interface Carry {
  card: CardId
  at: Pt
  // The project when the gesture began.
  base: Project
  socket: Box | null
  on: boolean
  list: Choice[]
  // Top left corner of the list, once it is open.
  fan: Pt | null
  pick: Choice | null
}

interface Handle {
  kind: 'way' | 'contact' | 'mark'
  port: Port
  i: number
}

type Drag =
  | { kind: 'pan' }
  | { kind: 'lens'; from: Pt }
  | { kind: 'part'; base: Project; y: number }
  | { kind: 'mark'; i: number }
  | { kind: 'handle'; h: Handle; base: Project; fresh: boolean }
  | { kind: 'band'; view: number; f0: number; f1: number }

const ROLE_INK: Record<string, string> = {
  top: '#0B6C80', bottom: '#9A4C14', hbn: '#6A5AA0',
  bubble: C.red, 'gate-tip': C.amber
}

export class Bench {
  readonly s: Store
  private readonly draws: () => void
  canvas: HTMLCanvasElement | null = null
  readonly die = new Camera(-1)
  readonly photo = new Camera(1)
  space = false
  active: Handle | null = null
  // Card being carried over the chip.
  carry: Carry | null = null
  private key = ''
  private home = true
  private drag: Drag | null = null
  private moved = false
  private at: Pt = [0, 0]
  private down: Pt = [0, 0]
  private touch = false
  private over: Pt | null = null
  private readonly fingers = new Map<number, Pt>()
  private pencil: PatchResult | null = null
  private pencilKey = ''
  private plots: { plot: Plot; view: View }[] = []
  private lensBox: Box | null = null
  // The part that was selected last, and when.
  private raised: { part: string | null; at: number } =
    { part: null, at: -1e9 }
  // Canvas height when a pinch began.
  private pinched: number | null = null
  private w = 1
  private h = 1

  constructor(s: Store, draws: () => void) {
    this.s = s
    this.draws = draws
    this.die.min = 2e-5
    this.die.max = 2
    this.photo.min = 0.05
    this.photo.max = 40
  }

  attach(c: HTMLCanvasElement): void {
    if (this.canvas === c) return
    this.canvas = c
    c.addEventListener('pointerdown', e => this.onDown(e))
    c.addEventListener('pointermove', e => this.onMove(e))
    c.addEventListener('pointerup', e => this.onUp(e))
    c.addEventListener('pointercancel', () => this.stop())
    c.addEventListener('pointerleave', () => {
      if (!this.drag) {
        this.over = null
        if (this.s.ui.hover) this.s.set({ hover: null })
      }
    })
    c.addEventListener('dblclick', e => this.onDouble(e))
    c.addEventListener('wheel', e => this.onWheel(e),
      { passive: false })
    c.addEventListener('contextmenu', e => e.preventDefault())
  }

  // ----- views -----

  private mode(l: Live): 'die' | 'photo' | 'plots' {
    const a = l.p.activeStage
    if (a === 'measure') return 'plots'
    return a === 'stamp' && l.p.stamp.source !== 'none' &&
      this.s.photo ? 'photo' : 'die'
  }

  private get cam(): Camera {
    return this.mode(this.s.now()) === 'photo' ? this.photo
      : this.die
  }

  private homeBox(l: Live): Box {
    if (this.mode(l) === 'photo') {
      const p = this.s.photo
      return [0, 0, p?.width ?? 1, p?.height ?? 1]
    }
    if (l.p.activeStage === 'stamp') {
      return rect(l.model.host[0], l.model.host[1], 230000, 230000)
    }
    return [0, 0, DIE, DIE]
  }

  private setInset(): void {
    const w = this.w
    const open = this.s.ui.inspector && w >= 760 ? 392 : 0
    const l = w >= 1100 ? 256 : w >= 760 ? 76 : 0
    // A pinch grows the canvas without moving the drawing.
    const b = (w >= 760 ? 0 : 88) + (this.pinched === null ? 0
      : Math.max(0, this.h - this.pinched))
    for (const c of [this.die, this.photo]) {
      c.w = w
      c.h = this.h
      c.inset = { l, t: 0, r: open, b }
    }
  }

  private margin(): number {
    return this.w >= 760 ? 48 : 12
  }

  fitHome(): void {
    const l = this.s.now()
    this.home = true
    this.cam.glide(this.homeBox(l), this.draws,
      this.mode(l) === 'photo' ? 16 : this.margin())
  }

  // Bring one part, or one card's socket, to the middle.
  focus(part: string): void {
    const l = this.s.now()
    if (this.mode(l) !== 'die') return
    const b = part === 'die' ? null
      : l.model.parts.find(q => q.id === part)?.box
    if (!b) {
      this.fitHome()
      return
    }
    this.home = false
    const g = Math.max(20000, (b[2] - b[0]) * 0.06)
    this.die.glide([b[0] - g, b[1] - g, b[2] + g, b[3] + g],
      this.draws)
  }

  zoomBy(f: number): void {
    this.home = false
    this.cam.zoom(this.cam.mid(), f)
    this.draws()
  }

  // Where a floating note about one issue belongs.
  anchor(i: Issue, l: Live): Pt | null {
    const m = this.mode(l)
    if (m === 'plots') return null
    const box = l.model.parts.find(q => q.id === i.part)?.box
    const at: Pt | null = i.at ? [i.at[0], i.at[1]] : box
      ? [(box[0] + box[2]) / 2, box[1]] : null
    if (!at) return null
    if (m === 'die') return this.die.screen(at)
    const V = l.patch?.reg.Hinv ?? l.lastPatch?.reg.Hinv
    if (!V) return null
    return this.photo.screen(mapPoint(V, [
      at[0] - l.model.host[0], at[1] - l.model.host[1]]))
  }

  // ----- pointer -----

  private point(e: MouseEvent): Pt {
    const r = this.canvas?.getBoundingClientRect()
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)]
  }

  private reach(): number { return this.touch ? 22 : 12 }

  private onWheel(e: WheelEvent): void {
    e.preventDefault()
    const l = this.s.now()
    if (this.mode(l) === 'plots') return
    this.home = false
    const step = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 400
      : 1
    this.cam.zoom(this.point(e), Math.exp(-e.deltaY * step *
      (e.ctrlKey ? 0.01 : 0.0016)))
    this.draws()
  }

  private onDown(e: PointerEvent): void {
    this.touch = e.pointerType === 'touch'
    const at = this.point(e)
    this.fingers.set(e.pointerId, at)
    try {
      this.canvas?.setPointerCapture(e.pointerId)
    } catch { /* the pointer is already gone */ }
    this.canvas?.focus({ preventScroll: true })
    if (this.fingers.size === 2) {
      // A second finger always means pan and zoom.
      this.s.cancel()
      this.drag = { kind: 'pan' }
      this.moved = true
      return
    }
    this.at = this.down = at
    this.moved = false
    const l = this.s.now()
    const m = this.mode(l)
    if (m === 'plots') {
      const n = this.plotAt(at)
      if (n >= 0) {
        const f = this.freqAt(n, at)
        this.drag = { kind: 'band', view: n, f0: f, f1: f }
      }
      return
    }
    if (e.button === 1 || this.space) {
      this.drag = { kind: 'pan' }
      return
    }
    if (e.button !== 0) return
    this.drag = m === 'die' ? this.dieDown(at, l)
      : this.photoDown(at, l)
    this.draws()
  }

  private dieDown(at: Pt, l: Live): Drag {
    const b = this.lensBox
    if (b && at[0] > b[0] && at[0] < b[2] && at[1] > b[1] &&
      at[1] < b[3]) {
      return { kind: 'lens', from: [at[0] - b[0], at[1] - b[1]] }
    }
    const part = pickPart(l.model, this.die, at, this.reach() / 2)
    if (part && part === this.s.ui.part &&
      part.startsWith('line-') && l.p.activeStage === 'build') {
      return {
        kind: 'part', base: this.s.history.project,
        y: this.die.world(at)[1]
      }
    }
    return { kind: 'pan' }
  }

  private photoDown(at: Pt, l: Live): Drag | null {
    const { tool } = this.s.ui
    if (tool === 'marks') {
      const near = this.markAt(at, l)
      const i = near >= 0 ? near : Math.min(this.s.ui.mark, 6)
      if (near < 0 && i > nextMark(l.p)) return null
      if (near < 0 && nextMark(l.p) > 6 && this.s.ui.mark > 6) {
        return null
      }
      return { kind: 'mark', i }
    }
    if (tool === 'trace' || tool === 'contact') return null
    const h = this.handleAt(at, l)
    if (h) {
      this.active = h
      this.keepPencil(l)
      return {
        kind: 'handle', h, base: this.s.history.project,
        fresh: false
      }
    }
    const w = this.wireAt(at, l)
    if (w) {
      this.active = w
      this.keepPencil(l)
      return {
        kind: 'handle', h: w, base: this.s.history.project,
        fresh: true
      }
    }
    return tool === 'pan' ? { kind: 'pan' } : null
  }

  private keepPencil(l: Live): void {
    this.pencil = l.patch?.ok ? l.patch : l.lastPatch
    this.pencilKey = l.p.stamp.imageHash ?? ''
  }

  private onMove(e: PointerEvent): void {
    const at = this.point(e)
    if (this.fingers.has(e.pointerId)) {
      if (this.fingers.size === 2) {
        this.pinch(e.pointerId, at)
        return
      }
      this.fingers.set(e.pointerId, at)
    }
    const d = this.drag
    const old = this.at
    this.at = at
    this.over = at
    if (!d) {
      this.hover(at)
      return
    }
    if (!this.moved && Math.hypot(at[0] - this.down[0],
      at[1] - this.down[1]) < 4) return
    this.moved = true
    const s = this.s
    if (d.kind === 'pan') {
      this.home = false
      this.cam.pan(at[0] - old[0], at[1] - old[1])
      this.draws()
    } else if (d.kind === 'lens') {
      s.set({ lens: [at[0] - d.from[0], at[1] - d.from[1]] })
    } else if (d.kind === 'part') {
      s.show(this.stretch(d.base, this.die.world(at)[1] - d.y))
    } else if (d.kind === 'mark') this.draws()
    else if (d.kind === 'band') {
      d.f1 = this.freqAt(d.view, at)
      s.set({ cursor: d.f1 })
    } else {
      const q = this.moveHandle(d, at, e.altKey)
      if (q) s.show(q)
    }
  }

  private pinch(id: number, at: Pt): void {
    const [a, b] = [...this.fingers.entries()]
    if (!a || !b) return
    const o = a[0] === id ? b[1] : a[1]
    const was = this.fingers.get(id) as Pt
    const gap = (p: Pt): number =>
      Math.max(12, Math.hypot(p[0] - o[0], p[1] - o[1]))
    const mid: Pt = [(at[0] + o[0]) / 2, (at[1] + o[1]) / 2]
    const c = this.cam
    this.home = false
    if (this.pinched === null) {
      this.pinched = this.h
      this.shrink(true)
    }
    c.pan((at[0] - was[0]) / 2, (at[1] - was[1]) / 2)
    c.zoom(mid, gap(at) / gap(was))
    this.fingers.set(id, at)
    this.draws()
  }

  // On a phone the plot becomes a sparkline while two fingers move.
  private shrink(on: boolean): void {
    if (!on) this.pinched = null
    document.getElementById('app')?.toggleAttribute('data-pinch',
      on)
    this.draws()
  }

  private onUp(e: PointerEvent): void {
    const two = this.fingers.size === 2
    this.fingers.delete(e.pointerId)
    if (two) {
      this.shrink(false)
      // Lifting one finger never leaves a stray click.
      this.drag = null
      return
    }
    const at = this.point(e)
    this.at = at
    const d = this.drag
    this.drag = null
    const s = this.s
    const l = s.now()
    const m = this.mode(l)
    if (e.button === 2) return
    if (!d) {
      if (m === 'photo' && !this.moved) this.photoClick(at, l, e)
      this.draws()
      return
    }
    if (d.kind === 'mark') {
      const p = this.photo.world(at)
      const ph = s.photo
      if (ph && p[0] >= 0 && p[1] >= 0 && p[0] < ph.width &&
        p[1] < ph.height) {
        putMark(s, d.i, p, this.reach() * 2 / this.photo.k,
          !e.altKey)
        this.active = { kind: 'mark', port: 'T', i: d.i }
      } else s.note('Click inside the photo')
    } else if (d.kind === 'handle') {
      if (this.moved && s.preview) {
        const q = s.preview
        s.commit(d.h.kind === 'contact' ? 'contact' : 'route',
          d.h.kind === 'contact' ? 'Move a contact'
            : 'Bend a wire', q)
      } else s.cancel()
    } else if (d.kind === 'part') {
      if (this.moved && s.preview) {
        const q = s.preview
        s.commit('edit', 'Line ' + trim((q.line.l_nm ?? 0) / 1e6,
          5) + ' mm', q)
      }
    } else if (d.kind === 'lens') {
      if (!this.moved) this.focus('window')
    } else if (d.kind === 'band') {
      if (this.moved && Math.abs(d.f1 - d.f0) > 0) {
        const c = s.ui.channel
        const r = lastRun(s.history.project, c)
        const band: [number, number] = [Math.min(d.f0, d.f1),
          Math.max(d.f0, d.f1)]
        s.set({ band: { ...s.ui.band, [c]: band } })
        if (r) void refit(s, r)
      } else s.set({ cursor: d.f0 })
    } else if (!this.moved && m === 'die') this.pick(at, l)
    this.draws()
  }

  private stop(): void {
    this.fingers.clear()
    this.shrink(false)
    this.drag = null
    this.s.cancel()
    this.draws()
  }

  // Escape restores the state before the gesture.
  escape(): boolean {
    if (this.drag) {
      this.stop()
      return true
    }
    const u = this.s.ui
    if (u.trace) {
      this.s.set({ trace: null, tool: 'pan' })
      return true
    }
    if (this.s.preview) {
      this.s.cancel()
      return true
    }
    return false
  }

  private pick(at: Pt, l: Live): void {
    const part = pickPart(l.model, this.die, at, this.reach())
    const card = part ? cardOf(part) : null
    this.s.set({
      part, ...(card && l.p.activeStage === 'build' ? { card } : {})
    })
    const name = l.model.parts.find(q => q.id === part)?.label
    if (name) this.s.say(name + ' selected')
  }

  private hover(at: Pt): void {
    const l = this.s.now()
    const m = this.mode(l)
    const c = this.canvas
    if (!c) return
    if (m === 'plots') {
      const n = this.plotAt(at)
      c.style.cursor = n >= 0 ? 'crosshair' : 'default'
      if (n >= 0) this.s.set({ cursor: this.freqAt(n, at) })
      else if (this.s.ui.cursor !== null) {
        this.s.set({ cursor: null })
      }
      return
    }
    if (m === 'die') {
      const b = this.lensBox
      const lens = b !== null && at[0] > b[0] && at[0] < b[2] &&
        at[1] > b[1] && at[1] < b[3]
      const part = lens ? null
        : pickPart(l.model, this.die, at, 4)
      c.style.cursor = this.space ? 'grab' : lens ? 'move'
        : part && part === this.s.ui.part &&
          part.startsWith('line-') ? 'ns-resize'
          : part ? 'pointer' : 'grab'
      if (part !== this.s.ui.hover) this.s.set({ hover: part })
      return
    }
    const t = this.s.ui.tool
    c.style.cursor = this.space ? 'grab'
      : t === 'marks' || t === 'trace' || t === 'contact'
        ? 'crosshair' : this.handleAt(at, l) ||
          this.wireAt(at, l) ? 'move' : t === 'pan' ? 'grab'
            : 'default'
    if (t !== 'pan') this.draws()
  }

  // ----- build edits -----

  // Taller teeth make a longer line and a lower resonance.
  private stretch(p: Project, dy: number): Project {
    const spec = this.s.studyOf(p).spec
    const c = coupler(spec.couplerId)
    const g = DECKS[spec.deckId].grid_nm
    const [lo, hi] = lengthRange(c)
    const l = Math.min(hi, Math.max(lo,
      spec.l_nm + 2 * TEETH * dy))
    return Cmd.setLine(p, {
      l_nm: meander(Math.round(l), c.x0_nm, g).l_nm
    })
  }

  // Arrow keys move the last touched thing by grid units.
  nudge(dx: number, dy: number, times: number): boolean {
    const s = this.s
    const l = s.now()
    const m = this.mode(l)
    const p = s.history.project
    if (m === 'plots') {
      const c = shown(s, l, s.ui.channel)
      const step = (c.range[1] - c.range[0]) / 400
      const f = s.ui.cursor ?? (c.range[0] + c.range[1]) / 2
      s.set({
        cursor: Math.min(c.range[1], Math.max(c.range[0],
          f + dx * times * step))
      })
      return true
    }
    if (m === 'die') {
      const part = s.ui.part
      if (!part || l.p.activeStage !== 'build') return false
      if (part.startsWith('line-') && dx === 0) {
        return s.commit('edit', 'Line length', this.stretch(p,
          dy * times * DECKS[p.stack.deckId].grid_nm))
      }
      const g = part === 'coupon' ? 'coupon'
        : part === 'short' || part.endsWith('-wit') ? 'witness'
          : 'dut'
      const u = DECKS[p.stack.deckId].grid_nm * times
      const o = p.placement[g]
      return s.commit('edit', 'Move the part', {
        ...p, placement: {
          ...p.placement, [g]: [o[0] + dx * u, o[1] + dy * u]
        }
      })
    }
    const a = this.active
    if (!a) return false
    if (a.kind === 'mark') {
      const st = p.stamp
      const u = 0.25 * times
      const by = (q: Pt): Pt => [q[0] + dx * u, q[1] - dy * u]
      if (a.i < 4) {
        const q = st.marks_px[a.i]
        if (!q) return false
        const l2 = [...st.marks_px]
        l2[a.i] = by(q)
        return s.commit('mark', 'Nudge the ' + MARK_NAMES[a.i],
          Cmd.setStamp(p, { marks_px: l2 }))
      }
      if (a.i === 4 && st.key_px) {
        return s.commit('mark', 'Nudge the key', Cmd.setStamp(p,
          { key_px: by(st.key_px) }))
      }
      const q = st.checks_px[a.i - 5]
      if (!q) return false
      const l2 = [...st.checks_px]
      l2[a.i - 5] = by(q)
      return s.commit('mark', 'Nudge the check', Cmd.setStamp(p,
        { checks_px: l2 }))
    }
    const g = DECKS[p.stack.patchDeckId].grid_nm * times
    if (a.kind === 'way') {
      const w = [...p.patch.waypoints[a.port]]
      const q = w[a.i]
      if (!q) return false
      w[a.i] = [q[0] + dx * g, q[1] + dy * g]
      return s.commit('route', 'Nudge the bend',
        Cmd.setWaypoints(p, a.port, w))
    }
    const t = p.patch.targets[a.port]
    const reg = (l.patch ?? l.lastPatch)?.reg
    if (!t || !reg?.H || !reg.Hinv) return false
    const q = mapPoint(reg.H, t)
    return s.commit('contact', 'Nudge the contact', Cmd.setTarget2(
      p, a.port, mapPoint(reg.Hinv, [q[0] + dx * g, q[1] + dy * g])
    ))
  }

  // ----- photo edits -----

  private reg(l: Live): PatchResult['reg'] | null {
    const r = l.patch?.reg ?? l.lastPatch?.reg ?? null
    return r?.H ? r : null
  }

  private toScreen(l: Live, p: readonly [number, number]):
    Pt | null {
    const r = this.reg(l)
    return r?.Hinv ? this.photo.screen(mapPoint(r.Hinv,
      [p[0], p[1]])) : null
  }

  private markAt(at: Pt, l: Live): number {
    const st = l.p.stamp
    const all: [number, Pt | null][] = [
      ...st.marks_px.map((p, i): [number, Pt] => [i, p]),
      [4, st.key_px],
      ...st.checks_px.map((p, i): [number, Pt] => [5 + i, p])
    ]
    for (const [i, p] of all) {
      if (!p) continue
      const q = this.photo.screen(p)
      if (Math.hypot(q[0] - at[0], q[1] - at[1]) < this.reach()) {
        return i
      }
    }
    return -1
  }

  private handleAt(at: Pt, l: Live): Handle | null {
    const near = (q: Pt | null): boolean => q !== null &&
      Math.hypot(q[0] - at[0], q[1] - at[1]) < this.reach()
    for (const port of wantedPorts(l.p)) {
      for (const [i, w] of l.p.patch.waypoints[port].entries()) {
        if (near(this.toScreen(l, w))) {
          return { kind: 'way', port, i }
        }
      }
      const t = l.p.patch.targets[port]
      if (t && near(this.photo.screen(t))) {
        return { kind: 'contact', port, i: 0 }
      }
    }
    return null
  }

  // Closest wire body, and where a new bend belongs in its list.
  private wireAt(at: Pt, l: Live): Handle | null {
    const r = l.patch?.ok ? l.patch : l.lastPatch
    if (!r) return null
    let best: Handle | null = null
    let d = this.reach()
    for (const w of r.wires) {
      const path = w.path.map(q => this.toScreen(l, q))
      let run = 0
      const ways = l.p.patch.waypoints[w.port]
      const place = ways.map(() => 0)
      const near = ways.map(() => Infinity)
      let here = 0
      let close = Infinity
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i]
        const b = path[i + 1]
        if (!a || !b) break
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        const on = (q: Pt): [number, number] => {
          const u = len > 0 ? Math.min(1, Math.max(0,
            ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) *
              (b[1] - a[1])) / (len * len))) : 0
          return [Math.hypot(q[0] - a[0] - u * (b[0] - a[0]),
            q[1] - a[1] - u * (b[1] - a[1])), run + u * len]
        }
        const x = on(at)
        if (x[0] < close) [close, here] = x
        for (const [k, q] of ways.entries()) {
          const z = this.toScreen(l, q)
          if (!z) continue
          const y = on(z)
          if (y[0] < (near[k] as number)) {
            near[k] = y[0]
            place[k] = y[1]
          }
        }
        run += len
      }
      if (close < d) {
        d = close
        best = {
          kind: 'way', port: w.port,
          i: place.filter(x => x < here).length
        }
      }
    }
    return best
  }

  private moveHandle(
    d: Drag & { kind: 'handle' }, at: Pt, free: boolean
  ): Project | null {
    const l = this.s.now()
    const r = this.reg(l)
    const px = this.photo.world(at)
    if (d.h.kind === 'contact') {
      let q = px
      const t = practiceTarget(d.base, d.h.port)
      if (t && !free && Math.hypot(t[0] - q[0], t[1] - q[1]) *
        this.photo.k < this.reach()) q = t
      return Cmd.setTarget2(d.base, d.h.port, q)
    }
    if (!r?.H) return null
    const g = free ? 1 : DECKS[d.base.stack.patchDeckId].grid_nm
    const w = mapPoint(r.H, px)
    const q: Pt = [Math.round(w[0] / g) * g,
      Math.round(w[1] / g) * g]
    const list = [...d.base.patch.waypoints[d.h.port]]
    list.splice(d.h.i, d.fresh ? 0 : 1, q)
    return Cmd.setWaypoints(d.base, d.h.port, list)
  }

  private photoClick(at: Pt, l: Live, e: PointerEvent): void {
    const s = this.s
    const p = this.photo.world(at)
    const { tool, trace } = s.ui
    if (tool === 'contact') {
      putContact(s, l, p, this.reach() / this.photo.k)
      return
    }
    if (tool !== 'trace' || !trace) return
    const first = trace.points[0]
    if (first && trace.points.length > 2) {
      const q = this.photo.screen(first)
      if (Math.hypot(q[0] - at[0], q[1] - at[1]) < this.reach()) {
        closeTrace(s)
        return
      }
    }
    let q = p
    const g = e.altKey ? null : s.gray()
    if (g) {
      const c = snapEdge(g, p, 5 / this.photo.k)
      if (c) q = c.at
    }
    s.set({ trace: { ...trace, points: [...trace.points, q] } })
  }

  private onDouble(e: MouseEvent): void {
    const at = this.point(e)
    const s = this.s
    const l = s.now()
    const m = this.mode(l)
    if (m === 'plots') {
      const c = s.ui.channel
      const r = lastRun(s.history.project, c)
      if (s.ui.band[c] && r) {
        s.set({ band: { ...s.ui.band, [c]: undefined } })
        void refit(s, r)
      }
      return
    }
    if (m === 'photo') {
      const t = s.ui.tool
      if (t === 'marks' || t === 'trace' || t === 'contact') return
      const h = this.handleAt(at, l)
      if (h?.kind === 'way') {
        const p = s.history.project
        this.keepPencil(l)
        s.commit('route', 'Remove a bend', Cmd.setWaypoints(p,
          h.port, p.patch.waypoints[h.port]
            .filter((_, i) => i !== h.i)))
        this.active = null
        return
      }
      if (this.wireAt(at, l)) return
      this.fitHome()
      return
    }
    const part = pickPart(l.model, this.die, at, this.reach())
    if (part) this.focus(part)
    else this.fitHome()
  }

  // ----- a card carried onto the chip -----

  private lift(card: CardId, at: Pt): Carry {
    const l = this.s.now()
    const id = SOCKET[card]
    const b = this.mode(l) !== 'die' ? null : id === 'die'
      ? [0, 0, DIE, DIE] as const
      : l.model.parts.find(q => q.id === id)?.box ?? null
    return {
      card, at, base: this.s.history.project, socket: b,
      on: false, list: [], fan: null, pick: null
    }
  }

  carryTo(card: CardId, at: Pt): void {
    const c = this.carry ?? this.lift(card, at)
    this.carry = c
    c.at = at
    const g = c.on ? HOLD : SNAP
    const near = (a: Pt, z: Pt): boolean =>
      at[0] > a[0] - g && at[0] < z[0] + g &&
      at[1] > a[1] - g && at[1] < z[1] + g
    const b = c.socket
    const high = c.list.length * (ROW + GAP) - GAP
    c.on = b !== null && near(this.die.screen([b[0], b[3]]),
      this.die.screen([b[2], b[1]])) || c.fan !== null &&
      near(c.fan, [c.fan[0] + FAN, c.fan[1] + high])
    if (!c.on) {
      c.fan = null
      c.pick = null
      this.s.cancel()
    } else if (!c.fan) {
      // The list opens beside the pointer and then stays put.
      c.list = choices(this.s, card)
      const n = c.list.length * (ROW + GAP) - GAP
      const right = this.w - this.die.inset.r - FAN - 8
      const x = at[0] + 28 <= right ? at[0] + 28
        : at[0] - 28 - FAN
      c.fan = [Math.max(8, x), Math.max(8, Math.min(
        this.h - this.die.inset.b - n - 8, at[1] - n / 2))]
    }
    if (c.on && c.fan) {
      const was = c.pick
      c.pick = snap(c.list, at, c.fan, was?.id ?? null)
      if (c.pick !== was) {
        if (c.pick && !c.pick.now) this.s.show(c.pick.project)
        else this.s.cancel()
      }
    }
    this.draws()
  }

  // One commit on release.  Anything else restores the base.
  carryEnd(keep: boolean): void {
    const c = this.carry
    const s = this.s
    this.carry = null
    s.cancel()
    if (c?.on && keep) {
      const id = SOCKET[c.card] ?? 'die'
      s.set({ card: c.card, part: id === 'die' ? null : id })
      const q = c.pick
      if (!q) this.focus(id)
      else if (!q.now && s.history.project === c.base) {
        s.commit('edit', q.action, q.project, true)
      }
    }
    this.draws()
  }

  // ----- painting -----

  paint(l: Live): void {
    if (!this.canvas) return
    const { g, w, h } = size(this.canvas)
    const fresh = w !== this.w || h !== this.h
    this.w = w
    this.h = h
    const was = this.die.inset.r
    this.setInset()
    const m = this.mode(l)
    const key = m === 'photo' ? 'photo:' + (this.s.photo?.hash ??
      '') + this.s.photo?.width : m + (m === 'die'
      ? l.p.activeStage : '')
    if (key !== this.key && m !== 'plots') {
      const first = this.key === '' || m === 'photo'
      this.key = key
      this.home = true
      this.active = null
      const c = m === 'photo' ? this.photo : this.die
      const b = this.homeBox(l)
      if (first) c.fit(b, m === 'photo' ? 16 : this.margin())
      else c.glide(b, this.draws, this.margin())
    } else if (this.home && m !== 'plots' && (fresh ||
      was !== this.die.inset.r)) {
      const c = m === 'photo' ? this.photo : this.die
      c.fit(this.homeBox(l), m === 'photo' ? 16 : this.margin())
    } else if (m === 'plots') this.key = key
    this.lensBox = null
    if (m === 'die') this.paintDie(g, l)
    else if (m === 'photo') this.paintPhoto(g, l)
    else this.paintPlots(g, l)
  }

  private paintDie(g: G, l: Live): void {
    const s = this.s
    const old = s.before && l.p.activeStage === 'build'
      ? s.model(s.before.study.spec) : null
    const d = l.p.device.kind
    const r = l.patch?.ok ? l.patch : null
    if (s.ui.part !== this.raised.part) {
      this.raised = { part: s.ui.part, at: performance.now() }
    }
    // A new selection rises by 2 px for 120 ms.
    const up = s.ui.part !== null && !calm() &&
      performance.now() - this.raised.at < 120
    if (up) requestAnimationFrame(this.draws)
    const look = {
      lift: up ? 2 : 0, selected: s.ui.part, hover: s.ui.hover,
      holes: l.holes,
      before: old && old !== l.model ? old : null, wires: r,
      ghost: null, device: d === 'jj' ? 'Junction'
        : d === 'strip' ? 'Strip' : 'Short',
      labels: DIE * this.die.k > 320
    }
    drawDie(g, this.die, l.model, look)
    const b = this.w
    const nm = 1 / this.die.k
    const i = this.die.inset
    scaleBar(g, i.l + 24, this.h - i.b - 20, nm)
    if (look.before) {
      tag(g, 'Pencil line: before', i.l + 24, 28, C.soft, 'left')
    }
    const wide = 230000 * this.die.k
    // A large lens beside the chip, or a small one over its corner.
    const room = b - i.r - this.die.screen([DIE, 0])[0] - 24
    const n = Math.min(room < 160 && this.home ? 152 : 240,
      (this.h - 48) * 0.5)
    const free = room > 90 || s.ui.lens !== null || !this.home
    if (b >= 900 && wide < 220 && n > 140 && free &&
      !s.ui.coach) {
      const right = b - i.r - n - 24
      const c = this.die.screen(l.model.host)
      // Beside the window, above the view buttons.
      const [x, y] = s.ui.lens ?? [right,
        Math.min(c[1] - n / 2, this.h - n - 88)]
      const at: Pt = [Math.min(Math.max(x, i.l), right),
        Math.min(Math.max(y, 8), this.h - n - 8)]
      g.strokeStyle = 'rgba(22,42,50,0.35)'
      g.lineWidth = 1
      g.beginPath()
      g.moveTo(c[0], c[1])
      g.lineTo(at[0] + n / 2, at[1] + n / 2)
      g.stroke()
      drawLens(g, at, n, l.model, look, Camera)
      tag(g, 'Hosting window', at[0] + n / 2, at[1] + 20, C.soft)
      this.lensBox = [at[0], at[1], at[0] + n, at[1] + n]
    }
    if (this.carry) this.paintCarry(g)
  }

  private paintCarry(g: G): void {
    const c = this.carry
    if (!c) return
    const b = c.socket
    if (b) {
      const a = this.die.screen([b[0], b[3]])
      const z = this.die.screen([b[2], b[1]])
      g.strokeStyle = c.on ? C.green : C.blue
      g.lineWidth = c.on ? 4 : 2
      g.setLineDash(c.on ? [] : [7, 5])
      g.beginPath()
      g.roundRect(a[0] - 8, a[1] - 8, z[0] - a[0] + 16,
        z[1] - a[1] + 16, 10)
      g.stroke()
      g.setLineDash([])
    }
    const o = c.fan
    if (o) {
      for (const [i, q] of c.list.entries()) {
        const y = o[1] + i * (ROW + GAP)
        const on = q === c.pick
        const ink = q.breaks ? C.amber : C.green
        g.fillStyle = on ? ink : 'rgba(255,255,255,0.96)'
        g.beginPath()
        g.roundRect(o[0], y, FAN, ROW, 10)
        g.fill()
        g.strokeStyle = on ? ink : C.soft
        g.lineWidth = 1
        g.stroke()
        g.fillStyle = on ? '#FFFFFF' : C.ink
        g.font = '15px ' + FONT
        g.textAlign = 'left'
        g.textBaseline = 'middle'
        g.fillText(q.label, o[0] + 12, y + ROW / 2)
        g.font = '13px ' + FONT
        g.textAlign = 'right'
        g.fillStyle = on ? '#FFFFFF' : q.breaks ? C.amber : C.soft
        g.fillText(q.now ? 'Now' : q.breaks ? 'Conflict' : '',
          o[0] + FAN - 12, y + ROW / 2)
      }
    }
    const p = c.pick
    const high = c.list.length * (ROW + GAP) - GAP
    if (p && o) {
      const y = o[1] - 16 < 12 ? o[1] + high + 16 : o[1] - 16
      tag(g, p.breaks ? p.breaks : p.now ? 'No change'
        : 'Release to keep ' + p.label, o[0], y,
      p.breaks ? C.amber : C.green, 'left')
    } else {
      tag(g, c.on ? 'Release to open ' + c.card
        : 'Carry to its outline', c.at[0], c.at[1] - 22,
      c.on ? C.green : C.ink)
    }
  }

  private ring(g: G, p: readonly Pt[]): void {
    polyline(g, this.photo, p)
    g.closePath()
  }

  private paintPhoto(g: G, l: Live): void {
    const s = this.s
    const ph = s.photo
    if (!ph) return
    const c = this.photo
    const a = c.screen([0, 0])
    g.save()
    g.shadowColor = 'rgba(16,39,47,0.25)'
    g.shadowBlur = 16
    g.fillStyle = '#000'
    g.fillRect(a[0], a[1], ph.width * c.k, ph.height * c.k)
    g.restore()
    g.imageSmoothingEnabled = c.k < 3
    g.drawImage(ph.canvas, a[0], a[1], ph.width * c.k,
      ph.height * c.k)
    const r = l.patch ?? null
    const reg = this.reg(l)
    const V = reg?.Hinv
    const px = (p: readonly (readonly [number, number])[]): Pt[] =>
      V ? p.map(q => mapPoint(V, [q[0], q[1]])) : []
    const box = (x: number, y: number, n: number): Pt[] => px([
      [x - n / 2, y - n / 2], [x + n / 2, y - n / 2],
      [x + n / 2, y + n / 2], [x - n / 2, y + n / 2]])
    if (V) {
      g.setLineDash([8, 6])
      g.strokeStyle = 'rgba(255,255,255,0.8)'
      g.lineWidth = 1.5
      this.ring(g, box(0, 0, 200000))
      g.stroke()
      g.setLineDash([])
      for (const p of wantedPorts(l.p)) {
        const at = LANDING[p]
        g.strokeStyle = '#FFFFFF'
        g.lineWidth = 2
        this.ring(g, box(at[0], at[1], PAD))
        g.stroke()
      }
    }
    const { tool } = s.ui
    for (const t of l.p.patch.traces) {
      const ink = ROLE_INK[t.role] ?? C.ink
      this.ring(g, t.points_px)
      g.strokeStyle = ink
      g.lineWidth = 2
      if (t.role === 'hbn') g.setLineDash([3, 5])
      g.stroke()
      g.setLineDash([])
      if (t.role === 'bubble') {
        g.fillStyle = 'rgba(161,35,39,0.18)'
        g.fill()
      }
    }
    this.paintWires(g, l, V ?? null, px)
    for (const p of wantedPorts(l.p)) {
      const t = l.p.patch.targets[p]
      if (t) {
        const q = c.screen(t)
        if (V && reg?.H) {
          const n = mapPoint(reg.H, t)
          g.strokeStyle = '#fff'
          g.lineWidth = 3
          this.ring(g, box(n[0], n[1], l.p.patch.opening_nm))
          g.stroke()
          g.strokeStyle = C.blue
          g.lineWidth = 1.5
          g.stroke()
        }
        tag(g, p === 'G' ? 'Gate contact' : p === 'T'
          ? 'Top contact' : 'Bottom contact', q[0], q[1] - 26,
        C.blue)
      } else if (tool === 'contact') {
        const w = practiceTarget(l.p, p)
        if (w) this.glow(g, c.screen(w), s.ui.port === p
          ? 'Tap here' : '')
      }
    }
    this.paintMarks(g, l)
    const t = s.ui.trace
    if (t) {
      polyline(g, c, t.points)
      if (this.over) g.lineTo(this.over[0], this.over[1])
      g.strokeStyle = ROLE_INK[t.role] ?? C.ink
      g.lineWidth = 2.5
      g.stroke()
      g.fillStyle = '#fff'
      for (const q of t.points) {
        const z = c.screen(q)
        g.beginPath()
        g.arc(z[0], z[1], 4, 0, 7)
        g.fill()
        g.stroke()
      }
    }
    if (reg?.H) {
      const m = c.world(c.mid())
      const u = mapPoint(reg.H, m)
      const v = mapPoint(reg.H, [m[0] + 1, m[1]])
      scaleBar(g, c.inset.l + 24, this.h - c.inset.b - 20,
        Math.hypot(v[0] - u[0], v[1] - u[1]) / c.k)
    }
    if (r?.blocked) this.paintBlock(g, l, r)
    if (this.drag?.kind === 'mark') this.paintLoupe(g, ph.canvas)
  }

  private paintWires(
    g: G, l: Live, V: Float64Array | null,
    px: (p: readonly (readonly [number, number])[]) => Pt[]
  ): void {
    if (!V) return
    const c = this.photo
    const metal = (r: PatchResult, fill: string): void => {
      g.fillStyle = fill
      for (const w of r.wires) {
        for (const s of w.shapes) {
          this.ring(g, px(s))
          g.fill()
        }
      }
    }
    const old = this.pencilKey === (l.p.stamp.imageHash ?? '')
      ? this.pencil : null
    if (old && old.key !== l.patch?.key) {
      g.strokeStyle = 'rgba(255,255,255,0.85)'
      g.lineWidth = 3
      g.setLineDash([7, 5])
      for (const w of old.wires) {
        polyline(g, c, px(w.path))
        g.stroke()
      }
      g.strokeStyle = 'rgba(22,42,50,0.9)'
      g.lineWidth = 1.4
      for (const w of old.wires) {
        polyline(g, c, px(w.path))
        g.stroke()
      }
      g.setLineDash([])
    }
    if (l.patch?.ok) metal(l.patch, 'rgba(19,90,166,0.72)')
    else if (l.lastPatch) {
      metal(l.lastPatch, 'rgba(69,92,100,0.55)')
    }
    const bad = l.patch !== null && !l.patch.ok
    for (const p of wantedPorts(l.p)) {
      const ways = l.p.patch.waypoints[p]
      const t = l.p.patch.targets[p]
      const H = l.patch?.reg.H ?? l.lastPatch?.reg.H
      if (!t || !H) continue
      const mine = this.drag?.kind === 'handle' &&
        this.drag.h.port === p
      const stuck = bad && (l.patch?.blocked?.port === p ||
        l.patch?.wires.some(w => w.port === p && w.slack_nm < 0))
      if (mine && l.patchBusy || stuck) {
        g.strokeStyle = stuck ? C.red : C.blue
        g.lineWidth = 3
        g.setLineDash([8, 6])
        polyline(g, c, px([LANDING[p], ...ways, mapPoint(H, t)]))
        g.stroke()
        g.setLineDash([])
      }
      for (const [i, w] of ways.entries()) {
        const q = c.screen(mapPoint(V, w))
        const on = this.active?.kind === 'way' &&
          this.active.port === p && this.active.i === i
        g.fillStyle = on ? C.blue : '#fff'
        g.strokeStyle = on ? '#fff' : C.blue
        g.lineWidth = 2
        g.beginPath()
        g.arc(q[0], q[1], 7, 0, 7)
        g.fill()
        g.stroke()
      }
    }
    const s = l.wired ?? (l.p.patch.accepted ? l.s : null)
    const d = this.drag
    if (d?.kind === 'handle' && l.rough && s?.device.mode) {
      const { f0 } = s.device.mode
      const df = l.s.device.mode ? f0 - l.s.device.mode.f0 : 0
      tag(g, 'About ' + trim(f0 / 1e9, 5) + ' GHz, shift ' +
        eng(df, 'Hz', 3), this.at[0], this.at[1] - 30, C.blue)
    }
    if (d?.kind === 'handle' && l.patch?.ok && s) {
      const f = s.device.mode?.f0
      const w = l.patch.wires.find(q => q.port === d.h.port)
      tag(g, (w ? eng(w.length_nm * 1e-9, 'm', 4) + ', ' : '') +
        eng(l.patch.lead_H, 'H', 4) + (f ? ', ' + trim(f / 1e9, 5) +
        ' GHz' : ''), this.at[0], this.at[1] - 30, C.blue)
    }
  }

  private paintBlock(g: G, l: Live, r: PatchResult): void {
    const b = r.blocked
    if (!b) return
    const q = this.toScreen(l, b.at)
    if (!q) return
    g.strokeStyle = C.red
    g.lineWidth = 3
    g.beginPath()
    g.arc(q[0], q[1], 14, 0, 7)
    g.moveTo(q[0] - 9, q[1] - 9)
    g.lineTo(q[0] + 9, q[1] + 9)
    g.stroke()
  }

  private glow(g: G, q: Pt, name: string): void {
    for (const [r, a] of [[26, 0.18], [19, 0.3], [13, 1]] as
      const) {
      g.strokeStyle = 'rgba(255,214,64,' + a + ')'
      g.lineWidth = r === 13 ? 2.5 : 7
      g.beginPath()
      g.arc(q[0], q[1], r, 0, 7)
      g.stroke()
    }
    if (name) tag(g, name, q[0], q[1] + 40)
  }

  private paintMarks(g: G, l: Live): void {
    const st = l.p.stamp
    const all = [...st.marks_px, ...(st.marks_px.length === 4 &&
      st.key_px ? [st.key_px, ...st.checks_px] : [])]
    const on = this.s.ui.tool === 'marks'
    for (const [i, p] of all.entries()) {
      const q = this.photo.screen(p)
      g.strokeStyle = '#fff'
      for (const w of [4, 1.6]) {
        g.lineWidth = w
        g.beginPath()
        g.moveTo(q[0] - 9, q[1])
        g.lineTo(q[0] + 9, q[1])
        g.moveTo(q[0], q[1] - 9)
        g.lineTo(q[0], q[1] + 9)
        g.stroke()
        g.strokeStyle = C.green
      }
      const right = p[0] < (this.s.photo?.width ?? 0) / 2
      tag(g, MARK_SHORT[i] ?? '', q[0] + (right ? 14 : -14),
        q[1] - 14, C.green, right ? 'left' : 'right')
    }
    if (!on || this.drag) return
    const n = this.s.ui.mark
    const e = n <= 6 ? expected(l, n) : null
    if (e) this.glow(g, this.photo.screen(e), 'Click the ' +
      MARK_NAMES[n])
    else if (n < 4) {
      const i = this.photo.inset
      tag(g, 'Click the ' + MARK_NAMES[n], (i.l + this.w - i.r) / 2,
        28)
    }
  }

  // Six times the present scale, with pixel coordinates.
  private paintLoupe(g: G, img: HTMLCanvasElement): void {
    const p = this.photo.world(this.at)
    const R = 84
    const k = 6 * this.photo.k
    const x = Math.min(Math.max(this.at[0], R + 8), this.w - R - 8)
    const y = this.at[1] > 2 * R + 50 ? this.at[1] - R - 34
      : this.at[1] + R + 34
    g.save()
    g.shadowColor = 'rgba(0,0,0,0.45)'
    g.shadowBlur = 18
    g.fillStyle = '#fff'
    g.beginPath()
    g.arc(x, y, R, 0, 7)
    g.fill()
    g.restore()
    g.save()
    g.beginPath()
    g.arc(x, y, R - 3, 0, 7)
    g.clip()
    g.fillStyle = '#111'
    g.fillRect(x - R, y - R, 2 * R, 2 * R)
    g.imageSmoothingEnabled = false
    g.drawImage(img, x - p[0] * k, y - p[1] * k, img.width * k,
      img.height * k)
    g.strokeStyle = C.red
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(x - R, y)
    g.lineTo(x + R, y)
    g.moveTo(x, y - R)
    g.lineTo(x, y + R)
    g.stroke()
    g.restore()
    tag(g, p[0].toFixed(1) + ', ' + p[1].toFixed(1) + ' px', x,
      y + R + 2)
  }

  // ----- plots -----

  private plotAt(at: Pt): number {
    return this.plots.findIndex(({ plot, view }) =>
      view !== 'circle' && at[0] >= plot.box.x - 6 &&
      at[0] <= plot.box.x + plot.box.w + 6 &&
      at[1] >= plot.box.y && at[1] <= plot.box.y + plot.box.h)
  }

  private freqAt(n: number, at: Pt): number {
    const p = this.plots[n]?.plot
    if (!p) return 0
    const u = Math.min(1, Math.max(0, (at[0] - p.box.x) / p.box.w))
    return p.range[0] + u * (p.range[1] - p.range[0])
  }

  private paintPlots(g: G, l: Live): void {
    const s = this.s
    const c = s.ui.channel
    const v = shown(s, l, c)
    const i = this.die.inset
    const x0 = i.l + (this.w >= 760 ? 24 : 8)
    const y0 = this.w >= 760 ? 24 : 8
    const W = this.w - i.r - x0 - (this.w >= 760 ? 24 : 8)
    const H = this.h - y0 - i.b - (this.w >= 760 ? 24 : 8)
    const gap = 12
    const all: View[] = W > 620 ? ['phase', 'circle', 'magnitude',
      'residual'] : H > 380 ? ['phase', 'circle'] : ['phase']
    const cols = W > 620 ? 2 : 1
    const rows = Math.ceil(all.length / cols)
    const w = (W - gap * (cols - 1)) / cols
    const h = (H - gap * (rows - 1)) / rows
    const d = this.drag
    this.plots = []
    for (const [n, view] of all.entries()) {
      const b: Frame = {
        x: x0 + (n % cols) * (w + gap),
        y: y0 + Math.floor(n / cols) * (h + gap), w, h
      }
      g.save()
      g.shadowColor = 'rgba(16,39,47,0.10)'
      g.shadowBlur = 12
      g.shadowOffsetY = 3
      g.fillStyle = C.white
      g.beginPath()
      g.roundRect(b.x, b.y, b.w, b.h, 14)
      g.fill()
      g.restore()
      const list = view === 'residual' ? v.residual : v.curves
      const inner = { x: b.x + 4, y: b.y + 6, w: b.w - 8,
        h: b.h - 8 }
      if (list.length === 0) {
        g.fillStyle = C.soft
        g.font = '13px ' + FONT
        g.textAlign = 'center'
        g.fillText(v.error ? v.error + '.' : 'Residuals appear ' +
          'after a fit.', b.x + b.w / 2, b.y + b.h / 2)
        this.plots.push({
          view: 'circle', plot: { box: inner, range: v.range }
        })
        continue
      }
      const plot = drawPlot(g, inner, view, list, v.range, {
        cursor: s.ui.cursor, marks: v.fit ? [{
          f: v.fit.f0, name: 'Fit ' + trim(v.fit.f0 / 1e9, 6) +
            ' GHz', color: C.ink
        }] : [], legend: view === 'phase' || view === 'residual'
      })
      this.plots.push({ view, plot })
      if (view === 'circle') continue
      const band = d?.kind === 'band' && this.moved
        ? [Math.min(d.f0, d.f1), Math.max(d.f0, d.f1)]
        : s.ui.band[c]
      if (band) {
        const q = (x: number): number => plot.box.x + (x -
          plot.range[0]) / (plot.range[1] - plot.range[0]) *
          plot.box.w
        g.fillStyle = 'rgba(19,90,166,0.10)'
        g.fillRect(q(band[0] as number), plot.box.y,
          q(band[1] as number) - q(band[0] as number), plot.box.h)
      }
    }
    const r = v.run
    const title = CHANNEL[c] + (r ? r.origin === 'synthetic'
      ? ', Practice' : ', imported' : ', no sweep yet')
    tag(g, title, x0 + w - 10, y0 + 18, r?.origin === 'synthetic'
      ? C.amber : CHANNEL_COLOR[c], 'right')
    if (s.ui.cursor !== null && v.curves[0]) {
      const z = v.curves[0]
      let n = 0
      for (let j = 1; j < z.f.length; j++) {
        if (Math.abs((z.f[j] as number) - s.ui.cursor) <
          Math.abs((z.f[n] as number) - s.ui.cursor)) n = j
      }
      tag(g, trim((z.f[n] as number) / 1e9, 7) + ' GHz,  ' +
        trim(decibel(z.z)[n] as number, 3) + ' dB,  ' +
        trim(phase(z.z)[n] as number, 4) + '\u00b0', x0 + w - 10,
      y0 + h - 64, C.ink, 'right')
    }
  }
}
