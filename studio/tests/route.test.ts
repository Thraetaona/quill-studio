// Wires and the eighteen rules, checked against brute force.
import { beforeAll, describe, expect, it } from 'vitest'
import { Xorshift } from '../src/data/simulate'
import { camera, disk, SCENES } from '../src/draw/microscope'
import { canonical } from '../src/io/digest'
import { KernelError } from '../src/kernel/host'
import type { Kernel } from '../src/kernel/host'
import { runJob } from '../src/kernel/jobs'
import { outline, route } from '../src/kernel/physics'
import { repair } from '../src/layout/issueActions'
import { segments } from '../src/layout/polygon'
import { LANDING, solvePatch } from '../src/layout/patch'
import type { PatchResult, Wire } from '../src/layout/patch'
import { registerStamp } from '../src/layout/register'
import { blockers, ranked, review, RULES } from
  '../src/layout/rules'
import type { Facts, Issue, MotherFacts } from
  '../src/layout/rules'
import { checkNets } from '../src/layout/topology'
import * as C from '../src/model/commands'
import { DECKS } from '../src/model/deck'
import { History } from '../src/model/history'
import { preset } from '../src/model/presets'
import { parseProject } from '../src/model/schema'
import type { MotherSpec, Project, Pt, Trace } from
  '../src/model/schema'
import { openKernel } from './load'
import { facts, input, practice, solve } from './stage'

let k: Kernel
beforeAll(async () => { k = await openKernel() })

// Textbook search over (node, direction) with no heuristic.
function dijkstra(
  n: number, step: number, s: [number, number],
  t: [number, number], edges: Uint8Array, near: Uint8Array
): number | null {
  const um = step / 1000
  const D = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const
  const best = new Float64Array(n * n * 5).fill(Infinity)
  const done = new Uint8Array(n * n * 5)
  const start = (s[1] * n + s[0]) * 5 + 4
  best[start] = 0
  while (true) {
    let i = -1
    let c = Infinity
    for (let j = 0; j < best.length; j++) {
      if (!done[j] && (best[j] as number) < c) {
        c = best[j] as number
        i = j
      }
    }
    if (i < 0) return null
    done[i] = 1
    const node = Math.floor(i / 5)
    const last = i % 5
    const x = node % n
    const y = Math.floor(node / n)
    if (x === t[0] && y === t[1]) return c
    for (let d = 0; d < 4; d++) {
      if (last < 4 && d === (last + 2) % 4) continue
      if ((edges[node] as number) & 1 << d) continue
      const [dx, dy] = D[d] as readonly [number, number]
      const a = x + dx
      const b = y + dy
      if (a < 0 || b < 0 || a >= n || b >= n) continue
      const crowd = (near[node] as number) & 1 << d
      const v = c + (crowd ? 1.25 * um : um) +
        (last < 4 && last !== d ? 6 : 0)
      const j = (b * n + a) * 5 + d
      if (v < (best[j] as number)) best[j] = v
    }
  }
}

function maze(g: Xorshift, n: number, p: number):
  { edges: Uint8Array; near: Uint8Array } {
  const edges = new Uint8Array(n * n)
  const near = new Uint8Array(n * n)
  const put = (m: Uint8Array, i: number, east: boolean): void => {
    m[i] = (m[i] as number) | (east ? 1 : 2)
    const j = east ? i + 1 : i + n
    m[j] = (m[j] as number) | (east ? 4 : 8)
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x
      if (x + 1 < n && g.unit() < p) put(edges, i, true)
      if (y + 1 < n && g.unit() < p) put(edges, i, false)
      if (x + 1 < n && g.unit() < 0.2) put(near, i, true)
      if (y + 1 < n && g.unit() < 0.2) put(near, i, false)
    }
  }
  return { edges, near }
}

const gapOf = (a: readonly Pt[], b: readonly Pt[]): number => {
  let d = Infinity
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      d = Math.min(d, segments(a[i] as Pt,
        a[(i + 1) % a.length] as Pt, b[j] as Pt,
        b[(j + 1) % b.length] as Pt))
    }
  }
  return d
}

