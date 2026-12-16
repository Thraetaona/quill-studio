// Whole stories: presets, history, branches and the measurement
// loop, driven through the same store that the page uses.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { writeTouchstone } from '../src/data/touchstone'
import { release } from '../src/io/bundle'
import { Xorshift } from '../src/data/simulate'
import { canonical } from '../src/io/digest'
import { Executor } from '../src/kernel/executor'
import type { Kernel } from '../src/kernel/host'
import { COUPLERS } from '../src/layout/cells'
import { review } from '../src/layout/rules'
import * as C from '../src/model/commands'
import { study } from '../src/model/derive'
import {
  applyCommit, ConflictError, diff, History, invertChanges
} from '../src/model/history'
import { openProject } from '../src/model/migrations'
import { preset, STORIES, tryScenario } from '../src/model/presets'
import { SOURCES } from '../src/model/provenance'
import { parseProject, SchemaError } from '../src/model/schema'
import type { Project } from '../src/model/schema'
import {
  cardChanges, compare, cooldown, createCard, importTrace, lastFit,
  lastRun, learnedNow, pairProblems, setCondition, startNext
} from '../src/ui/measure'
import { SOCKET } from '../src/ui/bench'
import { choices, FAN, GAP, ROW, snap } from '../src/ui/choices'
import { Store } from '../src/ui/store'
import type { CardId } from '../src/ui/store'
import { openKernel, oracleBytes, rel } from './load'
import { facts, practice } from './stage'

let k: Kernel
beforeAll(async () => { k = await openKernel() })
const clone = <T>(x: T): T => structuredClone(x)
const bare = (p: Project): string => canonical({ ...p, revision: 0 })

type Path = (string | number)[]
const leaves = (x: unknown, at: Path = []): Path[] =>
  typeof x !== 'object' || x === null ? [at]
    : Object.entries(x).flatMap(([a, b]) => Array.isArray(x)
      ? Number(a) > 1 ? [] : leaves(b, [...at, Number(a)])
      : leaves(b, [...at, a]))

// Put odd values into every field.  A file is either refused or
// the whole app can work with it.
async function survive(
  p: Project, at: (path: Path) => boolean,
  use?: (q: Project) => Promise<void> | void
): Promise<[number, number]> {
  const odd = ['nope', '', 0, -1, 1, 1e-300, 1e300, 100, null, {}]
  let opened = 0
  let tried = 0
  for (const path of leaves(p).filter(at)) {
    for (const v of odd) {
      const q = clone(p)
      let o = q as unknown as Record<string | number, unknown>
      for (const a of path.slice(0, -1)) o = o[a] as typeof o
      o[path[path.length - 1] as string] = v
      tried++
      let z: Project
      try { z = openProject(q) } catch (e) {
        expect(e).toBeInstanceOf(SchemaError)
        continue
      }
      opened++
      try {
        const f = facts(k, z)
        release({
          project: z, study: f.study, issues: review(f),
          patch: f.patch, masks: null, now: '',
          build: { id: 't', digest: '' }
        })
        await use?.(z)
      } catch (e) {
        throw Error(path.join('.') + ' = ' + JSON.stringify(v) +
          ': ' + String(e))
      }
    }
  }
  return [tried, opened]
}

