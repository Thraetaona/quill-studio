// GDSII bytes, the reader that distrusts them, and both masks.
import { createHash } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { Xorshift } from '../src/data/simulate'
import { SCENES } from '../src/draw/microscope'
import { sha256, sha256Sync } from '../src/io/digest'
import { decodeReal8, MOTHER_POLICY, PATCH_POLICY, ReadError,
  readGds, TEST_POLICY } from '../src/io/gdsRead'
import { canonicalize, encodeReal8, normalize, rectPoly,
  StreamError, writeGds } from '../src/io/gdsWrite'
import type { Poly } from '../src/io/gdsWrite'
import { emMask, motherMask, motherPolys, patchMask, verifyMother,
  verifyPatch } from '../src/io/masks'
import type { MaskReport } from '../src/io/masks'
import type { Kernel } from '../src/kernel/host'
import { HOST } from '../src/layout/cells'
import { buildMother } from '../src/layout/mother'
import { study } from '../src/model/derive'
import { preset, STORIES } from '../src/model/presets'
import type { MotherSpec } from '../src/model/schema'
import { openKernel, oracle, oracleBytes } from './load'
import { practice, solve } from './stage'

let k: Kernel
beforeAll(async () => { k = await openKernel() })

const hex = (b: Uint8Array): string =>
  Buffer.from(b).toString('hex')
const bytes = (s: string): Uint8Array =>
  new Uint8Array(Buffer.from(s.replace(/\s/g, ''), 'hex'))

// ----- a tiny independent record builder -----

const rec = (code: number, body: number[] | Uint8Array): number[] =>
  [(body.length + 4) >> 8, (body.length + 4) & 255, code >> 8,
    code & 255, ...body]
const i16 = (...x: number[]): number[] => x.flatMap(v =>
  [(v >> 8) & 255, v & 255])
