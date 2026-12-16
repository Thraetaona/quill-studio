// Everything a person takes out of the Studio, and the runner that
// leaves with it.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import {
  afterAll, beforeAll, describe, expect, it, vi
} from 'vitest'
import { parseCsv } from '../src/data/csv'
import { selectBand, splitSweeps } from '../src/data/sweep'
import { parseTouchstone } from '../src/data/touchstone'
import {
  bundleName, MOTHER, PATCH, release, zipRelease
} from '../src/io/bundle'
import type { Release, ReleaseInput } from '../src/io/bundle'
import {
  EM_POLICY, MOTHER_POLICY, PATCH_POLICY, readGds
} from '../src/io/gdsRead'
import { saveProject, loadProject } from '../src/io/project'
import { boxes, coveredArea, sumArea } from '../src/io/readback'
import type { Plan } from '../src/io/runner'
import {
  act, allowed, current, recipeChain, recover, travelerRecord
} from '../src/io/traveler'
import { crc32, MAX_ENTRIES, readZip, writeZip, ZipError } from
  '../src/io/zip'
import type { Kernel } from '../src/kernel/host'
import { runJob } from '../src/kernel/jobs'
import { review } from '../src/layout/rules'
import * as C from '../src/model/commands'
import { History } from '../src/model/history'
import { preset, STORIES, tryScenario } from '../src/model/presets'
import { inherit, SOURCES } from '../src/model/provenance'
import { parseProject } from '../src/model/schema'
import type { Project, Run } from '../src/model/schema'
import { openKernel, rel } from './load'
import { facts, practice } from './stage'

const NOW = '2026-12-15T12:00:00.000Z'
const BUILD = { id: 'test', digest: '0'.repeat(64) }
// The paper library sits beside studio/.
const LIB = new URL('../../', import.meta.url)

let k: Kernel
beforeAll(async () => { k = await openKernel() })

const sha = (b: Uint8Array | string): string =>
  createHash('sha256').update(b).digest('hex')
const textOf = (r: Release, path: string): string =>
  new TextDecoder('utf-8', { fatal: true }).decode(file(r, path))
function file(r: Release, path: string): Uint8Array {
  const b = r.files.get(path)
  if (!b) throw Error('no ' + path)
  return b
}

function inputOf(p: Project, masks = true): ReleaseInput {
  const f = facts(k, p)
  const spec = p.mother.spec ?? f.study.spec
  return {
    project: p, study: f.study, issues: review(f),
    patch: f.patch, build: BUILD, now: NOW,
    masks: masks ? runJob(k, 'masks', {
      spec, patch: f.patch, patchDeck: p.stack.patchDeckId
    }) : null
  }
}

const frozen = (p: Project): Project =>
  C.freezeMother(p, facts(k, p).study.spec, null)
const accept = (p: Project): Project =>
  C.setPatch(p, { ...p.patch, accepted: true })

// Rows of parameters.csv by name, the first one of each role.
type Row = Record<string, string>
function table(text: string): Row[] {
  const [head, ...rows] = parseCsv(text)
  return rows.map(r => Object.fromEntries(
    (head as string[]).map((h, i) => [h, r[i] as string])))
}

// SI value of one unit that ADS prints.
const UNIT: Record<string, number> = {
  um: 1e-6, nm: 1e-9, pH: 1e-12, nH: 1e-9, fF: 1e-15, uA: 1e-6,
  Ohm: 1, MOhm: 1e6, GHz: 1e9, MHz: 1e6, Hz: 1, K: 1, T: 1,
  rad: 1, 'm/s': 1, 'Np/m': 1, '': 1
}

