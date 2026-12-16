// Keyboard commands.  Every canvas gesture has one here or a
// field in the Inspector.
import { closeTrace } from './ui/stamp'
import { saveProjectFile } from './ui/export'
import type { Shell } from './ui/shell'

function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  if (!t) return false
  const tag = t.tagName
  return tag === 'TEXTAREA' || tag === 'SELECT' ||
    tag === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox'
}

export function bindKeys(sh: Shell): void {
  const s = sh.s
  const b = sh.bench
  addEventListener('keydown', e => {
    const ctrl = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    const sheet = s.ui.sheet !== null || s.ui.ask !== null
    if (ctrl && k === 'k') {
      e.preventDefault()
      sh.open(s.ui.sheet === 'search' ? null : 'search')
      return
    }
    if (ctrl && k === 's') {
      e.preventDefault()
      saveProjectFile(s)
      return
    }
    if (ctrl && k === 'o') {
      e.preventDefault()
      document.getElementById('project-file')?.click()
      return
    }
    if (e.key === 'Escape') {
      // One level at a time.
      if (s.ui.ask) s.set({ ask: null })
      else if (s.ui.sheet) sh.open(null)
      else if (b.carry) b.carryEnd(false)
      else if (b.escape()) { /* the gesture is undone */ }
      else if (s.ui.error) s.set({ error: '' })
      else if (s.ui.inspector) s.set({ inspector: false })
      else if (s.ui.rail) s.set({ rail: null })
      else if (s.ui.part) s.set({ part: null })
      else return
      e.preventDefault()
      return
    }
    if (typing(e) || sheet) return
    if (ctrl && k === 'z') {
      e.preventDefault()
      if (e.shiftKey) s.redo()
      else s.undo()
      return
    }
    if (ctrl && k === 'y') {
      e.preventDefault()
      s.redo()
      return
    }
    if (ctrl || e.altKey && !e.key.startsWith('Arrow')) return
    const at = e.target as HTMLElement | null
    const free = !at || at === document.body || at.id === 'bench'
    if (k === 'i') s.set({ inspector: !s.ui.inspector })
    else if (e.key === 'Home' && free) b.fitHome()
    else if ((k === '+' || k === '=') && free) b.zoomBy(1.25)
    else if (k === '-' && free) b.zoomBy(0.8)
    else if (e.key === ' ' && free) b.space = true
    else if (e.key === 'Enter' && free && s.ui.trace) closeTrace(s)
    else if (e.key === 'Backspace' && free && s.ui.trace) {
      const t = s.ui.trace
      s.set({ trace: { ...t, points: t.points.slice(0, -1) } })
    } else if (e.key.startsWith('Arrow') && free) {
      const n = e.shiftKey ? 10 : 1
      const d = {
        arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1],
        arrowdown: [0, -1]
      }[k] as [number, number] | undefined
      if (!d || !b.nudge(d[0], d[1], n)) return
    } else return
    e.preventDefault()
  })
  addEventListener('keyup', e => {
    if (e.key === ' ') b.space = false
  })
  addEventListener('blur', () => { b.space = false })
}
