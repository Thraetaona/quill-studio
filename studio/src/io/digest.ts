// SHA-256 and canonical JSON.  WebCrypto is missing on some file
// origins, so the bundled routine is always present.

const K = new Uint32Array(64)
const H0 = new Uint32Array(8)

// Fractional bits of the roots of the first 64 primes.
{
  const frac = (x: number): number =>
    Math.floor((x - Math.floor(x)) * 4294967296)
  let n = 0
  for (let p = 2; n < 64; p++) {
    let prime = true
    for (let d = 2; d * d <= p; d++) if (p % d === 0) prime = false
    if (!prime) continue
    if (n < 8) H0[n] = frac(Math.sqrt(p))
    K[n++] = frac(Math.cbrt(p))
  }
}

const rot = (x: number, n: number): number =>
  (x >>> n) | (x << (32 - n))

export function sha256Sync(data: Uint8Array): string {
  const n = data.length
  const blocks = Math.floor((n + 8) / 64) + 1
  const tail = new Uint8Array(128)
  const full = Math.floor(n / 64)
  tail.set(data.subarray(full * 64))
  tail[n - full * 64] = 128
  const left = (blocks - full) * 64
  const tv = new DataView(tail.buffer)
  tv.setUint32(left - 8, Math.floor(n / 536870912))
  tv.setUint32(left - 4, (n % 536870912) * 8)
  const dv = new DataView(data.buffer, data.byteOffset, n)
  const h = H0.slice()
  const w = new Uint32Array(64)
  for (let b = 0; b < blocks; b++) {
    const v = b < full ? dv : tv
    const at = (b < full ? b : b - full) * 64
    for (let i = 0; i < 16; i++) w[i] = v.getUint32(at + 4 * i)
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15] as number
      const y = w[i - 2] as number
      const s0 = rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)
      const s1 = rot(y, 17) ^ rot(y, 19) ^ (y >>> 10)
      w[i] = (w[i - 16] as number) + s0 +
        (w[i - 7] as number) + s1
    }
    let [a, c, d, e, f, g, p, q] = h as unknown as
      [number, number, number, number, number, number, number,
        number]
    for (let i = 0; i < 64; i++) {
      const s1 = rot(f, 6) ^ rot(f, 11) ^ rot(f, 25)
      const ch = (f & g) ^ (~f & p)
      const t1 = (q + s1 + ch + (K[i] as number) +
        (w[i] as number)) | 0
      const s0 = rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)
      const t2 = (s0 + ((a & c) ^ (a & d) ^ (c & d))) | 0
      q = p
      p = g
      g = f
      f = (e + t1) | 0
      e = d
      d = c
      c = a
      a = (t1 + t2) | 0
    }
    for (const [i, x] of [a, c, d, e, f, g, p, q].entries()) {
      h[i] = (h[i] as number) + x
    }
  }
  return Array.from(h, x => x.toString(16).padStart(8, '0'))
    .join('')
}

export async function sha256(
  data: Uint8Array<ArrayBuffer>
): Promise<string> {
  const s = globalThis.crypto?.subtle
  if (!s) return sha256Sync(data)
  const d = new Uint8Array(await s.digest('SHA-256', data))
  return Array.from(d, x => x.toString(16).padStart(2, '0'))
    .join('')
}

// Sorted keys, finite numbers and no negative zero.
export function canonical(x: unknown): string {
  if (x === null || typeof x === 'boolean') return String(x)
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) throw Error('A number is not finite')
    return JSON.stringify(x === 0 ? 0 : x)
  }
  if (typeof x === 'string') return JSON.stringify(x)
  if (Array.isArray(x)) {
    return '[' + x.map(canonical).join(',') + ']'
  }
  if (typeof x === 'object') {
    const o = x as Record<string, unknown>
    return '{' + Object.keys(o).sort()
      .filter(k => o[k] !== undefined)
      .map(k => JSON.stringify(k) + ':' + canonical(o[k]))
      .join(',') + '}'
  }
  throw Error('A value cannot be stored')
}

export function hashJson(x: unknown): string {
  return sha256Sync(new TextEncoder().encode(canonical(x)))
}
