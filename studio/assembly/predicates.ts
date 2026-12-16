// Op 12.  Exact segment classes and float squared distances.
import {
  inp, inCount, outp, outCap, publish, setF, n, setU, fail, DOMAIN,
  CAPACITY, OK
} from './abi'

const LIMIT: i32 = 10000000

@inline
function side(
  ax: i64, ay: i64, bx: i64, by: i64, cx: i64, cy: i64
): i64 {
  const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  return d > 0 ? 1 : d < 0 ? -1 : 0
}

function inBox(
  ax: i64, ay: i64, bx: i64, by: i64, cx: i64, cy: i64
): bool {
  return min(ax, bx) <= cx && cx <= max(ax, bx) &&
    min(ay, by) <= cy && cy <= max(ay, by)
}

// Squared distance of point c from segment ab.
function reach(
  ax: i64, ay: i64, bx: i64, by: i64, cx: i64, cy: i64
): f64 {
  const ux = bx - ax
  const uy = by - ay
  const vx = cx - ax
  const vy = cy - ay
  const l2 = ux * ux + uy * uy
  const t = ux * vx + uy * vy
  if (t <= 0 || l2 == 0) return <f64>(vx * vx + vy * vy)
  if (t >= l2) {
    const wx = cx - bx
    const wy = cy - by
    return <f64>(wx * wx + wy * wy)
  }
  const c = <f64>(ux * vy - uy * vx)
  return c * c / <f64>l2
}

export function opPairs(): i32 {
  const p = inp(0)
  const m = inCount(0)
  if (outCap(0) < m) return fail(CAPACITY, 0)
  if (outCap(1) < m) return fail(CAPACITY, 1)
  for (let i = 0; i < m; i++) {
    for (let k = 0; k < 8; k++) {
      if (abs(n(p, 9 * i + k)) > LIMIT) return fail(DOMAIN, i)
    }
    if (n(p, 9 * i + 8) < 0) return fail(DOMAIN, i)
  }
  const o = outp(0)
  const q = outp(1)
  for (let i = 0; i < m; i++) {
    const r = p + <usize>i * 36
    const ax: i64 = n(r, 0)
    const ay: i64 = n(r, 1)
    const bx: i64 = n(r, 2)
    const by: i64 = n(r, 3)
    const cx: i64 = n(r, 4)
    const cy: i64 = n(r, 5)
    const dx: i64 = n(r, 6)
    const dy: i64 = n(r, 7)
    const need: i64 = n(r, 8)
    const s1 = side(ax, ay, bx, by, cx, cy)
    const s2 = side(ax, ay, bx, by, dx, dy)
    const s3 = side(cx, cy, dx, dy, ax, ay)
    const s4 = side(cx, cy, dx, dy, bx, by)
    let cls = 0
    if (s1 == 0 && s2 == 0 && s3 == 0 && s4 == 0) {
      // Collinear.  Overlap of positive length is class 3.
      const lx = max(min(ax, bx), min(cx, dx))
      const hx = min(max(ax, bx), max(cx, dx))
      const ly = max(min(ay, by), min(cy, dy))
      const hy = min(max(ay, by), max(cy, dy))
      if (hx >= lx && hy >= ly) {
        cls = hx > lx || hy > ly ? 3 : 1
      }
    } else if (s1 * s2 < 0 && s3 * s4 < 0) cls = 2
    else if (
      (s1 == 0 && inBox(ax, ay, bx, by, cx, cy)) ||
      (s2 == 0 && inBox(ax, ay, bx, by, dx, dy)) ||
      (s3 == 0 && inBox(cx, cy, dx, dy, ax, ay)) ||
      (s4 == 0 && inBox(cx, cy, dx, dy, bx, by))
    ) cls = 1
    let d: f64 = 0
    if (cls == 0) {
      d = Math.min(
        Math.min(reach(ax, ay, bx, by, cx, cy),
          reach(ax, ay, bx, by, dx, dy)),
        Math.min(reach(cx, cy, dx, dy, ax, ay),
          reach(cx, cy, dx, dy, bx, by))
      )
    }
    const n2 = <f64>(need * need)
    setU(o, 2 * i, cls)
    setU(o, 2 * i + 1, Math.abs(d - n2) <= 1e-9 * n2 ? 1 : 0)
    setF(q, i, d)
  }
  publish(0, m)
  publish(1, m)
  return OK
}