describe('Stories', () => {
  it('lists the five stories under their exact names', () => {
    expect(STORIES.map(s => s.title)).toEqual([
      "Dr. Yang's 2025 DC Diode at 5 GHz (Watch Why It Dies)",
      'QuILL Chip #1: NbSe2/NiI2 5.5 GHz Mother Chip',
      'MIT Zaman 2025 NbSe2 Kinetic-Inductance Witness Chip',
      'Grenoble Butseraen 2022 Gate-Tunable Graphene JPA',
      '6 T High-Field NbTiN Vortex-Pinned JPA'
    ])
    for (const s of STORIES) {
      expect(s.caution.length).toBeGreaterThan(40)
      for (const [, value, key, page] of s.published) {
        expect(value).not.toBe('')
        expect(SOURCES[key]?.pages).toContain(page)
      }
      // A preset is a valid project and survives a round trip.
      const p = preset(s.id, 'x')
      expect(parseProject(clone(p))).toEqual(p)
      expect(p.purpose).toBe('design-study')
      expect(p.runs.length + p.fits.length + p.cards.length).toBe(0)
      expect(p.assumptions.length).toBeGreaterThan(1)
    }
  })

  it('shows the diode die, and each fix bring back its part', () => {
    const dead = preset('diode', 'x')
    const at = (p: Project): {
      Ql: number; Qi: number; f: number
    } => {
      const m = study(p, k).device.mode
      return m ? { Ql: m.Ql, Qi: m.Qi ?? Infinity, f: m.f0 }
        : { Ql: 0, Qi: 0, f: NaN }
    }
    const a = at(dead)
    const b = at(C.fixSubstrate(dead))
    const c = at(C.fixContact(dead))
    const d = at(C.fixContact(C.fixSubstrate(dead)))
    console.log('diode Qi', a.Qi, 'substrate', b.Qi, 'contact',
      c.Qi, 'both', d.Qi, 'f0', d.f)
    // Either loss alone is enough to kill the resonance.
    expect(a.Qi).toBeLessThan(5)
    expect(b.Qi).toBeLessThan(5)
    expect(c.Qi).toBeLessThan(30)
    expect(d.Qi).toBeGreaterThan(50000)
    expect(rel(d.f, 5e9)).toBeLessThan(2e-3)
    // The silicon keeps its name and the line keeps its length.
    const spec = (p: Project): unknown => {
      const { wafer, ...s } = study(p, k).spec as unknown as
        Record<string, unknown>
      void wafer
      return s
    }
    expect(spec(C.fixContact(dead))).toEqual(spec(dead))
  })

  it('keeps a blank gate table blank until asked', () => {
    const p = preset('grenoble', 'x')
    const s = study(p, k)
    expect(s.junction).toBeNull()
    expect(s.junctionReason).not.toBe('')
    expect(s.device.mode).toBeNull()
    expect(s.witness.mode).not.toBeNull()
    const q = tryScenario(p)
    expect(study(q, k).device.mode).not.toBeNull()
    expect(q.assumptions.join()).toMatch(/borrowed/)
    expect(p.device.I1_A).toBeNull()
  })

  it('reproduces the witness chip and the field numbers', () => {
    // With one coupler on both lines, as in the paper, only the
    // strip separates the pair.
    const z = study(C.setLine(preset('mit', 'x'),
      { couplerId: 'F1' }), k)
    const f = [z.witness.mode?.f0, z.device.mode?.f0] as number[]
    console.log('MIT control', f[0], 'device', f[1])
    expect(rel(f[0] as number, 5.34e9)).toBeLessThan(2e-3)
    // The published pair is 5.34 and 4.79 GHz.
    expect(rel(f[1] as number, 4.79e9)).toBeLessThan(0.003)
    const b = preset('field', 'x').intent
    expect(b.field_T * Math.sin(b.tilt_rad) * 1e3)
      .toBeCloseTo(1.047, 3)
  })
})