const wire = (r: PatchResult, p: string): Wire =>
  r.wires.find(w => w.port === p) as Wire
const trace = (p: Project, t: Trace): Project => C.putTrace(p, t)
const bubble = (id: string, x: number, y: number, r: number):
  Trace => ({
    id, role: 'bubble',
    points_px: disk({ x, y, r }).map(q => camera(q[0], q[1]))
  })

describe('Routing and DRC', () => {
  it('finds the cheapest path in random mazes', () => {
    const g = new Xorshift(4242)
    let found = 0
    let blocked = 0
    for (let i = 0; i < 60; i++) {
      const n = 12
      const m = maze(g, n, 0.15 + 0.005 * i)
      const s: [number, number] = [g.next() % n, g.next() % n]
      const t: [number, number] = [g.next() % n, g.next() % n]
      if (s[0] === t[0] && s[1] === t[1]) continue
      const job = { x0: 0, y0: 0, step: 500, nx: n, ny: n, sx: s[0],
        sy: s[1], tx: t[0], ty: t[1], ...m }
      const want = dijkstra(n, 500, s, t, m.edges, m.near)
      const r = route(k, job)
      expect(r.found).toBe(want !== null)
      if (want === null) {
        blocked++
        continue
      }
      found++
      expect(Math.abs(r.cost - want)).toBeLessThan(1e-9)
      // The same maze gives the same path, tie or not.
      expect(route(k, job).nodes).toEqual(r.nodes)
    }
    console.log('mazes solved', found, 'proved blocked', blocked)
    expect(found).toBeGreaterThan(25)
    expect(blocked).toBeGreaterThan(5)
  })

  it('snapshots every practice scene', () => {
    const got = SCENES.map(id => {
      const r = solve(k, practice(k, id))
      return {
        id, ok: r.ok, order: r.order,
        wires: r.wires.map(w => [w.port, w.method,
          w.path.map(q => q[0] / 1000 + ' ' + q[1] / 1000)
            .join(', '), w.length_nm.toFixed(3),
          w.cost.toFixed(3), w.chamfered]),
        lead_pH: ((r.lead_H as number) * 1e12).toFixed(4)
      }
    })
    expect(got).toMatchInlineSnapshot(`
      [
        {
          "id": "first",
          "lead_pH": "88.5460",
          "ok": true,
          "order": "TB",
          "wires": [
            [
              "T",
              "HV",
              "-70 0, -23 0, -23 4",
              "51000.000",
              "57.000",
              false,
            ],
            [
              "B",
              "HV",
              "70 0, 23 0, 23 -4",
              "51000.000",
              "57.000",
              false,
            ],
          ],
        },
        {
          "id": "bubble",
          "lead_pH": "107.0083",
          "ok": true,
          "order": "TB",
          "wires": [
            [
              "T",
              "search",
              "-70 0, -70 13.5, -23 13.5, -23 4",
              "67856.022",
              "85.250",
              true,
            ],
            [
              "B",
              "HV",
              "70 0, 23 0, 23 -4",
              "51000.000",
              "57.000",
              false,
            ],
          ],
        },
        {
          "id": "gate",
          "lead_pH": "88.5460",
          "ok": true,
          "order": "TBG",
          "wires": [
            [
              "T",
              "HV",
              "-70 0, -23 0, -23 4",
              "51000.000",
              "57.000",
              false,
            ],
            [
              "B",
              "VH",
              "70 0, 70 -4, 23 -4",
              "51000.000",
              "57.000",
              false,
            ],
            [
              "G",
              "direct",
              "0 -70, 0 -22",
              "48000.000",
              "48.000",
              false,
            ],
          ],
        },
      ]
    `)
  })

  it('keeps every drawn edge clear by brute force', () => {
    for (const id of SCENES) {
      const p = practice(k, id)
      const r = solve(k, p)
      const U = r.reg.U_nm
      const bad = r.traces.filter(t => t.role === 'bubble')
      const other = { T: 'bottom', B: 'top', G: '' }
      for (const w of r.wires) {
        const ring = r.traces.find(t => t.role === other[w.port])
        const list = [...bad, ...(ring ? [ring] : [])]
        for (const s of w.shapes) {
          for (const o of list) {
            expect(gapOf(s, o.ring)).toBeGreaterThanOrEqual(
              DECKS.E.space_nm + U - 1)
          }
          for (const q of s) {
            expect(Math.abs(q[0] % 5) + Math.abs(q[1] % 5)).toBe(0)
          }
        }
        for (const v of r.wires) {
          if (v === w) continue
          for (const a of w.shapes) {
            for (const b of v.shapes) {
              expect(gapOf(a, b)).toBeGreaterThanOrEqual(2000)
            }
          }
        }
      }
    }
  })

  it('refuses a contact over the buried overlap', () => {
    const p = C.setTarget2(practice(k, 'first'), 'T',
      camera(0, 0))
    const r = solve(k, p)
    const c = r.contacts.find(x => x.port === 'T')
    expect(c?.foreign_nm).toBeLessThan(0)
    expect(r.ok).toBe(false)
  })

  it('refuses a gate that reaches a plate', () => {
    const p = C.setTarget2(practice(k, 'gate'), 'G', camera(0, 0))
    const r = solve(k, p)
    expect(r.ok).toBe(false)
    expect(r.blocked?.port).toBe('G')
    expect(r.blocked?.object).toMatch(/plate|junction/)
  })

  it('squeezes through a channel only when it fits', () => {
    // Two bubbles leave a slot on the way to the top plate.
    const slot = (gap: number): PatchResult => {
      let p = practice(k, 'first')
      p = trace(p, bubble('bubble1', -46, 4 + gap / 2 + 12, 12))
      p = trace(p, bubble('bubble2', -46, 4 - gap / 2 - 12, 12))
      return solve(k, p)
    }
    const U = solve(k, practice(k, 'first')).reg.U_nm / 1000
    const need = 3 + 2 * (DECKS.E.space_nm / 1000 + U)
    const wide = slot(need + 0.5)
    expect(wide.ok).toBe(true)
    expect(wire(wide, 'T').slack_nm).toBeGreaterThanOrEqual(0)
    expect(wire(wide, 'T').length_nm).toBeLessThanOrEqual(51000)
    // Half a micrometer less and the wire must go around.
    const thin = slot(need - 0.5)
    expect(thin.ok).toBe(true)
    expect(wire(thin, 'T').length_nm).toBeGreaterThan(70000)
  })

  it('detours around a bubble', () => {
    const r = solve(k, practice(k, 'bubble'))
    const plain = solve(k, practice(k, 'first'))
    expect(r.ok).toBe(true)
    expect(wire(r, 'T').length_nm)
      .toBeGreaterThan(wire(plain, 'T').length_nm + 5000)
  })

  it('keeps a miter on the grid', () => {
    const xy = [0, 0, 30000, 0, 30000, 30000]
    const r = outline(k, xy, 3000, 5, 6000)
    expect(Array.from(r.xy).every(v => v % 5 === 0)).toBe(true)
    // Corner cuts save (2 - sqrt 2) of each trimmed leg.
    expect(r.length * 1e9)
      .toBeCloseTo(60000 - (2 - Math.SQRT2) * 6000, 6)
    expect(() => outline(k, [0, 0, 30003, 0, 30003, 30000], 3000,
      5, 6000)).toThrow(KernelError)
    expect(() => outline(k, xy, 3005, 5, 6000))
      .toThrow(KernelError)
  })

  it('names what makes a path impossible', () => {
    let p = practice(k, 'first')
    const c = { x: -70, y: 0, r: 22 }
    for (let i = 0; i < 12; i++) {
      const a = 2 * Math.PI * i / 12
      p = trace(p, bubble('bubble' + (i + 1),
        c.x + c.r * Math.cos(a), c.y + c.r * Math.sin(a), 7))
    }
    const r = solve(k, p)
    expect(r.ok).toBe(false)
    expect(r.blocked?.object).toBe('a bubble')
    // No patch file comes out of a blocked route.
    const m = p.mother.spec as MotherSpec
    expect(runJob(k, 'masks', { spec: m, patch: r,
      patchDeck: 'E' }).patch).toBeNull()
  })

  it('keeps waypoints and reports the one in the way', () => {
    const p = practice(k, 'first')
    const q = C.setWaypoints(p, 'T', [[-50000, 30000]])
    const w = wire(solve(k, q), 'T')
    expect(w.path).toContainEqual([-50000, 30000])
    const b = solve(k, C.setWaypoints(practice(k, 'bubble'), 'T',
      [[-46000, 2000]]))
    expect(b.blocked).toMatchObject({ port: 'T',
      object: 'a bubble', waypoint: true })
  })

  it('follows the tool profile', () => {
    const p = practice(k, 'first')
    const e = solve(k, p)
    const l = solvePatch(k, { ...input(p), deckId: 'L' })
    const o = solvePatch(k, { ...input(p), deckId: 'P' })
    // A coarser tool needs more room and blocks more edges.
    expect(l.reg.U_nm).toBeGreaterThan(e.reg.U_nm + 1000)
    expect(e.ok).toBe(true)
    // Its landing error exceeds the metal around the opening.
    expect(l.ok).toBe(false)
    expect(l.contacts.every(c => c.enclosure_nm < c.need_nm))
      .toBe(true)
    expect(o.wires.every(w => !w.chamfered)).toBe(true)
    const t = (r: PatchResult): number =>
      r.contacts.find(c => c.port === 'T')?.foreign_nm ?? 0
    expect(t(l)).toBeLessThan(t(e))
  })

  it('stays within the landing centers', () => {
    expect(LANDING).toEqual({ T: [-70000, 0], B: [70000, 0],
      G: [0, -70000] })
    const r = solve(k, practice(k, 'gate'))
    for (const w of r.wires) {
      expect(w.path[0]).toEqual(LANDING[w.port])
    }
  })
})

