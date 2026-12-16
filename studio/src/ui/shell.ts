// The fixed frame around the bench.  One render pass per frame.
import { sha256 } from '../io/digest'
import { wiringSvg } from '../draw/chain'
import { ranked } from '../layout/rules'
import type { Issue } from '../layout/rules'
import * as Cmd from '../model/commands'
import { diff } from '../model/history'
import { STORIES } from '../model/presets'
import type { Story } from '../model/presets'
import { SOURCES } from '../model/provenance'
import type { Channel, Project, Stage } from '../model/schema'
import { eng, pretty, trim } from '../model/units'
import { holdFocus, trapTab } from './a11y'
import { Bench } from './bench'
import { buildCards } from './build'
import type { CardView } from './build'
import { progress, restart, STEPS } from './coach'
import { badge } from './controls'
import { button, h, patch } from './dom'
import type { Child, VNode } from './dom'
import { exportSheet, saveProjectFile } from './export'
import { ICON } from './icons'
import type { IconName } from './icons'
import { inspectorView } from './inspector'
import {
  askSheet, cardChanges, createCard, importFile, learnedNow,
  makeCard, measureCards, wantFits
} from './measure'
import { pickFile, stampCards } from './stamp'
import { newId } from './store'
import type { CardId, Live, Sheet, Store, Tool } from './store'
import { Strip, stripView } from './strip'
import { ticking, travelerSheet } from './traveler'

const icon = (n: IconName): VNode =>
  h('span', { class: 'ic', html: ICON[n], 'aria-hidden': 'true' })

const STAGES: [Stage, string][] = [
  ['build', 'Build'], ['stamp', 'Stamp & Wire'],
  ['measure', 'Measure']
]

const SHEET_NAME: Record<Sheet, string> = {
  stories: 'Choose a chip', export: 'Export', search: 'Find',
  revisions: 'Revisions', traveler: 'Cleanroom traveler',
  card: 'Wiring'
}

// Small drawings for the picker.
function emblem(id: string): string {
  const meander = 'M12 48H36V22h10v52h10V22h10v52h10V22h10v26h14'
  const base = '<svg viewBox="0 0 132 96" aria-hidden="true">' +
    '<rect width="132" height="96" fill="#ECE7F5"/>'
  const path = (d: string, c: string, w = 4, more = ''): string =>
    '<path d="' + d + '" fill="none" stroke="' + c +
    '" stroke-width="' + w + '" ' + more + '/>'
  if (id === 'diode') {
    return base + path(meander, '#A9B8BD') +
      path('M8 84q8-16 16 0t16 0t16-4', '#A12327', 2.5) +
      '<circle cx="106" cy="48" r="9" fill="#A12327"/>' +
      path('M102 44l8 8M110 44l-8 8', '#fff', 2) + '</svg>'
  }
  if (id === 'mit') {
    return base + path(meander, '#7E959C') +
      '<rect x="98" y="40" width="22" height="16" rx="3" ' +
      'fill="#3C96AA"/></svg>'
  }
  if (id === 'grenoble') {
    return base + path(meander, '#7E959C') +
      path('M108 92V62', '#884B05', 4) +
      '<path d="M98 40h20v16H98z" fill="#5C6874"/></svg>'
  }
  if (id === 'field') {
    let o = base
    for (let y = 8; y < 96; y += 12) {
      for (let x = 8; x < 132; x += 12) {
        o += '<circle cx="' + x + '" cy="' + y +
          '" r="2" fill="#8A7BB0"/>'
      }
    }
    return o + path(meander, '#455C64') +
      path('M8 88h112M112 82l9 6-9 6', '#135AA6', 2.5) + '</svg>'
  }
  return base + path(meander, '#135AA6') +
    '<path d="M98 38h14v12H98z" fill="#3C96AA"/>' +
    '<path d="M106 46h14v12h-14z" fill="#BE7A4A"/></svg>'
}

// Plain names for the fields a repair touches.
const EDIT: Record<string, string> = {
  T: 'top wire bends', B: 'bottom wire bends',
  G: 'gate wire bends', externalBW_Hz: 'port bandwidth',
  target_Hz: 'target', S_nm: 'gap', W_nm: 'width',
  l_nm: 'line length', couplerId: 'coupler', Qline: 'line Q',
  Rc_ohm: 'contact resistance', field_T: 'field',
  Ib_A: 'bias current', pins: 'holes', dut: 'device position',
  witness: 'spectator position', coupon: 'coupon position',
  patchDeckId: 'patch tool', width_nm: 'wire width',
  opening_nm: 'window', marks_px: 'crosses',
  checks_px: 'squares', key_px: 'key', arc_m: 'bond length'
}

