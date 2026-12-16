// Op 11.  Constant-width outline of an axial centerline with
// optional 45 degree chamfers.  Coordinates stay integral.
import {
  SCRATCH, inp, inCount, outp, outCap, publish, setF, n, setN, fail,
  DOMAIN, SINGULAR, CAPACITY, OK
} from './abi'

const P: usize = SCRATCH
const Q: usize = SCRATCH + 8192 * 2 * 8

let count: i32 = 0

@inline
function px(p: usize, i: i32): i64 {
  return n(p, 2 * i)
}

@inline
function py(p: usize, i: i32): i64 {
  return n(p, 2 * i + 1)
}

@inline
function sgn(x: i64): i64 {
  return x > 0 ? 1 : x < 0 ? -1 : 0
}

// Drop repeated and straight-through vertices.  Nonzero on an
// off-grid vertex, a reversal or a slope other than 0, 45 or 90
// degrees.
function clean(src: usize, m: i32, grid: i64): i32 {
  count = 0
  for (let i = 0; i < m; i++) {
    const x = px(src, i)
    const y = py(src, i)
    if (x % grid != 0 || y % grid != 0) return i + 1
    if (count > 0) {
      const dx = x - px(P, count - 1)
      const dy = y - py(P, count - 1)
      if (dx == 0 && dy == 0) continue
      if (dx != 0 && dy != 0 && dx != dy && dx != -dy) {
        return i + 1
      }
      if (count > 1) {
        const ex = px(P, count - 1) - px(P, count - 2)
        const ey = py(P, count - 1) - py(P, count - 2)
        if (ex * dy == ey * dx) {
          if (ex * dx + ey * dy < 0) return i + 1
          count--
        }
      }
    }
    setN(P, 2 * count, <i32>x)
    setN(P, 2 * count + 1, <i32>y)
    count++
  }
  return count < 2 ? 1 : 0
}

function chamfer(most: i64, grid: i64): void {
  let k = 1
  setN(Q, 0, n(P, 0))
  setN(Q, 1, n(P, 1))
  for (let i = 1; i < count - 1; i++) {
    const x = px(P, i)
    const y = py(P, i)
    const ax = x - px(P, i - 1)
    const ay = y - py(P, i - 1)
    const bx = px(P, i + 1) - x
    const by = py(P, i + 1) - y
    let t: i64 = 0
    if (ax * bx + ay * by == 0 && (ax == 0 || ay == 0)) {
      const la = abs(ax + ay) / 3
      const lb = abs(bx + by) / 3
      t = min(most, min(la, lb))
      t -= t % grid
    }
    if (t > 0) {
      setN(Q, 2 * k, <i32>(x - sgn(ax) * t))
      setN(Q, 2 * k + 1, <i32>(y - sgn(ay) * t))
      k++
      setN(Q, 2 * k, <i32>(x + sgn(bx) * t))
      setN(Q, 2 * k + 1, <i32>(y + sgn(by) * t))
      k++
    } else {
      setN(Q, 2 * k, <i32>x)
      setN(Q, 2 * k + 1, <i32>y)
      k++
    }
  }
  setN(Q, 2 * k, n(P, 2 * count - 2))
  setN(Q, 2 * k + 1, n(P, 2 * count - 1))
  count = k + 1
  memory.copy(P, Q, <usize>count << 3)
}

// One contour corner on side s (1 left, -1 right) at vertex i.
let OX: i64 = 0
let OY: i64 = 0

function corner(i: i32, s: i64, half: i64, diag: i64): bool {
  const x = px(P, i)
  const y = py(P, i)
  const last = count - 1
  const a = i == 0 ? 0 : i - 1
  const b = i == last ? last - 1 : i
  const ux = sgn(px(P, a + 1) - px(P, a))
  const uy = sgn(py(P, a + 1) - py(P, a))
  const vx = sgn(px(P, b + 1) - px(P, b))
  const vy = sgn(py(P, b + 1) - py(P, b))
  if (i == 0 || i == last) {
    if (ux != 0 && uy != 0) return false
    OX = x - s * uy * half
    OY = y + s * ux * half
    return true
  }
  // Lines n . p = c with left normals (-uy, ux) and (-vy, vx).
  const ca = -uy * x + ux * y +
    s * (ux != 0 && uy != 0 ? diag : half)
  const cb = -vy * x + vx * y +
    s * (vx != 0 && vy != 0 ? diag : half)
  const det = -uy * vx + ux * vy
  if (det == 0) return false
  const tx = ca * vx - ux * cb
  const ty = -uy * cb + vy * ca
  if (tx % det != 0 || ty % det != 0) return false
  OX = tx / det
  OY = ty / det
  return true
}

export function opOutline(): i32 {
  const p = inp(1)
  const width: i64 = n(p, 0)
  const grid: i64 = n(p, 1)
  const most: i64 = n(p, 2)
  if (grid <= 0) return fail(DOMAIN, 2)
  if (width <= 0 || width % (2 * grid) != 0) {
    return fail(DOMAIN, 1)
  }
  if (most < 0) return fail(DOMAIN, 3)
  const bad = clean(inp(0), inCount(0), grid)
  if (bad) return fail(DOMAIN, 3 + bad)
  if (most > 0) chamfer(most, grid)
  const m = 2 * count
  if (outCap(0) < m) return fail(CAPACITY, 0)
  const half = width / 2
  const w = <f64>width / Math.SQRT2 / <f64>grid
  const diag = <i64>Math.ceil(w) * grid
  const o = outp(0)
  for (let i = 0; i < count; i++) {
    if (!corner(i, -1, half, diag)) return fail(SINGULAR, i)
    setN(o, 2 * i, <i32>OX)
    setN(o, 2 * i + 1, <i32>OY)
    if (!corner(i, 1, half, diag)) return fail(SINGULAR, i)
    const j = m - 1 - i
    setN(o, 2 * j, <i32>OX)
    setN(o, 2 * j + 1, <i32>OY)
  }
  // Each side must advance with its centerline segment.
  let len: f64 = 0
  for (let i = 0; i < count - 1; i++) {
    const dx = px(P, i + 1) - px(P, i)
    const dy = py(P, i + 1) - py(P, i)
    const r = px(o, i + 1) - px(o, i)
    const s = py(o, i + 1) - py(o, i)
    if (r * dx + s * dy <= 0) return fail(SINGULAR, i)
    const j = m - 1 - i
    const t = px(o, j - 1) - px(o, j)
    const q = py(o, j - 1) - py(o, j)
    if (t * dx + q * dy <= 0) return fail(SINGULAR, i)
    len += Math.hypot(<f64>dx, <f64>dy)
  }
  publish(0, m)
  setF(outp(1), 0, len * 1e-9)
  publish(1, 1)
  return OK
}
