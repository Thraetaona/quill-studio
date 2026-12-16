// CSV sweeps with named columns or an explicit three-column map.
import {
  ImportError, MAX_SAMPLES, parseNumber, toComplex
} from './touchstone'
import type { Trace1 } from './touchstone'

export interface ColumnMap {
  f: number
  a: number
  b: number
  fScale: number
  format: 'RI' | 'MA' | 'DB'
  angle: 'deg' | 'rad'
}

// RFC 4180 rows.  Quotes may hold commas and line breaks.
export function parseCsv(source: string): string[][] {
  const s = source.replace(/^\ufeff/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  const endCell = (): void => {
    row.push(cell)
    cell = ''
  }
  const endRow = (): void => {
    endCell()
    if (row.length > 1 || row[0] !== '') rows.push(row)
    row = []
  }
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string
    if (c === '\n') line++
    if (quoted) {
      if (c !== '"') cell += c
      else if (s[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (c === '"') {
      if (cell !== '') {
        throw new ImportError(line, 'a quote inside a plain field')
      }
      quoted = true
    } else if (c === ',') endCell()
    else if (c === '\n') endRow()
    else if (c === '\r') {
      if (s[i + 1] !== '\n') endRow()
    } else cell += c
  }
  if (quoted) throw new ImportError(line, 'an open quote')
  if (cell !== '' || row.length) endRow()
  return rows
}

const FREQ: Record<string, number> = {
  f_hz: 1, freq_hz: 1, frequency_hz: 1, f_khz: 1e3, f_mhz: 1e6,
  f_ghz: 1e9, freq_ghz: 1e9, frequency_ghz: 1e9
}

// Column roles from the header, or null when a map is needed.
export function inferColumns(header: readonly string[]):
  ColumnMap | null {
  const h = header.map(x => x.trim().toLowerCase())
  const f = h.findIndex(x => x in FREQ)
  if (f < 0) return null
  const fScale = FREQ[h[f] as string] as number
  const at = (...names: string[]): number =>
    h.findIndex(x => names.includes(x))
  const re = at('re', 'real', 's11_re')
  const im = at('im', 'imag', 's11_im')
  if (re >= 0 && im >= 0) {
    return { f, a: re, b: im, fScale, format: 'RI', angle: 'deg' }
  }
  const db = at('mag_db', 's11_db', 'db')
  const ma = at('mag', 'magnitude', 'abs')
  const deg = at('phase_deg', 'angle_deg')
  const rad = at('phase_rad', 'angle_rad')
  if (db < 0 && ma < 0) return null
  if (deg < 0 && rad < 0) {
    throw new ImportError(1,
      'Magnitude alone cannot separate the two loss rates')
  }
  return {
    f, a: db >= 0 ? db : ma, b: deg >= 0 ? deg : rad, fScale,
    format: db >= 0 ? 'DB' : 'MA', angle: deg >= 0 ? 'deg' : 'rad'
  }
}

export function parseCsvTrace(
  source: string, map?: ColumnMap
): Trace1 & { extra: Record<string, string[]> } {
  const rows = parseCsv(source)
  const header = rows[0]
  if (!header) throw new ImportError(0, 'The file is empty')
  if (/;/.test(header.join(',')) && header.length < 3) {
    throw new ImportError(1,
      'Semicolons suggest decimal commas.  Save with points.')
  }
  const named = header.some(x => /[a-z]/i.test(x) &&
    !/^[+-]?\d/.test(x.trim()))
  const m = map ?? (named ? inferColumns(header) : null)
  if (!m) {
    throw new ImportError(1, 'Name the columns f_Hz,re,im or ' +
      'f_GHz,mag_dB,phase_deg')
  }
  const body = named ? rows.slice(1) : rows
  if (body.length > MAX_SAMPLES) {
    throw new ImportError(0, 'More than one million samples')
  }
  const n = body.length
  if (n === 0) throw new ImportError(0, 'No samples found')
  const f = new Float64Array(n)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  const extra: Record<string, string[]> = {}
  const keep: [number, string[]][] = []
  for (const [k, name] of header.entries()) {
    if (!named || k === m.f || k === m.a || k === m.b) continue
    const l: string[] = []
    extra[name.trim() || 'column ' + (k + 1)] = l
    keep.push([k, l])
  }
  for (const [i, r] of body.entries()) {
    const line = i + (named ? 2 : 1)
    if (r.length !== header.length) {
      throw new ImportError(line, 'has ' + r.length + ' fields, ' +
        'the header has ' + header.length)
    }
    const get = (k: number): number =>
      parseNumber((r[k] ?? '').trim(), line)
    f[i] = get(m.f) * m.fScale
    const b = get(m.b)
    const t = m.format !== 'RI' && m.angle === 'rad'
      ? b * 180 / Math.PI : b
    const [x, y] = toComplex(m.format, get(m.a), t, line)
    re[i] = x
    im[i] = y
    for (const [k, l] of keep) l.push(r[k] as string)
  }
  const flag = extra['QUILLSIM']
  return {
    f, re, im, R0: 50, synthetic: flag?.[0] === '1',
    channel: null, runId: null, notes: [], extra
  }
}

// One CSV cell.  Text that a spreadsheet would run is defused.
export function csvCell(x: string | number | null): string {
  if (x === null) return ''
  if (typeof x === 'number') return String(x)
  const s = /^[=+\-@\t\r]/.test(x) ? "'" + x : x
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

export function csvTable(
  rows: readonly (readonly (string | number | null)[])[]
): string {
  return rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n'
}
