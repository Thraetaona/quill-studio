// Complex arithmetic through two result registers, so a repeated
// solve never allocates.
export let CR: f64 = 0
export let CI: f64 = 0

@inline
export function cset(a: f64, b: f64): void {
  CR = a
  CI = b
}

@inline
export function cmul(a: f64, b: f64, c: f64, d: f64): void {
  const r = a * c - b * d
  CI = a * d + b * c
  CR = r
}

// Scale by the larger denominator part before dividing.
export function cdiv(a: f64, b: f64, c: f64, d: f64): void {
  const m = Math.max(Math.abs(c), Math.abs(d))
  const x = c / m
  const y = d / m
  const q = x * x + y * y
  const r = (a / m * x + b / m * y) / q
  CI = (b / m * x - a / m * y) / q
  CR = r
}

@inline
export function cexp(a: f64, b: f64): void {
  const e = Math.exp(a)
  CR = e * Math.cos(b)
  CI = e * Math.sin(b)
}

@inline
export function cabs(a: f64, b: f64): f64 {
  return Math.hypot(a, b)
}

@inline
export function norm2(a: f64, b: f64): f64 {
  return a * a + b * b
}
