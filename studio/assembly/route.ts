// Op 10.  Resumable A* on (node, arrival direction).  Costs are
// dyadic for 0.5 and 0.25 um grids, so ties are exact.
import {
  SCRATCH, resuming, inp, inCount, outp, outCap, publish, setF, n,
  u, setU, setN, fail, MALFORMED, DOMAIN, CAPACITY, NOROUTE, MORE,
  OK
} from './abi'

const G: usize = SCRATCH
const PREV: usize = SCRATCH + 4 * 160801 * 8
const POS: usize = PREV + 4 * 160801 * 4
const HEAP: usize = POS + 4 * 160801 * 4

let nx: i32 = 0
let ny: i32 = 0
let tx: i32 = 0
let ty: i32 = 0
let STEP: f64 = 0
let size: i32 = 0
let popped: u32 = 0
let nearJ: i32 = 0
let nearH: i32 = 0
let nearState: i32 = 0

@inline
function gAt(s: i32): f64 {
  return load<f64>(G + (<usize>s << 3))
}

@inline
function pos(s: i32): i32 {
  return load<i32>(POS + (<usize>s << 2))
}

@inline
function setPos(s: i32, v: i32): void {
  store<i32>(POS + (<usize>s << 2), v)
}

@inline
function heap(i: i32): i32 {
  return load<i32>(HEAP + (<usize>i << 2))
}

@inline
function setHeap(i: i32, s: i32): void {
  store<i32>(HEAP + (<usize>i << 2), s)
  setPos(s, i + 1)
}

@inline
function dist(j: i32): i32 {
  return abs(j % nx - tx) + abs(j / nx - ty)
}

// Order by total, heuristic, y, x, then E, N, W, S.
function before(a: i32, b: i32): bool {
  const ha = dist(a >> 2)
  const hb = dist(b >> 2)
  const fa = gAt(a) + STEP * <f64>ha
  const fb = gAt(b) + STEP * <f64>hb
  if (fa != fb) return fa < fb
  if (ha != hb) return ha < hb
  return a < b
}

function up(at: i32): void {
  let i = at
  const s = heap(i)
  while (i > 0) {
    const p = (i - 1) >> 1
    const t = heap(p)
    if (!before(s, t)) break
    setHeap(i, t)
    i = p
  }
  setHeap(i, s)
}

function down(): void {
  const s = heap(0)
  let i = 0
  while (true) {
    let c = 2 * i + 1
    if (c >= size) break
    if (c + 1 < size && before(heap(c + 1), heap(c))) c++
    const t = heap(c)
    if (!before(t, s)) break
    setHeap(i, t)
    i = c
  }
  setHeap(i, s)
}

function pop(): i32 {
  const s = heap(0)
  setPos(s, -1)
  size--
  if (size > 0) {
    setHeap(0, heap(size))
    down()
  }
  return s
}

function relax(s: i32, g: f64, from: i32): void {
  const p = pos(s)
  if (p < 0) return
  if (p > 0 && !(g < gAt(s))) return
  store<f64>(G + (<usize>s << 3), g)
  store<i32>(PREV + (<usize>s << 2), from)
  if (p == 0) {
    setHeap(size, s)
    size++
    up(size - 1)
  } else up(p - 1)
}

@inline
function prev(s: i32): i32 {
  return load<i32>(PREV + (<usize>s << 2))
}

// Write node coordinates from start to s.
function emit(s: i32): bool {
  let k = 1
  for (let t = prev(s); t >= 0; t = prev(t)) k++
  if (outCap(0) < k) return false
  const o = outp(0)
  let t = s
  for (let i = k - 1; i >= 0; i--) {
    const j = t >> 2
    setN(o, 2 * i, j % nx)
    setN(o, 2 * i + 1, j / nx)
    t = prev(t)
  }
  publish(0, k)
  setF(outp(1), 0, gAt(s))
  publish(1, 1)
  return true
}

function start(): i32 {
  const p = inp(0)
  nx = n(p, 3)
  ny = n(p, 4)
  if (n(p, 2) <= 0) return fail(DOMAIN, 3)
  if (nx < 1 || nx > 401) return fail(DOMAIN, 4)
  if (ny < 1 || ny > 401) return fail(DOMAIN, 5)
  const m = nx * ny
  if (inCount(1) != m) return fail(MALFORMED, 13)
  if (inCount(2) != m) return fail(MALFORMED, 17)
  const sx = n(p, 5)
  const sy = n(p, 6)
  tx = n(p, 7)
  ty = n(p, 8)
  if (sx < 0 || sx >= nx) return fail(DOMAIN, 6)
  if (sy < 0 || sy >= ny) return fail(DOMAIN, 7)
  if (tx < 0 || tx >= nx) return fail(DOMAIN, 8)
  if (ty < 0 || ty >= ny) return fail(DOMAIN, 9)
  const e = inp(1)
  const q = inp(2)
  for (let j = 0; j < m; j++) {
    if (load<u8>(e + j) > 15) return fail(DOMAIN, 10 + j)
    if (load<u8>(q + j) > 15) return fail(DOMAIN, 10 + j)
  }
  STEP = <f64>n(p, 2) / 1000
  memory.fill(POS, 0, <usize>(4 * m) << 2)
  size = 0
  popped = 0
  nearH = i32.MAX_VALUE
  const s = 4 * (sy * nx + sx)
  for (let d = 0; d < 4; d++) relax(s + d, 0, -1)
  return OK
}

export function opRoute(): i32 {
  const c = inp(3)
  const limit = u(c, 0)
  if (limit < 1) return fail(DOMAIN, 400000)
  if (u(c, 1) > 1) return fail(DOMAIN, 400001)
  // A resume flag without its live search is a stale request.
  if (u(c, 1) == 1 && !resuming) return fail(MALFORMED, 3)
  if (!resuming) {
    const s = start()
    if (s != OK) return s
  }
  const e = inp(1)
  const q = inp(2)
  const w = outp(2)
  for (let k: u32 = 0; k < limit; k++) {
    if (size == 0) {
      setU(w, 0, popped)
      setU(w, 1, nearJ)
      publish(2, 1)
      if (!emit(nearState)) return fail(CAPACITY, 0)
      return fail(NOROUTE, nearJ)
    }
    const s = pop()
    popped++
    const j = s >> 2
    const d = s & 3
    const x = j % nx
    const y = j / nx
    const h = dist(j)
    if (h < nearH) {
      nearH = h
      nearJ = j
      nearState = s
    }
    if (h == 0) {
      setU(w, 0, popped)
      setU(w, 1, 0xffffffff)
      publish(2, 1)
      return emit(s) ? OK : fail(CAPACITY, 0)
    }
    const no: i32 = load<u8>(e + j)
    const close: i32 = load<u8>(q + j)
    const g = gAt(s)
    for (let t = 0; t < 4; t++) {
      if (t == ((d + 2) & 3)) continue
      if (no & (1 << t)) continue
      const x2 = x + (t == 0 ? 1 : t == 2 ? -1 : 0)
      const y2 = y + (t == 1 ? 1 : t == 3 ? -1 : 0)
      if (x2 < 0 || x2 >= nx || y2 < 0 || y2 >= ny) continue
      let g2 = g + STEP
      if (t != d) g2 += 6
      if (close & (1 << t)) g2 += 0.25 * STEP
      relax(4 * (y2 * nx + x2) + t, g2, s)
    }
  }
  return MORE
}
