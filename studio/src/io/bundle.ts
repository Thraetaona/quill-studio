// Every export of one revision, with a reason for each file that
// is missing.  A preview is never written under a release name.
import type { JobMap } from '../kernel/jobs'
import { writeTouchstone } from '../data/touchstone'
import { blockers } from '../layout/rules'
import type { Gate, Issue } from '../layout/rules'
import type { PatchResult } from '../layout/patch'
import { story } from '../model/presets'
import type { Study } from '../model/derive'
import { DECKS } from '../model/deck'
import { SOURCES } from '../model/provenance'
import type { Project } from '../model/schema'
import {
  adsReadme, deviceInclude, layerMap, maskLayerMap, maskLayers,
  parameters, portTable
} from './ads'
import { bondTable, chainTable, wiringSheet } from './cryo'
import { canonical, hashJson, sha256Sync } from './digest'
import {
  measurePlan, MEASURE_README, planText, profileTemplate,
  REQUIREMENTS, RUN_PY
} from './runner'
import { recipeChain, travelerHtml, travelerRecord } from
  './traveler'
import { writeZip } from './zip'
import type { Files } from './zip'

export interface Build { id: string; digest: string }

export interface ReleaseInput {
  project: Project
  study: Study
  issues: readonly Issue[]
  // Null until the geometry jobs of this revision are done.
  masks: JobMap['masks']['out'] | null
  patch: PatchResult | null
  build: Build
  now: string
}

export type Status = 'released' | 'design study' | 'simulation'

export interface Item {
  path: string
  status: Status
  bytes: number
  sha256: string
  dependencies: string[]
}

export interface Release {
  files: Files
  items: Item[]
  omitted: { path: string; reason: string }[]
  purpose: 'SIMULATION' | 'DESIGN STUDY'
}

export const MOTHER = 'masks/mother_chip.gds'
export const PATCH = 'masks/flake_bridge_patch.gds'

const utf8 = new TextEncoder()
const pretty = (x: unknown): string =>
  JSON.stringify(JSON.parse(canonical(x)), null, 2) + '\n'

// A drawn practice photo or practice sweep anywhere upstream.
export function isSimulation(p: Project): boolean {
  return p.purpose === 'practice' || p.stamp.source === 'practice'
}

function why(issues: readonly Issue[], gate: Gate): string | null {
  const b = blockers(issues, gate)
  const first = b[0]
  if (!first) return null
  return first.message + (first.detail ? '  ' + first.detail + '.'
    : '') + (b.length > 1 ? '  ' + (b.length - 1) + ' more.' : '')
}

// Why one mask cannot leave yet, or null.
export function motherHold(i: ReleaseInput): string | null {
  if (i.project.mother.status !== 'frozen') {
    return 'Freeze the mother chip first.'
  }
  if (!i.masks) return 'The mask is still being written.'
  if (!i.masks.mother.report.ok) {
    return 'The written file differs from the design.'
  }
  return why(i.issues, 'M')
}

export function patchHold(i: ReleaseInput): string | null {
  const p = i.project
  if (p.mother.status !== 'frozen') {
    return 'Freeze the mother chip first.'
  }
  if (p.stamp.source === 'none') return 'Add a photo of the stamp.'
  if (p.patch.motherHash !== p.mother.geometryHash) {
    return 'This photo belongs to another mother chip.'
  }
  if (!i.patch) return 'The route is still being solved.'
  const w = why(i.issues, 'P')
  if (w) return w
  if (!i.patch.ok) return 'The wires are not complete.'
  if (!i.masks?.patch) return 'The mask is still being written.'
  return i.masks.patch.report.ok ? null
    : 'The written file differs from the design.'
}

export function evidence(i: ReleaseInput): unknown {
  const p = i.project
  const pages = new Map<string, Set<number>>()
  const cite = (key: string, page: number): void => {
    const s = pages.get(key) ?? new Set<number>()
    s.add(page)
    pages.set(key, s)
  }
  for (const r of i.issues) for (const s of r.sources) cite(...s)
  for (const x of story(p.storyId).published) cite(x[2], x[3])
  for (const r of recipeChain(p)) {
    for (const x of r.refs) cite(x[1], x[2])
  }
  return {
    story: story(p.storyId).title,
    caution: story(p.storyId).caution,
    assumptions: p.assumptions,
    sources: [...pages].sort((a, b) => a[0] < b[0] ? -1 : 1)
      .map(([key, s]) => ({
        key, file: SOURCES[key]?.file ?? null,
        pages: [...s].sort((a, b) => a - b),
        sha256: SOURCES[key]?.sha256 ?? null
      })),
    checks: i.issues.map(r => ({
      id: r.id, state: r.state, severity: r.severity,
      gates: r.gates, message: r.message, detail: r.detail,
      measured: r.measured, limit: r.limit, unit: r.unit,
      acknowledged: r.acknowledged
    })),
    model: {
      device: i.study.device.mode ?? null,
      deviceReason: i.study.device.reason,
      witness: i.study.witness.mode ?? null,
      pump: i.study.pump.state, pumpReason: i.study.pump.reason
    }
  }
}

