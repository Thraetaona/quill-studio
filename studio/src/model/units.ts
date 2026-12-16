// Branded numbers.  A plain number still converts, two different
// units do not.
type Unit<U extends string> = number & { readonly unit?: U }
export type Nm = Unit<'nm'>
export type Hz = Unit<'Hz'>
export type RadPerSec = Unit<'rad/s'>
export type Kelvin = Unit<'K'>
export type Tesla = Unit<'T'>
export type Henry = Unit<'H'>
export type Farad = Unit<'F'>
export type Ohm = Unit<'ohm'>
export type Meter = Unit<'m'>
export type Watts = Unit<'W'>
export type Ampere = Unit<'A'>
export type Rad = Unit<'rad'>

export const UM = 1000
export const PI = Math.PI
export const DEG = Math.PI / 180

// Nearest nm with half ties away from zero.
export function nm(um: number): Nm {
  const x = um * 1000
  const r = Math.round(Math.abs(x))
  return x < 0 ? -r : r
}

// Nearest multiple of a grid, half ties away from zero.
export function snap(x: number, grid: number): number {
  const r = Math.round(Math.abs(x) / grid + 1e-9) * grid
  return x < 0 && r !== 0 ? -r : r
}

const PREFIX: readonly [number, string][] = [
  [1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''],
  [1e-3, 'm'], [1e-6, '\u00b5'], [1e-9, 'n'], [1e-12, 'p'],
  [1e-15, 'f'], [1e-18, 'a'], [1e-21, 'z']
]

// Engineering notation with a fixed count of significant digits.
export function eng(
  x: number | null | undefined, unit: string, digits = 4
): string {
  if (x === null || x === undefined) return 'unknown'
  if (!Number.isFinite(x)) return 'undefined'
  if (x === 0) return '0 ' + unit
  // A reciprocal unit takes no prefix.
  if (unit.startsWith('1/')) return trim(x, digits) + ' ' + unit
  const a = Math.abs(x)
  const p = PREFIX.find(q => a >= q[0] * 0.9999999) ??
    [1e-21, 'z'] as const
  return trim(x / p[0], digits) + ' ' + p[1] + unit
}

// Plain ASCII units from the data files, as a person writes them.
export function pretty(t: string): string {
  return t.replace(/\buohm\b/g, '\u00b5\u03a9')
    .replace(/\bohms?\b/g, '\u03a9').replace(/\bum\b/g, '\u00b5m')
    .replace(/\^2\b/g, '\u00b2').replace(/<=/g, '\u2264')
    .replace(/\+\/-/g, '\u00b1').replace(/(^|\s)-(?=\d)/g, '$1\u2212')
}

export function trim(x: number, digits = 4): string {
  const s = x.toPrecision(digits)
  if (s.includes('e')) return String(Number(s))
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}

export function dbm(w: number): number {
  return 10 * Math.log10(w / 1e-3)
}
