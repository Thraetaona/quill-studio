// Independent stream reader.  It shares no code with the writer and
// trusts nothing but the bytes.

export class ReadError extends Error {
  readonly offset: number
  constructor(offset: number, why: string) {
    super('Byte ' + offset + ': ' + why)
    this.offset = offset
  }
}

export interface Boundary {
  layer: number
  // Open ring of nm pairs.
  ring: Int32Array
  offset: number
}

export interface Stream {
  library: string
  cell: string
  polygons: Boundary[]
}

export interface ReadPolicy {
  cells: readonly string[]
  layers: readonly number[]
  // Allowed coordinate frame, or null in test mode.
  frame: readonly [number, number, number, number] | null
}

const FRAME = [0, 0, 5000000, 5000000] as const

export const MOTHER_POLICY: ReadPolicy = {
  cells: ['MOTHER'], layers: [1, 2, 3, 4, 5, 6], frame: FRAME
}
export const PATCH_POLICY: ReadPolicy = {
  cells: ['PATCH'], layers: [20, 21, 22, 23, 24], frame: FRAME
}
export const EM_POLICY: ReadPolicy = {
  cells: ['QUANTUMPRO'], layers: [1, 21, 22, 90, 91, 92, 93],
  frame: FRAME
}
export const TEST_POLICY: ReadPolicy = {
  cells: ['TEST'], layers: [1, 21], frame: null
}

// 1e-3 and 1e-9 exactly as this program writes them.  A double
// cannot tell the last three bits apart, so bytes are compared.
const UNITS = [
  0x3e, 0x41, 0x89, 0x37, 0x4b, 0xc6, 0xa7, 0xf0,
  0x39, 0x44, 0xb8, 0x2f, 0xa0, 0x9b, 0x5a, 0x54
]

// Decode excess-64.  Only canonical encodings pass.
export function decodeReal8(b: Uint8Array, at: number): number {
  let m = 0n
  for (let i = 1; i < 8; i++) {
    m = m << 8n | BigInt(b[at + i] as number)
  }
  const first = b[at] as number
  if (m === 0n) {
    if (first !== 0) throw new ReadError(at, 'noncanonical zero')
    return 0
  }
  if (m < 1n << 52n) throw new ReadError(at, 'unnormalized REAL8')
  const e = (first & 127) - 64
  const x = Number(m) / 72057594037927936 * 16 ** e
  return first & 128 ? -x : x
}

const sign = (x: number): number => x > 0 ? 1 : x < 0 ? -1 : 0

// Exact turn of three points.  Each product stays below 2^53.
function turn(
  p: Int32Array, a: number, b: number, c: number
): number {
  const ax = p[2 * a] as number
  const ay = p[2 * a + 1] as number
  const ux = (p[2 * b] as number) - ax
  const uy = (p[2 * b + 1] as number) - ay
  const vx = (p[2 * c] as number) - ax
  const vy = (p[2 * c + 1] as number) - ay
  const s = ux * vy - uy * vx
  if (Math.abs(s) < 1e15) return sign(s)
  const t = BigInt(ux) * BigInt(vy) - BigInt(uy) * BigInt(vx)
  return t > 0n ? 1 : t < 0n ? -1 : 0
}

function within(
  p: Int32Array, a: number, b: number, c: number
): boolean {
  const lo = (i: number): number =>
    Math.min(p[2 * a + i] as number, p[2 * b + i] as number)
  const hi = (i: number): number =>
    Math.max(p[2 * a + i] as number, p[2 * b + i] as number)
  const x = p[2 * c] as number
  const y = p[2 * c + 1] as number
  return lo(0) <= x && x <= hi(0) && lo(1) <= y && y <= hi(1)
}

// Reject touching, crossing or overlapping nonadjacent edges.
export function checkRing(ring: Int32Array, offset: number): void {
  const n = ring.length / 2
  let area = 0n
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const k = (i + 2) % n
    area += BigInt(ring[2 * i] as number) *
      BigInt(ring[2 * j + 1] as number) -
      BigInt(ring[2 * j] as number) *
      BigInt(ring[2 * i + 1] as number)
    if (turn(ring, i, j, k) === 0) {
      throw new ReadError(offset, 'collinear or repeated vertex')
    }
  }
  if (area <= 0n) throw new ReadError(offset, 'nonpositive area')
  if (n === 4) {
    // A quadrilateral with four left turns is already simple.
    let left = true
    for (let i = 0; i < 4; i++) {
      if (turn(ring, i, (i + 1) % 4, (i + 2) % 4) < 0) left = false
    }
    if (left) return
  }
  for (let i = 0; i < n; i++) {
    const a = i
    const b = (i + 1) % n
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const c = j
      const d = (j + 1) % n
      const s1 = turn(ring, a, b, c)
      const s2 = turn(ring, a, b, d)
      const s3 = turn(ring, c, d, a)
      const s4 = turn(ring, c, d, b)
      const hit = s1 * s2 < 0 && s3 * s4 < 0 ||
        (s1 === 0 && within(ring, a, b, c)) ||
        (s2 === 0 && within(ring, a, b, d)) ||
        (s3 === 0 && within(ring, c, d, a)) ||
        (s4 === 0 && within(ring, c, d, b))
      if (hit) throw new ReadError(offset, 'self-intersection')
    }
  }
}

