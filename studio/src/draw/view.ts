// World to CSS pixels and back.  Device pixels enter once, when a
// canvas is sized.
import type { Pt } from '../model/schema'

export interface Inset { l: number; t: number; r: number; b: number }
export type Box = readonly [number, number, number, number]

export class Camera {
  x = 0
  y = 0
  // CSS pixels per world unit.
  k = 1
  w = 1
  h = 1
  inset: Inset = { l: 0, t: 0, r: 0, b: 0 }
  // -1 when world y points up.
  readonly up: 1 | -1
  min = 1e-9
  max = 1e9
  private run = 0

  constructor(up: 1 | -1) { this.up = up }

  // Middle of the part of the canvas that nothing covers.
  mid(): Pt {
    const i = this.inset
    return [(i.l + this.w - i.r) / 2, (i.t + this.h - i.b) / 2]
  }

  screen(p: readonly [number, number]): Pt {
    const m = this.mid()
    return [
      m[0] + (p[0] - this.x) * this.k,
      m[1] + (p[1] - this.y) * this.k * this.up
    ]
  }

  world(s: readonly [number, number]): Pt {
    const m = this.mid()
    return [
      this.x + (s[0] - m[0]) / this.k,
      this.y + (s[1] - m[1]) / this.k * this.up
    ]
  }

  zoom(at: Pt, factor: number): void {
    this.stop()
    const a = this.world(at)
    this.k = Math.min(this.max, Math.max(this.min,
      this.k * factor))
    const b = this.world(at)
    this.x += a[0] - b[0]
    this.y += a[1] - b[1]
  }

  pan(dx: number, dy: number): void {
    this.stop()
    this.x -= dx / this.k
    this.y -= dy / this.k * this.up
  }

  target(b: Box, margin: number): [number, number, number] {
    const i = this.inset
    const w = Math.max(40, this.w - i.l - i.r - 2 * margin)
    const h = Math.max(40, this.h - i.t - i.b - 2 * margin)
    return [
      (b[0] + b[2]) / 2, (b[1] + b[3]) / 2,
      Math.min(w / (b[2] - b[0]), h / (b[3] - b[1]))
    ]
  }

  fit(b: Box, margin = 48): void {
    this.stop()
    const t = this.target(b, margin)
    this.x = t[0]
    this.y = t[1]
    this.k = t[2]
  }

  stop(): void { this.run++ }

  // Ease out over 240 ms, or jump when motion is unwanted.
  glide(b: Box, draw: () => void, margin = 48): void {
    this.stop()
    const id = this.run
    const t = this.target(b, margin)
    if (calm()) {
      this.fit(b, margin)
      draw()
      return
    }
    const a = [this.x, this.y, Math.log(this.k)] as const
    const z = [t[0], t[1], Math.log(t[2])] as const
    const start = performance.now()
    const step = (): void => {
      if (this.run !== id) return
      const u = Math.min(1, (performance.now() - start) / 240)
      const e = 1 - (1 - u) ** 3
      this.x = a[0] + (z[0] - a[0]) * e
      this.y = a[1] + (z[1] - a[1]) * e
      this.k = Math.exp(a[2] + (z[2] - a[2]) * e)
      draw()
      if (u < 1) requestAnimationFrame(step)
    }
    step()
  }
}

// True when the person asked for less motion.
export function calm(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Match the backing store to the layout size, capped at 2x.
export function size(c: HTMLCanvasElement): {
  g: CanvasRenderingContext2D; w: number; h: number
} {
  const r = c.getBoundingClientRect()
  const d = Math.min(2, devicePixelRatio || 1)
  const w = Math.max(1, Math.round(r.width * d))
  const h = Math.max(1, Math.round(r.height * d))
  if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
  }
  const g = c.getContext('2d')
  if (!g) throw Error('No canvas is available')
  g.setTransform(d, 0, 0, d, 0, 0)
  g.clearRect(0, 0, r.width, r.height)
  return { g, w: r.width, h: r.height }
}

export const C = {
  paper: '#F6F6F2', white: '#FFFFFF', ink: '#162A32',
  soft: '#455C64', blue: '#135AA6', green: '#08674F',
  amber: '#884B05', red: '#A12327', metal: '#D3DCDE',
  hot: '#A9B8BD', slot: '#ECE7F5', line: '#C3CED1'
}

export const FONT = 'system-ui, "Segoe UI", sans-serif'

// Text on a plate that stays readable over any drawing.
export function tag(
  g: CanvasRenderingContext2D, s: string, x: number, y: number,
  color = C.ink, align: 'left' | 'center' | 'right' = 'center'
): void {
  g.font = '13px ' + FONT
  const w = g.measureText(s).width + 14
  const a = align === 'center' ? x - w / 2
    : align === 'left' ? x : x - w
  g.fillStyle = 'rgba(255,255,255,0.92)'
  g.beginPath()
  g.roundRect(a, y - 11, w, 22, 7)
  g.fill()
  g.fillStyle = color
  g.textAlign = 'left'
  g.textBaseline = 'middle'
  g.fillText(s, a + 7, y + 0.5)
}

// A round length for a scale bar of about 120 px.
export function scaleBar(
  g: CanvasRenderingContext2D, x: number, y: number,
  nmPerPx: number
): void {
  const want = 120 * nmPerPx
  const p = 10 ** Math.floor(Math.log10(want))
  const n = [5, 2, 1].find(q => q * p <= want) ?? 1
  const nm = n * p
  const w = nm / nmPerPx
  g.strokeStyle = C.ink
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(x, y - 5)
  g.lineTo(x, y)
  g.lineTo(x + w, y)
  g.lineTo(x + w, y - 5)
  g.stroke()
  const s = nm >= 1e6 ? nm / 1e6 + ' mm'
    : nm >= 1e3 ? nm / 1e3 + ' \u00b5m' : nm + ' nm'
  tag(g, s, x + w / 2, y - 16)
}
