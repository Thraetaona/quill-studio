// Lay typed rows into the arena and read them back.  All numbers
// are little-endian through DataView, whatever the host is.
import {
  ABI, CELL_CODE, CELL_SIZE, HEADER_BYTES, IN_HI, IN_LO, IN_SLOT,
  MAGIC, MAX_IN, MAX_OUT, OPS, OUT_HI, OUT_SLOT
} from './abi'
import type { Cell, OpSpec } from './abi'

export type Numbers = ArrayLike<number>

export class LayoutError extends Error {}

export function spec(op: number): OpSpec {
  const s = OPS[op - 1]
  if (!s) throw new LayoutError('Unknown operation ' + op)
  return s
}

function align(n: number): number {
  return Math.ceil(n / 8) * 8
}

function putCell(
  v: DataView, at: number, type: Cell, x: number
): void {
  if (type === 'f64') v.setFloat64(at, x, true)
  else if (type === 'i32') v.setInt32(at, x, true)
  else if (type === 'u32') v.setUint32(at, x, true)
  else v.setUint8(at, x)
}

function getCell(v: DataView, at: number, type: Cell): number {
  if (type === 'f64') return v.getFloat64(at, true)
  if (type === 'i32') return v.getInt32(at, true)
  if (type === 'u32') return v.getUint32(at, true)
  return v.getUint8(at)
}

const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

function copyIn(
  mem: ArrayBuffer, v: DataView, at: number, type: Cell,
  data: Numbers
): void {
  // Aligned bulk copy where the host already matches the ABI.
  if (type === 'u8') {
    new Uint8Array(mem, v.byteOffset + at, data.length).set(data)
    return
  }
  if (LITTLE && type === 'f64') {
    new Float64Array(mem, v.byteOffset + at, data.length).set(data)
    return
  }
  const size = CELL_SIZE[type]
  for (let i = 0; i < data.length; i++) {
    putCell(v, at + i * size, type, data[i] as number)
  }
}

export interface Placed {
  offsets: number[]
  counts: number[]
}

// Write header, descriptors and inputs for one job.
export function writeJob(
  mem: ArrayBuffer, base: number, op: number, seq: number,
  inputs: readonly Numbers[], capacity: readonly number[]
): Placed {
  const s = spec(op)
  if (inputs.length !== s.in.length) {
    throw new LayoutError(s.name + ' needs ' + s.in.length)
  }
  if (capacity.length !== s.out.length) {
    throw new LayoutError(s.name + ' output count')
  }
  const v = new DataView(mem, base)
  new Uint8Array(mem, base, HEADER_BYTES).fill(0)
  v.setUint32(0, MAGIC, true)
  v.setUint32(4, ABI, true)
  v.setUint32(8, op, true)
  v.setUint32(12, seq, true)
  const word = (i: number, x: number): void => {
    v.setUint32(4 * i, x, true)
  }
  let at = IN_LO
  for (let i = 0; i < MAX_IN; i++) {
    const d = s.in[i]
    const data = inputs[i]
    if (!d || !data) continue
    const width = d.cols.length
    const count = data.length / width
    if (!Number.isInteger(count)) {
      throw new LayoutError(s.name + ' input ' + i + ' row width')
    }
    if (count < d.min || count > d.max) {
      throw new LayoutError(s.name + ' input ' + i + ' row count')
    }
    const bytes = data.length * CELL_SIZE[d.type]
    if (at + bytes > IN_HI) {
      throw new LayoutError(s.name + ' inputs exceed the window')
    }
    const k = IN_SLOT + 4 * i
    word(k, at)
    word(k + 1, count)
    word(k + 2, width * CELL_SIZE[d.type])
    word(k + 3, CELL_CODE[d.type])
    copyIn(mem, v, at, d.type, data)
    at = align(at + bytes)
  }
  const offsets: number[] = []
  const counts: number[] = []
  at = IN_HI
  for (let i = 0; i < MAX_OUT; i++) {
    const d = s.out[i]
    const cap = capacity[i]
    if (!d || cap === undefined) continue
    const stride = d.cols.length * CELL_SIZE[d.type]
    if (at + cap * stride > OUT_HI) {
      throw new LayoutError(s.name + ' outputs exceed the window')
    }
    const k = OUT_SLOT + 4 * i
    word(k, at)
    word(k + 1, cap)
    word(k + 2, stride)
    word(k + 3, CELL_CODE[d.type])
    offsets.push(at)
    counts.push(cap)
    at = align(at + cap * stride)
  }
  return { offsets, counts }
}

export interface Reply {
  status: number
  detail: number
  warnings: number
  // One flat row-major array per valid output, else null.
  out: (Float64Array | Int32Array | Uint32Array | null)[]
}

export function readReply(
  mem: ArrayBuffer, base: number, op: number, seq: number,
  placed: Placed
): Reply {
  const s = spec(op)
  const v = new DataView(mem, base)
  const word = (i: number): number => v.getUint32(4 * i, true)
  if (word(0) !== MAGIC || word(2) !== op || word(3) !== seq) {
    throw new LayoutError('The reply header is stale')
  }
  const valid = word(7)
  const out: Reply['out'] = []
  for (const [i, d] of s.out.entries()) {
    if (!(valid & (1 << i))) {
      out.push(null)
      continue
    }
    const at = placed.offsets[i] as number
    const cap = placed.counts[i] as number
    const used = word(OUT_SLOT + 4 * i + 1)
    if (word(OUT_SLOT + 4 * i) !== at || used > cap) {
      throw new LayoutError('The reply layout is invalid')
    }
    const n = used * d.cols.length
    if (d.type === 'f64') {
      const a = new Float64Array(n)
      if (LITTLE) a.set(new Float64Array(mem, base + at, n))
      else {
        for (let k = 0; k < n; k++) {
          a[k] = getCell(v, at + 8 * k, 'f64')
        }
      }
      out.push(a)
    } else {
      const a = d.type === 'i32'
        ? new Int32Array(n) : new Uint32Array(n)
      for (let k = 0; k < n; k++) {
        a[k] = getCell(v, at + 4 * k, d.type)
      }
      out.push(a)
    }
  }
  return {
    status: word(4), detail: word(5), warnings: word(6), out
  }
}