describe('History', () => {
  // Edits that a person can make, in a random order.
  const edits = (g: Xorshift, p: Project): Project => {
    const u = g.unit()
    const n = Math.floor(u * 8)
    const x = g.unit()
    if (n === 0) return C.setTarget(p, 4.5e9 + Math.round(x * 2e9))
    if (n === 1) return C.setDevice(p, { Rc_ohm: x })
    if (n === 2) return C.setField(p, Math.round(x * 6))
    if (n === 3) return C.setProbes(p, { gate: x > 0.5 })
    if (n === 4) return C.setWaypoints(p, 'T', [[x, 1], [2, x]])
    if (n === 5) {
      return C.putTrace(p, {
        id: 't' + Math.floor(x * 4), role: 'bubble',
        points_px: [[x, 0], [1, 1], [0, 1]]
      })
    }
    if (n === 6) {
      return C.setPatch(p, {
        targets: x > 0.5 ? { T: [x, 2] } : {}
      })
    }
    return C.setPatch(p, { traces: p.patch.traces.slice(1) })
  }

  it('replays, undoes and redoes a long random session', () => {
    const start = preset('chip1', 'x')
    const h = new History(start)
    const g = new Xorshift(77)
    const seen = [bare(start)]
    while (seen.length < 161) {
      if (h.commit('edit', 'Edit', edits(g, h.project))) {
        seen.push(bare(h.project))
      }
    }
    expect(h.project.revision).toBe(160)
    expect(h.checkpoints).toHaveLength(4)
    expect(h.checkpoints.map(p => p.revision)).toEqual(
      [0, 50, 100, 150])
    const back = History.load(clone(h.save()), clone(h.project),
      openProject)
    expect(canonical(back.project)).toBe(canonical(h.project))
    for (let i = 159; i >= 0; i--) {
      expect(back.undo()).not.toBeNull()
      expect(bare(back.project)).toBe(seen[i])
    }
    expect(back.undo()).toBeNull()
    // Undo is a new revision, so nothing is ever lost.
    expect(back.project.revision).toBe(320)
    for (let i = 1; i <= 160; i++) {
      back.redo()
      expect(bare(back.project)).toBe(seen[i])
    }
    expect(back.redo()).toBeNull()
    const twice = History.load(clone(back.save()),
      clone(back.project), openProject)
    expect(twice.undoLabel).toBe('Edit')
    expect(twice.redoLabel).toBeNull()
  })

  it('drops the redo list after a new edit', () => {
    const h = new History(preset('chip1', 'x'))
    h.commit('a', 'One', C.setField(h.project, 1))
    h.commit('a', 'Two', C.setField(h.project, 2))
    h.undo()
    expect(h.redoLabel).toBe('Two')
    h.commit('a', 'Three', C.setField(h.project, 3))
    expect(h.redoLabel).toBeNull()
    expect(h.commit('a', 'Same', { ...h.project })).toBeNull()
  })

  it('refuses an edit that started from an old revision', () => {
    const h = new History(preset('chip1', 'x'))
    const old = h.project
    h.commit('a', 'One', C.setField(old, 1))
    expect(() => h.commit('a', 'Late', C.setField(old, 2),
      old.revision)).toThrow(ConflictError)
    expect(h.project.intent.field_T).toBe(1)
    const c = h.commits[0] as (typeof h.commits)[0]
    expect(() => applyCommit(h.project, c)).toThrow(ConflictError)
    // Same revision number, another value underneath.
    const other = {
      ...C.setField(old, 5), revision: c.baseRevision
    }
    expect(() => applyCommit(other, c)).toThrow(/underneath/)
    const s = clone(h.save())
    ;(s.commits[0] as (typeof s.commits)[0]).changes = []
    expect(() => History.load(s, h.project, openProject))
      .toThrow(/does not match/)
  })

  it('inverts any change list', () => {
    const a = { x: [1, 2], y: { z: 1 }, w: [{ a: 1 }, { a: 2 }] }
    const b = { x: [1], y: {}, w: [{ a: 3 }], v: null }
    const h = diff(a, b)
    const run = (p: unknown, l: typeof h): unknown =>
      applyCommit({ ...p as Project, revision: 0 }, {
        id: 'c', baseRevision: 0, revision: 0, kind: '', label: '',
        changes: l, reverses: null
      })
    expect(run(a, h)).toEqual({ ...b, revision: 0 })
    expect(run(b, invertChanges(h))).toEqual({ ...a, revision: 0 })
  })
})