// ----- the eighteen rules -----

const pick = (f: Facts, id: string): Issue =>
  review(f).find(i => i.id === id) as Issue

interface Case {
  legal: () => Facts
  // What a legal input shows, for rules that need evidence.
  shows?: Issue['state']
  equal: () => [inside: Facts, outside: Facts]
  fail: () => Project
  after?: Issue['state']
  pending: (() => Facts) | null
}

const chip = (): Project => preset('chip1', 'x')
const at = (p: Project): Facts => facts(k, p)
const first = (): Project => practice(k, 'first')
const withM = (f: Facts, m: Partial<MotherFacts>): Facts =>
  ({ ...f, mother: { ...f.mother as MotherFacts, ...m } })
const withQ = (f: Facts, q: Partial<PatchResult>): Facts =>
  ({ ...f, patch: { ...f.patch as PatchResult, ...q } })
const still = (f: Facts): Facts => ({ ...f, mother: null })
const unrouted = (f: Facts): Facts => ({ ...f, patch: null })
const place = (p: Project, g: 'dut' | 'witness' | 'coupon',
  v: [number, number]): Project =>
  ({ ...p, placement: { ...p.placement, [g]: v } })
const contacts = (f: Facts, e: Partial<PatchResult['contacts'][0]>):
  Facts => withQ(f, {
  contacts: (f.patch as PatchResult).contacts.map(c =>
    ({ ...c, ...e }))
})
const mode = (f: Facts, e: object): Facts => ({
  ...f, study: {
    ...f.study, device: {
      ...f.study.device, mode: { ...f.study.device.mode as object,
        ...e } as NonNullable<Facts['study']['device']['mode']>
    }
  }
})
const bond = (p: Project, arc_m: number, returns: number):
  Project => ({
  ...p, package: {
    ...p.package, bonds: p.package.bonds.map(b =>
      ({ ...b, arc_m, returns }))
  }
})

