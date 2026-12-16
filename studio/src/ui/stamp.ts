// Photo, crosses, tabs and wires.
import { sha256 } from '../io/digest'
import {
  camera, disk, scene, SCENES, snapBlob, snapCross, truth
} from '../draw/microscope'
import type { SceneId } from '../draw/microscope'
import { CHECKS, KEY } from '../layout/cells'
import { mapPoint, WHY_TEXT } from '../layout/register'
import { inside } from '../layout/polygon'
import * as Cmd from '../model/commands'
import { PORT_NAME } from '../model/schema'
import type { Port, Project, Pt, Stamp, Trace } from
  '../model/schema'
import { eng, trim } from '../model/units'
import type { CardView } from './build'
import { button, h } from './dom'
import type { Child } from './dom'
import { choose, entry, kv } from './controls'
import type { Live, PhotoView, Store } from './store'

export const MARK_NAMES = [
  'top left cross', 'top right cross', 'bottom right cross',
  'bottom left cross', 'square key', 'top check square',
  'bottom check square'
]
export const MARK_SHORT = ['TL', 'TR', 'BR', 'BL', 'Key', 'A', 'B']

const round = (p: Pt): Pt =>
  [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]

// ----- photo -----

function putPhoto(
  s: Store, v: PhotoView, source: Partial<Stamp>, label: string
): void {
  s.photo = v
  s.ui = { ...s.ui, busy: '' }
  const p = s.history.project
  s.commit('photo', label, Cmd.setPatch(Cmd.setStamp(p, {
    ...source, imageHash: v.hash, width: v.width, height: v.height,
    quarterTurns: 0, mirrored: false, marks_px: [], key_px: null,
    checks_px: []
  }), {
    motherHash: p.mother.geometryHash, imageHash: v.hash,
    traces: [], targets: {}, accepted: false,
    waypoints: { T: [], B: [], G: [] }
  }))
  s.set({ card: 'marks', tool: 'marks', mark: 0, trace: null })
}

export async function pickScene(s: Store, id: SceneId):
  Promise<void> {
  s.set({ busy: 'Opening the practice microscope', error: '' })
  try {
    putPhoto(s, await s.sceneView(id),
      { source: 'practice', scene: id }, 'Practice photo')
  } catch (e) {
    s.fail(e)
  }
}

export async function pickFile(s: Store, f: File): Promise<void> {
  if (f.size > 67108864) {
    s.fail(Error('The photo is larger than 64 MiB'))
    return
  }
  s.set({ busy: 'Reading the photo', error: '' })
  try {
    const bytes = new Uint8Array(await f.arrayBuffer())
    const hash = await sha256(bytes)
    const a = { name: f.name, type: f.type, bytes }
    const v = await s.decode(a, 0, false, hash)
    s.assets.set(hash, a)
    putPhoto(s, v, { source: 'photo', scene: null },
      'Photo ' + f.name)
  } catch (e) {
    s.fail(e)
  }
}

async function turn(
  s: Store, by: number, flip: boolean
): Promise<void> {
  const p = s.history.project
  const hash = p.stamp.imageHash
  const a = hash ? s.assets.get(hash) : undefined
  if (!a || !hash) return
  const turns = (p.stamp.quarterTurns + by) % 4 as 0 | 1 | 2 | 3
  const mirrored = p.stamp.mirrored !== flip
  try {
    const v = await s.decode(a, turns, mirrored, hash)
    s.photo = v
    s.commit('photo', flip ? 'Mirror the photo' : 'Turn the photo',
      Cmd.setStamp(p, {
        quarterTurns: turns, mirrored, width: v.width,
        height: v.height, marks_px: [], key_px: null, checks_px: []
      }))
    s.set({ mark: 0, tool: 'marks' })
  } catch (e) {
    s.fail(e)
  }
}