describe('Exports', () => {
  it('maps exactly the layers that the EM stream holds', () => {
    const cases: [Project, number[]][] = [
      [preset('chip1', 'a'), [1, 90, 91]],
      [accept(practice(k, 'first')), [1, 21, 90, 91, 92]],
      [accept(practice(k, 'gate')), [1, 21, 22, 90, 91, 92, 93]]
    ]
    for (const [p, want] of cases) {
      const r = release(inputOf(p))
      const em = readGds(file(r, 'ads/quantumpro.gds'), EM_POLICY)
      const lines = textOf(r, 'ads/layer.map').trimEnd().split('\n')
      const mapped = lines.map(l => {
        const m = /^(\w+) drawing (\d+) 0$/.exec(l)
        expect(m).not.toBeNull()
        return [m?.[1], Number(m?.[2])] as const
      })
      expect(mapped.map(m => m[1]).sort((a, b) => a - b))
        .toEqual(want)
      expect([...new Set(em.polygons.map(q => q.layer))]
        .sort((a, b) => a - b)).toEqual(want)
      expect(new Set(mapped.map(m => m[0])).size).toBe(want.length)
      expect(mapped.find(m => m[1] === 1)?.[0]).toBe('cond')

      // The ground is drawn once and the solver adds none.
      const on = (l: number): Int32Array =>
        boxes(em.polygons.filter(q => q.layer === l))
      expect(sumArea(on(1))).toBe(coveredArea(on(1)))
      expect(coveredArea(on(90))).toBe(25e12)
      expect(coveredArea(on(90), on(91))).toBe(coveredArea(on(91)))
      const mother = inputOf(p).masks?.mother.data as Uint8Array
      const base = boxes(readGds(mother, MOTHER_POLICY).polygons
        .filter(q => q.layer === 1))
      expect(coveredArea(on(1))).toBe(coveredArea(base))
      expect(coveredArea(on(1), base)).toBe(coveredArea(base))
    }
  })

  it('keeps one value per part in the table and the netlist', () => {
    for (const s of STORIES) {
      const p = preset(s.id, 'a')
      const r = release(inputOf(p, false))
      const rows = table(textOf(r, 'ads/parameters.csv'))
      expect(new Set(rows.map(x => x['id'])).size).toBe(rows.length)
      for (const x of rows) {
        const blank = x['value_si'] === ''
        expect(x['display_value'] === '').toBe(blank)
        expect(x['status']).not.toBe('')
        expect(/^(unknown|not applicable)/.test(x['status'] ?? ''))
          .toBe(blank)
        if (blank) continue
        const u = UNIT[x['ads_unit'] as string]
        expect(u, x['ads_unit']).toBeDefined()
        const si = Number(x['value_si'])
        const back = Number(x['display_value']) * (u as number)
        expect(Math.abs(back - si)).toBeLessThanOrEqual(
          1e-11 * Math.abs(si))
      }
      const val = (name: string): number => {
        const x = rows.find(y => y['name'] === name)
        if (!x || x['value_si'] === '') throw Error('no ' + name)
        return Number(x['value_si'])
      }
      const inc = textOf(r, 'ads/device.inc')
      const live = inc.split('\n').filter(l => l && l[0] !== ';')
      const at = (part: string, key: string): number => {
        const l = live.find(y => y.startsWith(part + ' '))
        const m = new RegExp(key + '=(\\S+) (\\w+)').exec(l ?? '')
        if (!m) throw Error(part + ' has no ' + key)
        return Number(m[1]) * (UNIT[m[2] as string] as number)
      }
      const near = (a: number, b: number): void =>
        expect(rel(a, b)).toBeLessThan(1e-11)
      if (s.id === 'grenoble') {
        expect(inc).toContain('BLOCKED')
        expect(live).toEqual([])
        continue
      }
      near(at('C:QCC', 'C'), val('Cc'))
      near(at('R:QRC', 'R'), val('Rc_total'))
      if (s.id === 'mit') {
        expect(inc).not.toContain('JJ3')
        expect(at('L:QLS', 'L')).toBeCloseTo(274e-12, 22)
        near(at('L:QLS', 'L'), val('Lstrip'))
        expect(live.some(l => l.startsWith('L:QLD'))).toBe(false)
        continue
      }
      near(at('L:QLD', 'L'), val('Llead'))
      near(at('JJ3:QJ', 'Ic'), val('I1'))
      near(at('JJ3:QJ', 'C'), val('CJ'))
      near(at('JJ3:QJ', 'Rshunt'), val('Rp'))
      // Flux quantum over 2 pi Ic, from CODATA digits typed here.
      near(val('LJ'), 2.067833848461929e-15 / (2 * Math.PI * 2e-6))
      // The whole circuit hangs on a single chain of nodes.
      expect(live.filter(l => l.includes(' CPW_END '))).toHaveLength(
        1)
      expect(inc).toContain('phase monitor')
    }
  })

  it('blocks a netlist that a pump could not trust', () => {
    const p = C.setDevice(preset('chip1', 'a'), {
      I2_A: 0.2e-6, delta_rad: 0.6
    })
    const inc = textOf(release(inputOf(p, false)),
      'ads/device.inc')
    expect(inc).toContain('BLOCKED for pumped use')
    expect(inc).not.toMatch(/^JJ3/m)
    expect(inc).toMatch(/^L:QLJ N2 RET L=/m)
  })

  it('gives a reason for every file it leaves out', () => {
    const all = (r: Release): string[] =>
      [...r.files.keys(), ...r.omitted.map(o => o.path)].sort()
    const draft = release(inputOf(preset('chip1', 'a')))
    const early = release(inputOf(preset('chip1', 'a'), false))
    const done = release(inputOf(accept(practice(k, 'first'))))
    expect(done.omitted).toEqual([])
    expect(all(draft)).toEqual(all(done))
    expect(all(early)).toEqual(all(done))
    expect(draft.omitted.map(o => o.path)).toEqual([MOTHER, PATCH])
    expect(early.omitted).toHaveLength(7)
    for (const r of [draft, early]) {
      for (const o of r.omitted) {
        expect(o.reason.length).toBeGreaterThan(10)
        expect(r.files.has(o.path)).toBe(false)
        expect(r.items.some(i => i.path === o.path)).toBe(false)
      }
    }
    expect(draft.omitted[0]?.reason).toMatch(/Freeze/)

    const first = release(inputOf(frozen(preset('chip1', 'a'))))
    expect(first.files.has(MOTHER)).toBe(true)
    expect(first.omitted).toEqual([
      { path: PATCH, reason: 'Add a photo of the stamp.' }])
  })

  it('never ships a mask from an older design', () => {
    const p = accept(practice(k, 'first'))
    const other: Project = {
      ...p, patch: { ...p.patch, motherHash: 'f'.repeat(64) }
    }
    const r = release(inputOf(other))
    expect(r.files.has(PATCH)).toBe(false)
    expect(r.omitted[0]?.reason).toMatch(/another mother chip/)
    const csv = textOf(r, 'masks/layers.csv')
    expect(csv).not.toContain('flake_bridge_patch')

    // A damaged report holds the file back as well.
    const i = inputOf(p)
    const bad = release({
      ...i, masks: i.masks && {
        ...i.masks, mother: {
          ...i.masks.mother,
          report: { ...i.masks.mother.report, ok: false }
        }
      }
    })
    expect(bad.files.has(MOTHER)).toBe(false)
    expect(bad.omitted[0]?.reason).toMatch(/differs/)
  })

  it('packs a whole release that another tool can check', () => {
    for (const id of ['first', 'gate', 'bubble'] as const) {
      const p = accept(practice(k, id))
      const i = inputOf(p)
      const r = release(i)
      console.log(id, r.files.size, 'files, held back:',
        r.omitted.map(o => o.reason))
      const z = readZip(zipRelease(i, r))
      const m = JSON.parse(new TextDecoder().decode(
        z.get('manifest.json'))) as {
          items: { path: string; bytes: number; sha256: string
            status: string; dependencies: string[] }[]
          purpose: string; liveApproval: null; motherHash: string
          omitted: { path: string }[]; eventRevision: number
        }
      expect([...z.keys()].filter(x => x !== 'manifest.json'))
        .toEqual(m.items.map(x => x.path))
      for (const x of m.items) {
        const b = z.get(x.path) as Uint8Array
        expect(b.length).toBe(x.bytes)
        expect(sha(b)).toBe(x.sha256)
        for (const d of x.dependencies) {
          expect(m.items.some(y => y.path === d) ||
            m.omitted.some(y => y.path === d)).toBe(true)
        }
      }
      expect(m.purpose).toBe('SIMULATION')
      expect(m.liveApproval).toBeNull()
      expect(m.motherHash).toBe(p.mother.geometryHash)
      const st = (x: string): string | undefined =>
        m.items.find(y => y.path === x)?.status
      expect(st(MOTHER)).toBe('released')
      if (z.has(PATCH)) expect(st(PATCH)).toBe('simulation')
      for (const [name, b] of z) {
        if (/\.(txt|csv|inc|py|map)$/.test(name)) {
          expect(new TextDecoder().decode(b), name)
            .toMatch(/^[\x09\x0a\x0d\x20-\x7e]*$/)
        }
      }
      // Two exports of one revision are the same bytes.
      expect(sha(zipRelease(i, release(i)))).toBe(
        sha(zipRelease(i, r)))
      const part = readZip(zipRelease(i, r, 'ads/'))
      expect([...part.keys()].every(x => x === 'manifest.json' ||
        x.startsWith('ads/'))).toBe(true)
    }
  })

  it('lists the mask layers with their heights and roles', () => {
    const p = accept(practice(k, 'first'))
    const r = release(inputOf(p))
    const rows = table(textOf(r, 'masks/layers.csv'))
    const want = (data: Uint8Array, policy: typeof EM_POLICY,
      name: string): void => {
      const on = new Set(readGds(data, policy).polygons
        .map(q => q.layer))
      expect(rows.filter(x => x['file'] === name)
        .map(x => Number(x['gds_layer']))).toEqual(
        [...on].sort((a, b) => a - b))
    }
    want(file(r, MOTHER), MOTHER_POLICY, 'mother_chip.gds')
    want(file(r, PATCH), PATCH_POLICY, 'flake_bridge_patch.gds')
    const at = (l: string): Row =>
      rows.find(x => x['gds_layer'] === l) as Row
    const base = p.stack.film.thickness_m * 1e9
    const wire = p.stack.bridge.thickness_m * 1e9
    const z = (l: string): number[] => [
      Number(at(l)['z_bottom_nm']), Number(at(l)['z_top_nm'])]
    expect(z('1')).toEqual([0, base])
    expect(z('21')).toEqual([base, base + wire])
    expect(at('1')['print']).toBe('yes')
    expect(at('3')['print']).toBe('no')
  })

  it('puts port datums where the launches are drawn', () => {
    const p = accept(practice(k, 'first'))
    const r = release(inputOf(p))
    const rows = table(textOf(r, 'ads/ports.csv'))
    const ids = rows.map(x => x['id'])
    expect(ids).toContain('DUT_IN')
    expect(ids).toContain('REF_IN')
    const metal = readGds(file(r, MOTHER), MOTHER_POLICY).polygons
      .filter(q => q.layer === 1)
    const wire = readGds(file(r, PATCH), PATCH_POLICY).polygons
    const hit = (l: typeof metal, x: number, y: number): boolean =>
      l.some(q => inside(q.ring, x, y))
    for (const x of rows) {
      const [a, b] = [Number(x['x_nm']), Number(x['y_nm'])]
      if (x['layer'] === 'cond') {
        expect(hit(metal, a, b), x['id']).toBe(true)
      } else {
        expect(hit(wire.filter(q => q.layer === 21), a, b),
          x['id']).toBe(true)
        expect(hit(wire.filter(q => q.layer === 20), a, b),
          x['id']).toBe(true)
      }
    }
    // Both ends of a via lie on metal of both layers.
    const v = rows.filter(x => x['id']?.startsWith('VIA_T'))
    expect(v).toHaveLength(4)
  })

  it('cites only papers that the library holds', () => {
    let checked = 0
    for (const [key, s] of Object.entries(SOURCES)) {
      for (const p of s.pages) {
        expect(p, key).toBeGreaterThan(0)
        expect(p, key).toBeLessThanOrEqual(s.pageCount)
      }
      if (!s.path) continue
      const u = new URL(s.path, LIB)
      if (!existsSync(u)) continue
      expect(sha(readFileSync(u)), key).toBe(s.sha256)
      checked++
    }
    console.log('papers checked by digest', checked, 'of',
      Object.keys(SOURCES).length)
    for (const s of STORIES) {
      const r = release(inputOf(preset(s.id, 'a'), false))
      const e = JSON.parse(textOf(r, 'evidence.json')) as {
        sources: { key: string; file: string | null
          pages: number[] }[]
        caution: string
      }
      expect(e.caution).toBe(s.caution)
      for (const x of e.sources) {
        expect(x.file, x.key).not.toBeNull()
        for (const n of x.pages) {
          expect(SOURCES[x.key]?.pages, x.key).toContain(n)
        }
      }
    }
  })

  it('cannot turn practice data into a measurement', () => {
    expect(inherit(['measured', 'synthetic'])).toBe('synthetic')
    expect(inherit(['measured', 'unknown'])).toBe('unknown')
    expect(inherit([])).toBe('unknown')
    const run: Run = {
      id: 'x/../1', channel: 'device', origin: 'synthetic',
      name: 'Practice', hash: 'b'.repeat(64), count: 3, R0_ohm: 50,
      f_Hz: [1e9, 2e9, 3e9], re: [1, 0, 1], im: [0, 0, 0],
      T_K: 0.01, field_T: 0, revision: 1, motherHash: null,
      stress: [], note: ''
    } as unknown as Run
    const p = C.addRun(preset('chip1', 'a'), run)
    const r = release(inputOf(p, false))
    const name = [...r.files.keys()].find(x =>
      x.startsWith('results/')) as string
    expect(name).not.toContain('..')
    expect(r.items.find(x => x.path === name)?.status).toBe(
      'simulation')
    const t = parseTouchstone(textOf(r, name))
    expect(t.synthetic).toBe(true)
    expect(t.channel).toBe('device')
    for (const bad of [
      { ...run, origin: 'real' }, { ...run, hash: 'x' },
      { ...run, f_Hz: [1, NaN, 3] }, { ...run, extra: 1 }
    ]) {
      expect(() => parseProject({ ...p, runs: [bad] })).toThrow()
    }
  })

  it('leaves unobserved steps empty', () => {
    for (const s of STORIES) {
      const p = preset(s.id, 'a')
      const t = travelerRecord(p)
      const chain = recipeChain(p)
      expect(chain.filter(c => c.chain !== 'all')).toHaveLength(1)
      for (const x of t.steps) {
        expect(x.state).toBe('proposed')
        expect(x.observed + x.operator).toBe('')
        expect([x.start, x.stop, x.tool]).toEqual(
          [null, null, null])
        expect(x.sources.length + x.unknown.length)
          .toBeGreaterThan(0)
        for (const l of x.log) {
          expect([l.target, l.approvedSetpoint, l.observed])
            .toEqual([null, null, null])
        }
        for (const d of x.dependencies) {
          expect(t.steps.some(y => y.id === d)).toBe(true)
        }
      }
    }
  })

  it('walks a traveler step by step and survives a crash', () => {
    let p: Project = preset('chip1', 'a')
    const ids = recipeChain(p).map(r => r.id)
    const a = ids[0] as string
    const b = recipeChain(p).find(r => r.needs.includes(a))?.id as
      string
    expect(allowed(p, b)).toEqual([])
    expect(() => act(p, a, 'start', NOW)).toThrow(/cannot start/)
    p = act(act(p, a, 'ready', NOW), a, 'start', NOW)
    expect(current(p, a)).toMatchObject({
      state: 'running', started: NOW
    })

    // The file is saved while the step runs, then opened again.
    const h = new History(preset('chip1', 'a'))
    h.commit('traveler', 'Start a step', p)
    const back = loadProject(saveProject(h, new Map(), 'test'))
    expect(back.notes).toEqual([])
    const q = recover(back.history.project)
    expect(current(q, a).state).toBe('held')
    expect(current(q, a).observed).toMatch(/Interrupted/)
    expect(current(q, a).started).toBe(NOW)
    expect(recover(q)).toBe(q)

    // A passed record needs an observation and a name.
    const real: Project = {
      ...q, traveler: { ...q.traveler, mode: 'rehearsal' }
    }
    expect(() => act(real, a, 'pass', NOW, { observed: '',
      operator: 'A' })).toThrow(/who saw it/)
    const ok = act(real, a, 'pass', NOW, {
      observed: 'Clean', operator: 'A', spent_s: 61
    })
    expect(current(ok, a)).toMatchObject({
      state: 'passed', elapsed_s: 61
    })
    expect(allowed(ok, b)).toContain('ready')
    const twice = act(ok, a, 'repeat', NOW)
    expect(twice.traveler.steps.filter(s => s.id === a).map(s =>
      s.state)).toEqual(['passed', 'proposed'])
  })

  it('prints a traveler that loads nothing and runs nothing', () => {
    const evil = '</script><img src=x onerror=alert(1)>"\'&'
    const p: Project = { ...preset('chip1', 'a'), name: evil }
    const r = release(inputOf(p, false))
    for (const f of ['make/traveler.html', 'cryo/wiring.svg']) {
      const t = textOf(r, f)
      expect(t).not.toContain('<img')
      expect(t).not.toMatch(/javascript:|@import|onerror="/i)
      // The page has one data block and its own timer script.
      expect(t.match(/<script/g)?.length ?? 0).toBe(
        f.endsWith('html') ? 2 : 0)
      expect(t.replace(/xmlns(:\w+)?="[^"]*"/g, ''))
        .not.toMatch(/https?:|<[^>]*\ssrc=|:\s*url\(/i)
    }
    // Every step and every unknown is on the sheet.
    const t = textOf(r, 'make/traveler.html')
    const data = />(\{.*\})<\/script>/.exec(t)?.[1] as string
    expect(JSON.parse(data)).toEqual(JSON.parse(
      textOf(r, 'make/traveler.json')))
    for (const c of recipeChain(p)) {
      expect(t).toContain(c.title.replace(/&/g, '&#38;'))
    }
    well(textOf(r, 'cryo/wiring.svg'))
    well(t.replace(/<!doctype html>/i, '')
      .replace(/<script[^]*?<\/script>/g, '')
      .replace(/<(meta|br|input)\b([^>]*?)\/?>/g, '<$1$2/>'))
  })

  it('computes photons along the fridge like a hand sum', () => {
    const p = preset('chip1', 'a')
    const r = release(inputOf(p, false))
    const rows = table(textOf(r, 'cryo/chain.csv'))
    expect(rows).toHaveLength(p.fridge.nodes.length)
    const f = facts(k, p).study.device.mode?.f0 as number
    const bose = (T: number): number =>
      1 / Math.expm1(6.62607015e-34 * f / (1.380649e-23 * T))
    let n = bose(300)
    let worst = 0
    for (const x of rows) {
      const T = Number(x['T_K'])
      const a = 10 ** (-Number(x['attenuation_dB']) / 10)
      n = n * a + (1 - a) * bose(T)
      worst = Math.max(worst, rel(Number(x['photons_out']), n))
    }
    console.log('photon chain, worst relative error', worst)
    expect(worst).toBeLessThan(1e-9)
  })

  it('reopens with no network and no storage', () => {
    const no = (): never => { throw Error('blocked') }
    for (const g of ['fetch', 'indexedDB', 'localStorage',
      'sessionStorage', 'XMLHttpRequest', 'WebSocket']) {
      vi.stubGlobal(g, new Proxy(no, { get: no }))
    }
    try {
      const start = preset('chip1', 'a')
      const h = new History(start)
      h.commit('build', 'Freeze', frozen(start))
      const p = accept(practice(k, 'first', start))
      h.commit('stamp', 'Place the stamp', p)
      const raw = new Uint8Array([1, 2, 3])
      const a = saveProject(h, new Map([[sha(raw), {
        name: 'photo.png', type: 'image/png', bytes: raw
      }]]), 'test')
      const o = loadProject(a)
      expect(o.notes).toEqual([])
      expect(o.history.project).toEqual(h.project)
      expect(o.assets.get(sha(raw))?.bytes).toEqual(raw)
      // Undo still works, and a second save is the same bytes.
      expect(sha(saveProject(o.history, o.assets, 'test')))
        .toBe(sha(a))
      o.history.undo()
      expect(o.history.project.stamp.source).toBe('none')
      o.history.undo()
      expect(o.history.project.mother.status).toBe('draft')
      const again = release(inputOf(h.project))
      expect(again.files.has(PATCH)).toBe(true)
      // The design inside a bundle is the saved design.
      expect(sha(file(again, 'project.json'))).toBe(
        sha(readZip(a).get('project.json') as Uint8Array))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('refuses hostile archives', () => {
    const ok = raw([{ name: 'a.txt', data: 'hello' },
      { name: 'b/c.txt', data: 'x'.repeat(5000) }])
    expect([...readZip(ok).keys()]).toEqual(['a.txt', 'b/c.txt'])
    expect(readZip(raw([{ name: 'a.txt', data: 'hello' }],
      { comment: 'fine' })).size).toBe(1)
    expect(readZip(raw([{ name: 'dir/', data: '' },
      { name: 'dir/a', data: '1' }])).size).toBe(1)
    const one = (e: Partial<Part>): Uint8Array =>
      raw([{ name: 'a.txt', data: 'hello world', ...e }])
    const cases: [string, Uint8Array][] = [
      ['empty', new Uint8Array()],
      ['not a zip', new Uint8Array(4000).fill(80)],
      ...['../a', '/a', 'a/../b', 'C:/a', 'a\\b', 'a//b', './a',
        'a/', 'a\0b', 'nul. ', 'x'.repeat(241), 'a:b'].map(
        (name): [string, Uint8Array] =>
          ['path ' + JSON.stringify(name.slice(0, 9)),
            one({ name })]),
      ['twice', raw([{ name: 'a', data: '1' },
        { name: 'a', data: '2' }])],
      ['case twice', raw([{ name: 'A', data: '1' },
        { name: 'a', data: '2' }])],
      ['two names', one({ local: 'b.txt' })],
      ['encrypted', one({ flags: 1 })],
      ['method', one({ method: 12 })],
      ['checksum', one({ crc: 1 })],
      ['bomb', one({ data: '\0'.repeat(1 << 20), size: 11 })],
      ['short', one({ size: 12 })],
      ['huge', one({ size: 0xfffffff0 })],
      ['packed past the end', one({ packed: 1 << 20 })],
      ['overlap', raw([{ name: 'a', data: 'hello' },
        { name: 'b', data: 'hello', at: 0, local: 'b' }])],
      ['same body', raw([{ name: 'a', data: 'hello' },
        { name: 'a2', data: 'hello', at: 0 }])],
      ['too many', raw(Array.from({ length: MAX_ENTRIES + 1 },
        (_, i) => ({ name: 'f' + i, data: '' })))],
      ['trailing bytes', new Uint8Array([...ok, 0])],
      ['cut', ok.slice(0, ok.length - 1)]
    ]
    for (const [name, b] of cases) {
      let e: unknown = null
      try { readZip(b) } catch (x) { e = x }
      expect(e, name).toBeInstanceOf(ZipError)
    }
    // Any single damaged byte is refused or changes nothing.
    let caught = 0
    let same = 0
    const good = readZip(ok)
    for (let i = 0; i < ok.length; i++) {
      const b = ok.slice()
      b[i] = (b[i] as number) ^ 0x10
      try {
        const z = readZip(b)
        for (const [n, v] of z) {
          if (good.has(n)) expect(v).toEqual(good.get(n))
        }
        expect(z.size).toBe(2)
        same++
      } catch (x) {
        expect(x).toBeInstanceOf(ZipError)
        caught++
      }
    }
    console.log('damaged archive bytes refused', caught,
      'harmless', same)
    expect(() => writeZip(new Map([['../x', new Uint8Array(1)]])))
      .toThrow(ZipError)
  })

  it('refuses a project file that was tampered with', () => {
    const h = new History(preset('chip1', 'a'))
    h.commit('build', 'Move the dip', C.setTarget(h.project, 5.7e9))
    const b = saveProject(h, new Map(), 'test')
    const z = readZip(b)
    const enc = new TextEncoder()
    const dec = (n: string): string =>
      new TextDecoder().decode(z.get(n))
    const forge = (
      change: Record<string, string>, reseal = true
    ): Uint8Array => {
      const f = new Map(z)
      for (const [n, t] of Object.entries(change)) {
        f.set(n, enc.encode(t))
      }
      if (reseal) {
        const m = JSON.parse(dec('manifest.json')) as {
          files: { path: string; bytes: number; sha256: string }[]
        }
        m.files = [...f].filter(x => x[0] !== 'manifest.json')
          .map(([path, v]) => ({
            path, bytes: v.length, sha256: sha(v)
          }))
        f.set('manifest.json', enc.encode(JSON.stringify(m)))
      }
      return writeZip(f)
    }
    const moved = dec('project.json').replace('5700000000',
      '5800000000')
    expect(moved).not.toBe(dec('project.json'))
    expect(() => loadProject(forge({ 'project.json': moved },
      false))).toThrow(/digest/)
    // Resealed, it opens, but the log no longer explains it.
    const o = loadProject(forge({ 'project.json': moved }))
    expect(o.notes[0]).toMatch(/undo history/)
    expect(o.history.undoLabel).toBeNull()
    expect(() => loadProject(forge({ 'x.txt': 'hi' }, false)))
      .toThrow(/does not list/)
    for (const t of ['{', '[]', '{"schema":2}', 'null',
      dec('project.json').replace('"schema":1', '"schema":1,"z":1')
    ]) {
      expect(() => loadProject(forge({ 'project.json': t })))
        .toThrow()
    }
    const proto = dec('project.json').replace('"schema":1',
      '"__proto__":{"polluted":1},"schema":1')
    expect(() => loadProject(forge({ 'project.json': proto })))
      .toThrow()
    expect(({} as Record<string, unknown>)['polluted'])
      .toBeUndefined()
    const path = JSON.parse(dec('history.json')) as {
      commits: { changes: { path: string[] }[] }[]
    }
    const c = path.commits[0]?.changes[0] as { path: string[] }
    c.path = ['__proto__', 'polluted']
    const e = loadProject(forge({
      'history.json': JSON.stringify(path)
    }))
    expect(e.notes).toHaveLength(1)
    expect(({} as Record<string, unknown>)['polluted'])
      .toBeUndefined()
  })

  it('names bundles safely', () => {
    const p = { ...preset('chip1', '../../x'), revision: 3 }
    expect(bundleName(p)).toBe('quill_x_r3.zip')
    expect(bundleName(p, 'ads')).toBe('quill_x_r3_ads.zip')
  })
})

// Even-odd point in polygon with the edge counted as inside.
function inside(r: Int32Array, x: number, y: number): boolean {
  let odd = false
  const n = r.length / 2
  for (let i = 0; i < n; i++) {
    const [ax, ay] = [r[2 * i] as number, r[2 * i + 1] as number]
    const j = (i + 1) % n
    const [bx, by] = [r[2 * j] as number, r[2 * j + 1] as number]
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
    if (c === 0 && x >= Math.min(ax, bx) && x <= Math.max(ax, bx) &&
      y >= Math.min(ay, by) && y <= Math.max(ay, by)) return true
    if ((ay > y) !== (by > y) &&
      x < ax + (bx - ax) * (y - ay) / (by - ay)) odd = !odd
  }
  return odd
}

// Balanced tags and quoted attributes, enough for our own files.
function well(t: string): void {
  const open: string[] = []
  const attr = '((?:\\s+[\\w:-]+(?:="[^"<]*")?)*)'
  const tag = new RegExp('<(/?)([A-Za-z][\\w:-]*)' + attr +
    '\\s*(/?)>', 'g')
  const rest = t.replace(/<\?xml[^?]*\?>/, '')
    .replace(/<style>[^<]*<\/style>/g, '')
    .replace(tag, (_, end: string, name: string, _a: string,
      self: string) => {
      if (end) expect(open.pop()).toBe(name)
      else if (!self) open.push(name)
      return ''
    })
  expect(open).toEqual([])
  expect(rest).not.toMatch(/[<>]/)
  expect(rest).not.toMatch(/&(?!(amp|lt|gt|quot|#39|#\d+);)/)
}

interface Part {
  name: string; data: string; local?: string; flags?: number
  method?: number; crc?: number; size?: number; packed?: number
  at?: number
}

// A ZIP written by hand, so that each field can lie.
function raw(
  parts: readonly Part[], more: { comment?: string } = {}
): Uint8Array {
  const body: Buffer[] = []
  const dir: Buffer[] = []
  let at = 0
  for (const p of parts) {
    const data = Buffer.from(p.data, 'latin1')
    const z = deflateRawSync(data)
    const crc = p.crc ?? crc32(data)
    const method = p.method ?? 8
    const name = Buffer.from(p.local ?? p.name, 'latin1')
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(method, 8)
    head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(z.length, 18)
    head.writeUInt32LE(data.length, 22)
    head.writeUInt16LE(name.length, 26)
    const real = Buffer.from(p.name, 'latin1')
    const d = Buffer.alloc(46)
    d.writeUInt32LE(0x02014b50, 0)
    d.writeUInt16LE(20, 4)
    d.writeUInt16LE(20, 6)
    d.writeUInt16LE(p.flags ?? 0, 8)
    d.writeUInt16LE(method, 10)
    d.writeUInt32LE(crc, 16)
    d.writeUInt32LE(p.packed ?? z.length, 20)
    d.writeUInt32LE(p.size ?? data.length, 24)
    d.writeUInt16LE(real.length, 28)
    d.writeUInt32LE(p.at ?? at, 42)
    body.push(head, name, z)
    dir.push(d, real)
    at += 30 + name.length + z.length
  }
  const c = Buffer.concat(dir)
  const note = Buffer.from(more.comment ?? '', 'latin1')
  const e = Buffer.alloc(22)
  e.writeUInt32LE(0x06054b50, 0)
  e.writeUInt16LE(parts.length, 8)
  e.writeUInt16LE(parts.length, 10)
  e.writeUInt32LE(c.length, 12)
  e.writeUInt32LE(at, 16)
  e.writeUInt16LE(note.length, 20)
  return new Uint8Array(Buffer.concat([...body, c, e, note]))
}

describe('Runner', () => {
  const box = mkdtempSync(join(tmpdir(), 'quill runner '))
  afterAll(() => rmSync(box, { recursive: true, force: true }))
  const local = fileURLToPath(new URL(
    '../../.venv/Scripts/python.exe', LIB))
  const python = process.env['QUILL_PYTHON'] ??
    (existsSync(local) ? local : 'python')
  const run = (args: string[]): {
    code: number | null; out: string; err: string
  } => {
    const r = spawnSync(python, ['-B', ...args],
      { encoding: 'utf8', cwd: box, timeout: 240000 })
    return { code: r.status, out: r.stdout, err: r.stderr }
  }
  const pack = (p: Project): { dir: string; plan: Plan } => {
    const r = release(inputOf(p, false))
    const dir = join(box, p.storyId)
    mkdirSync(dir, { recursive: true })
    for (const [name, b] of r.files) {
      if (name.startsWith('measure/')) {
        writeFileSync(join(dir, name.slice(8)), b)
      }
    }
    return {
      dir, plan: JSON.parse(textOf(r, 'measure/plan.json')) as Plan
    }
  }

  it('ships a plan that belongs to its design', () => {
    const r = release(inputOf(preset('chip1', 'a'), false))
    const plan = JSON.parse(textOf(r, 'measure/plan.json')) as Plan
    expect(plan.projectHash).toBe(sha(file(r, 'project.json')))
    expect(plan.calibrationHash).toBeNull()
    expect(plan.deadlineUTC).toBeNull()
    expect(textOf(r, 'measure/run.py')).toBe(readFileSync(
      new URL('../src/assets/run.py', import.meta.url), 'utf8'))
    const q = JSON.parse(textOf(r, 'measure/profile.json')) as {
      approvalId: null; resources: Record<string,
        { address: null }>
    }
    expect(q.approvalId).toBeNull()
    for (const x of Object.values(q.resources)) {
      expect(x.address).toBeNull()
    }
  })

  it('passes its own tests from the exported folder', () => {
    const { dir } = pack(preset('chip1', 'a'))
    const t = fileURLToPath(new URL('runner_test.py',
      import.meta.url))
    const r = run([t, dir])
    console.log(r.err.trim().split('\n').slice(-3).join(' '))
    expect(r.err).toMatch(/Ran 27 tests/)
    expect(r.err).toMatch(/OK\s*$/)
    expect(r.code).toBe(0)
  }, 300000)

  it('rehearses every story and reads its sweeps back', () => {
    const stories = STORIES.map(s => preset(s.id, 'a'))
    stories.push({ ...tryScenario(preset('grenoble', 'a')),
      storyId: 'grenoble' })
    for (const p of stories) {
      const { dir, plan } = pack(p)
      const out = join(dir, 'out' + (p.device.I1_A ?? 0))
      const r = run([join(dir, 'run.py'), join(dir, 'plan.json'),
        '--out', out])
      expect(r.err).toBe('')
      expect(r.code).toBe(0)
      const at = join(out, plan.runId)
      const names = readdirSync(at)
      expect(names.some(n => n.endsWith('.part'))).toBe(false)
      for (const c of ['witness', 'device'] as const) {
        const m = plan.model[c]
        const t = parseTouchstone(readFileSync(
          join(at, 'r0-start-' + c + '.a0.s1p'), 'utf8'))
        expect(t.synthetic).toBe(true)
        expect(t.channel).toBe(c)
        expect(t.f).toHaveLength(801)
        if (!m) continue
        const z = runJob(k, 'fit', {
          rows: selectBand(splitSweeps(t)[0] as ReturnType<
            typeof splitSweeps>[0], null), prior: null,
          robust: false
        })
        const kl = m.ke + m.ki
        const f0 = 2 * Math.PI * (z.f0 - m.f0_Hz) / kl
        const ql = rel(z.Ql, 2 * Math.PI * m.f0_Hz / kl)
        console.log(p.storyId, c, 'center', f0.toExponential(1),
          'linewidths, Ql', ql.toExponential(1))
        expect(Math.abs(f0)).toBeLessThan(0.01)
        expect(ql).toBeLessThan(0.01)
      }
      if (plan.pump.mode === 'off') {
        expect(names.some(n => n.includes('-on'))).toBe(false)
        continue
      }
      // Gain rises with the pump on resonance, as in the model.
      const peak = plan.pump.level_dBm.map((_, i) => Math.max(
        ...table(readFileSync(join(at, 'r0-f1-p' + i +
          '-on.gain.csv'), 'utf8'))
          .map(x => Number(x['power_gain']))))
      for (let i = 1; i < peak.length; i++) {
        expect(peak[i]).toBeGreaterThan(peak[i - 1] as number)
      }
    }
  }, 300000)
})