export function release(i: ReleaseInput): Release {
  const p = i.project
  const s = i.study
  const sim = isSimulation(p)
  const files: Files = new Map()
  const items: Item[] = []
  const omitted: Release['omitted'] = []
  const put = (
    path: string, data: string | Uint8Array, needs: string[] = [],
    status: Status = sim ? 'simulation' : 'design study'
  ): void => {
    const b = typeof data === 'string' ? utf8.encode(data) : data
    if (b.length === 0) throw Error(path + ' is empty')
    files.set(path, b)
    items.push({
      path, status, bytes: b.length, sha256: sha256Sync(b),
      dependencies: needs
    })
  }
  const skip = (path: string, reason: string): void => {
    omitted.push({ path, reason })
  }
  const body = canonical(p)
  put('project.json', body)
  const mh = motherHold(i)
  const ph = patchHold(i)
  const m = i.masks
  // The first mask never depends on the photo.
  if (m && mh === null) {
    put(MOTHER, m.mother.data, ['project.json'], 'released')
  } else skip(MOTHER, mh ?? 'The mask is missing.')
  if (m?.patch && ph === null) {
    put(PATCH, m.patch.data, [MOTHER, 'project.json'],
      sim ? 'simulation' : 'released')
  } else skip(PATCH, ph ?? 'The mask is missing.')
  if (m) {
    const pd = ph === null ? m.patch?.data ?? null : null
    put('masks/layers.csv', maskLayers(p, m.mother.data, pd))
    put('masks/readback.json', pretty({
      mother: m.mother.report, patch: m.patch?.report ?? null,
      em: m.em.report
    }))
    put('ads/quantumpro.gds', m.em.data, ['project.json'])
    put('ads/layer.map', layerMap(m.em.data),
      ['ads/quantumpro.gds'])
    put('ads/mask-layers.map', maskLayerMap(m.mother.data, pd))
  } else {
    for (const f of ['masks/layers.csv', 'masks/readback.json',
      'ads/quantumpro.gds', 'ads/layer.map',
      'ads/mask-layers.map']) {
      skip(f, 'The mask is still being written.')
    }
  }
  put('ads/parameters.csv', parameters(p, s))
  put('ads/ports.csv', portTable(p, s, i.patch))
  put('ads/device.inc', deviceInclude(p, s),
    ['ads/parameters.csv'])
  put('ads/README.txt', adsReadme(sim))
  put('make/traveler.html', travelerHtml(p, sim))
  put('make/traveler.json', pretty(travelerRecord(p)))
  put('make/wirebonds.csv', bondTable(p))
  put('cryo/wiring.svg', wiringSheet(p, s))
  put('cryo/chain.csv', chainTable(p, s))
  put('measure/run.py', RUN_PY)
  put('measure/plan.json', planText(measurePlan(p, s)),
    ['project.json'])
  put('measure/profile.json', profileTemplate())
  put('measure/requirements.txt', REQUIREMENTS)
  put('measure/README.txt', MEASURE_README)
  for (const r of p.runs) {
    const dir = 'results/' + r.id.replace(/[^\w-]/g, '_') + '/'
    const notes = [
      (r.origin === 'synthetic' ? 'QUILLSIM=1 ' : '') +
      'CHANNEL=' + r.channel + ' RUN=' + r.id, r.name
    ]
    const st: Status = r.origin === 'synthetic' ? 'simulation'
      : 'design study'
    put(dir + r.channel + '.s1p', writeTouchstone({
      f: r.f_Hz, re: r.re, im: r.im, R0: r.R0_ohm
    }, notes), [], st)
    const fits = p.fits.filter(f => f.runId === r.id)
    if (fits.length) {
      put(dir + 'fit.json', pretty(fits), [dir + r.channel +
        '.s1p'], st)
    }
  }
  put('evidence.json', pretty(evidence(i)))
  return {
    files, items, omitted,
    purpose: sim ? 'SIMULATION' : 'DESIGN STUDY'
  }
}

export function manifest(i: ReleaseInput, r: Release): string {
  const p = i.project
  return pretty({
    version: 1, design: p.id, name: p.name,
    parent: p.parent, eventRevision: p.revision,
    build: i.build.id, buildDigest: i.build.digest,
    deckHash: hashJson(DECKS), motherHash: p.mother.geometryHash,
    generatedUTC: i.now, purpose: r.purpose,
    liveApproval: null,
    coordinateFrame: 'die nm, origin at the lower left corner, ' +
      'x right, y up, shared by both masks',
    assumptions: p.assumptions,
    items: [...r.items].sort((a, b) => a.path < b.path ? -1 : 1),
    omitted: r.omitted
  })
}

// A whole bundle, or one folder of it with the same manifest.
export function zipRelease(
  i: ReleaseInput, r: Release, folder = ''
): Uint8Array<ArrayBuffer> {
  const files: Files = new Map()
  for (const [k, v] of r.files) {
    if (k.startsWith(folder)) files.set(k, v)
  }
  const part: Release = folder === '' ? r : {
    ...r, items: r.items.filter(x => x.path.startsWith(folder)),
    omitted: r.omitted.filter(x => x.path.startsWith(folder))
  }
  files.set('manifest.json', utf8.encode(manifest(i, part)))
  return writeZip(files)
}

export function bundleName(p: Project, what = ''): string {
  const id = p.id.replace(/[^\w]/g, '').slice(0, 8) || 'chip'
  return 'quill_' + id + '_r' + p.revision +
    (what ? '_' + what : '') + '.zip'
}