function thumb(id: SceneId): string {
  const c = scene(id)
  const poly = (p: readonly Pt[], fill: string): string =>
    '<polygon points="' + p.map(q => trim(q[0], 4) + ',' +
      trim(-q[1], 4)).join(' ') + '" fill="' + fill + '"/>'
  return '<svg viewBox="-70 -70 140 140" aria-hidden="true">' +
    '<rect x="-70" y="-70" width="140" height="140" ' +
    'fill="#5C6874"/>' + poly(c.hbn, '#968ABC') +
    poly(c.bottom, '#BE7A4A') + poly(c.top, '#3C96AA') +
    c.bubbles.map(b => '<circle cx="' + b.x + '" cy="' + -b.y +
      '" r="' + b.r + '" fill="#E2E2EC"/>').join('') +
    (c.corridor ? poly(c.corridor, '#D6BA6E') : '') + '</svg>'
}

function photoCard(s: Store, l: Live): Child {
  const st = l.p.stamp
  return [
    h('div', { class: 'thumbs' }, SCENES.map(id => h('button', {
      type: 'button', 'aria-pressed': String(st.scene === id),
      on: { click: () => void pickScene(s, id) }
    }, h('span', { html: thumb(id) }),
    h('span', null, scene(id).title)))),
    h('div', { class: 'drop' }, 'Drop a microscope photo here',
      button('Choose a file', () =>
        document.getElementById('photo-file')?.click(),
      { class: 'plain' })),
    st.source === 'photo' ? h('div', { class: 'row' },
      button('Turn', () => void turn(s, 1, false),
        { class: 'tiny' }),
      button('Mirror', () => void turn(s, 0, true),
        { class: 'tiny' }),
      h('small', { class: 'soft' }, st.width + ' x ' + st.height))
      : null,
    st.source === 'practice' ? h('p', { class: 'small amber' },
      'A drawn practice photo.  Its bridge mask is marked ' +
      'SIMULATION.') : null
  ]
}

// ----- crosses -----

// Where each target should be, once the four crosses give a map.
export function expected(l: Live, i: number): Pt | null {
  if (i < 4) {
    return l.p.stamp.source === 'practice'
      ? truth().marks[i] as Pt : null
  }
  const V = l.patch?.reg.Hinv
  if (!V) return null
  const c = i === 4 ? KEY : CHECKS[i - 5]
  return c ? mapPoint(V, [c[0], c[1]]) : null
}

export function nextMark(p: Project): number {
  const n = p.stamp.marks_px.length
  if (n < 4) return n
  if (!p.stamp.key_px) return 4
  return 5 + p.stamp.checks_px.length
}

// Put one click into the stamp.  The nearest good target may move
// it unless the person holds Alt.
export function putMark(
  s: Store, i: number, at: Pt, reach: number, snap: boolean
): void {
  let q = at
  let how = ''
  const g = snap ? s.gray() : null
  if (g) {
    const c = i < 4 ? snapCross(g, at, reach)
      : snapBlob(g, at, Math.max(reach, 30))
    if (c) {
      q = c.at
      how = ', centered'
    } else how = ', as clicked'
  }
  q = round(q)
  const p = s.history.project
  const st = p.stamp
  const name = 'Mark the ' + MARK_NAMES[i] + how
  if (i < 4) {
    const m = [...st.marks_px]
    m[Math.min(i, m.length)] = q
    s.commit('mark', name, Cmd.setStamp(p, { marks_px: m }))
  } else if (i === 4) {
    s.commit('mark', name, Cmd.setStamp(p, { key_px: q }))
  } else {
    const c = [...st.checks_px]
    c[Math.min(i - 5, c.length)] = q
    s.commit('mark', name, Cmd.setStamp(p, { checks_px: c }))
  }
  const n = nextMark(s.history.project)
  if (n > 6) afterMarks(s)
  else s.set({ mark: n })
}

function afterMarks(s: Store): void {
  if (s.history.project.patch.traces.length === 0) outlines(s)
  const p = s.history.project
  const ready = ['top', 'bottom'].every(r =>
    p.patch.traces.some(t => t.role === r))
  s.set(ready ? { mark: 7, tool: 'contact', card: 'tabs', port: 'T' }
    : {
      mark: 7, tool: 'trace', card: 'tabs',
      trace: { role: 'top', points: [] }
    })
}