const CASES: Record<string, Case> = {
  '01': {
    legal: () => at(chip()),
    equal: () => {
      const m = at(chip()).mother as MotherFacts
      const d = 4920000 - m.extents.coupon[2]
      return [at(place(chip(), 'coupon', [d, 0])),
        at(place(chip(), 'coupon', [d + 100, 0]))]
    },
    fail: () => place(chip(), 'coupon', [900000, 0]),
    pending: () => still(at(chip()))
  },
  '02': {
    legal: () => at(chip()),
    equal: () => [at(C.setLine(chip(), { S_nm: 2000 })),
      at(C.setLine(chip(), { S_nm: 1900 }))],
    fail: () => C.setLine(chip(), { W_nm: 11950, S_nm: 1900 }),
    pending: () => still(at(chip()))
  },
  '03': {
    legal: () => at(chip()),
    equal: () => {
      // Metal that shares an edge conducts.  One nm apart does not.
      const two = (x: number): MotherFacts['nets'] => checkNets(
        Int32Array.from([0, 0, 1000, 1000, 0, x, 1000, x + 1000]),
        [{ net: 'A', at: [500, 500] },
          { net: 'B', at: [500, x + 500] }])
      return [withM(at(chip()), { nets: two(1001) }),
        withM(at(chip()), { nets: two(1000) })]
    },
    fail: () => place(chip(), 'witness', [0, -2300000]),
    pending: () => still(at(chip()))
  },
  '04': {
    legal: () => at(chip()),
    equal: () => {
      const Z = at(chip()).study.cross.Z
      const want = (e: number): Project => ({ ...chip(), intent: {
        ...chip().intent, Zreq_ohm: Z / (1.1 + e) } })
      return [at(want(-1e-9)), at(want(1e-9))]
    },
    fail: () => C.setLine(chip(), { S_nm: 16000 }),
    pending: () => at(C.setLine({ ...chip(), intent: {
      ...chip().intent, Zreq_ohm: 34.3 } }, { W_nm: 30000,
      S_nm: 3500 }))
  },
  '05': {
    legal: () => at(chip()),
    equal: () => [withM(at(chip()), { legNeed_nm: 130000 }),
      withM(at(chip()), { legNeed_nm: 130001 })],
    fail: () => C.setLine(chip(), { l_nm: 5000050 }),
    pending: null
  },
  '06': {
    legal: () => at(chip()),
    shows: 'pending',
    equal: () => {
      const m = at(chip()).study.design.mode
      const bw = (m?.ke ?? 0) / (2 * Math.PI)
      const f = at(C.setLine(chip(), { couplerId:
        at(chip()).study.spec.couplerId, l_nm:
        at(chip()).study.spec.l_nm }))
      const ask = (e: number): Facts => ({ ...f, project: {
        ...f.project, intent: { ...f.project.intent,
          externalBW_Hz: bw / (1.15 + e) } } })
      return [ask(-1e-9), ask(1e-9)]
    },
    fail: () => C.setLine(chip(), { couplerId: 'F1' }),
    after: 'pending',
    pending: () => at(chip())
  },
  '07': {
    legal: () => at(preset('field', 'x')),
    equal: () => {
      const f = at(preset('field', 'x'))
      const g = DECKS.E.line_nm
      return [withM(f, { holeSize_nm: g }),
        withM(f, { holeSize_nm: g - 1 })]
    },
    fail: () => {
      const p = preset('field', 'x')
      return { ...p, stack: { ...p.stack, deckId: 'P' } }
    },
    after: 'off',
    pending: () => still(at(preset('field', 'x')))
  },
  '08': {
    legal: () => at(first()),
    equal: () => {
      const p = first()
      const c = p.stamp.checks_px as [Pt, Pt]
      const s = { ...p.stamp, checks_px:
        [[c[0][0] + 2, c[0][1]], c[1]] as Pt[] }
      const off = Math.max(...registerStamp(k, s, DECKS.E)
        .checks_nm)
      const go = (t: number): Facts => withQ(at(p), { reg:
        registerStamp(k, s, { ...DECKS.E, check_nm: t }) })
      return [go(off), go(off - 1e-6)]
    },
    fail: () => {
      const p = first()
      const c = p.stamp.checks_px as [Pt, Pt]
      return C.setStamp(p, { checks_px: [[c[0][0] + 9, c[0][1]],
        c[1]] })
    },
    after: 'pending',
    pending: () => at(C.setStamp(first(), { checks_px: [] }))
  },
  '09': {
    legal: () => at(first()),
    equal: () => [contacts(at(first()), { own_nm: 0,
      foreign_nm: 0 }), contacts(at(first()), { own_nm: -1 })],
    fail: () => C.setTarget2(first(), 'T', camera(-7, 4)),
    pending: () => at(C.setPatch(first(), { targets: {} }))
  },
  '10': {
    legal: () => at(first()),
    equal: () => {
      const f = at(first())
      const go = (s: number): Facts => withQ(f, {
        wires: (f.patch as PatchResult).wires.map(w =>
          ({ ...w, slack_nm: s }))
      })
      return [go(0), go(-1)]
    },
    fail: () => C.setWaypoints(practice(k, 'bubble'), 'T',
      [[-46000, 2000]]),
    pending: () => at(C.setPatch(first(), { targets: {} }))
  },
  '11': {
    legal: () => at(C.setProbes({ ...chip(), gate: {
      ...chip().gate, enabled: true, filterChecked: true,
      insulatorQualified: true } }, { gate: true })),
    equal: () => {
      const go = (filterChecked: boolean): Facts => at(C.setProbes({
        ...chip(), gate: { ...chip().gate, enabled: true,
          filterChecked, insulatorQualified: true } },
      { gate: true }))
      return [go(true), go(false)]
    },
    fail: () => preset('grenoble', 'x'),
    after: 'off',
    pending: null
  },
  '12': {
    legal: () => at(C.setLine(chip(), { Qmeasured: true })),
    equal: () => {
      const Q = 10 * (5.5e9 / 15e6)
      const go = (q: number): Facts => at(C.setLine(chip(),
        { Qline: q, Qmeasured: true }))
      return [go(Q), go(Q * (1 - 1e-9))]
    },
    fail: () => preset('diode', 'x'),
    after: 'pending',
    pending: () => at(chip())
  },
  '13': {
    legal: () => at(chip()),
    equal: () => {
      const f = at(chip())
      const ke = f.study.device.mode?.ke ?? 0
      return [mode(f, { kc: ke * (1 - 1e-12) }),
        mode(f, { kc: ke })]
    },
    fail: () => preset('diode', 'x'),
    pending: () => at(preset('grenoble', 'x'))
  },
  '14': {
    legal: () => at(chip()),
    equal: () => [at(C.setField(chip(), 0)),
      at(C.setField(chip(), 1e-9))],
    fail: () => preset('field', 'x'),
    pending: null
  },
  '15': {
    legal: () => at(chip()),
    equal: () => {
      const f = at(chip())
      const go = (l: number): Facts => ({ ...f, study: { ...f.study,
        junction: { ...f.study.junction as NonNullable<
          Facts['study']['junction']>, lambdaJ: l } } })
      return [go(50e-6), go(50e-6 * (1 - 1e-12))]
    },
    fail: () => C.setDevice(chip(), { Ib_A: 2.1e-6 }),
    pending: () => at(preset('grenoble', 'x'))
  },
  '16': {
    legal: () => at(chip()),
    equal: () => [at(bond(chip(), 1e-3, 2)),
      at(bond(chip(), 1e-3, 1))],
    fail: () => bond(chip(), 1.4e-3, 1),
    pending: null
  },
  '17': {
    legal: () => at(chip()),
    shows: 'pending',
    equal: () => {
      const go = (mode: 'rehearsal' | 'approved'): Facts =>
        at({ ...chip(), traveler: { mode, steps: [] } })
      return [go('rehearsal'), go('approved')]
    },
    fail: () => ({ ...chip(), traveler: { mode: 'approved',
      steps: [] } }),
    after: 'pending',
    pending: () => at(chip())
  },
  '18': {
    legal: () => at(chip()),
    shows: 'pending',
    equal: () => {
      const n = at(chip()).study.n_device
      const go = (limit_n: number): Facts => at({ ...chip(),
        fridge: { ...chip().fridge, limit_n } })
      return [go(n), go(n * (1 - 1e-12))]
    },
    fail: () => ({ ...chip(), fridge: { ...chip().fridge,
      nodes: chip().fridge.nodes.map(x => ({ ...x, dB: 0 })) } }),
    after: 'pending',
    pending: () => at(chip())
  }
}

