// Linked plots.  Every curve carries a name, and a model is always
// dotted or labeled as one.
import { C, FONT } from './view'

type G = CanvasRenderingContext2D

export interface Curve {
  f: ArrayLike<number>
  // Interleaved real and imaginary parts.
  z: ArrayLike<number>
  name: string
  color: string
  dash: number[]
  width: number
  // Sample markers instead of a line.
  dots: boolean
}

export interface Frame {
  x: number; y: number; w: number; h: number
}

export type View = 'phase' | 'magnitude' | 'circle' | 'residual'

export interface Plot {
  // Plot area and its frequency range, for pointer work.
  box: Frame
  range: [number, number]
}

const at = (a: ArrayLike<number>, i: number): number =>
  a[i] as number

// Unwrapped phase in degrees from the first sample.
export function phase(z: ArrayLike<number>): Float64Array {
  const n = z.length / 2
  const out = new Float64Array(n)
  let last = Math.atan2(at(z, 1), at(z, 0))
  let sum = 0
  for (let i = 1; i < n; i++) {
    const p = Math.atan2(at(z, 2 * i + 1), at(z, 2 * i))
    let d = p - last
    if (d > Math.PI) d -= 2 * Math.PI
    else if (d < -Math.PI) d += 2 * Math.PI
    sum += d
    last = p
    out[i] = sum * 180 / Math.PI
  }
  return out
}

export function decibel(z: ArrayLike<number>): Float64Array {
  const out = new Float64Array(z.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = 20 * Math.log10(Math.max(1e-6,
      Math.hypot(at(z, 2 * i), at(z, 2 * i + 1))))
  }
  return out
}

// Round tick values and their printed text.
export function ticks(
  lo: number, hi: number, n: number, turn = false
): { at: number; text: string }[] {
  const raw = (hi - lo) / n
  if (!(raw > 0)) return [{ at: lo, text: String(lo) }]
  const p = 10 ** Math.floor(Math.log10(raw))
  // Angles read best in parts of a turn.
  const s = (turn && raw > 10 ? [15, 30, 45, 90, 180, 360, 720]
    : [1, 2, 5, 10].map(q => q * p)).find(q => q >= raw) ?? 10 * p
  const d = Math.max(0, Math.min(9,
    -Math.floor(Math.log10(s) + 1e-9)))
  const out: { at: number; text: string }[] = []
  for (let i = Math.ceil(lo / s - 1e-9); i * s <= hi + s * 1e-9;
    i++) out.push({ at: i * s, text: (i * s + 0).toFixed(d) })
  return out
}

interface Axes {
  px: (x: number) => number
  py: (y: number) => number
  box: Frame
}

function axes(
  g: G, f: Frame, xr: [number, number], yr: [number, number],
  xName: string, yName: string
): Axes {
  const box = { x: f.x + 58, y: f.y + 12, w: f.w - 74, h: f.h - 52 }
  const px = (x: number): number =>
    box.x + (x - xr[0]) / (xr[1] - xr[0]) * box.w
  const py = (y: number): number =>
    box.y + box.h - (y - yr[0]) / (yr[1] - yr[0]) * box.h
  g.font = '12px ' + FONT
  g.textBaseline = 'middle'
  g.lineWidth = 1
  g.strokeStyle = '#E3E8E9'
  g.fillStyle = C.soft
  const tx = ticks(xr[0], xr[1], Math.max(2, box.w / 110))
  const ty = ticks(yr[0], yr[1], Math.max(2, box.h / 44),
    yName.startsWith('Phase'))
  g.beginPath()
  for (const x of tx) {
    g.moveTo(px(x.at), box.y)
    g.lineTo(px(x.at), box.y + box.h)
  }
  for (const y of ty) {
    g.moveTo(box.x, py(y.at))
    g.lineTo(box.x + box.w, py(y.at))
  }
  g.stroke()
  g.textAlign = 'center'
  for (const x of tx) {
    g.fillText(x.text, px(x.at), box.y + box.h + 13)
  }
  g.fillText(xName, box.x + box.w / 2, box.y + box.h + 30)
  g.textAlign = 'right'
  for (const y of ty) g.fillText(y.text, box.x - 8, py(y.at))
  g.save()
  g.translate(f.x + 10, box.y + box.h / 2)
  g.rotate(-Math.PI / 2)
  g.textAlign = 'center'
  g.fillText(yName, 0, 0)
  g.restore()
  return { px, py, box }
}