// One tap for the three squares of a drawn practice photo.
export function confirmSquares(s: Store, l: Live): void {
  const g = s.gray()
  if (!g) return
  const at: Pt[] = []
  for (const i of [4, 5, 6]) {
    const e = expected(l, i)
    const c = e ? snapBlob(g, e, 34) : null
    if (!c) {
      s.note('The ' + MARK_NAMES[i] + ' is not clear.  Click it.')
      s.set({ mark: i, tool: 'marks' })
      return
    }
    at.push(round(c.at))
  }
  const [key, a, b] = at as [Pt, Pt, Pt]
  s.commit('mark', 'Confirm the key and both checks',
    Cmd.setStamp(s.history.project,
      { key_px: key, checks_px: [a, b] }))
  afterMarks(s)
}

function marksCard(s: Store, l: Live): Child {
  const p = l.p
  const r = l.patch?.reg
  const n = nextMark(p)
  const practice = p.stamp.source === 'practice'
  return [
    h('p', { class: 'small' }, n > 6 ? 'All seven targets are set.'
      : 'Click the ' + MARK_NAMES[n] + '.  Hold to magnify.'),
    h('div', { class: 'row' }, MARK_SHORT.map((t, i) => button(t,
      () => s.set({ tool: 'marks', mark: i }), {
        class: 'tiny', 'aria-label': MARK_NAMES[i],
        'aria-pressed': String(s.ui.mark === i &&
          s.ui.tool === 'marks'), disabled: i > n
      }))),
    n >= 4 && n <= 6 && practice && r?.H
      ? button('Confirm the squares', () => confirmSquares(s, l),
        { class: 'main' }) : null,
    r?.H ? h('div', { class: 'rows' },
      r.checks_nm.length ? kv('Check error',
        eng(Math.max(...r.checks_nm) * 1e-9, 'm', 3)) : null,
      kv('Overlay budget', Number.isFinite(r.U_nm)
        ? eng(r.U_nm * 1e-9, 'm', 3) : 'unknown'))
      : null,
    r?.reasons.filter(x => !x.endsWith('missing') && x !== 'marks')
      .map(x => h('p', { class: 'small red' }, WHY_TEXT[x] + '.')),
    p.stamp.marks_px.length ? button('Start again', () => {
      s.commit('mark', 'Clear the marks', Cmd.setStamp(
        s.history.project,
        { marks_px: [], key_px: null, checks_px: [] }))
      s.set({ mark: 0, tool: 'marks' })
    }, { class: 'plain' }) : null
  ]
}

// ----- tabs -----

export const ROLE: Record<Trace['role'], string> = {
  top: 'Top plate', bottom: 'Bottom plate', hbn: 'hBN',
  bubble: 'Bubble', 'gate-tip': 'Gate area'
}

// Outlines that come with a drawn practice photo.
export function outlines(s: Store): void {
  const p = s.history.project
  if (p.stamp.source !== 'practice' || !p.stamp.scene) return
  const c = scene(p.stamp.scene)
  const px = (q: readonly Pt[]): Pt[] =>
    q.map(a => round(camera(a[0], a[1])))
  const traces: Trace[] = [
    { id: 'top', role: 'top', points_px: px(c.top) },
    { id: 'bottom', role: 'bottom', points_px: px(c.bottom) },
    { id: 'hbn', role: 'hbn', points_px: px(c.hbn) },
    ...c.bubbles.map((b, i): Trace => ({
      id: 'bubble' + (i + 1), role: 'bubble',
      points_px: px(disk(b))
    }))
  ]
  if (c.corridor && p.mother.spec?.gate) {
    traces.push({
      id: 'gate-tip', role: 'gate-tip', points_px: px(c.corridor)
    })
  }
  s.commit('trace', 'Use the practice outlines',
    Cmd.setPatch(p, { traces }))
}