describe('Routing and DRC', () => {
  it('lists eighteen rules with sources', () => {
    expect(RULES.map(r => r.id)).toEqual(Object.keys(CASES).sort())
    expect(RULES.length).toBe(18)
    for (const r of RULES) {
      expect(r.sources.length).toBeGreaterThan(0)
      expect(r.sources.every(s => s[1] > 0)).toBe(true)
    }
  })

  for (const id of Object.keys(CASES).sort()) {
    const c = CASES[id] as Case
    it('rule ' + id + ' passes, fails, repairs and undoes', () => {
      const good = pick(c.legal(), id)
      expect(good.state, good.detail).toBe(c.shows ?? 'pass')

      const [inside, outside] = c.equal()
      const x = pick(inside, id)
      const y = pick(outside, id)
      expect(x.state, 'limit: ' + x.detail).not.toBe('fail')
      expect(y.state, 'past the limit').toBe('fail')
      expect(y.detail).not.toBe('')

      const bad = c.fail()
      const f = at(bad)
      const i = pick(f, id)
      expect(i.state, i.detail).toBe('fail')
      expect(i.fix, i.detail).not.toBeNull()
      const fixed = repair(id, { ...f, kernel: k })
      if ('reason' in fixed) throw Error(fixed.reason)
      const n = pick(at(fixed.project), id)
      expect(n.state, n.detail).toBe(c.after ?? 'pass')
      parseProject(JSON.parse(JSON.stringify(fixed.project)))

      const h = new History(bad)
      expect(h.commit('repair', fixed.label, fixed.project))
        .not.toBeNull()
      h.undo()
      expect(canonical({ ...h.project, revision: 0 }))
        .toBe(canonical({ ...bad, revision: 0 }))
      expect(pick(at(h.project), id).state).toBe('fail')
      h.redo()
      expect(pick(at(h.project), id).state).toBe(n.state)

      if (c.pending) {
        const w = pick(c.pending(), id)
        expect(w.state, w.detail).toBe('pending')
        expect(w.detail).not.toBe('')
      }
    })
  }

  it('prints every legal cross section', () => {
    let n = 0
    for (const W_nm of [2000, 4000, 8000, 12000, 20000, 30000]) {
      for (const S_nm of [2000, 3000, 5000, 6000, 12000, 20000]) {
        const l = review(at(C.setLine(chip(), { W_nm, S_nm })))
        const tag = W_nm + '/' + S_nm
        for (const id of ['01', '02', '03']) {
          const i = l.find(x => x.id === id) as Issue
          expect(i.state, tag + ' ' + id + ' ' + i.detail)
            .toBe('pass')
        }
        n++
      }
    }
    console.log('cross sections clean', n)
  })

  it('never releases a mask on a running check', () => {
    const l = review(unrouted(still(at(first()))))
    expect(blockers(l, 'M').map(i => i.id))
      .toEqual(['01', '02', '03'])
    expect(blockers(l, 'P').map(i => i.id)).toContain('08')
  })

  it('holds a warning until someone signs it', () => {
    const p = C.setLine(chip(), { couplerId: 'F1' })
    const l = review(at(p))
    const w = l.find(i => i.id === '06') as Issue
    expect(blockers(l, 'R').some(i => i.id === '06')).toBe(true)
    const q = C.acknowledge(p, w.ackKey)
    expect(blockers(review(at(q)), 'R').some(i => i.id === '06'))
      .toBe(false)
    // A new measured value needs a new signature.
    const r = C.setLine(q, { couplerId: 'F2' })
    expect(blockers(review(at(r)), 'R').some(i => i.id === '06'))
      .toBe(true)
  })

  it('shows blockers before warnings', () => {
    const l = ranked(review(at(preset('diode', 'x'))))
    expect(l[0]?.id).toBe('13')
    expect(l.findIndex(i => i.state === 'pass'))
      .toBeGreaterThan(l.findIndex(i => i.state === 'pending'))
  })
})
