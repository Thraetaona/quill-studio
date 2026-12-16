// Photo registration: exact maps, honest margins, loud failures.
import { beforeAll, describe, expect, it } from 'vitest'
import { Xorshift } from '../src/data/simulate'
import { camera, renderScene, SCENES, snapBlob, snapCross, truth,
  uncamera } from '../src/draw/microscope'
import { luminance } from '../src/draw/microscope'
import { KernelError } from '../src/kernel/host'
import type { Kernel } from '../src/kernel/host'
import { register } from '../src/kernel/physics'
import { CHECKS, FIDUCIALS, KEY } from '../src/layout/cells'
import { mapPoint, registerStamp } from '../src/layout/register'
import { DECKS } from '../src/model/deck'
import { EMPTY_STAMP } from '../src/model/presets'
import type { Pt, Stamp } from '../src/model/schema'
import { openKernel } from './load'

let k: Kernel
beforeAll(async () => { k = await openKernel() })

const GRID: Pt[] = Array.from({ length: 81 }, (_, i): Pt =>
  [(i % 9) * 20000 - 80000, Math.floor(i / 9) * 20000 - 80000])

const stamp = (s: Partial<Stamp> = {}): Stamp => {
  const t = truth()
  return {
    ...EMPTY_STAMP, source: 'practice', scene: 'first',
    width: 1536, height: 1536, marks_px: t.marks, key_px: t.key,
    checks_px: t.checks, ...s
  }
}

// Chip nm to photo px for each kind of camera.
const spin = (deg: number, s: number, c: Pt) => (p: Pt): Pt => {
  const a = deg * Math.PI / 180
  const x = p[0] / 1000
  const y = -p[1] / 1000
  return [
    c[0] + s * (Math.cos(a) * x - Math.sin(a) * y),
    c[1] + s * (Math.sin(a) * x + Math.cos(a) * y)
  ]
}
const tilt = (p: Pt): Pt => {
  const x = p[0] / 1000
  const y = -p[1] / 1000
  const w = 1 + 0.0011 * x - 0.0007 * y
  return [900 + (5 * x + 0.4 * y) / w, 700 + (5.2 * y - 0.3 * x) / w]
}
const CAMERAS: Record<string, (p: Pt) => Pt> = {
  identity: p => [p[0] / 1000, -p[1] / 1000],
  rotation: spin(23, 6.2, [760, 770]),
  perspective: tilt,
  'off-center crop': spin(-4, 11, [3900, 210]),
  'built-in scene': p => camera(p[0] / 1000, p[1] / 1000)
}

const pairsOf = (f: (p: Pt) => Pt): number[] =>
  FIDUCIALS.flatMap(([x, y]) => [...f([x, y]), x, y])