describe('Branches', () => {
  it('never changes a frozen chip', () => {
    const p = practice(k, 'first')
    const go = (q: Project): ReturnType<typeof C.settle> =>
      C.settle(p, q, () => 'new')
    const shape: Project[] = [
      C.setTarget(p, 5.7e9), C.setBandwidth(p, 30e6),
      C.setFilm(p, 'nbtin'), C.setProbes(p, { gate: true }),
      C.setLine(p, { W_nm: 10000 }),
      { ...p, stack: { ...p.stack, deckId: 'E' } }
    ]
    for (const q of shape) {
      const s = go(q)
      expect(s.forked).toBe(true)
      expect(s.project.id).toBe('new')
      expect(s.project.parent).toEqual({
        id: p.id, revision: p.revision,
        motherHash: p.mother.geometryHash
      })
      expect(s.project.mother.status).toBe('draft')
      expect(s.project.stamp.source).toBe('none')
      expect(s.project.patch.traces).toEqual([])
      expect(() => parseProject(clone(s.project))).not.toThrow()
    }
    for (const q of [C.setDevice(p, { Rc_ohm: 1 }),
      C.setField(p, 1), C.setLine(p, { Qline: 5 }),
      C.setStage(p, 'measure')]) {
      const s = go(q)
      expect(s.forked).toBe(false)
      expect(s.project.mother).toBe(p.mother)
      expect(s.project.stamp).toBe(p.stamp)
    }
  })

  it('drops clicks when the picture under them changes', () => {
    const p = C.setPatch(practice(k, 'first'), { accepted: true })
    const go = (q: Project): Project =>
      C.settle(p, q, () => 'new').project
    const turned = go(C.setStamp(p, { quarterTurns: 1 }))
    expect(turned.stamp.marks_px).toEqual([])
    expect(turned.stamp.key_px).toBeNull()
    expect(turned.patch.traces).toEqual([])
    expect(turned.patch.accepted).toBe(false)
    const photo = go(C.setStamp(p, { imageHash: 'c'.repeat(64) }))
    expect(photo.patch.targets).toEqual({})
    expect(photo.patch.imageHash).toBe('c'.repeat(64))
    // One moved cross needs new independent checks and a new look
    // at the route, but the outlines stay.
    const m = clone(p.stamp.marks_px)
    m[0] = [(m[0]?.[0] ?? 0) + 1, m[0]?.[1] ?? 0]
    const nudged = go(C.setStamp(p, { marks_px: m }))
    expect(nudged.stamp.checks_px).toEqual([])
    expect(nudged.patch.traces).toEqual(p.patch.traces)
    expect(nudged.patch.accepted).toBe(false)
    const same = go(C.setStage(p, 'measure'))
    expect(same.patch.accepted).toBe(true)
    const approved: Project = {
      ...p, traveler: { ...p.traveler, mode: 'approved' }
    }
    expect(C.settle(approved, C.setWaypoints(approved, 'T',
      [[0, 0]]), () => 'n').project.traveler.mode)
      .toBe('rehearsal')
  })

  it('refuses files that are not a valid project', () => {
    const p = preset('chip1', 'x')
    const bad: ((q: Record<string, unknown>) => void)[] = [
      q => { q['schema'] = 2 },
      q => { q['extra'] = 1 },
      q => { delete q['intent'] },
      q => { q['revision'] = -1 },
      q => { q['revision'] = 1.5 },
      q => { q['name'] = 'x'.repeat(100000) },
      q => { q['storyId'] = 'nope' },
      q => { (q['intent'] as { target_Hz: number }).target_Hz = NaN },
      q => { (q['intent'] as { target_Hz: string }).target_Hz =
        '5e9' },
      q => { (q['line'] as { W_nm: number }).W_nm = -5 },
      q => { (q['stack'] as { deckId: string }).deckId = 'Q' },
      q => { q['runs'] = {} }
    ]
    for (const f of bad) {
      const q = clone(p) as unknown as Record<string, unknown>
      f(q)
      expect(() => openProject(q), f.toString()).toThrow(
        SchemaError)
    }
    for (const x of [null, 1, [], 'x', undefined]) {
      expect(() => openProject(x)).toThrow(SchemaError)
    }
    for (const c of COUPLERS) {
      expect(() => openProject(C.setLine(p, {
        couplerId: c.id
      }))).not.toThrow()
    }
    // The one early format that lacked a field still opens.
    const old = clone(p) as unknown as {
      intent: Record<string, unknown>
    }
    delete old.intent['tuneTo']
    expect(openProject(old)).toEqual(p)
  })

  it('works with every file that it accepts', async () => {
    const a = await survive(preset('chip1', 'x'), () => true)
    const b = await survive(preset('grenoble', 'x'), q =>
      ['gate', 'device', 'line'].includes(q[0] as string))
    const c = await survive(practice(k, 'first'), q =>
      q[0] === 'patch' && q[1] !== 'traces')
    console.log('odd values tried', a[0] + b[0] + c[0], 'opened',
      a[1] + b[1] + c[1])
    expect(a[1]).toBeGreaterThan(100)
  }, 300000)
})

