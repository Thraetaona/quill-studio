// Touchstone 1.x, one port, S parameters only.

export class ImportError extends Error {
  readonly line: number
  constructor(line: number, why: string) {
    super(line > 0 ? 'Line ' + line + ': ' + why : why)
    this.line = line
  }
}

export interface Trace1 {
  f: Float64Array
  re: Float64Array
  im: Float64Array
  R0: number
  // Provenance comments written by this program.
  synthetic: boolean
  channel: 'witness' | 'device' | null
  runId: string | null
  notes: string[]
}

export const MAX_BYTES = 67108864
export const MAX_SAMPLES = 1000000

const UNIT: Record<string, number> = {
  HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9
}
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eEdD][+-]?\d+)?$/

export function parseNumber(s: string, line: number): number {
  if (!NUMBER.test(s)) {
    throw new ImportError(line, 'expected a number, found ' +
      JSON.stringify(s.slice(0, 24)))
  }
  const x = Number(s.replace(/[dD]/, 'e'))
  if (!Number.isFinite(x)) {
    throw new ImportError(line, 'a number is out of range')
  }
  return x
}

export type Format = 'RI' | 'MA' | 'DB'

// One pair of a file into real and imaginary parts.
export function toComplex(
  fmt: Format, a: number, b: number, line: number
): [number, number] {
  if (fmt === 'RI') return [a, b]
  if (fmt === 'MA' && a < 0) {
    throw new ImportError(line, 'a magnitude is negative')
  }
  const m = fmt === 'DB' ? 10 ** (a / 20) : a
  if (!Number.isFinite(m)) {
    throw new ImportError(line, 'a magnitude overflows')
  }
  const t = b * Math.PI / 180
  return [m * Math.cos(t), m * Math.sin(t)]
}

export function parseTouchstone(source: string): Trace1 {
  const text = source.replace(/^\ufeff/, '')
  const f: number[] = []
  const re: number[] = []
  const im: number[] = []
  const notes: string[] = []
  let option = ''
  let scale = 1e9
  let fmt: Format = 'MA'
  let R0 = 50
  let synthetic = false
  let channel: Trace1['channel'] = null
  let runId: string | null = null
  for (const [i, raw] of text.split(/\r\n|\n|\r/).entries()) {
    const line = i + 1
    const cut = raw.indexOf('!')
    if (cut >= 0) {
      const note = raw.slice(cut + 1).trim()
      if (note) notes.push(note)
      if (/\bQUILLSIM=1\b/.test(note)) synthetic = true
      const c = /\bCHANNEL=(witness|device)\b/i.exec(note)
      if (c) {
        channel = (c[1] as string).toLowerCase() as
          'witness' | 'device'
      }
      const r = /\bRUN=([\w-]{1,80})/.exec(note)
      if (r) runId = r[1] as string
    }
    const body = (cut >= 0 ? raw.slice(0, cut) : raw).trim()
    if (!body) continue
    if (body.startsWith('[')) {
      throw new ImportError(line,
        'Touchstone 2 keywords are not supported')
    }
    if (body.startsWith('#')) {
      const now = body.slice(1).trim().toUpperCase()
        .replace(/\s+/g, ' ')
      if (option || f.length) {
        if (now === option && !f.length) continue
        throw new ImportError(line, 'a second option line')
      }
      const t = now.split(' ').filter(Boolean)
      for (let k = 0; k < t.length; k++) {
        const w = t[k] as string
        if (w in UNIT) scale = UNIT[w] as number
        else if (w === 'RI' || w === 'MA' || w === 'DB') fmt = w
        else if (w === 'R') {
          R0 = parseNumber(t[++k] ?? '', line)
          if (!(R0 > 0)) {
            throw new ImportError(line, 'R must be positive')
          }
        } else if (/^[YZHG]$/.test(w)) {
          throw new ImportError(line, 'only S data are supported')
        } else if (w !== 'S') {
          throw new ImportError(line, 'unknown option ' + w)
        }
      }
      option = now || '(defaults)'
      continue
    }
    if (!option) {
      throw new ImportError(line, 'data before the # option line')
    }
    const t = body.split(/\s+/)
    if (t.length !== 3) {
      throw new ImportError(line, 'a one-port row needs 3 numbers')
    }
    const [a, b, c] = t.map(x => parseNumber(x, line)) as
      [number, number, number]
    const [x, y] = toComplex(fmt, b, c, line)
    if (f.length >= MAX_SAMPLES) {
      throw new ImportError(line, 'more than one million samples')
    }
    f.push(a * scale)
    re.push(x)
    im.push(y)
  }
  if (f.length === 0) throw new ImportError(0, 'No samples found')
  return {
    f: Float64Array.from(f), re: Float64Array.from(re),
    im: Float64Array.from(im), R0, synthetic, channel, runId, notes
  }
}

// Change the reference resistance at one calibrated plane.
export function renormalize(t: Trace1, R0: number): Trace1 {
  const re = new Float64Array(t.f.length)
  const im = new Float64Array(t.f.length)
  // Snew = (a + S b) / (b + S a), a = R - R0, b = R + R0.
  const a = t.R0 - R0
  const b = t.R0 + R0
  for (let i = 0; i < t.f.length; i++) {
    const x = t.re[i] as number
    const y = t.im[i] as number
    const nr = a + x * b
    const ni = y * b
    const dr = b + x * a
    const di = y * a
    const d = dr * dr + di * di
    if (!(d > 0)) throw new ImportError(0, 'An open has no match')
    re[i] = (nr * dr + ni * di) / d
    im[i] = (ni * dr - nr * di) / d
  }
  return { ...t, re, im, R0 }
}

export function writeTouchstone(t: {
  f: ArrayLike<number>; re: ArrayLike<number>
  im: ArrayLike<number>; R0: number
}, notes: readonly string[]): string {
  const rows = notes.map(s => '! ' +
    s.replace(/[^\x20-\x7e]/g, '?').slice(0, 200))
  rows.push('# Hz S RI R ' + t.R0)
  for (let i = 0; i < t.f.length; i++) {
    rows.push(t.f[i] + ' ' + t.re[i] + ' ' + t.im[i])
  }
  return rows.join('\n') + '\n'
}
