// The cleanroom traveler on screen.  One verb and one sample view
// per step.  The timer counts time and controls nothing.
import {
  act, allowed, current, recipeChain, sampleView
} from '../io/traveler'
import type { Act } from '../io/traveler'
import { SOURCES } from '../model/provenance'
import { pretty } from '../model/units'
import { badge } from './controls'
import { button, h } from './dom'
import type { Child } from './dom'
import type { Live, Store } from './store'

const WORD: Record<Act, string> = {
  ready: 'Ready', start: 'Start', pass: 'Pass', hold: 'Hold',
  fail: 'Fail', resume: 'Resume', repeat: 'Repeat this step'
}

const typed = new Map<string, string>()

const clock = (t: number): string => {
  const s = Math.max(0, Math.floor(t))
  const two = (x: number): string => String(x).padStart(2, '0')
  return Math.floor(s / 3600) + ':' + two(Math.floor(s / 60) % 60) +
    ':' + two(s % 60)
}

// Seconds since the last start, on top of the recorded time.
let since: { id: string; at: number } | null = null

export function ticking(l: Live, s: Store): boolean {
  return s.ui.sheet === 'traveler' &&
    current(l.p, s.ui.step).state === 'running'
}

export function travelerSheet(s: Store, l: Live): Child {
  const list = recipeChain(l.p)
  const r = list.find(x => x.id === s.ui.step) ?? list[0]
  if (!r) return null
  const now = current(l.p, r.id)
  const can = allowed(l.p, r.id)
  const run = now.state === 'running' && since?.id === r.id
    ? (performance.now() - since.at) / 1000 : 0
  const get = (k: 'observed' | 'operator'): string =>
    typed.get(r.id + k) ?? now[k]
  const go = (a: Act): void => {
    try {
      const p = act(s.history.project, r.id, a,
        new Date().toISOString(), {
          observed: get('observed'), operator: get('operator'),
          spent_s: Math.round(run)
        })
      since = a === 'start' || a === 'resume'
        ? { id: r.id, at: performance.now() } : null
      s.commit('traveler', WORD[a] + ', step ' + r.id, p)
      if (a === 'pass') {
        const n = list[list.findIndex(x => x.id === r.id) + 1]
        if (n) s.set({ step: n.id })
      }
    } catch (e) {
      s.note(e instanceof Error ? e.message : String(e))
    }
  }
  const wait = r.needs.filter(n =>
    current(l.p, n).state !== 'passed')
  const field = (
    k: 'observed' | 'operator', label: string, long: boolean
  ): Child => h('label', { class: 'field', key: r.id + k },
    h('span', { class: 'small' }, label),
    h(long ? 'textarea' : 'input', {
      ...(long ? { rows: 2 } : { type: 'text' }), value: get(k),
      on: {
        input: (e: Event) => typed.set(r.id + k,
          (e.target as HTMLInputElement).value)
      }
    }))
  return h('div', { class: 'steps' },
    h('nav', { 'aria-label': 'Steps' }, list.map(x => {
      const t = current(l.p, x.id)
      return button([h('b', null, x.id), h('span', {
        class: 'grow'
      }, x.verb), t.state === 'passed' ? h('span', {
        class: 'green'
      }, '\u2713') : null], () => s.set({ step: x.id }), {
        key: x.id, ...(x.id === r.id
          ? { 'aria-current': 'step' } : {})
      })
    })),
    h('div', { class: 'paper', key: 'step-' + r.id },
      h('div', { class: 'row' }, h('div', { class: 'verb grow' },
        r.verb), badge(now.state)),
      h('p', null, r.title),
      h('div', { html: sampleView(r.view) }),
      h('table', { class: 'table' }, h('tbody', null,
        r.log.map(x => h('tr', null, h('td', null, x[0]),
          h('td', { class: 'soft' }, (x[1] ? pretty(x[1]) +
            ', ' : '') +
            'record the value you used'))))),
      r.timer_s || r.timerNote ? h('p', { class: 'small soft' },
        (r.timer_s ? 'Reference ' + r.timer_s + ' s.  ' : '') +
        r.timerNote) : null,
      h('div', { class: 'big', role: 'timer' },
        clock(now.elapsed_s + run)),
      h('p', { class: 'small' }, 'Pass when: ' + r.pass),
      r.unknown.length ? h('p', { class: 'small amber' },
        'Not known yet: ' + r.unknown.join(', ') + '.') : null,
      field('observed', 'What you saw', true),
      field('operator', 'Operator', false),
      wait.length && now.state === 'proposed' ? h('p', {
        class: 'small soft'
      }, 'Waits for step ' + wait.join(', ') + '.') : null,
      h('div', { class: 'row' }, can.map(a => button(WORD[a],
        () => go(a), {
          class: ['ready', 'start', 'pass', 'resume'].includes(a)
            ? 'main' : ''
        }))),
      h('small', { class: 'soft' }, r.refs.map(x => x[0] + ' (' +
        (SOURCES[x[1]]?.file ?? x[1]).split('_')[0] + ', p. ' +
        x[2] + ')').join('  '))))
}