describe('Measurement loop', () => {
  const enc = new TextEncoder()
  let s: Store
  const until = async (f: () => boolean): Promise<void> => {
    for (let i = 0; i < 2000 && !f(); i++) {
      await new Promise(r => setTimeout(r, 5))
    }
    expect(f()).toBe(true)
  }
  beforeEach(async () => {
    s = new Store(await Executor.open(false),
      { id: 'test', digest: '0'.repeat(64) })
  })
  const p = (): Project => s.history.project
  const file = (name: string): Uint8Array<ArrayBuffer> =>
    new Uint8Array(oracleBytes(name))

  it('goes from a chip to a second chip and back', async () => {
    await s.freeze()
    expect(p().mother.status).toBe('frozen')
    expect(p().mother.gdsHash).toMatch(/^[0-9a-f]{64}$/)
    expect(p().activeStage).toBe('stamp')
    s.go('measure')
    await cooldown(s)
    expect(p().runs.map(r => r.channel)).toEqual(
      ['witness', 'device'])
    expect(p().runs.every(r => r.origin === 'synthetic')).toBe(true)
    expect(p().fits.every(f => f.synthetic && f.good)).toBe(true)
    expect(pairProblems(p())).toEqual([])
    await compare(s)
    expect(s.learnError).toBe('')
    const v = learnedNow(s, s.now())
    expect(v).not.toBeNull()
    createCard(s)
    const c = p().cards[0] as Project['cards'][0]
    expect(c.synthetic).toBe(true)
    expect(c.lineV.kind).toBe('synthetic')
    expect(c.traceHashes).toEqual(p().runs.map(r => r.hash))
    const rows = cardChanges(p(), s.now().s, c)
    expect(rows.length).toBeGreaterThanOrEqual(4)
    const parent = p()
    startNext(s, c)
    expect(p().name).toBe('QuILL Chip #2')
    expect(p().parent?.id).toBe(parent.id)
    expect(p().mother.status).toBe('draft')
    // The practice card returns what the simulator was given.
    const f = [parent, p()].map(x => study(x, k).device.mode?.f0)
    expect(rel(f[1] as number, f[0] as number)).toBeLessThan(2e-3)
    // One undo brings the first chip and its data back.
    s.undo()
    expect(bare(p())).toBe(bare(parent))
    expect(p().cards[0]?.applied).toBe(false)

    // The whole session survives a save and a load.
    const b = s.saveBytes()
    expect(s.dirty).toBe(false)
    const t = new Store(s.x, s.build)
    await t.openBytes(b)
    expect(t.ui.error).toBe('')
    expect(canonical(t.history.project)).toBe(canonical(p()))
    expect(t.history.undoLabel).toBe(s.history.undoLabel)
  })

  it('works with every stored result that it accepts', async () => {
    await cooldown(s)
    await compare(s)
    createCard(s)
    // Short sweeps keep the copies cheap.
    const q = clone(p())
    for (const r of q.runs) {
      r.f_Hz.length = r.re.length = r.im.length = r.count = 3
    }
    let n = 0
    const [tried, opened] = await survive(q, x => x[1] === 0 &&
      ['runs', 'fits', 'cards'].includes(x[0] as string),
    async z => {
      s.history = new History(z)
      const l = s.now()
      for (const c of z.cards) cardChanges(z, l.s, c)
      pairProblems(z)
      // Every fifth one also runs the whole comparison.
      if (n++ % 5 === 0) await compare(s)
      createCard(s)
      startNext(s, z.cards[0] as Project['cards'][0])
    })
    console.log('odd results tried', tried, 'opened', opened)
    expect(opened).toBeGreaterThan(50)
  }, 300000)

  it('reads both oracle sweeps through the import path', async () => {
    await importTrace(s, 'witness.s1p', file('witness.s1p'),
      { channel: 'witness' })
    await importTrace(s, 'device.s1p', file('device.s1p'),
      { channel: 'device' })
    await until(() => p().fits.length === 2)
    expect(s.ui.error).toBe('')
    expect(p().runs.map(r => r.name)).toEqual(
      ['witness.s1p', 'device.s1p'])
    for (const c of ['witness', 'device'] as const) {
      expect(lastFit(p(), c)?.good).toBe(true)
      expect(s.assets.has(lastRun(p(), c)?.hash ?? '')).toBe(true)
    }
    const r = lastRun(p(), 'witness')
    if (r?.origin === 'imported') {
      // A file cannot know its temperature, so a person must say.
      expect(pairProblems(p()).join()).toMatch(/temperature/)
      let q = p()
      for (const x of p().runs) {
        q = setCondition(q, x.id, { T_K: 0.02 })
      }
      s.commit('run', 'Temperature', q)
    }
    expect(pairProblems(p())).toEqual([])
    // Undo of the last import also removes its fit.
    const n = p().runs.length
    while (p().runs.length === n) s.undo()
    expect(p().fits.every(f => p().runs.some(x =>
      x.id === f.runId))).toBe(true)
  })

  it('asks one question when a file leaves a doubt', async () => {
    const plain = writeTouchstone({
      f: [1e9, 2e9, 3e9], re: [1, 0, 1], im: [0, 0, 0], R0: 50
    }, [])
    const before = canonical(p())
    await importTrace(s, 'a.s1p', enc.encode(plain))
    expect(s.ui.ask?.why).toBe('channel')
    const t = 'x,y,z\n' + [1, 2, 3].map(i => i + 'e9,1,0')
      .join('\n')
    await importTrace(s, 'a.csv', enc.encode(t))
    expect(s.ui.ask?.why).toBe('columns')
    expect(s.ui.ask?.header).toEqual(['x', 'y', 'z'])
    const twice = '# Hz S RI R 50\n1e9 1 0\n1e9 1 0\n2e9 1 0\n'
    await importTrace(s, 'b.s1p', enc.encode(twice),
      { channel: 'device' })
    expect(s.ui.ask?.why).toBe('repeat')
    expect(s.ui.busy).toBe('')
    expect(canonical(p())).toBe(before)
  })

  it('leaves the project alone when a file is bad', async () => {
    const before = canonical(p())
    const cases: [string, Uint8Array<ArrayBuffer>, RegExp][] = [
      ['a.s1p', new Uint8Array([0xff, 0xfe, 0, 1]), /UTF-8/],
      ['a.s2p', enc.encode('# Hz S RI R 50\n'), /one-port/],
      ['a.s1p', enc.encode('hello'), /./],
      ['a.csv', enc.encode('f_Hz,re,im\n1e9,1\n'), /./],
      ['a.csv', new Uint8Array(0), /./]
    ]
    for (const [name, b, why] of cases) {
      s.set({ ask: null, error: '' })
      await importTrace(s, name, b, { channel: 'device' })
      expect(s.ui.error || (s.ui.ask ? 'asked' : ''), name)
        .toMatch(why)
      expect(s.ui.busy).toBe('')
      expect(canonical(p())).toBe(before)
    }
  })

  it('keeps a sweep that cannot be fitted, and says why',
    async () => {
      const f = Array.from({ length: 201 }, (_, i) => 5e9 + i * 1e6)
      const flat = writeTouchstone({
        f, re: f.map(() => 1), im: f.map(() => 0), R0: 50
      }, [])
      await importTrace(s, 'flat.s1p', enc.encode(flat),
        { channel: 'device' })
      const r = lastRun(p(), 'device')
      expect(r?.count).toBe(201)
      expect(p().fits.filter(x => x.good)).toEqual([])
      const why = s.fitErrors.get(r?.id ?? '') ??
        lastFit(p(), 'device')?.gates.join()
      expect(why).toMatch(/./)
    })

  it('drops a result that belongs to another project', async () => {
    const job = cooldown(s)
    s.openStory('mit')
    await job
    expect(p().storyId).toBe('mit')
    expect(p().runs).toEqual([])
    expect(s.ui.busy).toBe('')
  })

  it('refuses a damaged file and keeps the open project',
    async () => {
      s.commit('build', 'Move the dip', C.setTarget(p(), 5.7e9))
      const b = s.saveBytes()
      const before = canonical(p())
      b[b.length >> 1] = (b[b.length >> 1] as number) ^ 255
      await s.openBytes(b)
      expect(s.ui.error).not.toBe('')
      expect(canonical(p())).toBe(before)
    })

  it('applies the two one-tap fixes as single undo steps', () => {
    s.openStory('diode', C.fixSubstrate)
    expect(p().stack.wafer.id).toBe('si-high')
    expect(p().device.contact).toBe('normal')
    s.commit('fix', 'Bridge the contact', C.fixContact(p()))
    const l = s.now()
    expect(l.s.device.mode?.Qi).toBeGreaterThan(50000)
    expect(s.before?.project.device.contact).toBe('normal')
    s.undo()
    s.undo()
    expect(bare(p())).toBe(bare({
      ...preset('diode', p().id)
    }))
  })

  it('previews without writing history', () => {
    const r = p().revision
    const f = (): number => s.now().s.device.mode?.f0 ?? 0
    const a = f()
    s.show(C.setTarget(p(), 6e9))
    expect(f()).toBeGreaterThan(a + 3e8)
    expect(p().revision).toBe(r)
    s.cancel()
    expect(f()).toBe(a)
    expect(facts(k, p()).study.device.mode?.f0).toBe(a)
  })

  it('offers only choices that change what they name', () => {
    const cards: CardId[] = ['field', 'film', 'line', 'device',
      'probes', 'fridge']
    let broken = 0
    for (const [id] of STORIES.map(x => [x.id])) {
      s.openStory(id as string)
      for (const card of cards) {
        // The outline that the card belongs to is on this chip.
        const part = SOCKET[card]
        expect(part === 'die' || s.now().model.parts.some(q =>
          q.id === part), id + ' ' + card).toBe(true)
        const l = choices(s, card)
        expect(l.length).toBeGreaterThan(2)
        expect(new Set(l.map(c => c.id)).size).toBe(l.length)
        for (const c of l) {
          const same = canonical(c.project) === canonical(p())
          expect(same, id + ' ' + c.id).toBe(c.now)
          parseProject(c.project)
          if (c.breaks) broken++
        }
      }
    }
    expect(broken).toBeGreaterThan(0)
    expect(p().revision).toBe(0)
  })

  it('snaps at 12 px, holds to 18, and breaks ties in order', () => {
    const c = (id: string, breaks = ''): ReturnType<
      typeof choices>[number] => ({
      id, breaks, label: id, action: id, project: p(), now: false
    })
    const l = [c('b'), c('a'), c('z', 'Too close')]
    const x = FAN / 2
    const at = (y: number, held: string | null = null):
      string | null => snap(l, [x, y], [0, 0], held)?.id ?? null
    expect(at(-12)).toBe('b')
    expect(at(-12.1)).toBeNull()
    expect(at(-18, 'b')).toBe('b')
    expect(at(-18.1, 'b')).toBeNull()
    expect(snap(l, [FAN + 12, 5], [0, 0], null)?.id).toBe('b')
    expect(snap(l, [FAN + 12.1, 5], [0, 0], null)).toBeNull()
    // Halfway between two rows the smaller id wins.
    expect(at(ROW + GAP / 2)).toBe('a')
    // Nearer wins among equals.
    expect(at(ROW + GAP / 2 - 1)).toBe('b')
    // A compatible neighbor in reach wins over a conflict.
    const z = 2 * (ROW + GAP)
    expect(at(z + 3)).toBe('a')
    expect(at(z + 5)).toBe('z')
    // The held choice gives way only beyond 18 px.
    expect(at(z + 9, 'a')).toBe('a')
    expect(at(z + 11, 'a')).toBe('z')
  })
})