function value(key: string, v: unknown): string {
  if (v === null || v === undefined) return 'automatic'
  if (Array.isArray(v)) return v.length ? String(v.length) : 'none'
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  if (typeof v !== 'number') {
    return typeof v === 'string' ? v : 'set'
  }
  const unit = key.slice(key.lastIndexOf('_') + 1)
  if (unit === 'nm') return eng(v * 1e-9, 'm', 4)
  if (unit === 'ohm') return eng(v, '\u03a9', 4)
  return /^(Hz|m|T|K|A|V|s|H|F|dB)$/.test(unit)
    ? eng(v, unit, 4) : trim(v, 5)
}

interface Hit { name: string; kind: string; run: () => void }

export class Shell {
  readonly s: Store
  readonly bench: Bench
  readonly strip: Strip
  private readonly root: HTMLElement
  private queued = 0
  private dom = true
  private pick = 0
  private clock = 0

  constructor(s: Store, root: HTMLElement) {
    this.s = s
    this.root = root
    this.bench = new Bench(s, () => this.schedule(false))
    this.strip = new Strip(s)
    s.onChange = () => this.schedule(true)
  }

  schedule(dom = true): void {
    this.dom ||= dom
    if (!this.queued) {
      this.queued = requestAnimationFrame(() => this.frame())
    }
  }

  private frame(): void {
    this.queued = 0
    const l = this.s.now()
    if (this.dom) {
      this.dom = false
      patch(this.root, [this.view(l)].flat() as VNode[])
      const sheet = this.root.querySelector<HTMLElement>('.sheet')
      holdFocus(sheet)
      wantFits(this.s)
    }
    this.bench.paint(l)
    this.strip.paint(l)
    this.placePill(l)
    clearTimeout(this.clock)
    if (ticking(l, this.s)) {
      this.clock = setTimeout(() => this.schedule(), 500) as
        unknown as number
    }
  }

  // ----- top -----

  open(sheet: Sheet | null): void {
    this.pick = 0
    this.s.set({
      sheet, query: '', ...(sheet === 'traveler'
        ? { step: '01' } : {})
    })
  }

  private top(l: Live): VNode {
    const s = this.s
    const h0 = s.history
    const name = s.project.parent && s.project.name !==
      'QuILL Chip #2' ? s.project.name + ', branch'
      : s.project.name
    return h('header', { class: 'top' },
      h('div', { class: 'name' },
        button([h('b', null, name), icon('down')], () =>
          this.open('stories'), {
          class: 'plain', title: 'Choose a chip',
          'aria-label': 'Chip ' + name + '.  Choose a chip'
        }),
        button('r' + l.p.revision, () => this.open('revisions'), {
          class: 'tiny plain wide', title: 'Revisions',
          'aria-label': 'Revision ' + l.p.revision
        }),
        s.dirty ? h('span', {
          class: 'dot', title: 'Not saved', role: 'img',
          'aria-label': 'Not saved'
        }) : null),
      h('nav', { class: 'stages', 'aria-label': 'Stage' },
        STAGES.map(([id, label], i) => [
          i ? h('i', { key: 'i' + id }) : null,
          button(label, () => {
            if (id === 'stamp' && l.p.mother.status !== 'frozen') {
              void s.freeze()
            } else s.go(id)
          }, {
            key: id, ...(l.p.activeStage === id
              ? { 'aria-current': 'step' } : {})
          })
        ])),
      button(icon('undo'), () => s.undo(), {
        class: 'plain', disabled: h0.undoLabel === null,
        'aria-label': h0.undoLabel ? 'Undo ' + h0.undoLabel
          : 'Undo', title: h0.undoLabel ? 'Undo ' + h0.undoLabel
          : 'Nothing to undo'
      }),
      button(icon('redo'), () => s.redo(), {
        class: 'plain wide', disabled: h0.redoLabel === null,
        'aria-label': h0.redoLabel ? 'Redo ' + h0.redoLabel
          : 'Redo', title: h0.redoLabel ? 'Redo ' + h0.redoLabel
          : 'Nothing to redo'
      }),
      button(icon('info'), () =>
        s.set({ inspector: !s.ui.inspector }), {
        class: 'plain', title: 'Inspector (I)',
        'aria-label': 'Inspector', 'aria-pressed':
          String(s.ui.inspector)
      }),
      button([icon('export'), h('span', { class: 'wide' },
        'Export')], () => this.open('export'), {
        'aria-label': 'Export', title: 'Export'
      }))
  }