describe('Registration', () => {
  for (const [name, f] of Object.entries(CAMERAS)) {
    it('maps 81 points through ' + name, () => {
      const r = register(k, pairsOf(f), GRID.flatMap(f), 0.5, 150)
      let raw = 0
      let snapped = 0
      for (const [i, p] of GRID.entries()) {
        for (const j of [0, 1] as const) {
          const x = r.points[3 * i + j] as number
          raw = Math.max(raw, Math.abs(x - p[j]))
          snapped = Math.max(snapped, Math.abs(Math.round(x) - x))
          expect(Math.round(x) + 0).toBe(p[j])
        }
      }
      console.log(name + ', worst forward error', raw, 'nm')
      expect(raw).toBeLessThan(0.01)
      expect(snapped).toBeLessThanOrEqual(0.5)
      // The inverse map brings every point back to its pixel.
      for (const p of GRID) {
        const a = mapPoint(r.Hinv, p)
        const b = f(p)
        expect(Math.hypot(a[0] - b[0], a[1] - b[1]))
          .toBeLessThan(1e-4)
      }
    })
  }

  it('inverts the practice camera', () => {
    for (const [x, y] of GRID) {
      const q = uncamera(...camera(x / 1000, y / 1000))
      expect(Math.abs(q[0] - x / 1000)).toBeLessThan(1e-9)
      expect(Math.abs(q[1] - y / 1000)).toBeLessThan(1e-9)
    }
  })

  it('predicts the click scatter it reports', () => {
    const f = CAMERAS['perspective'] as (p: Pt) => Pt
    const at = f([35000, -60000])
    const g = new Xorshift(99)
    const sigma = 0.5
    const xs: Pt[] = []
    for (let i = 0; i < 4000; i++) {
      const marks = FIDUCIALS.flatMap(([x, y]) => {
        const p = f([x, y])
        const [a, b] = g.pair()
        return [p[0] + sigma * a, p[1] + sigma * b, x, y]
      })
      const [a, b] = g.pair()
      const r = register(k, marks, [at[0] + sigma * a,
        at[1] + sigma * b], 0, 0)
      xs.push([r.points[0] as number, r.points[1] as number])
    }
    const n = xs.length
    const mean = (j: 0 | 1): number =>
      xs.reduce((s, p) => s + p[j], 0) / n
    const c = (i: 0 | 1, j: 0 | 1): number => xs.reduce((s, p) =>
      s + (p[i] - mean(i)) * (p[j] - mean(j)), 0) / (n - 1)
    const t = (c(0, 0) + c(1, 1)) / 2
    const seen = Math.sqrt(t + Math.hypot(
      (c(0, 0) - c(1, 1)) / 2, c(0, 1)))
    const r = register(k, pairsOf(f), at, sigma, 0)
    const said = r.points[2] as number
    console.log('click scatter, sampled', seen, 'reported', said)
    expect(Math.abs(seen / said - 1)).toBeLessThan(0.05)
  })

  it('accepts exact clicks on the practice photo', () => {
    const r = registerStamp(k, stamp(), DECKS.E)
    expect(r.reasons).toEqual([])
    expect(r.ok).toBe(true)
    expect(Math.max(r.key_nm as number, ...r.checks_nm))
      .toBeLessThan(0.01)
    expect(r.U_nm).toBeGreaterThan(DECKS.E.placement_nm)
    expect(r.trip_px).toBeLessThan(1e-4)
  })

  it('finds the drawn marks in every scene', () => {
    const t = truth()
    for (const id of SCENES) {
      const p = renderScene(id)
      const g = { width: p.width, height: p.height,
        data: luminance(p) }
      for (const m of t.marks) {
        const s = snapCross(g, [m[0] + 6, m[1] - 5], 12)
        expect(s, id).not.toBeNull()
        const q = (s as { at: Pt }).at
        expect(Math.hypot(q[0] - m[0], q[1] - m[1]))
          .toBeLessThan(0.5)
      }
      for (const m of [t.key, ...t.checks]) {
        const s = snapBlob(g, [m[0] + 4, m[1] + 4], 34)
        expect(s, id).not.toBeNull()
        const q = (s as { at: Pt }).at
        expect(Math.hypot(q[0] - m[0], q[1] - m[1]))
          .toBeLessThan(0.5)
      }
    }
  })

  const why = (s: Partial<Stamp>): string[] =>
    registerStamp(k, stamp(s), DECKS.E).reasons
  const M = truth().marks as [Pt, Pt, Pt, Pt]

  it('refuses duplicate, close and collinear marks', () => {
    expect(why({ marks_px: [M[0], M[0], M[2], M[3]] }))
      .toEqual(['small'])
    const mid: Pt = [(M[0][0] + M[2][0]) / 2,
      (M[0][1] + M[2][1]) / 2]
    const flat = why({ marks_px: [M[0], mid, M[2], M[3]] })
    expect(['small', 'order']).toContain(flat[0])
    expect(why({ marks_px: M.slice(0, 3) })).toEqual(['marks'])
    const tiny = M.map((p): Pt => [p[0] / 40, p[1] / 40])
    expect(why({ marks_px: tiny })).toEqual(['small'])
    expect(() => register(k, [0, 0, -8e4, 8e4, 50, 0, 8e4, 8e4,
      100, 0, 8e4, -8e4, 0, 90, -8e4, -8e4], [4, 4], 0.5, 0))
      .toThrow(KernelError)
  })

  it('refuses a wrong order and a mirrored photo', () => {
    expect(why({ marks_px: [M[0], M[2], M[1], M[3]] })[0])
      .toBe('order')
    const flip = (p: Pt): Pt => [1536 - p[0], p[1]]
    const t = truth()
    expect(why({
      marks_px: M.map(flip), key_px: flip(t.key),
      checks_px: t.checks.map(flip)
    })).toEqual(['order'])
  })

  it('catches a quarter turn through the key', () => {
    // Four marks fit perfectly one step around the square.
    const turned = [M[1], M[2], M[3], M[0]]
    const r = registerStamp(k, stamp({ marks_px: turned }), DECKS.E)
    expect(r.H).not.toBeNull()
    expect(r.trip_px).toBeLessThan(1e-4)
    expect(r.reasons).toContain('key')
    expect(r.ok).toBe(false)
  })

  it('catches bad checks behind a perfect four-point fit', () => {
    const t = truth()
    const off: Pt = [(t.checks[0] as Pt)[0] + 5,
      (t.checks[0] as Pt)[1]]
    const r = registerStamp(k, stamp({
      checks_px: [off, t.checks[1] as Pt]
    }), DECKS.E)
    expect(r.key_nm).toBeLessThan(0.01)
    expect(r.reasons).toEqual(['checks'])
    expect(r.checks_nm[0]).toBeGreaterThan(500)
    // The looser direct-write tool accepts the same click.
    expect(registerStamp(k, stamp({
      checks_px: [off, t.checks[1] as Pt]
    }), DECKS.L).reasons).toEqual([])
    expect(why({ checks_px: [] })).toEqual(['checks-missing'])
    expect(why({ key_px: null })).toEqual(['key-missing'])
  })

  it('keeps marks at their published places', () => {
    expect(FIDUCIALS).toEqual([[-80000, 80000], [80000, 80000],
      [80000, -80000], [-80000, -80000]])
    expect(KEY).toEqual([-61000, 80000])
    expect(CHECKS).toEqual([[0, 80000], [-45000, -80000]])
  })
})
