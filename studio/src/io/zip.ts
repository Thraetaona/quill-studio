// ZIP with sorted entries and a fixed time, and a strict reader
// that trusts no declared size.
import { Inflate, zipSync } from 'fflate'

export class ZipError extends Error {}

export type Files = Map<string, Uint8Array>

export const MAX_ENTRIES = 512
export const MAX_TOTAL = 268435456

const CRC = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC[n] = c
}

export function crc32(b: Uint8Array, seed = 0): number {
  let c = ~seed
  for (let i = 0; i < b.length; i++) {
    c = (CRC[(c ^ (b[i] as number)) & 255] as number) ^ (c >>> 8)
  }
  return ~c >>> 0
}

// A plain relative path that is safe on every desktop system.
export function checkPath(p: string): void {
  const parts = p.split('/')
  const bad = p.length === 0 || p.length > 240 ||
    /[\\:*?"<>|\x00-\x1f\x7f]/.test(p) ||
    parts.some(s => s === '' || s === '.' || s === '..' ||
      /[. ]$/.test(s))
  if (bad) throw new ZipError('Unsafe path in the archive')
}

export function writeZip(files: Files): Uint8Array<ArrayBuffer> {
  const names = [...files.keys()].sort()
  checkNames(names)
  const tree: Record<string, [Uint8Array, object]> = {}
  for (const n of names) {
    const data = files.get(n) as Uint8Array
    // Hashes and photos are already dense.
    const level = /\.(png|jpe?g|webp)$/i.test(n) ? 0 : 6
    tree[n] = [data, { level }]
  }
  const z = zipSync(tree as never, {
    mtime: new Date(1980, 0, 1, 0, 0, 0)
  })
  return new Uint8Array(z)
}

function checkNames(names: readonly string[]): void {
  if (names.length > MAX_ENTRIES) {
    throw new ZipError('The archive has more than 512 entries')
  }
  const seen = new Set<string>()
  for (const n of names) {
    checkPath(n)
    const key = n.toLowerCase()
    if (seen.has(key)) {
      throw new ZipError('The archive repeats ' + n)
    }
    seen.add(key)
  }
}

interface Entry {
  name: string; method: number; crc: number; packed: number
  size: number; at: number
}

function directory(b: Uint8Array, v: DataView): Entry[] {
  // End record, with a comment of up to 65535 bytes.
  let e = b.length - 22
  const stop = Math.max(0, e - 65535)
  while (e >= stop && (v.getUint32(e, true) !== 0x06054b50 ||
    e + 22 + v.getUint16(e + 20, true) !== b.length)) e--
  if (e < stop) throw new ZipError('This is not a ZIP file')
  const count = v.getUint16(e + 10, true)
  const size = v.getUint32(e + 12, true)
  let at = v.getUint32(e + 16, true)
  if (v.getUint16(e + 4, true) || v.getUint16(e + 6, true) ||
    v.getUint16(e + 8, true) !== count || at + size > e) {
    throw new ZipError('The archive directory is damaged')
  }
  if (count > MAX_ENTRIES) {
    throw new ZipError('The archive has more than 512 entries')
  }
  const text = new TextDecoder('utf-8', { fatal: true })
  const out: Entry[] = []
  const end = at + size
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || v.getUint32(at, true) !== 0x02014b50) {
      throw new ZipError('The archive directory is damaged')
    }
    const flags = v.getUint16(at + 8, true)
    const n = v.getUint16(at + 28, true)
    const skip = v.getUint16(at + 30, true) +
      v.getUint16(at + 32, true)
    if (at + 46 + n + skip > end) {
      throw new ZipError('The archive directory is damaged')
    }
    if (flags & 1) throw new ZipError('The archive is encrypted')
    let name: string
    try {
      name = text.decode(b.subarray(at + 46, at + 46 + n))
    } catch {
      throw new ZipError('Unsafe path in the archive')
    }
    out.push({
      name, method: v.getUint16(at + 10, true),
      crc: v.getUint32(at + 16, true),
      packed: v.getUint32(at + 20, true),
      size: v.getUint32(at + 24, true),
      at: v.getUint32(at + 42, true)
    })
    at += 46 + n + skip
  }
  return out
}

function unpack(b: Uint8Array, e: Entry, from: number): Uint8Array {
  const src = b.subarray(from, from + e.packed)
  if (e.method === 0) {
    if (e.packed !== e.size) {
      throw new ZipError(e.name + ' has a wrong size')
    }
    return src.slice()
  }
  const out = new Uint8Array(e.size)
  let n = 0
  let done = false
  const s = new Inflate((chunk, last) => {
    if (n + chunk.length > e.size) {
      throw new ZipError(e.name + ' is larger than it declares')
    }
    out.set(chunk, n)
    n += chunk.length
    done = last
  })
  try {
    for (let i = 0; i < src.length; i += 16384) {
      s.push(src.subarray(i, i + 16384), i + 16384 >= src.length)
    }
  } catch (x) {
    if (x instanceof ZipError) throw x
    throw new ZipError(e.name + ' cannot be unpacked')
  }
  if (!done || n !== e.size) {
    throw new ZipError(e.name + ' is cut short')
  }
  return out
}

export function readZip(b: Uint8Array): Files {
  if (b.length < 22) throw new ZipError('This is not a ZIP file')
  const v = new DataView(b.buffer, b.byteOffset, b.length)
  const list = directory(b, v)
  // A plain folder entry holds nothing.
  const real = list.filter(e => !(e.size === 0 &&
    e.name.endsWith('/')))
  for (const e of list) {
    if (!real.includes(e)) checkPath(e.name.slice(0, -1))
  }
  checkNames(real.map(e => e.name))
  let total = 0
  for (const e of real) {
    total += e.size
    if (e.method !== 0 && e.method !== 8) {
      throw new ZipError(e.name + ' uses an unknown compression')
    }
  }
  if (total > MAX_TOTAL) {
    throw new ZipError('The archive unpacks to more than 256 MiB')
  }
  const out: Files = new Map()
  let last = 0
  for (const e of [...real].sort((a, c) => a.at - c.at)) {
    if (e.at < last || e.at + 30 > b.length ||
      v.getUint32(e.at, true) !== 0x04034b50) {
      throw new ZipError(e.name + ' has a damaged header')
    }
    const n = v.getUint16(e.at + 26, true)
    const from = e.at + 30 + n + v.getUint16(e.at + 28, true)
    if (from + e.packed > b.length) {
      throw new ZipError(e.name + ' is cut short')
    }
    const local = new TextDecoder().decode(
      b.subarray(e.at + 30, e.at + 30 + n))
    if (local !== e.name) {
      throw new ZipError(e.name + ' has two names')
    }
    const data = unpack(b, e, from)
    if (crc32(data) !== e.crc) {
      throw new ZipError(e.name + ' is damaged')
    }
    out.set(e.name, data)
    last = from + e.packed
  }
  return out
}