const i32 = (...x: number[]): number[] => x.flatMap(v =>
  [(v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255])
const DATE = i16(2000, 1, 1, 0, 0, 0, 2000, 1, 1, 0, 0, 0)
const text = (s: string): number[] => {
  const b = [...s].map(c => c.charCodeAt(0))
  return b.length % 2 ? [...b, 0] : b
}
const UNITS = [...bytes('3e4189374bc6a7f03944b82fa09b5a54')]
const HEAD = [
  rec(0x0002, i16(600)), rec(0x0102, DATE), rec(0x0206,
    text('QUILL')), rec(0x0305, UNITS), rec(0x0502, DATE),
  rec(0x0606, text('TEST'))
]
const shape = (xy: number[], layer = 1, type = 0): number[][] => [
  rec(0x0800, []), rec(0x0d02, i16(layer)), rec(0x0e02, i16(type)),
  rec(0x1003, i32(...xy)), rec(0x1100, [])
]
const TAIL = [rec(0x0700, []), rec(0x0400, [])]
const SQUARE = [-1, 2, 999, 2, 999, 502, -1, 502, -1, 2]
const join = (...r: number[][][]): Uint8Array =>
  Uint8Array.from(r.flat(2))
const read = (b: Uint8Array): ReturnType<typeof readGds> =>
  readGds(b, TEST_POLICY)

const regular = (n: number): number[] => Array.from({ length: n },
  (_, i) => [
    Math.round(1e6 * Math.cos(2 * Math.PI * i / n)),
    Math.round(1e6 * Math.sin(2 * Math.PI * i / n))
  ]).flat()
const closed = (xy: number[]): number[] =>
  [...xy, xy[0] as number, xy[1] as number]

describe('GDS', () => {
  it('matches rect.gds byte for byte', () => {
    const g = oracle<{ gds: { size: number; sha256: string } }>(
      'golden.json').gds
    const own = writeGds('TEST',
      [rectPoly(1, [-1, 2, 999, 502])])
    const want = oracleBytes('rect.gds')
    expect(own.length).toBe(g.size)
    expect(hex(own)).toBe(hex(want))
    expect(sha256Sync(own)).toBe(g.sha256)
    expect(createHash('sha256').update(own).digest('hex'))
      .toBe(g.sha256)
    // The independent builder above agrees as well.
    expect(hex(join(HEAD, shape(SQUARE), TAIL))).toBe(hex(want))
    const s = read(want)
    expect(s).toMatchObject({ library: 'QUILL', cell: 'TEST' })
    expect([...(s.polygons[0]?.ring ?? [])])
      .toEqual([-1, 2, 999, 2, 999, 502, -1, 502])
  })

  it('encodes REAL8 like the published table', () => {
    const table: [number, string][] = [
      [0, '0000000000000000'], [1, '4110000000000000'],
      [-0.5, 'c080000000000000'], [1e-3, '3e4189374bc6a7f0'],
      [1e-9, '3944b82fa09b5a54'],
      // The largest value below one fills the mantissa.
      [1 - 2 ** -53, '40fffffffffffff8'],
      [16, '4210000000000000'], [1 / 16, '4010000000000000']
    ]
    for (const [x, s] of table) {
      expect(hex(encodeReal8(x)), String(x)).toBe(s)
      expect(decodeReal8(bytes(s), 0)).toBe(x)
    }
    const g = new Xorshift(7)
    for (let i = 0; i < 4000; i++) {
      const x = (g.unit() - 0.5) * 2 ** Math.floor(
        480 * (g.unit() - 0.5))
      expect(decodeReal8(encodeReal8(x), 0)).toBe(x)
    }
    const top = 16 ** 63 * (1 - 2 ** -53)
    expect(decodeReal8(encodeReal8(top), 0)).toBe(top)
    expect(decodeReal8(encodeReal8(16 ** -65), 0)).toBe(16 ** -65)
    for (const x of [16 ** 63, 16 ** -66, 5e-324, NaN, Infinity]) {
      expect(() => encodeReal8(x), String(x)).toThrow(StreamError)
    }
    for (const s of ['8000000000000000', '4100000000000000',
      '4101000000000000']) {
      expect(() => decodeReal8(bytes(s), 0)).toThrow(ReadError)
    }
  })

  it('normalizes contours and their order', () => {
    // Clockwise, closed, with a straight-through vertex.
    expect(normalize([0, 10, 10, 10, 10, 0, 5, 0, 0, 0, 0, 10]))
      .toEqual([0, 0, 10, 0, 10, 10, 0, 10])
    const a = rectPoly(1, [0, 0, 5, 5])
    const b = rectPoly(1, [-5, 0, 0, 5])
    const c = rectPoly(21, [-9, 0, 0, 5])
    expect(canonicalize([c, a, b])).toEqual([b, a, c])
    expect(hex(writeGds('TEST', [c, a, b])))
      .toBe(hex(writeGds('TEST', [a, b, c])))
    const bad: Poly[][] = [
      [], [a, a], [{ ...a, xy: [0, 0, 1.5, 0, 1.5, 3] }],
      [{ ...a, xy: [0, 0, 5, 0] }],
      [{ ...a, xy: [0, 0, 5, 0, 2, 0, 2, 4] }],
      [{ ...a, xy: [0, 0, 3e9, 0, 3e9, 5, 0, 5] }]
    ]
    for (const p of bad) {
      expect(() => writeGds('TEST', p)).toThrow(StreamError)
    }
    expect(() => writeGds('lower', [a])).toThrow(StreamError)
    expect(() => writeGds('', [a])).toThrow(StreamError)
  })

  it('takes 4 to 200 coordinate pairs', () => {
    for (const n of [3, 4, 57, 199]) {
      const p = { layer: 1, datatype: 0, xy: regular(n) }
      const r = read(writeGds('TEST', [p])).polygons[0]
      expect(r?.ring.length).toBe(2 * n)
    }
    expect(() => writeGds('TEST',
      [{ layer: 1, datatype: 0, xy: regular(200) }]))
      .toThrow(StreamError)
    expect(() => read(join(HEAD, shape(closed(regular(200))), TAIL)))
      .toThrow(/point count/)
    expect(() => read(join(HEAD, shape([0, 0, 9, 0, 0, 0]), TAIL)))
      .toThrow(/point count/)
  })

  it('refuses every malformed stream', () => {
    const good = join(HEAD, shape(SQUARE), TAIL)
    expect(read(good).polygons.length).toBe(1)
    const H = (i: number, r: number[]): number[][] =>
      HEAD.map((x, j) => j === i ? r : x)
    const S = (i: number, r: number[]): number[][] =>
      shape(SQUARE).map((x, j) => j === i ? r : x)
    const cases: Record<string, [Uint8Array, RegExp]> = {
      'wrong version': [join(H(0, rec(0x0002, i16(5))),
        shape(SQUARE), TAIL), /version/],
      'bad date': [join(H(1, rec(0x0102, i16(2000, 13, 1, 0, 0, 0,
        2000, 1, 1, 0, 0, 0))), shape(SQUARE), TAIL), /date/],
      'foreign library': [join(H(2, rec(0x0206, text('OTHER'))),
        shape(SQUARE), TAIL), /library/],
      'lowercase name': [join(H(5, rec(0x0606, text('test'))),
        shape(SQUARE), TAIL), /name/],
      'unknown cell': [join(H(5, rec(0x0606, text('MOTHER'))),
        shape(SQUARE), TAIL), /cell/],
      'micron units': [join(H(3, rec(0x0305, [...UNITS.slice(0, 8),
        ...encodeReal8(1e-6)])), shape(SQUARE), TAIL), /units/],
      'a unit off by one bit': [join(H(3, rec(0x0305,
        [...UNITS.slice(0, 15), 0x53])), shape(SQUARE), TAIL),
      /units/],
      'duplicate header': [join([HEAD[0] as number[]], HEAD,
        shape(SQUARE), TAIL), /expected/],
      'swapped records': [join(HEAD, [1, 0, 2, 3, 4].map(i =>
        shape(SQUARE)[i] as number[]), TAIL), /boundary|expected/],
      'duplicate layer': [join(HEAD, [0, 1, 1, 2, 3, 4].map(i =>
        shape(SQUARE)[i] as number[]), TAIL), /expected/],
      'unsupported path': [join(HEAD, S(0, rec(0x0900, [])), TAIL),
        /boundary/],
      'layer 99': [join(HEAD, shape(SQUARE, 99), TAIL), /layer 99/],
      'datatype 1': [join(HEAD, shape(SQUARE, 1, 1), TAIL),
        /datatype/],
      'open contour': [join(HEAD, shape([0, 0, 9, 0, 9, 9, 0, 9,
        0, 1]), TAIL), /open/],
      'clockwise contour': [join(HEAD, shape([0, 0, 0, 9, 9, 9, 9,
        0, 0, 0]), TAIL), /area/],
      'straight-through vertex': [join(HEAD, shape([0, 0, 5, 0, 9,
        0, 9, 9, 0, 9, 0, 0]), TAIL), /collinear/],
      'repeated vertex': [join(HEAD, shape([0, 0, 9, 0, 9, 0, 9, 9,
        0, 9, 0, 0]), TAIL), /collinear/],
      'bow tie': [join(HEAD, shape([0, 0, 30, 0, 10, 20, 20, 25,
        0, -9, 0, 0]), TAIL), /intersection|area/],
      'touching corner': [join(HEAD, shape([0, 0, 20, 0, 20, 20, 10,
        0, 0, 20, 0, 0]), TAIL), /intersection/],
      'partial pair': [join(HEAD, S(3, rec(0x1003, i32(0, 0, 9, 0,
        9, 9, 0, 9, 0))), TAIL), /point count/],
      'no boundary': [join(HEAD, TAIL), /no boundary/],
      'second structure': [join(HEAD, shape(SQUARE), [TAIL[0] as
        number[]], HEAD.slice(4), shape(SQUARE), TAIL), /expected/],
      'trailing byte': [Uint8Array.from([...good, 0]), /trailing/],
      'trailing padding': [Uint8Array.from([...good, 0, 0, 0, 0]),
        /trailing/]
    }
    for (const [name, [b, why]] of Object.entries(cases)) {
      expect(() => read(b), name).toThrow(why)
      expect(() => read(b), name).toThrow(ReadError)
    }
    const odd = good.slice()
    odd[1] = 7
    expect(() => read(odd)).toThrow(/record length 7/)
    const zero = good.slice()
    zero[1] = 0
    expect(() => read(zero)).toThrow(/record length 0/)
    console.log('malformed streams refused',
      Object.keys(cases).length + 2)
  })

  it('refuses every truncation and survives every flip', () => {
    const good = oracleBytes('rect.gds')
    for (let n = 0; n < good.length; n++) {
      expect(() => read(good.slice(0, n))).toThrow(ReadError)
    }
    let refused = 0
    for (let i = 0; i < good.length; i++) {
      for (let bit = 0; bit < 8; bit++) {
        const b = good.slice()
        b[i] = (b[i] as number) ^ 1 << bit
        try {
          const s = read(b)
          // Only dates, the layer or a coordinate may still parse.
          expect(i >= 10 && i < 34 || i >= 68 && i < 92 ||
            i >= 108 && i < 110 || i >= 120 && i < 160,
          'byte ' + i).toBe(true)
          expect(s.polygons.length).toBe(1)
        } catch (e) {
          if (!(e instanceof ReadError)) throw e
          refused++
        }
      }
    }
    console.log('single-bit flips refused', refused, 'of',
      good.length * 8)
  })

  it('holds production files inside the die', () => {
    const p = { cells: ['TEST'], layers: [1],
      frame: [0, 0, 5000000, 5000000] as const }
    expect(() => readGds(oracleBytes('rect.gds'), p))
      .toThrow(/outside the die/)
    const edge = writeGds('TEST',
      [rectPoly(1, [0, 0, 5000000, 5000000])])
    expect(readGds(edge, p).polygons.length).toBe(1)
    const over = writeGds('TEST',
      [rectPoly(1, [0, 0, 5000001, 5000000])])
    expect(() => readGds(over, p)).toThrow(/outside the die/)
  })

  it('hashes like Node at every block boundary', async () => {
    const g = new Xorshift(12)
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000,
      70001]) {
      const b = Uint8Array.from({ length: n }, () => g.next() & 255)
      const want = createHash('sha256').update(b).digest('hex')
      expect(sha256Sync(b)).toBe(want)
      expect(await sha256(b)).toBe(want)
    }
  })

  // ----- the two masks -----

  const value = (r: MaskReport, name: string): string =>
    r.checks.find(c => c.name.startsWith(name))?.value ?? ''
  const bad = (r: MaskReport): string[] =>
    r.checks.filter(c => !c.ok).map(c => c.name)

  it('reads back the mother of every story', () => {
    const seen: Record<string, string> = {}
    for (const s of STORIES) {
      const spec = study(preset(s.id, 'x'), k).spec
      const m = motherMask(spec)
      const model = buildMother(spec)
      expect(bad(m.report), s.id).toEqual([])
      expect(value(m.report, 'Difference')).toBe('0')
      expect(m.report.bbox_nm).toEqual([0, 0, 5000000, 5000000])
      const metal = readGds(m.data, MOTHER_POLICY).polygons
        .filter(p => p.layer === 1)
      // Plain loop over boxes, the simplest possible area.
      const area = metal.reduce((a, { ring: r }) => a +
        BigInt((r[2] as number) - (r[0] as number)) *
        BigInt((r[5] as number) - (r[1] as number)), 0n)
      expect(m.report.layers.find(l => l.layer === 1)?.area_nm2)
        .toBe(area.toString())
      const holes = m.report.layers.find(l => l.layer === 2)
      expect(holes?.count ?? 0).toBeGreaterThanOrEqual(
        model.pins.holes.length)
      if (spec.pins === 'off') {
        expect(model.pins.holes.length).toBe(0)
      }
      expect(hex(motherMask(spec).data)).toBe(hex(m.data))
      seen[s.id] = m.data.length + ' ' +
        m.report.sha256.slice(0, 16) + ' holes ' +
        model.pins.holes.length
    }
    console.log('mother masks', seen)
  })

  it('reads back the patch of every scene', () => {
    for (const id of SCENES) {
      const p = practice(k, id)
      const spec = p.mother.spec as MotherSpec
      const mother = motherMask(spec)
      const r = solve(k, p)
      const m = buildMother(spec)
      const q = patchMask(r, mother.data, m.host, 'E', spec.gate)
      expect(bad(q.report), id).toEqual([])
      expect(value(q.report, 'Overlay')).toBe('0')
      const layers = q.report.layers.map(l => l.layer)
      expect(layers).toContain(20)
      expect(layers).toContain(21)
      expect(layers.includes(22)).toBe(id === 'gate')
      const em = emMask(m, r)
      expect(bad(em.report), id).toEqual([])
    }
  })

  it('detects a landing displaced by one nanometer', () => {
    const p = practice(k, 'first')
    const spec = p.mother.spec as MotherSpec
    const mother = motherMask(spec)
    const r = solve(k, p)
    const host = buildMother(spec).host
    expect(host).toEqual([...HOST])
    const judge = (q: readonly Poly[]): MaskReport => verifyPatch(
      writeGds('PATCH', q), r.polys, mother.data, host, 'E', false)
    expect(judge(r.polys).ok).toBe(true)
    const pad = (x: Poly): boolean => x.layer === 21 &&
      x.xy.includes(host[0] - 78000)
    expect(r.polys.filter(pad).length).toBeGreaterThan(0)
    const moved = r.polys.map(x => pad(x)
      ? { ...x, xy: x.xy.map((v, i) => i % 2 ? v : v + 1) } : x)
    const a = bad(judge(moved))
    expect(a).toContain('Layer 21 outline')
    expect(a).toContain('Landing T on its pad')
    expect(a).toContain('Vertices off the tool grid')
    // The whole patch one nanometer up.
    const all = r.polys.map(x =>
      ({ ...x, xy: x.xy.map((v, i) => i % 2 ? v + 1 : v) }))
    const b = judge(all)
    expect(bad(b)).toContain('Overlay on the mother marks, nm^2')
    expect(Number(value(b, 'Overlay'))).toBeGreaterThan(0)
    expect(readGds(writeGds('PATCH', all), PATCH_POLICY)
      .polygons.length).toBe(r.polys.length)
  })

  it('detects any other change to the mother', () => {
    const spec = study(preset('field', 'x'), k).spec
    const m = buildMother(spec)
    const { polys } = motherPolys(m)
    const judge = (p: readonly Poly[]): MaskReport =>
      verifyMother(writeGds('MOTHER', p), spec)
    // Metal over one pinning hole.
    const h = m.pins.holes[0] as readonly [number, number, number,
      number]
    const f = judge([...polys, rectPoly(1, h)])
    expect(value(f, 'Difference')).toBe(String(
      (h[2] - h[0]) * (h[3] - h[1])))
    expect(value(f, 'Holes that kept')).toBe('1')
    // A strap from the signal landing to ground.
    const [x, y] = m.host
    const s = judge([...polys, rectPoly(1,
      [x - 70000, y + 11000, x + 100500, y + 12500])])
    expect(bad(s)).toContain('Separate nets')
    expect(value(s, 'Separate nets')).toMatch(/shorts/)
    // Doubled metal and a missing piece.
    const one = polys.find(p => p.layer === 1) as Poly
    const [a, b2, c] = [one.xy[0], one.xy[1], one.xy[2]] as
      [number, number, number]
    expect(bad(judge([...polys, rectPoly(1, [a, b2, c,
      b2 + 100])]))).toContain('Metal drawn twice, nm^2')
    expect(bad(judge(polys.filter(p => p !== one))))
      .toContain('Difference from the design, nm^2')
  })
})