function line(
  g: G, a: Axes, x: ArrayLike<number>, y: ArrayLike<number>,
  c: Curve, sx: number
): void {
  g.save()
  g.beginPath()
  g.rect(a.box.x, a.box.y - 2, a.box.w, a.box.h + 4)
  g.clip()
  g.strokeStyle = c.color
  g.fillStyle = c.color
  g.lineWidth = c.width
  g.setLineDash(c.dash)
  g.lineJoin = 'round'
  const n = x.length
  if (c.dots) {
    // Every sample is drawn, so no outlier can hide.
    g.beginPath()
    for (let i = 0; i < n; i++) {
      g.rect(a.px(at(x, i) * sx) - 1, a.py(at(y, i)) - 1, 2, 2)
    }
    g.fill()
  } else {
    g.beginPath()
    for (let i = 0; i < n; i++) {
      const u = a.px(at(x, i) * sx)
      const v = a.py(at(y, i))
      if (i) g.lineTo(u, v)
      else g.moveTo(u, v)
    }
    g.stroke()
  }
  g.restore()
}

// Write the names where they hide the fewest samples.
export function legend(
  g: G, list: readonly Curve[], b: Frame,
  dots: readonly (readonly [number, number])[]
): void {
  g.font = '12px ' + FONT
  g.textBaseline = 'middle'
  g.textAlign = 'left'
  const w = Math.max(...list.map(c => g.measureText(c.name).width))
  const high = 18 * list.length + 4
  const left = b.x + 14
  const right = b.x + b.w - w - 46
  const spots = [
    [left, b.y + b.h - high + 7], [left, b.y + 14],
    [left, b.y + (b.h - high) / 2 + 11],
    [right, b.y + (b.h - high) / 2 + 11],
    [right, b.y + b.h - high + 7], [right, b.y + 34]
  ] as [number, number][]
  let least = Infinity
  let [x, v] = spots[0] as [number, number]
  for (const [a, c] of spots) {
    const n = dots.filter(d => d[0] > a - 10 && d[0] < a + w + 44 &&
      d[1] > c - 14 && d[1] < c + high - 8).length
    if (n < least) {
      least = n
      x = a
      v = c
    }
  }
  g.fillStyle = 'rgba(255,255,255,0.88)'
  g.beginPath()
  g.roundRect(x - 6, v - 11, w + 46, high, 6)
  g.fill()
  for (const c of list) {
    g.strokeStyle = c.color
    g.fillStyle = c.color
    g.lineWidth = c.width
    g.setLineDash(c.dash)
    if (c.dots) {
      for (const d of [4, 12, 20]) g.fillRect(x + d, v - 1, 3, 3)
    } else {
      g.beginPath()
      g.moveTo(x, v)
      g.lineTo(x + 26, v)
      g.stroke()
    }
    g.setLineDash([])
    g.fillStyle = C.ink
    g.fillText(c.name, x + 32, v)
    v += 18
  }
}

function span(
  list: readonly ArrayLike<number>[], least: number
): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (const y of list) {
    for (let i = 0; i < y.length; i++) {
      lo = Math.min(lo, at(y, i))
      hi = Math.max(hi, at(y, i))
    }
  }
  if (!(hi >= lo)) return [0, 1]
  const grow = Math.max(0.06 * (hi - lo), (least - hi + lo) / 2)
  return [lo - grow, hi + grow]
}

export interface PlotLook {
  // Selected frequency, shared by every plot.
  cursor: number | null
  marks: { f: number; name: string; color: string }[]
  legend: boolean
}

