// Flat GDSII writer.  Byte grammar and limits of chapter 4.

export class StreamError extends Error {}

export interface Poly {
  layer: number
  datatype: number
  // Unclosed vertices, x0, y0, x1, y1, ... in nm.
  xy: readonly number[]
}

export const MAX_BYTES = 134217728
export const MAX_PAIRS = 200

function roundEven(x: number): number {
  const f = Math.floor(x)
  const d = x - f
  if (d < 0.5) return f
  if (d > 0.5) return f + 1
  return f % 2 === 0 ? f : f + 1
}

// Excess-64 base-16 real.  Scaling by powers of two is exact.
export function encodeReal8(x: number): Uint8Array {
  const out = new Uint8Array(8)
  if (!Number.isFinite(x)) {
    throw new StreamError('REAL8 needs a finite number')
  }
  if (x === 0) return out
  let y = Math.abs(x)
  let e = 64
  while (y >= 1) {
    y /= 16
    e++
  }
  while (y < 0.0625) {
    y *= 16
    e--
    if (e < -1200) break
  }
  let m = BigInt(roundEven(y * 2 ** 56))
  if (m === 1n << 56n) {
    m = 1n << 52n
    e++
  }
  if (e < 0 || e > 127) {
    throw new StreamError('REAL8 exponent is out of range')
  }
  out[0] = (x < 0 ? 128 : 0) | e
  for (let i = 7; i > 0; i--) {
    out[i] = Number(m & 255n)
    m >>= 8n
  }
  return out
}

// Counterclockwise, least vertex first, no redundant points.
export function normalize(xy: readonly number[]): number[] {
  let p: [number, number][] = []
  for (let i = 0; i + 1 < xy.length; i += 2) {
    const x = xy[i] as number
    const y = xy[i + 1] as number
    if (!Number.isInteger(x) || !Number.isInteger(y)) {
      throw new StreamError('A vertex is off the 1 nm grid')
    }
    const q = p[p.length - 1]
    if (!q || q[0] !== x || q[1] !== y) p.push([x, y])
  }
  while (p.length > 1) {
    const a = p[0] as [number, number]
    const b = p[p.length - 1] as [number, number]
    if (a[0] !== b[0] || a[1] !== b[1]) break
    p.pop()
  }
  for (let changed = true; changed && p.length >= 3;) {
    changed = false
    const n = p.length
    const keep: [number, number][] = []
    for (let i = 0; i < n; i++) {
      const a = p[(i + n - 1) % n] as [number, number]
      const b = p[i] as [number, number]
      const c = p[(i + 1) % n] as [number, number]
      const ux = b[0] - a[0]
      const uy = b[1] - a[1]
      const vx = c[0] - b[0]
      const vy = c[1] - b[1]
      if (ux * vy === uy * vx) {
        if (ux * vx + uy * vy < 0) {
          throw new StreamError('An edge doubles back')
        }
        changed = true
        continue
      }
      keep.push(b)
    }
    p = keep
  }
  if (p.length < 3) throw new StreamError('A polygon is empty')
  let area = 0n
  for (const [i, a] of p.entries()) {
    const b = p[(i + 1) % p.length] as [number, number]
    area += BigInt(a[0]) * BigInt(b[1]) -
      BigInt(b[0]) * BigInt(a[1])
  }
  if (area === 0n) throw new StreamError('A polygon has no area')
  if (area < 0n) p.reverse()
  let k = 0
  for (const [i, a] of p.entries()) {
    const b = p[k] as [number, number]
    if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) k = i
  }
  return [...p.slice(k), ...p.slice(0, k)].flat()
}

type Box = [number, number, number, number]
interface Boxed { p: Poly; b: Box }

function boxOf(p: Poly): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.xy.length; i += 2) {
    const x = p.xy[i] as number
    const y = p.xy[i + 1] as number
    if (x < b[0]) b[0] = x
    if (x > b[2]) b[2] = x
    if (y < b[1]) b[1] = y
    if (y > b[3]) b[3] = y
  }
  return b
}