  // ----- dock -----

  private cards(l: Live): CardView[] {
    const a = l.p.activeStage
    return a === 'build' ? buildCards(this.s, l)
      : a === 'stamp' ? stampCards(this.s, l)
        : measureCards(this.s, l)
  }

  private carry(id: CardId, e: PointerEvent): void {
    if (e.button !== 0 || this.s.project.activeStage !== 'build') {
      return
    }
    const x = e.clientX
    const y = e.clientY
    let far = false
    const head = e.currentTarget as HTMLElement
    const move = (m: PointerEvent): void => {
      if (m.pointerId !== e.pointerId) return
      if (!far && Math.hypot(m.clientX - x, m.clientY - y) < 8) {
        return
      }
      if (!far) head.setPointerCapture(e.pointerId)
      // Escape ended this gesture.
      else if (!this.bench.carry) return
      far = true
      const r = this.bench.canvas?.getBoundingClientRect()
      if (r) {
        this.bench.carryTo(id, [m.clientX - r.left,
          m.clientY - r.top])
      }
    }
    const end = (m: PointerEvent): void => {
      if (m.pointerId !== e.pointerId) return
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', end)
      removeEventListener('pointercancel', end)
      if (!far) return
      // Swallow the click that follows a drag.
      const eat = (c: Event): void => {
        c.stopImmediatePropagation()
        c.preventDefault()
      }
      head.addEventListener('click', eat, { capture: true })
      setTimeout(() => {
        head.removeEventListener('click', eat, { capture: true })
        head.blur()
      }, 0)
      this.bench.carryEnd(m.type === 'pointerup')
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
  }

  private dock(l: Live): VNode {
    const s = this.s
    const list = this.cards(l)
    const on = list.find(c => c.id === s.ui.card) ?? list[0]
    let from = 0
    return h('section', {
      class: 'dock', key: 'dock', 'aria-label': 'Cards',
      'data-open': s.ui.rail === on?.id,
      'data-stop': String(s.ui.bottom)
    },
    h('button', {
      class: 'grip', type: 'button', 'aria-label':
        'Resize the card sheet', on: {
        pointerdown: (e: PointerEvent): void => {
          from = e.clientY
          ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
        },
        pointerup: (e: PointerEvent): void => {
          const d = e.clientY - from
          const n = s.ui.bottom
          s.set({
            bottom: (d < -24 ? Math.min(2, n + 1) : d > 24
              ? Math.max(0, n - 1) : (n + 1) % 3) as 0 | 1 | 2
          })
        }
      }
    }, h('i', null)),
    list.map(c => {
      const open = c.id === on?.id
      return h('div', {
        class: 'card', key: c.id, 'data-on': open
      },
      button([icon(c.id), h('span', null, c.title),
        h('span', { class: 'small soft' }, c.value)], () => {
        s.set({
          card: c.id, rail: s.ui.rail === c.id ? null : c.id,
          bottom: s.ui.bottom === 0 ? 1 : s.ui.bottom
        })
      }, {
        'aria-expanded': String(open), title: c.title,
        'aria-label': c.title + (c.value ? ', ' + c.value : ''),
        on: {
          pointerdown: (e: PointerEvent) => this.carry(c.id, e)
        }
      }),
      open ? h('div', { class: 'body' }, c.body()) : null)
    }))
  }

  // ----- floating note on the worst problem -----

  private worst(l: Live): Issue[] {
    const a = l.p.activeStage
    if (a === 'measure' || this.s.preview) return []
    const want = a === 'build' ? ['M', 'R'] : ['P']
    const all = ranked(l.issues).filter(i => i.state === 'fail' &&
      !i.acknowledged && i.gates.some(g => want.includes(g)))
    return [...all.filter(i => i.fix), ...all.filter(i => !i.fix)]
  }

  private memo: { key: string; text: string } =
    { key: '', text: '' }

  // The exact edit behind a fix, before anyone commits it.
  private effect(l: Live, i: Issue): string {
    const key = l.p.id + l.p.revision + i.ackKey +
      (l.patch?.key ?? '')
    if (key === this.memo.key) return this.memo.text
    const r = this.s.fix(i)
    let text = ''
    if ('project' in r) {
      const c = diff(l.p, r.project).filter(x =>
        x.path[0] !== 'assumptions')
      text = c.length === 0 ? '' : 'Changes ' + c.slice(0, 2)
        .map(x => {
          const key = String(x.path[x.path.length - 1])
          return (EDIT[key] ?? key.replace(/_.*/, '')) + ' from ' +
            value(key, x.before) + ' to ' + value(key, x.after)
        }).join(', ') + (c.length > 2 ? ', ' + (c.length - 2) +
        ' more' : '') + '.'
    } else text = r.reason + '.'
    this.memo = { key, text }
    return text
  }

  private pill(l: Live): Child {
    const all = this.worst(l)
    const i = all[0]
    if (!i) return null
    // The two losses are separate choices, shown side by side.
    const pair = ['12', '13']
    const both = pair.includes(i.id) ? all.filter(x =>
      pair.includes(x.id) && x.fix).sort((a, b) =>
      a.id < b.id ? -1 : 1) : i.fix ? [i] : []
    const more = all.length - Math.max(1, both.length)
    const two = both.length > 1
    return h('div', {
      class: two ? 'pill two' : 'pill', key: 'pill',
      'data-level': i.severity, role: 'group',
      'aria-label': 'Suggested fix'
    },
    h('p', { class: 'grow' }, h('b', null, i.message), i.detail +
      '.  ', i.fix && !two ? h('span', { class: 'soft' },
      this.effect(l, i)) : null),
    two ? h('b', { class: 'small' }, 'Fix It') : null,
    both.map(x => button(x.fix ?? '', () => this.s.applyFix(x), {
      class: 'fix', key: x.id, 'data-fix': x.id
    })),
    more > 0 ? button('+' + more + ' more', () =>
      this.s.set({ inspector: true, tab: 'process' }),
    { class: 'tiny plain' }) : null)
  }

  private placePill(l: Live): void {
    const e = this.root.querySelector<HTMLElement>('.pill')
    const c = this.bench.canvas
    if (!e || !c) return
    const i = this.worst(l)[0]
    const at = i ? this.bench.anchor(i, l) : null
    const W = c.clientWidth
    const H = c.clientHeight
    const open = this.s.ui.inspector ? 392 : 0
    const left = W >= 1100 ? 272 : 84
    const half = e.offsetWidth / 2
    const x = at ? at[0] : (left + W - open) / 2
    const y = at ? at[1] + (l.p.activeStage === 'stamp' ? 64 : 28)
      : H - e.offsetHeight - 24
    const foot = this.s.ui.toast || this.s.ui.error ? 76 : 12
    const lo = left + half
    const hi = W - open - 16 - half
    e.style.left = Math.round(hi < lo ? (lo + hi) / 2
      : Math.min(hi, Math.max(lo, x))) + 'px'
    e.style.top = Math.round(Math.min(H - e.offsetHeight - foot,
      Math.max(12, y))) + 'px'
  }

  // ----- practice run -----

  private coach(l: Live): Child {
    const s = this.s
    if (!s.ui.coach) return null
    const n = progress(l, s)
    const t = STEPS[n]
    return h('div', { class: 'coach', key: 'coach', role: 'region',
      'aria-label': 'Practice run' },
    h('div', { class: 'row' }, h('b', { class: 'grow' }, t
      ? 'Practice run, ' + (n + 1) + ' of ' + STEPS.length
      : 'Practice run done'), badge('Practice', 'synthetic')),
    h('div', { class: 'bar' }, h('i', {
      style: 'width:' + Math.round(100 * n / STEPS.length) + '%'
    })),
    h('p', { 'aria-live': 'polite' }, t ? t.say
      : 'The pair is compared.  Update card drafts Chip #2 from ' +
        'it.  Undo takes back any step.'),
    h('div', { class: 'row' },
      t ? button('Show me', () => {
        Promise.resolve(t.show(s)).catch((e: unknown) => s.fail(e))
      }, { class: 'tiny', disabled: s.ui.busy !== '' })
        : button('Run it again', () => this.practice(),
          { class: 'tiny' }),
      button(t ? 'Skip the run' : 'Close', () =>
        s.set({ coach: false }), { class: 'tiny plain' })))
  }

  practice(): void {
    restart()
    this.s.openStory('chip1')
    this.s.set({ coach: true, published: false, inspector: false })
  }

  // ----- tools -----

  private tools(l: Live): Child {
    const s = this.s
    const photo = l.p.activeStage === 'stamp' &&
      l.p.stamp.source !== 'none'
    if (l.p.activeStage === 'measure') return null
    const one = (t: Tool, n: IconName, name: string): VNode =>
      button(icon(n), () => s.set({
        tool: t, trace: t === 'trace' ? s.ui.trace ??
          { role: 'top', points: [] } : null
      }), {
        'aria-label': name, title: name,
        'aria-pressed': String(s.ui.tool === t)
      })
    return h('div', { class: 'tools', key: 'tools', role: 'toolbar',
      'aria-label': 'View' },
    photo ? [
      one('pan', 'pan', 'Pan'), one('marks', 'marks', 'Crosses'),
      one('trace', 'tabs', 'Trace'),
      one('contact', 'device', 'Contacts'),
      one('route', 'wires', 'Wires')
    ] : null,
    button(icon('minus'), () => this.bench.zoomBy(1 / 1.5),
      { 'aria-label': 'Zoom out', title: 'Zoom out' }),
    button(icon('plus'), () => this.bench.zoomBy(1.5),
      { 'aria-label': 'Zoom in', title: 'Zoom in' }),
    photo ? null : button(icon('window'), () =>
      this.bench.focus('window'), {
      'aria-label': 'Hosting window', title: 'Hosting window'
    }),
    button(icon('fitAll'), () => this.bench.fitHome(),
      { 'aria-label': 'Fit', title: 'Fit (Home)' }))
  }

  // ----- sheets -----

  private story(x: Story): VNode {
    const s = this.s
    const here = s.project.storyId === x.id
    const diode = x.id === 'diode'
    const fix = (f: (p: Project) => Project, label: string) =>
      (): void => {
        if (here && s.project.activeStage === 'build') {
          s.ui = { ...s.ui, sheet: null }
          s.commit('fix', label, f(s.history.project), true)
        } else s.openStory('diode', f)
      }
    const pub = s.ui.published && s.ui.story === x.id
    return h('article', {
      class: 'story', key: x.id, 'data-on': here
    },
    h('span', { html: emblem(x.id), style: 'display:contents' }),
    h('h3', null, x.title),
    h('p', { class: 'small' }, x.point),
    h('div', { class: 'row' },
      button(here ? 'Start over' : 'Open', () =>
        s.openStory(x.id), {
        class: here ? '' : 'main', 'data-story': x.id,
        'aria-label': (here ? 'Start over with ' : 'Open ') +
          x.title
      }),
      button(pub ? 'Hide published' : 'Published values', () =>
        s.set({ published: !pub, story: x.id }),
      { class: 'plain', 'aria-expanded': String(pub) }),
      diode ? [
        h('b', { class: 'small' }, 'Fix It'),
        button('Change substrate', fix(Cmd.fixSubstrate,
          'Change substrate'), { class: 'fix', 'data-fix':
            'substrate' }),
        button('Bridge the contact', fix(Cmd.fixContact,
          'Bridge the contact'), { class: 'fix', 'data-fix':
            'contact' })
      ] : null),
    pub ? h('div', { key: 'pub', style: 'grid-column:1/-1' },
      h('div', { class: 'row' }, badge('Published, read only')),
      h('table', { class: 'table' }, h('tbody', null,
        x.published.map(r => h('tr', null, h('td', null, r[0]),
          h('td', null, pretty(r[1])), h('td', { class: 'soft' },
            (SOURCES[r[2]]?.file ?? r[2]).split('_')[0] + ', p. ' +
            r[3]))))),
      h('p', { class: 'small amber' }, x.caution),
      h('div', { class: 'row' }, button('Use in design', () => {
        s.openStory(x.id)
        s.note('Copied: ' + x.copies.join(', ') +
          '.  Everything else is chosen.')
      }), h('small', { class: 'soft' }, 'Copies ' +
        x.copies.join(', ') + '.'))) : null)
  }

  private stories(): Child {
    const s = this.s
    return [
      h('div', { class: 'row', style: 'margin-bottom:12px' },
        button('Play the 60-second practice run', () =>
          this.practice(), { class: 'main' }),
        button('Open a project', () =>
          document.getElementById('project-file')?.click()),
        s.dirty ? h('small', { class: 'amber' },
          'This chip has unsaved changes.') : null),
      h('div', { class: 'stories' },
        STORIES.map(x => this.story(x)))
    ]
  }

  private hits(l: Live): Hit[] {
    const s = this.s
    const close = (f: () => void) => (): void => {
      this.open(null)
      f()
    }
    const all: Hit[] = [
      ...STAGES.map(([id, n]): Hit => ({
        name: n, kind: 'Stage', run: close(() => id === 'stamp' &&
          l.p.mother.status !== 'frozen' ? void s.freeze()
          : s.go(id))
      })),
      ...this.cards(l).map((c): Hit => ({
        name: c.title + (c.value ? ', ' + c.value : ''),
        kind: 'Card', run: close(() => s.set({ card: c.id }))
      })),
      ...l.model.parts.map((p): Hit => ({
        name: p.label, kind: 'Part', run: close(() => {
          s.set({ part: p.id })
          this.bench.focus(p.id)
        })
      })),
      ...l.issues.filter(i => i.state === 'fail' && i.fix)
        .map((i): Hit => ({
          name: i.fix + ' (' + i.message.replace(/\.$/, '') + ')',
          kind: 'Fix', run: close(() => s.applyFix(i))
        })),
      ...([
        ['Save project', () => saveProjectFile(s)],
        ['Open a project', () =>
          document.getElementById('project-file')?.click()],
        ['Undo', () => s.undo()], ['Redo', () => s.redo()],
        ['Export', () => this.open('export')],
        ['Revisions', () => this.open('revisions')],
        ['Cleanroom traveler', () => this.open('traveler')],
        ['Wiring sheet', () =>
          s.set({ sheet: 'card', step: 'wiring' })],
        ['Practice run', () => this.practice()],
        ['Fit the view', () => this.bench.fitHome()],
        ...(['values', 'model', 'process', 'evidence'] as const)
          .map((t): [string, () => void] => ['Inspector, ' + t,
            () => s.set({ inspector: true, tab: t })])
      ] as [string, () => void][]).map(([name, f]): Hit =>
        ({ name, kind: 'Command', run: close(f) })),
      ...STORIES.map((x): Hit => ({
        name: x.title, kind: 'Story',
        run: close(() => s.openStory(x.id))
      })),
      ...Object.entries(SOURCES).map(([k, x]): Hit => ({
        name: k + '  ' + x.file, kind: 'Source', run: close(() =>
          s.set({ inspector: true, tab: 'evidence' }))
      }))
    ]
    const q = s.ui.query.trim().toLowerCase().split(/\s+/)
      .filter(Boolean)
    return all.filter(x => {
      const t = (x.kind + ' ' + x.name).toLowerCase()
      return q.every(w => t.includes(w))
    }).slice(0, 40)
  }

  private search(l: Live): Child {
    const s = this.s
    const list = this.hits(l)
    this.pick = Math.max(0, Math.min(this.pick, list.length - 1))
    return [
      h('input', {
        class: 'find', type: 'text', 'data-first': true,
        placeholder: 'Part, command, chip or source',
        'aria-label': 'Find a part, command, chip or source',
        role: 'combobox', 'aria-expanded': 'true',
        'aria-controls': 'hits', 'aria-activedescendant':
          list.length ? 'hit' + this.pick : null,
        value: s.ui.query, on: {
          input: (e: Event): void => {
            this.pick = 0
            s.set({ query: (e.target as HTMLInputElement).value })
          },
          keydown: (e: KeyboardEvent): void => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              this.pick += e.key === 'ArrowDown' ? 1 : -1
              this.schedule()
            } else if (e.key === 'Enter') {
              e.preventDefault()
              this.hits(this.s.now())[this.pick]?.run()
            }
          }
        }
      }),
      h('div', { class: 'hits', id: 'hits', role: 'listbox' },
        list.map((x, i) => button([h('span', {
          class: 'small soft', style: 'width:72px'
        }, x.kind), x.name], x.run, {
          id: 'hit' + i, role: 'option', tabindex: -1,
          'aria-selected': String(i === this.pick)
        })), list.length ? null : h('p', { class: 'soft' },
          'Nothing matches.'))
    ]
  }

  private revisions(l: Live): Child {
    const s = this.s
    const p = l.p
    const log = [...s.history.commits].reverse().slice(0, 200)
    return [
      h('label', { class: 'field' }, h('span', {
        class: 'small'
      }, 'Chip name'), h('input', {
        type: 'text', class: 'find', value: p.name, maxlength: 80,
        'data-first': true, on: {
          change: (e: Event): void => {
            const v = (e.target as HTMLInputElement).value.trim()
            if (v) {
              s.commit('name', 'Rename to ' + v,
                { ...s.history.project, name: v })
            }
          }
        }
      })),
      h('div', { class: 'row', style: 'margin:12px 0' },
        button('Save project', () => saveProjectFile(s),
          { class: 'main' }),
        button('Open a project', () =>
          document.getElementById('project-file')?.click()),
        button('New branch', () => {
          const q = s.history.project
          s.ui = { ...s.ui, sheet: null, card: 'line' }
          s.commit('fork', 'New branch', Cmd.fork(q, q,
            newId('q')), true)
        })),
      h('p', { class: 'small soft' }, p.parent
        ? 'Branch of ' + p.parent.id + ', revision ' +
          p.parent.revision + '.  ' : '', p.mother.status ===
        'frozen' ? 'First mask frozen as ' +
          p.mother.geometryHash?.slice(0, 12) + '.'
        : 'The first mask is still a draft.'),
      h('table', { class: 'table' }, h('tbody', null,
        log.map(c => h('tr', { key: c.id }, h('td', null, 'r' +
          c.revision), h('td', null, c.label),
        h('td', { class: 'soft' }, c.changes.length + (c.changes
          .length === 1 ? ' change' : ' changes'))))),
      log.length ? null : h('tbody', null, h('tr', null, h('td',
        null, 'No edits yet.'))))
    ]
  }

  private cardSheet(l: Live): { name: string; body: Child } {
    const s = this.s
    if (s.ui.step !== 'chip2') {
      return {
        name: 'Cryo wiring', body: h('div', {
          html: wiringSvg(l.p, l.wired ?? l.s)
        })
      }
    }
    const v = learnedNow(s, l)
    if (!v) {
      return { name: 'Material card', body: h('p', null,
        'Compare the two sweeps first.') }
    }
    const c = makeCard(l.p, v, 'draft')
    return {
      name: 'Update 2D Material Card for Chip #2', body: [
        h('div', { class: 'row' }, c.synthetic
          ? badge('Practice, sandbox card', 'synthetic') : null),
        h('table', { class: 'table' },
          h('thead', null, h('tr', null, ['', 'Now', 'New',
            'Uncertainty'].map(t => h('th', null, t)))),
          h('tbody', null, cardChanges(l.p, l.wired ?? l.s, c)
            .map(r => h('tr', null, h('td', null, r.name),
              h('td', null, r.from), h('td', null, h('b', null,
                r.to)), h('td', { class: 'soft' }, r.range))))),
        h('p', { class: 'small soft' }, 'Valid ' +
          c.terminalL_H.conditions.split('.  ')[0] + '.  The ' +
          'parent card, this chip and its sweeps stay as they are.'),
        c.Ic_A.value !== null ? h('p', { class: 'small amber' },
          'Critical current holds only if the current-phase ' +
          'relation is a sine.') : null,
        h('div', { class: 'row' }, button(c.synthetic
          ? 'Add the practice card' : 'Add the card', () =>
          createCard(s), { class: 'main', 'data-first': true }),
        button('Cancel', () => this.open(null)))
      ]
    }
  }

  private sheet(l: Live): Child {
    const s = this.s
    const { ask } = s.ui
    const k = s.ui.sheet
    if (!k && !ask) return null
    const close = (): void => {
      if (ask) s.set({ ask: null })
      else this.open(null)
    }
    let name = k ? SHEET_NAME[k] : ''
    let body: Child
    let thin = false
    if (ask) {
      name = ask.why === 'channel' ? 'Which line?'
        : ask.why === 'columns' ? 'Columns' : 'Repeated frequencies'
      body = askSheet(s)
      thin = true
    } else if (k === 'stories') body = this.stories()
    else if (k === 'export') body = exportSheet(s, l)
    else if (k === 'search') {
      body = this.search(l)
      thin = true
    } else if (k === 'revisions') {
      body = this.revisions(l)
      thin = true
    } else if (k === 'traveler') body = travelerSheet(s, l)
    else {
      const c = this.cardSheet(l)
      name = c.name
      body = c.body
    }
    return h('div', {
      class: 'veil', key: 'veil', on: {
        pointerdown: (e: PointerEvent): void => {
          if (e.target === e.currentTarget) close()
        }
      }
    },
    h('div', {
      class: 'sheet' + (thin ? ' narrow' : ''), role: 'dialog',
      'aria-modal': 'true', 'aria-label': name,
      key: 'sheet-' + (ask ? 'ask' : k), on: {
        keydown: (e: KeyboardEvent) => trapTab(e,
          e.currentTarget as HTMLElement)
      }
    },
    h('header', null, h('h2', null, name), button('Close', close,
      { class: 'plain' })), h('div', null, body)))
  }

  // ----- files -----

  async take(files: readonly File[], channel: Channel | null):
    Promise<void> {
    const s = this.s
    for (const f of files) {
      if (/\.quill$/i.test(f.name)) {
        if (f.size > 268435456) {
          s.fail(Error('The project is larger than 256 MiB'))
        } else {
          await s.openBytes(new Uint8Array(await f.arrayBuffer()))
        }
      } else if (/\.(s\d+p|csv|txt)$/i.test(f.name)) {
        if (s.project.activeStage !== 'measure') s.go('measure')
        await importFile(s, f, channel)
      } else if (/^image\//.test(f.type) ||
        /\.(png|jpe?g|webp|bmp)$/i.test(f.name)) {
        if (s.project.mother.status !== 'frozen') await s.freeze()
        if (s.project.mother.status !== 'frozen') return
        if (s.project.activeStage !== 'stamp') s.go('stamp')
        await pickFile(s, f)
      } else {
        s.note('Drop a photo, an .s1p or .csv sweep, or a .quill ' +
          'project')
      }
    }
  }

  // Open a chosen PDF only if it is the same edition.
  private async openPdf(f: File, key: string, page: string):
    Promise<void> {
    const want = SOURCES[key]?.sha256
    const bytes = new Uint8Array(await f.arrayBuffer())
    const got = await sha256(bytes)
    if (want && got !== want) {
      this.s.note('This file is not the edition cited as ' + key)
      return
    }
    const url = URL.createObjectURL(new Blob([bytes],
      { type: 'application/pdf' }))
    window.open(url + '#page=' + page, '_blank', 'noopener')
    setTimeout(() => URL.revokeObjectURL(url), 600000)
  }

  private inputs(): VNode {
    const one = (
      id: string, accept: string,
      got: (f: File[], e: HTMLInputElement) => Promise<void>
    ): VNode => h('input', {
      type: 'file', id, accept, hidden: true, tabindex: -1, on: {
        change: (e: Event): void => {
          const i = e.target as HTMLInputElement
          const l = [...(i.files ?? [])]
          void got(l, i).catch((x: unknown) => this.s.fail(x))
            .finally(() => { i.value = '' })
        }
      }
    })
    return h('div', { key: 'files', hidden: true },
      one('photo-file', 'image/png,image/jpeg,image/webp,image/bmp',
        f => this.take(f, null)),
      one('trace-file', '.s1p,.csv,.txt', (f, e) =>
        this.take(f, (e.dataset['channel'] || null) as
          Channel | null)),
      one('project-file', '.quill', f => this.take(f, null)),
      one('pdf-file', 'application/pdf', (f, e) => f[0]
        ? this.openPdf(f[0], e.dataset['key'] ?? '',
          e.dataset['page'] ?? '1') : Promise.resolve()))
  }

  private drop(e: DragEvent): void {
    e.preventDefault()
    const b = this.root.querySelector('.bench')
    b?.removeAttribute('data-drop')
    const files = [...(e.dataTransfer?.files ?? [])]
    const on = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-channel]')?.dataset['channel']
    void this.take(files, (on as Channel | undefined) ?? null)
      .catch((x: unknown) => this.s.fail(x))
  }

  // ----- whole screen -----

  private view(l: Live): VNode[] {
    const s = this.s
    const { toast, error, busy } = s.ui
    const label = l.p.activeStage === 'build'
      ? 'The 5 mm chip.  Use Parts in the Inspector to select by ' +
        'keyboard.' : l.p.activeStage === 'stamp'
        ? 'The stamp photo with contacts and wires'
        : 'Linked plots of the selected sweep'
    return [
      this.top(l),
      h('main', {
        class: 'bench', key: 'bench', on: {
          dragover: (e: DragEvent): void => {
            e.preventDefault()
            ;(e.currentTarget as HTMLElement)
              .setAttribute('data-drop', '')
          },
          dragleave: (e: DragEvent) =>
            (e.currentTarget as HTMLElement)
              .removeAttribute('data-drop'),
          drop: (e: DragEvent) => this.drop(e)
        }
      },
      h('canvas', {
        key: 'bench-canvas', id: 'bench', tabindex: 0,
        role: 'application', 'aria-label': label,
        ref: e => this.bench.attach(e as HTMLCanvasElement)
      }),
      this.dock(l), this.pill(l), this.coach(l), this.tools(l),
      inspectorView(s, l, this.bench),
      error ? h('div', { class: 'toast', key: 'error',
        role: 'alert' }, h('span', { class: 'grow' }, error +
          (/[.!?]$/.test(error) ? '' : '.')), button('Dismiss',
        () => s.set({ error: '' })))
        : toast ? h('div', { class: 'toast', key: 'toast' },
          h('span', { class: 'grow' }, toast.text), toast.undo
            ? button('Undo', () => s.undo()) : null)
          : busy ? h('div', { class: 'toast', key: 'busy' },
            busy) : null),
      stripView(s, l, this.strip) as VNode,
      ...[this.sheet(l)].flat().filter((x): x is VNode =>
        typeof x === 'object' && x !== null && !Array.isArray(x)),
      this.inputs()
    ]
  }
}