export function readGds(b: Uint8Array, policy: ReadPolicy): Stream {
  const v = new DataView(b.buffer, b.byteOffset, b.length)
  if (b.length > 134217728) throw new ReadError(0, 'too large')
  let at = 0
  let start = 0

  // One record.  Returns the payload offset and length.
  const take = (
    code: number, length: number | null
  ): [number, number] => {
    start = at
    if (at + 4 > b.length) throw new ReadError(at, 'early end')
    const n = v.getUint16(at)
    const got = v.getUint16(at + 2)
    if (n < 4 || n % 2 || n > 65534) {
      throw new ReadError(at, 'bad record length ' + n)
    }
    if (at + n > b.length) throw new ReadError(at, 'early end')
    if (got !== code) {
      throw new ReadError(at, 'expected ' + code.toString(16) +
        ', found ' + got.toString(16))
    }
    if (length !== null && n !== length) {
      throw new ReadError(at, 'wrong record size ' + n)
    }
    at += n
    return [start + 4, n - 4]
  }

  const dates = (code: number): void => {
    const [p] = take(code, 28)
    for (let k = 0; k < 12; k += 6) {
      const f = (i: number): number => v.getInt16(p + 2 * (k + i))
      const ok = f(0) >= 1970 && f(0) <= 2100 && f(1) >= 1 &&
        f(1) <= 12 && f(2) >= 1 && f(2) <= 31 && f(3) >= 0 &&
        f(3) < 24 && f(4) >= 0 && f(4) < 60 && f(5) >= 0 &&
        f(5) < 60
      if (!ok) throw new ReadError(p, 'bad date')
    }
  }

  const name = (code: number): string => {
    const [p, n] = take(code, null)
    if (n < 2 || n > 32) throw new ReadError(p, 'bad name length')
    let s = ''
    for (let i = 0; i < n; i++) {
      const c = b[p + i] as number
      if (c === 0 && i === n - 1) break
      s += String.fromCharCode(c)
    }
    if (!/^[A-Z0-9_]+$/.test(s)) throw new ReadError(p, 'bad name')
    return s
  }

  const [h] = take(0x0002, 6)
  if (v.getInt16(h) !== 600) throw new ReadError(h, 'bad version')
  dates(0x0102)
  const library = name(0x0206)
  const [u] = take(0x0305, 20)
  if (UNITS.some((x, i) => b[u + i] !== x) ||
    decodeReal8(b, u) !== 1e-3 || decodeReal8(b, u + 8) !== 1e-9) {
    throw new ReadError(u, 'wrong units')
  }
  dates(0x0502)
  const cell = name(0x0606)
  if (library !== 'QUILL') throw new ReadError(0, 'wrong library')
  if (!policy.cells.includes(cell)) {
    throw new ReadError(start, 'unexpected cell ' + cell)
  }
  const polygons: Boundary[] = []
  while (at + 4 <= b.length && v.getUint16(at + 2) === 0x0800) {
    const offset = at
    take(0x0800, 4)
    const [l] = take(0x0d02, 6)
    const layer = v.getInt16(l)
    if (!policy.layers.includes(layer)) {
      throw new ReadError(l, 'layer ' + layer + ' is not allowed')
    }
    const [t] = take(0x0e02, 6)
    if (v.getInt16(t) !== 0) throw new ReadError(t, 'datatype')
    const [p, n] = take(0x1003, null)
    const pairs = n / 8
    if (!Number.isInteger(pairs) || pairs < 4 || pairs > 200) {
      throw new ReadError(p, 'bad point count')
    }
    const last = p + 8 * (pairs - 1)
    if (v.getInt32(p) !== v.getInt32(last) ||
      v.getInt32(p + 4) !== v.getInt32(last + 4)) {
      throw new ReadError(p, 'open contour')
    }
    const ring = new Int32Array(2 * (pairs - 1))
    for (let i = 0; i < ring.length; i++) {
      const x = v.getInt32(p + 4 * i)
      const f = policy.frame
      if (f && (x < (f[i % 2] as number) ||
        x > (f[2 + i % 2] as number))) {
        throw new ReadError(p + 4 * i, 'outside the die')
      }
      ring[i] = x
    }
    checkRing(ring, offset)
    take(0x1100, 4)
    polygons.push({ layer, ring, offset })
  }
  if (polygons.length === 0) throw new ReadError(at, 'no boundary')
  take(0x0700, 4)
  take(0x0400, 4)
  if (at !== b.length) throw new ReadError(at, 'trailing bytes')
  return { library, cell, polygons }
}
