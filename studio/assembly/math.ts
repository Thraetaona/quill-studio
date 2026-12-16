// Scalar helpers and fixed SI constants (2022 CODATA).
import { f } from './abi'

export const PI: f64 = Math.PI
export const H: f64 = 6.62607015e-34
export const QE: f64 = 1.602176634e-19
export const KB: f64 = 1.380649e-23
export const C0: f64 = 299792458
export const MU0: f64 = 1.25663706127e-6
export const EPS0: f64 = 1 / (MU0 * C0 * C0)
export const HBAR: f64 = H / (2 * PI)
export const PHI0: f64 = H / (2 * QE)
export const PHIB: f64 = PHI0 / (2 * PI)

// pi / AGM-sum.  K(k) = halfPiOverAgm(1, kc).  NaN if stuck.
export function halfPiOverAgm(a: f64, b: f64): f64 {
  let x = a
  let y = b
  for (let i = 0; i < 32; i++) {
    const t = 0.5 * (x + y)
    y = Math.sqrt(x * y)
    x = t
    if (Math.abs(x - y) <= 2e-15 * x) return PI / (x + y)
  }
  return NaN
}

@inline
export function comodulus(k: f64): f64 {
  return Math.sqrt((1 - k) * (1 + k))
}

// K(k) with k the modulus, not the parameter k^2.
export function ellipK(k: f64): f64 {
  return halfPiOverAgm(1, comodulus(k))
}

// r(k) = K(k)/K(k').  Logarithmic form below 1e-8.
export function ellipRatio(k: f64): f64 {
  if (k < 1e-8) return (0.5 * PI) / (Math.log(4) - Math.log(k))
  return ellipK(k) / halfPiOverAgm(1, k)
}

export function logSinh(x: f64): f64 {
  return x + Math.log(-Math.expm1(-2 * x)) - Math.log(2)
}

export function sinc(x: f64): f64 {
  if (Math.abs(x) < 1e-4) {
    const q = x * x
    return 1 - q / 6 + q * q / 120
  }
  return Math.sin(x) / x
}

// Sixteen positive nodes of 32-point Gauss-Legendre, weights.
export const GL: usize = memory.data<f64>([
  0.048307665687738324, 0.1444719615827965,
  0.23928736225213706, 0.33186860228212767,
  0.42135127613063533, 0.5068999089322294,
  0.5877157572407623, 0.6630442669302152,
  0.7321821187402897, 0.7944837959679424,
  0.84936761373257, 0.8963211557660521,
  0.9349060759377397, 0.9647622555875064,
  0.9856115115452684, 0.9972638618494816,
  0.09654008851472766, 0.09563872007927471,
  0.09384439908080451, 0.09117387869576378,
  0.08765209300440378, 0.08331192422694671,
  0.07819389578707023, 0.07234579410884834,
  0.06582222277636168, 0.058684093478535565,
  0.05099805926237609, 0.042835898022226836,
  0.034273862913021765, 0.025392065309262024,
  0.016274394730905743, 0.007018610009470506
])

@inline
export function glNode(i: i32): f64 {
  return i < 16 ? -f(GL, 15 - i) : f(GL, i - 16)
}

@inline
export function glWeight(i: i32): f64 {
  return i < 16 ? f(GL, 31 - i) : f(GL, i)
}

// Heap sort of n doubles at p, ascending, in place.
export function sortF(p: usize, n: i32): void {
  for (let i = (n >> 1) - 1; i >= 0; i--) sift(p, i, n)
  for (let e = n - 1; e > 0; e--) {
    const t = load<f64>(p)
    store<f64>(p, load<f64>(p + (<usize>e << 3)))
    store<f64>(p + (<usize>e << 3), t)
    sift(p, 0, e)
  }
}

function sift(p: usize, at: i32, n: i32): void {
  let i = at
  const v = load<f64>(p + (<usize>i << 3))
  while (true) {
    let c = 2 * i + 1
    if (c >= n) break
    let x = load<f64>(p + (<usize>c << 3))
    if (c + 1 < n) {
      const y = load<f64>(p + (<usize>(c + 1) << 3))
      if (y > x) {
        x = y
        c++
      }
    }
    if (x <= v) break
    store<f64>(p + (<usize>i << 3), x)
    i = c
  }
  store<f64>(p + (<usize>i << 3), v)
}

export function medianSorted(p: usize, n: i32): f64 {
  const h = n >> 1
  const x = load<f64>(p + (<usize>h << 3))
  if (n & 1) return x
  return 0.5 * (x + load<f64>(p + (<usize>(h - 1) << 3)))
}
