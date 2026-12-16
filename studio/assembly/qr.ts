// Dense helpers.  Streaming Givens QR for least squares and a
// scaled partial-pivot solve for small square systems.
import { f, setF } from './abi'

// R holds n rows of n + 1 entries, the last column the rotated
// right-hand side.  Row is destroyed.  Returns the leftover.
export function qrRow(R: usize, row: usize, n: i32): f64 {
  const w = n + 1
  for (let j = 0; j < n; j++) {
    const b = f(row, j)
    if (b == 0) continue
    const at = R + (<usize>(j * w) << 3)
    const a = f(at, j)
    const h = Math.sqrt(a * a + b * b)
    if (h == 0) continue
    const c = a / h
    const s = b / h
    for (let k = j; k <= n; k++) {
      const x = f(at, k)
      const y = f(row, k)
      setF(at, k, c * x + s * y)
      setF(row, k, c * y - s * x)
    }
  }
  return f(row, n)
}

export function qrClear(R: usize, n: i32): void {
  memory.fill(R, 0, <usize>(n * (n + 1)) << 3)
}

// Back substitution.  False on an exactly singular diagonal.
export function qrSolve(R: usize, n: i32, x: usize): bool {
  const w = n + 1
  for (let i = n - 1; i >= 0; i--) {
    let s = f(R, i * w + n)
    for (let j = i + 1; j < n; j++) {
      s -= f(R, i * w + j) * f(x, j)
    }
    const d = f(R, i * w + i)
    if (d == 0) return false
    setF(x, i, s / d)
  }
  return true
}

// Gaussian elimination on an n by (n + m) augmented array.  The
// solution replaces the right block.  Returns the pivot ratio,
// zero for a singular matrix.
export function solveDense(A: usize, n: i32, m: i32): f64 {
  const w = n + m
  let small = Infinity
  let large: f64 = 0
  for (let c = 0; c < n; c++) {
    let best = -1
    let top: f64 = 0
    for (let r = c; r < n; r++) {
      let s: f64 = 0
      for (let j = c; j < n; j++) {
        s = Math.max(s, Math.abs(f(A, r * w + j)))
      }
      if (s == 0) return 0
      const v = Math.abs(f(A, r * w + c)) / s
      if (v > top) {
        top = v
        best = r
      }
    }
    if (best < 0) return 0
    if (best != c) {
      for (let j = 0; j < w; j++) {
        const t = f(A, c * w + j)
        setF(A, c * w + j, f(A, best * w + j))
        setF(A, best * w + j, t)
      }
    }
    const p = f(A, c * w + c)
    small = Math.min(small, Math.abs(p))
    large = Math.max(large, Math.abs(p))
    for (let r = c + 1; r < n; r++) {
      const q = f(A, r * w + c) / p
      if (q == 0) continue
      for (let j = c; j < w; j++) {
        setF(A, r * w + j, f(A, r * w + j) - q * f(A, c * w + j))
      }
    }
  }
  for (let k = n; k < w; k++) {
    for (let i = n - 1; i >= 0; i--) {
      let s = f(A, i * w + k)
      for (let j = i + 1; j < n; j++) {
        s -= f(A, i * w + j) * f(A, j * w + k)
      }
      setF(A, i * w + k, s / f(A, i * w + i))
    }
  }
  return small / large
}