export function closeTrace(s: Store): void {
  const t = s.ui.trace
  if (!t) return
  if (t.points.length < 3) {
    s.note('An outline needs at least three corners')
    return
  }
  const n = s.history.project.patch.traces
    .filter(x => x.role === 'bubble').length
  const id = t.role === 'bubble' ? 'bubble' + (n + 1) : t.role
  s.commit('trace', 'Outline ' + ROLE[t.role].toLowerCase(),
    Cmd.putTrace(s.history.project,
      { id, role: t.role, points_px: t.points.map(round) }))
  const have = new Set(s.history.project.patch.traces
    .map(x => x.role))
  const next = (['top', 'bottom'] as const).find(r => !have.has(r))
  s.set(next ? { trace: { role: next, points: [] } }
    : { trace: null, tool: 'contact' })
}

// Which port a click inside the outlines means.
export function portAt(s: Store, l: Live, at: Pt): Port | null {
  const ring = (r: Trace['role']): Pt[] | undefined =>
    l.p.patch.traces.find(t => t.role === r)?.points_px
  const top = ring('top')
  const bottom = ring('bottom')
  const a = top ? inside(top, at[0], at[1]) : false
  const b = bottom ? inside(bottom, at[0], at[1]) : false
  if (a && !b) return 'T'
  if (b && !a) return 'B'
  const tip = ring('gate-tip')
  if (tip && inside(tip, at[0], at[1])) return 'G'
  return a && b ? null : s.ui.port
}

export function practiceTarget(p: Project, port: Port): Pt | null {
  if (p.stamp.source !== 'practice' || !p.stamp.scene) return null
  const t = scene(p.stamp.scene).targets[port]
  return t ? camera(t[0], t[1]) : null
}

export function wantedPorts(p: Project): Port[] {
  return p.mother.spec?.gate ? ['T', 'B', 'G'] : ['T', 'B']
}

export function putContact(
  s: Store, l: Live, at: Pt, reach: number
): void {
  let port = portAt(s, l, at)
  let q = at
  for (const x of wantedPorts(l.p)) {
    const t = practiceTarget(l.p, x)
    if (t && Math.hypot(t[0] - at[0], t[1] - at[1]) < 2 * reach) {
      port = x
      q = t
    }
  }
  if (!port) {
    s.note('The plates overlap here.  Click a part that shows ' +
      'only one of them.')
    return
  }
  s.commit('contact', 'Contact on the ' + PORT_NAME[port] +
    (port === 'G' ? '' : ' plate'),
  Cmd.setTarget2(s.history.project, port, round(q)))
  const p = s.history.project
  const left = wantedPorts(p).find(x => !p.patch.targets[x])
  s.set(left ? { port: left } : { tool: 'route', card: 'wires' })
}

function tabsCard(s: Store, l: Live): Child {
  const p = l.p
  const t = s.ui.trace
  const have = new Set(p.patch.traces.map(x => x.role))
  const ready = have.has('top') && have.has('bottom')
  const practice = p.stamp.source === 'practice'
  return [
    !ready && practice ? button('Use the practice outlines', () => {
      outlines(s)
      s.set({ tool: 'contact', trace: null })
    }, { class: 'main' }) : null,
    h('div', { class: 'thumbs' }, (['top', 'bottom', 'hbn',
      'bubble'] as const).map(r => button([
      h('span', { class: 'grow' }, ROLE[r]),
      h('span', { class: 'small soft' }, t?.role === r
        ? t.points.length + ' corners' : have.has(r) ? 'traced'
          : r === 'top' || r === 'bottom' ? 'needed' : 'optional')
    ], () => s.set({
      tool: 'trace', trace: { role: r, points: [] }
    }), { 'aria-pressed': String(t?.role === r) }))),
    t ? h('div', { class: 'row' },
      button('Close outline', () => closeTrace(s),
        { class: 'tiny' }),
      button('Remove corner', () => s.set({
        trace: { ...t, points: t.points.slice(0, -1) }
      }), { class: 'tiny' }),
      button('Cancel', () => s.set({ trace: null, tool: 'pan' }),
        { class: 'tiny' })) : null,
    ready && !t ? [
      h('p', { class: 'small' }, 'Click the exposed part of each ' +
        'plate.  The opening must miss the other plate.'),
      h('div', {
        class: 'seg', role: 'group', 'aria-label': 'Contact'
      }, wantedPorts(p).map(x => h('button', {
        type: 'button', 'aria-pressed': String(s.ui.port === x &&
          s.ui.tool === 'contact'),
        on: { click: () => s.set({ port: x, tool: 'contact' }) }
      }, PORT_NAME[x] + (p.patch.targets[x] ? ' \u2713' : ''))))
    ] : null
  ]
}