function order(a: Boxed, b: Boxed): number {
  if (a.p.layer !== b.p.layer) return a.p.layer - b.p.layer
  if (a.p.datatype !== b.p.datatype) {
    return a.p.datatype - b.p.datatype
  }
  for (let i = 0; i < 4; i++) {
    const d = (a.b[i] as number) - (b.b[i] as number)
    if (d !== 0) return d
  }
  const p = a.p.xy
  const q = b.p.xy
  for (let i = 0; i < Math.min(p.length, q.length); i++) {
    const d = (p[i] as number) - (q[i] as number)
    if (d !== 0) return d
  }
  return p.length - q.length
}

export function rectPoly(
  layer: number, r: readonly [number, number, number, number]
): Poly {
  return {
    layer, datatype: 0,
    xy: [r[0], r[1], r[2], r[1], r[2], r[3], r[0], r[3]]
  }
}

// Canonical polygons in stream order.  Duplicates are an error.
export function canonicalize(polys: readonly Poly[]): Poly[] {
  const out = polys.map((p): Boxed => {
    const n = { ...p, xy: normalize(p.xy) }
    return { p: n, b: boxOf(n) }
  })
  out.sort(order)
  for (let i = 1; i < out.length; i++) {
    if (order(out[i - 1] as Boxed, out[i] as Boxed) === 0) {
      throw new StreamError('Two polygons are identical')
    }
  }
  return out.map(x => x.p)
}

function checkName(name: string): void {
  if (!/^[A-Z0-9_]{1,32}$/.test(name)) {
    throw new StreamError('Unsupported name ' + name)
  }
}

export function writeGds(
  cell: string, polys: readonly Poly[], lib = 'QUILL'
): Uint8Array<ArrayBuffer> {
  checkName(cell)
  checkName(lib)
  if (polys.length === 0) {
    throw new StreamError('A mask needs at least one polygon')
  }
  const all = canonicalize(polys)
  const even = (n: number): number => n + (n & 1)
  let size = 6 + 28 + 4 + even(lib.length) + 20 + 28 + 4 +
    even(cell.length) + 4 + 4
  for (const p of all) {
    const pairs = p.xy.length / 2 + 1
    if (pairs < 4 || pairs > MAX_PAIRS) {
      throw new StreamError('A boundary needs 4 to 200 points')
    }
    size += 4 + 6 + 6 + 4 + 8 * pairs + 4
  }
  if (size > MAX_BYTES) {
    throw new StreamError('The mask exceeds 128 MiB.  Reduce the ' +
      'number of holes.')
  }
  const out = new Uint8Array(size)
  const v = new DataView(out.buffer)
  let at = 0
  const head = (length: number, code: number): void => {
    v.setUint16(at, length)
    v.setUint16(at + 2, code)
    at += 4
  }
  const i16 = (code: number, ...x: number[]): void => {
    head(4 + 2 * x.length, code)
    for (const y of x) {
      v.setInt16(at, y)
      at += 2
    }
  }
  const name = (code: number, s: string): void => {
    head(4 + even(s.length), code)
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i)
    at += even(s.length)
  }
  const date = [2000, 1, 1, 0, 0, 0]
  i16(0x0002, 600)
  i16(0x0102, ...date, ...date)
  name(0x0206, lib)
  head(20, 0x0305)
  out.set(encodeReal8(1e-3), at)
  out.set(encodeReal8(1e-9), at + 8)
  at += 16
  i16(0x0502, ...date, ...date)
  name(0x0606, cell)
  for (const p of all) {
    head(4, 0x0800)
    i16(0x0d02, p.layer)
    i16(0x0e02, p.datatype)
    const n = p.xy.length
    head(4 + 4 * (n + 2), 0x1003)
    for (let i = 0; i < n + 2; i++) {
      const x = p.xy[i % n] as number
      if (x < -2147483648 || x > 2147483647) {
        throw new StreamError('A coordinate exceeds 32 bits')
      }
      v.setInt32(at, x)
      at += 4
    }
    head(4, 0x1100)
  }
  head(4, 0x0700)
  head(4, 0x0400)
  if (at !== size) throw new StreamError('Length mismatch')
  return out
}
