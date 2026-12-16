// One export sheet.  Each file says whether it is ready and why
// not.
import {
  bundleName, isSimulation, motherHold, MOTHER, patchHold, PATCH,
  release, zipRelease
} from '../io/bundle'
import type { Release, ReleaseInput } from '../io/bundle'
import { blockers } from '../layout/rules'
import type { Gate } from '../layout/rules'
import { badge, download } from './controls'
import { button, h } from './dom'
import type { Child } from './dom'
import type { Live, Store } from './store'

export function saveProjectFile(s: Store): void {
  try {
    const p = s.history.project
    const b = s.saveBytes()
    const name = p.name.replace(/[^\w#-]+/g, '_').slice(0, 40) ||
      'chip'
    download(name + '_r' + p.revision + '.quill', b,
      'application/zip')
    s.say('Project saved')
  } catch (e) {
    s.fail(e)
  }
}

export function releaseInput(s: Store, l: Live): ReleaseInput {
  return {
    project: l.p, study: l.wired ?? l.s, issues: l.issues,
    masks: s.wantMasks(), patch: l.patch, build: s.build,
    now: new Date().toISOString()
  }
}

let memo: { key: unknown[]; i: ReleaseInput; r: Release } | null =
  null

export function currentRelease(s: Store, l: Live): {
  i: ReleaseInput; r: Release
} {
  const masks = s.wantMasks()
  const key = [l.p, masks, l.patch, l.wired, l.facts]
  if (!memo || !key.every((x, n) => x === memo?.key[n])) {
    const i = releaseInput(s, l)
    memo = { key, i, r: release(i) }
  }
  return memo
}

interface Entry {
  id: string
  title: string
  what: string
  hold: string | null
  gate: Gate | null
  take: () => [string, string | Uint8Array<ArrayBuffer>, string]
}

function entries(i: ReleaseInput, r: Release): Entry[] {
  const p = i.project
  const file = (path: string, type: string): Entry['take'] =>
    () => {
      const b = r.files.get(path)
      if (!b) throw Error(path + ' is not in this release')
      return [path.split('/').pop() ?? path, new Uint8Array(b),
        type]
    }
  const folder = (dir: string, what: string): Entry['take'] =>
    () => [bundleName(p, what), zipRelease(i, r, dir),
      'application/zip']
  const wait = i.masks ? null : 'The mask is still being written.'
  return [
    {
      id: 'mother', title: 'mother_chip.gds', what: 'First mask, ' +
        'whole 5 mm die', hold: motherHold(i), gate: 'M',
      take: file(MOTHER, 'application/octet-stream')
    },
    {
      id: 'patch', title: 'flake_bridge_patch.gds', what: 'Jumpers ' +
        'and openings on the same origin', hold: patchHold(i),
      gate: 'P', take: file(PATCH, 'application/octet-stream')
    },
    {
      id: 'ads', title: 'ADS 2027 bundle', what: 'EM layout, layer ' +
        'map, ports and the device netlist', hold: wait, gate: null,
      take: folder('ads/', 'ads')
    },
    {
      id: 'make', title: 'Cleanroom Traveler', what: 'Printable ' +
        'steps with timers and records', hold: null, gate: null,
      take: file('make/traveler.html', 'text/html')
    },
    {
      id: 'cryo', title: 'Cryo Wiring', what: 'Fridge lines, heat ' +
        'and photon numbers', hold: null, gate: null,
      take: file('cryo/wiring.svg', 'image/svg+xml')
    },
    {
      id: 'measure', title: 'Measurement package', what: 'run.py, ' +
        'a plan and a profile that refuses live use', hold: null,
      gate: null, take: folder('measure/', 'measure')
    }
  ]
}

const NEXT: Record<string, string[]> = {
  build: ['mother', 'ads'], stamp: ['patch', 'make'],
  measure: ['measure', 'cryo']
}

export function exportSheet(s: Store, l: Live): Child {
  const { i, r } = currentRelease(s, l)
  const save = (e: Entry): void => {
    try {
      const [name, data, type] = e.take()
      download(name, data, type)
      s.say(name + ' saved')
    } catch (x) {
      s.fail(x)
    }
  }
  const first = NEXT[l.p.activeStage] ?? []
  const list = entries(i, r).sort((a, b) =>
    Number(first.includes(b.id)) - Number(first.includes(a.id)))
  const sim = isSimulation(l.p)
  return h('div', { class: 'export' },
    h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, 'Project file'),
        h('p', { class: 'small soft' }, 'Design, photo, sweeps and ' +
          'undo history')),
      button('Save project', () => saveProjectFile(s),
        { class: 'main', 'data-first': true })),
    list.map(e => {
      const b = e.gate && e.hold
        ? blockers(l.issues, e.gate).find(x => x.fix &&
          x.state === 'fail') : undefined
      return h('div', { class: 'item', key: e.id },
        h('div', { class: 'grow' },
          h('div', { class: 'row' }, h('b', null, e.title),
            e.hold ? badge('Not ready') : sim && e.id !== 'mother'
              ? badge('SIMULATION', 'synthetic') : badge('Ready')),
          h('p', { class: 'small soft' }, e.what),
          e.hold ? h('p', { class: 'small red' }, e.hold) : null),
        b?.fix ? button(b.fix, () => s.applyFix(b),
          { class: 'fix' }) : null,
        button('Download', () => save(e), {
          disabled: e.hold !== null,
          'aria-label': 'Download ' + e.title
        }))
    }),
    h('div', { class: 'item' },
      h('div', { class: 'grow' },
        h('div', { class: 'row' }, h('b', null, 'Review bundle'),
          badge(r.purpose, sim ? 'synthetic' : '')),
        h('p', { class: 'small soft' }, r.items.length + ' files, ' +
          'revision ' + l.p.revision + (r.omitted.length ? ', ' +
          r.omitted.length + ' left out with reasons' : ''))),
      button('Download', () => {
        try {
          download(bundleName(l.p), zipRelease(i, r),
            'application/zip')
        } catch (x) {
          s.fail(x)
        }
      }, {
        disabled: i.masks === null,
        'aria-label': 'Download the review bundle'
      })),
    h('p', { class: 'small soft' }, 'No file here approves a ' +
      'cleanroom step or a live instrument.'))
}