// ----- wires -----

function wiresCard(s: Store, l: Live): Child {
  const r = l.patch ?? l.lastPatch
  const p = l.p
  if (!r || (!r.wires.length && !r.blocked)) {
    return h('p', { class: 'small soft' }, l.patchBusy
      ? 'Routing' : 'Place both contacts first.')
  }
  const at = Object.values(p.patch.waypoints)
    .reduce((n, w) => n + w.length, 0)
  return [
    h('div', { class: 'rows' }, r.wires.map(w => kv(
      'To the ' + PORT_NAME[w.port],
      eng(w.length_nm * 1e-9, 'm', 4), (w.lead
        ? eng(w.lead.Llead, 'H', 4) + ', ' : '') + (w.slack_nm >= 0
        ? eng(w.slack_nm * 1e-9, 'm', 3) + ' to spare at ' +
          w.nearest : 'too close to ' + w.nearest)))),
    r.blocked ? h('p', { class: 'small red' }, 'The ' +
      PORT_NAME[r.blocked.port] + ' wire meets ' +
      r.blocked.object + '.') : null,
    h('p', { class: 'small soft' }, at ? 'Double-click a handle ' +
      'to remove it.' : 'Drag a wire to bend it.'),
    entry(s, {
      id: 'wire-w', label: 'Wire width', unit: '\u00b5m',
      value: p.patch.width_nm / 1000, min: 0.1, max: 12,
      set: (q, v) => Cmd.setPatch(q,
        { width_nm: Math.round(v * 100) * 10 })
    }),
    choose<'E' | 'L' | 'P'>('wire-deck', 'Patch tool',
      p.stack.patchDeckId, [['E', 'E-beam, fine'],
        ['L', 'Direct writer']], v => {
        const q = s.history.project
        s.commit('edit', 'Patch tool ' + v,
          { ...q, stack: { ...q.stack, patchDeckId: v } })
      }),
    at ? button('Clear the bends', () => {
      s.commit('route', 'Clear the bends', Cmd.setPatch(
        s.history.project, { waypoints: { T: [], B: [], G: [] } }))
    }, { class: 'plain' }) : null
  ]
}

export function stampCards(s: Store, l: Live): CardView[] {
  const { p } = l
  const n = nextMark(p)
  const has = p.stamp.source !== 'none'
  const need = (text: string): Child =>
    h('p', { class: 'small soft' }, text)
  const c = wantedPorts(p).filter(x => p.patch.targets[x]).length
  return [
    {
      id: 'photo', title: 'Photo', value: p.stamp.scene
        ? scene(p.stamp.scene).title : has ? 'Your photo' : 'none',
      body: () => photoCard(s, l)
    },
    {
      id: 'marks', title: 'Crosses', value: has
        ? Math.min(n, 7) + ' of 7' : '',
      body: () => has ? marksCard(s, l) : need('Pick a photo first.')
    },
    {
      id: 'tabs', title: 'Tabs', value: c
        ? c + ' of ' + wantedPorts(p).length : '',
      body: () => p.stamp.marks_px.length === 4 ? tabsCard(s, l)
        : need('Register the photo first.')
    },
    {
      id: 'wires', title: 'Wires', value: l.patch?.lead_H
        ? eng(l.patch.lead_H, 'H', 4) : '',
      body: () => wiresCard(s, l)
    }
  ]
}

// The finished wires replace the trial lead.
export function acceptWires(s: Store): void {
  const l = s.now()
  if (!l.patch?.ok) return
  s.commit('patch', 'Use these wires', {
    ...Cmd.setPatch(s.history.project, { accepted: true }),
    activeStage: 'measure'
  })
  s.set({ card: 'sweeps', tool: 'pan' })
}
