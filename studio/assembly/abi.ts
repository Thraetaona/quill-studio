// Arena access and strict header validation.  Every offset in a
// header is relative to base().  Nothing here allocates.
import {
  ROW, N_OPS, MAGIC, IN_LO, IN_HI, OUT_HI, TABLE
} from './layout'

export const OK: i32 = 0
export const MALFORMED: i32 = 1
export const DOMAIN: i32 = 2
export const NOCONV: i32 = 3
export const UNSTABLE: i32 = 4
export const SINGULAR: i32 = 5
export const CAPACITY: i32 = 6
export const NOROUTE: i32 = 7
export const NOMODE: i32 = 8
export const NOINFO: i32 = 9
export const MORE: i32 = 10

export const W_EXTRAP: u32 = 1
export const W_APPROX: u32 = 2
export const W_FIT: u32 = 4
export const W_WEAK: u32 = 8
export const W_UNCAL: u32 = 16
export const W_THRESH: u32 = 32
export const W_BRANCH: u32 = 64
export const W_PARTIAL: u32 = 128

export const BASE: usize = (__heap_base + 15) & ~usize(15)
export const SCRATCH: usize = BASE + 8388608

// Copy of the descriptor words of a live continuation.
const SAVED: usize = memory.data(224, 8)
let seenSeq: u32 = 0
let liveOp: i32 = 0
let liveSeq: u32 = 0
export let resuming: bool = false

@inline
function word(i: i32): u32 {
  return load<u32>(BASE + (<usize>i << 2))
}

@inline
function setWord(i: i32, v: u32): void {
  store<u32>(BASE + (<usize>i << 2), v)
}

export function inp(i: i32): usize {
  return BASE + word(8 + 4 * i)
}

export function inCount(i: i32): i32 {
  return word(9 + 4 * i)
}

export function outp(i: i32): usize {
  return BASE + word(40 + 4 * i)
}

export function outCap(i: i32): i32 {
  return word(41 + 4 * i)
}

// Publish an output descriptor with its used row count.
export function publish(i: i32, used: i32): void {
  setWord(41 + 4 * i, used)
  setWord(7, word(7) | (1 << i))
}

export function detail(v: u32): void {
  setWord(5, v)
}

export function warn(bits: u32): void {
  setWord(6, word(6) | bits)
}

export function fail(status: i32, at: u32): i32 {
  detail(at)
  return status
}

@inline
export function f(p: usize, i: i32): f64 {
  return load<f64>(p + (<usize>i << 3))
}

@inline
export function setF(p: usize, i: i32, v: f64): void {
  store<f64>(p + (<usize>i << 3), v)
}

@inline
export function u(p: usize, i: i32): u32 {
  return load<u32>(p + (<usize>i << 2))
}

@inline
export function setU(p: usize, i: i32, v: u32): void {
  store<u32>(p + (<usize>i << 2), v)
}

@inline
export function n(p: usize, i: i32): i32 {
  return load<i32>(p + (<usize>i << 2))
}

@inline
export function setN(p: usize, i: i32, v: i32): void {
  store<i32>(p + (<usize>i << 2), v)
}

@inline
export function finite(x: f64): bool {
  return x - x == 0
}

@inline
function spec(op: i32, i: i32): i32 {
  return load<i32>(TABLE + (<usize>((op - 1) * ROW + i) << 2))
}

@inline
function slotLo(d: i32): u64 {
  return word(d)
}

@inline
function slotHi(d: i32): u64 {
  return <u64>word(d) + <u64>word(d + 1) * <u64>word(d + 2)
}

function emptySlot(d: i32): bool {
  return (word(d) | word(d + 1) | word(d + 2) | word(d + 3)) == 0
}

function checkSlots(op: i32): i32 {
  const nIn = spec(op, 0)
  const nOut = spec(op, 1)
  for (let k = 0; k < 14; k++) {
    const isIn = k < 8
    const d = 8 + 4 * k
    const used = isIn ? k < nIn : k - 8 < nOut
    if (!used) {
      if (!emptySlot(d)) return d
      continue
    }
    const s = isIn ? 2 + 4 * k : 34 + 3 * (k - 8)
    const count = word(d + 1)
    const most: u32 = spec(op, isIn ? s + 3 : s + 2)
    const least: u32 = isIn ? spec(op, s + 2) : 1
    if (word(d + 3) != <u32>spec(op, s)) return d + 3
    if (word(d + 2) != <u32>spec(op, s + 1)) return d + 2
    if (count < least || count > most) return d + 1
    if (word(d) & 7) return d
    const lo = slotLo(d)
    const hi = slotHi(d)
    if ((isIn ? IN_LO : IN_HI) > lo) return d
    if ((isIn ? IN_HI : OUT_HI) < hi) return d + 1
    for (let j = isIn ? 0 : 8; j < k; j++) {
      const e = 8 + 4 * j
      if (emptySlot(e)) continue
      if (lo < slotHi(e) && slotLo(e) < hi) return d
    }
  }
  return 0
}

// Inputs must be finite before any output is touched.
function checkFinite(op: i32): i32 {
  const nIn = spec(op, 0)
  let at = 0
  for (let k = 0; k < nIn; k++) {
    if (spec(op, 2 + 4 * k) != 1) continue
    const p = inp(k)
    const m = inCount(k) * (spec(op, 3 + 4 * k) >> 3)
    for (let i = 0; i < m; i++) {
      if (!finite(f(p, i))) return at + i + 1
    }
    at += m
  }
  return 0
}

// Continue only an identical op, sequence and buffer layout.
function isContinuation(op: i32, seq: u32): bool {
  if (op != liveOp || seq != liveSeq) return false
  return memory.compare(SAVED, BASE + 32, 224) == 0
}

export function open(op: i32): i32 {
  resuming = false
  setWord(4, 0)
  setWord(5, 0)
  setWord(6, 0)
  setWord(7, 0)
  if (word(0) != MAGIC) return fail(MALFORMED, 0)
  if (word(1) != 1) return fail(MALFORMED, 1)
  if (op < 1 || op > N_OPS) return fail(MALFORMED, 2)
  if (word(2) != <u32>op) return fail(MALFORMED, 2)
  for (let i = 64; i < 256; i++) {
    if (word(i)) return fail(MALFORMED, i)
  }
  const bad = checkSlots(op)
  if (bad) return fail(MALFORMED, bad)
  const seq = word(3)
  resuming = isContinuation(op, seq)
  if (!resuming) {
    liveOp = 0
    if (seq == 0 || seq <= seenSeq) return fail(MALFORMED, 3)
    seenSeq = seq
    const nan = checkFinite(op)
    if (nan) return fail(DOMAIN, nan)
  }
  return OK
}

export function close(op: i32, status: i32): i32 {
  setWord(4, status)
  if (status == MORE) {
    liveOp = op
    liveSeq = word(3)
    memory.copy(SAVED, BASE + 32, 224)
  } else liveOp = 0
  return status
}