export function drawPlot(
  g: G, f: Frame, view: View, list: readonly Curve[],
  range: [number, number], look: PlotLook
): Plot {
  if (view === 'circle') return drawCircle(g, f, list, range, look)
  const y = list.map(c => view === 'phase' ? phase(c.z)
    : view === 'magnitude' ? decibel(c.z)
      : Float64Array.from({ length: c.z.length }, (_, i) =>
        1e3 * at(c.z, i)))
  const yr = span(y, view === 'phase' ? 60
    : view === 'magnitude' ? 1 : 0.2)
  const a = axes(g, f, [range[0] / 1e9, range[1] / 1e9], yr,
    'Frequency (GHz)', view === 'phase' ? 'Phase (deg)'
      : view === 'magnitude' ? 'Magnitude (dB)'
        : 'Residual (x 0.001)')
  for (const m of look.marks) {
    const x = a.px(m.f / 1e9)
    if (x < a.box.x || x > a.box.x + a.box.w) continue
    g.strokeStyle = m.color
    g.lineWidth = 1
    g.setLineDash([3, 4])
    g.beginPath()
    g.moveTo(x, a.box.y)
    g.lineTo(x, a.box.y + a.box.h)
    g.stroke()
    g.setLineDash([])
  }
  for (const [i, c] of list.entries()) {
    const v = y[i] as Float64Array
    if (view === 'residual') {
      // Real and imaginary parts over the same frequencies.
      for (const k of [0, 1]) {
        line(g, a, c.f, v.filter((_, j) => j % 2 === k),
          { ...c, color: k ? C.amber : c.color }, 1e-9)
      }
    } else line(g, a, c.f, v, c, 1e-9)
  }
  g.font = '12px ' + FONT
  g.textBaseline = 'middle'
  for (const m of look.marks) {
    const x = a.px(m.f / 1e9)
    if (x < a.box.x || x > a.box.x + a.box.w) continue
    const end = x > a.box.x + a.box.w / 2
    const w = g.measureText(m.name).width
    g.fillStyle = 'rgba(255,255,255,0.88)'
    g.fillRect(end ? x - w - 8 : x + 2, a.box.y, w + 6, 16)
    g.fillStyle = m.color
    g.textAlign = end ? 'right' : 'left'
    g.fillText(m.name, x + (end ? -5 : 5), a.box.y + 8)
  }
  if (look.cursor !== null) {
    const x = a.px(look.cursor / 1e9)
    if (x >= a.box.x && x <= a.box.x + a.box.w) {
      g.strokeStyle = C.ink
      g.lineWidth = 1
      g.beginPath()
      g.moveTo(x, a.box.y)
      g.lineTo(x, a.box.y + a.box.h)
      g.stroke()
    }
  }
  if (look.legend && list.length) {
    const names = view !== 'residual' ? list : list.flatMap(c =>
      [{ ...c, name: c.name + ', real' },
        { ...c, name: c.name + ', imaginary', color: C.amber }])
    legend(g, names, a.box, list.flatMap((c, i) => {
      const v = y[i] as Float64Array
      const k = view === 'residual' ? 2 : 1
      const out: [number, number][] = []
      for (let j = 0; j < v.length; j++) {
        const x = a.px(at(c.f, j / k | 0) / 1e9)
        const u = a.py(v[j] as number)
        const z = out[out.length - 1]
        out.push([x, u])
        // A steep stretch has few samples but plenty of ink.
        if (z && k === 1) {
          const n = Math.min(60, Math.abs(u - z[1]) / 6 | 0)
          for (let m = 1; m < n; m++) {
            out.push([x, u + (z[1] - u) * m / n])
          }
        }
      }
      return out
    }))
  }
  return { box: a.box, range }
}

function nearest(f: ArrayLike<number>, x: number): number {
  let lo = 0
  let hi = f.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (at(f, m) < x) lo = m
    else hi = m
  }
  return x - at(f, lo) < at(f, hi) - x ? lo : hi
}

function drawCircle(
  g: G, f: Frame, list: readonly Curve[],
  range: [number, number], look: PlotLook
): Plot {
  const r = Math.min(f.w - 24, f.h - 34) / 2
  const cx = f.x + f.w / 2
  const cy = f.y + 8 + r
  let top = 1
  for (const c of list) {
    for (let i = 0; i < c.z.length; i += 2) {
      top = Math.max(top, Math.hypot(at(c.z, i), at(c.z, i + 1)))
    }
  }
  const k = r / (1.04 * top)
  g.strokeStyle = '#E3E8E9'
  g.lineWidth = 1
  g.beginPath()
  g.moveTo(cx - r, cy)
  g.lineTo(cx + r, cy)
  g.moveTo(cx, cy - r)
  g.lineTo(cx, cy + r)
  g.stroke()
  g.strokeStyle = C.line
  g.beginPath()
  g.arc(cx, cy, k, 0, 2 * Math.PI)
  g.stroke()
  for (const c of list) {
    g.save()
    g.strokeStyle = c.color
    g.fillStyle = c.color
    g.lineWidth = c.width
    g.setLineDash(c.dash)
    g.beginPath()
    for (let i = 0; i < c.z.length; i += 2) {
      const x = cx + k * at(c.z, i)
      const y = cy - k * at(c.z, i + 1)
      if (c.dots) g.rect(x - 1, y - 1, 2, 2)
      else if (i) g.lineTo(x, y)
      else g.moveTo(x, y)
    }
    if (c.dots) g.fill()
    else g.stroke()
    g.restore()
    if (look.cursor !== null && c.f.length > 1 &&
      look.cursor >= at(c.f, 0) &&
      look.cursor <= at(c.f, c.f.length - 1)) {
      const i = nearest(c.f, look.cursor)
      g.fillStyle = c.color
      g.beginPath()
      g.arc(cx + k * at(c.z, 2 * i), cy - k * at(c.z, 2 * i + 1),
        4, 0, 2 * Math.PI)
      g.fill()
    }
  }
  g.fillStyle = C.soft
  g.font = '12px ' + FONT
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('Reflection, real and imaginary', cx, f.y + f.h - 10)
  return { box: { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r }, range }
}
