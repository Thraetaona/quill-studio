export function abi(): i32 {
  return 1
}

export function base(): usize {
  return (__heap_base + 15) & ~usize(15)
}

// First two doubles in the arena hold k and K(k).
export function probe(): i32 {
  const p = base()
  const k = load<f64>(p)
  if (!(k >= 0 && k < 1)) return 2
  let a = 1.0
  let b = Math.sqrt((1 - k) * (1 + k))
  for (let i = 0; i < 32; i++) {
    const t = 0.5 * (a + b)
    b = Math.sqrt(a * b)
    a = t
    if (a - b < 2e-15 * a) {
      store<f64>(p + 8, Math.PI / (a + b))
      return 0
    }
  }
  return 3
}
