// Sliders, entries and rows.  A drag previews, a release commits.
import type { Project } from '../model/schema'
import { trim } from '../model/units'
import { h } from './dom'
import type { Child, VNode } from './dom'
import type { Store } from './store'

export interface Range {
  id: string
  label: string
  unit: string
  value: number
  min: number
  max: number
  // Linear step, or a ratio when log is set.
  step: number
  log?: boolean
  // Display units per stored unit.
  digits: number
  set: (p: Project, v: number) => Project
  disabled?: boolean
}

const clean = (v: number, step: number): number =>
  Number((Math.round(v / step) * step).toPrecision(12))

export function slider(s: Store, o: Range): VNode {
  const n = o.log
    ? Math.round(Math.log(o.max / o.min) / Math.log(o.step))
    : Math.round((o.max - o.min) / o.step)
  const toPos = (v: number): number => Math.round(o.log
    ? Math.log(v / o.min) / Math.log(o.max / o.min) * n
    : (v - o.min) / o.step)
  const toVal = (i: number): number => o.log
    ? Number((o.min * (o.max / o.min) ** (i / n)).toPrecision(3))
    : clean(o.min + i * o.step, o.step)
  const shown = trim(o.value, o.digits)
  const commit = (v: number): void => {
    s.commit('edit', o.label + ' ' + trim(v, o.digits) + ' ' +
      o.unit, o.set(s.history.project, v))
  }
  return h('div', { class: 'field' },
    h('div', { class: 'line' },
      h('label', { for: o.id }, o.label),
      h('input', {
        class: 'entry', type: 'text', inputmode: 'decimal',
        id: o.id + '-n', 'aria-label': o.label + ' in ' + o.unit,
        value: shown, disabled: o.disabled ?? false,
        on: {
          change: (e: Event): void => {
            const i = e.target as HTMLInputElement
            const v = Number(i.value.trim().replace(',', '.'))
            const ok = i.value.trim() !== '' && v >= o.min &&
              v <= o.max
            i.classList.toggle('bad', !ok)
            if (ok) commit(v)
            else {
              s.note(o.label + ' runs from ' + o.min + ' to ' +
                o.max + ' ' + o.unit)
            }
          },
          keydown: enterBlurs
        }
      }),
      h('span', { class: 'unit' }, o.unit)),
    h('input', {
      type: 'range', id: o.id, min: 0, max: n, step: 1,
      value: String(toPos(o.value)), disabled: o.disabled ?? false,
      'aria-valuetext': shown + ' ' + o.unit,
      on: {
        input: (e: Event): void => {
          const i = Number((e.target as HTMLInputElement).value)
          s.show(o.set(s.history.project, toVal(i)))
        },
        change: (e: Event): void => {
          commit(toVal(Number((e.target as HTMLInputElement)
            .value)))
        }
      }
    }))
}

export function enterBlurs(e: KeyboardEvent): void {
  if (e.key === 'Enter') (e.target as HTMLElement).blur()
}

export interface Entry {
  id: string
  label: string
  unit: string
  value: number | null
  min: number
  max: number
  digits?: number
  disabled?: boolean
  set: (p: Project, v: number) => Project
}

export function entry(s: Store, o: Entry): VNode {
  return h('div', { class: 'line field row' },
    h('label', { for: o.id, class: 'grow' }, o.label),
    h('input', {
      class: 'entry', type: 'text', inputmode: 'decimal', id: o.id,
      placeholder: 'unknown', disabled: o.disabled ?? false,
      value: o.value === null ? '' : trim(o.value, o.digits ?? 6),
      on: {
        keydown: enterBlurs,
        change: (e: Event): void => {
          const i = e.target as HTMLInputElement
          const v = Number(i.value.trim().replace(',', '.'))
          const ok = i.value.trim() !== '' && v >= o.min &&
            v <= o.max
          i.classList.toggle('bad', !ok)
          if (ok) {
            s.commit('edit', o.label + ' ' + trim(v, 6) + ' ' +
              o.unit, o.set(s.history.project, v))
          } else {
            s.note(o.label + ' runs from ' + trim(o.min, 4) +
              ' to ' + trim(o.max, 4) + ' ' + o.unit)
          }
        }
      }
    }),
    h('span', { class: 'unit' }, o.unit))
}

export function segmented<T extends string>(
  label: string, value: T, options: readonly [T, string][],
  pick: (v: T) => void, disabled = false
): VNode {
  return h('div', { class: 'field' },
    h('span', { class: 'small' }, label),
    h('div', { class: 'seg', role: 'group', 'aria-label': label },
      options.map(([v, t]) => h('button', {
        type: 'button', 'aria-pressed': String(v === value),
        disabled, on: { click: () => pick(v) }
      }, t))))
}

export function choose<T extends string>(
  id: string, label: string, value: T,
  options: readonly [T, string][], pick: (v: T) => void
): VNode {
  return h('div', { class: 'field' },
    h('label', { for: id, class: 'small' }, label),
    h('select', {
      id, value, on: {
        change: (e: Event) => pick((e.target as HTMLSelectElement)
          .value as T)
      }
    }, options.map(([v, t]) => h('option', { value: v }, t))))
}

export function check(
  label: string, on: boolean, set: (v: boolean) => void,
  disabled = false
): VNode {
  return h('label', { class: 'check' },
    h('input', {
      type: 'checkbox', checked: on, disabled, on: {
        change: (e: Event) => set((e.target as HTMLInputElement)
          .checked)
      }
    }), h('span', null, label))
}

export function kv(
  name: Child, value: Child, note: Child = null
): VNode {
  return h('div', { class: 'kv' }, h('span', null, name),
    h('b', null, value), note ? h('small', null, note) : null)
}

export function badge(text: string, kind = ''): VNode {
  return h('span', { class: 'badge ' + kind }, text)
}

// One click to a file on disk.
export function download(
  name: string, data: string | Uint8Array<ArrayBuffer>,
  type = 'application/octet-stream'
): void {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
