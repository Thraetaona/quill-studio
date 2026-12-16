// A card carried onto its socket offers a few discrete choices.
// The pointer previews one, and a release commits it once.
import { review } from '../layout/rules'
import * as Cmd from '../model/commands'
import { FILMS } from '../model/materials'
import type { Project, Pt } from '../model/schema'
import { trim } from '../model/units'
import type { CardId, Store } from './store'

export interface Choice {
  id: string
  label: string
  // Name of the commit in the history.
  action: string
  project: Project
  // Already the value of the chip.
  now: boolean
  // What this choice newly breaks, or nothing.
  breaks: string
}

type Draft = Omit<Choice, 'breaks'>

// Snap inside 12 px, and let go beyond 18.
export const SNAP = 12
export const HOLD = 18
export const ROW = 36
export const GAP = 8
export const FAN = 216

function drafts(p: Project, card: CardId): Draft[] {
  const d = p.device
  if (card === 'field') {
    return [0, 0.5, 1, 3, 6].map(B => ({
      id: 'field-' + B, label: trim(B, 3) + ' T',
      action: 'Field ' + trim(B, 3) + ' T',
      project: Cmd.setField(p, B), now: p.intent.field_T === B
    }))
  }
  if (card === 'film') {
    return Object.values(FILMS).map(f => ({
      id: 'film-' + f.id, label: f.name, action: 'Film ' + f.name,
      project: Cmd.setFilm(p, f.id), now: p.stack.film.id === f.id
    }))
  }
  if (card === 'line') {
    return [4, 5, 6, 7, 8].map(f => ({
      id: 'line-' + f, label: f + ' GHz',
      action: 'Frequency ' + f + ' GHz',
      project: Cmd.setTarget(p, f * 1e9),
      now: p.intent.target_Hz === f * 1e9 && p.line.l_nm === null
    }))
  }
  if (card === 'device') {
    const l: Draft[] = ([['jj', 'Josephson junction'],
      ['strip', 'Superconducting strip'],
      ['short', 'Permanent short']] as const).map(([k, label]) => ({
      id: 'device-' + k, label, action: 'Line end ' + label,
      project: Cmd.setDevice(p, { kind: k }), now: d.kind === k
    }))
    if (d.kind !== 'short' && d.contact === 'normal') {
      l.push({
        id: 'device-z-bridge', label: 'Bridge the contact',
        action: 'Bridge the contact', project: Cmd.fixContact(p),
        now: false
      })
    }
    return l
  }
  if (card === 'probes') {
    const g = !p.probes.gate
    const q = Cmd.setProbes(p, { gate: g })
    return [
      ...([['short', 'Film bar'], ['contact', 'Contact test']] as
        const).map(([k, label]) => ({
        id: 'probes-' + k, label, action: 'DC coupon ' + label,
        project: Cmd.setProbes(p, { kelvin: k }),
        now: p.probes.kelvin === k
      })),
      {
        id: 'probes-gate', label: g ? 'Add a gate line'
          : 'Remove the gate', action: g ? 'Add a gate line'
          : 'Remove the gate', now: false,
        project: { ...q, gate: { ...q.gate, enabled: g } }
      }
    ]
  }
  if (card === 'fridge') {
    const n = p.fridge.nodes
    const cold = n[n.length - 1]
    if (!cold) return []
    const rest = n.slice(0, -1)
    const sum = rest.reduce((a, x) => a + x.dB, 0)
    return [10, 20, 30, 40].map(dB => ({
      id: 'fridge-' + dB, label: trim(sum + dB, 4) + ' dB in all',
      action: 'Cold attenuator ' + dB + ' dB', now: cold.dB === dB,
      project: {
        ...p, fridge: { ...p.fridge, nodes: [...rest,
          { ...cold, dB }] }
      }
    }))
  }
  return []
}

// A choice is compatible if no rule fails that held before it.
export function choices(s: Store, card: CardId): Choice[] {
  const p = s.history.project
  const patch = s.now().patch
  const failing = (q: Project): Map<string, string> => new Map(
    review({ project: q, study: s.studyOf(q), mother: null, patch })
      .filter(i => i.state === 'fail')
      .map(i => [i.id, i.message]))
  const before = failing(p)
  return drafts(p, card).map(c => {
    const bad = c.now ? [] : [...failing(c.project)]
      .filter(([id]) => !before.has(id))
    return { ...c, breaks: bad[0]?.[1] ?? '' }
  })
}

// Pixels from a point to row i of a fan whose corner is at o.
export function toRow(at: Pt, o: Pt, i: number): number {
  const y = o[1] + i * (ROW + GAP)
  const dx = Math.max(o[0] - at[0], 0, at[0] - o[0] - FAN)
  const dy = Math.max(y - at[1], 0, at[1] - y - ROW)
  return Math.hypot(dx, dy)
}

// The held choice stays until the pointer is well clear of it.
// Ties go by compatibility, then distance, then id.
export function snap(
  list: readonly Choice[], at: Pt, o: Pt, held: string | null
): Choice | null {
  const all = list.map((c, i) => ({ c, d: toRow(at, o, i) }))
  const h = all.find(x => x.c.id === held)
  if (h && h.d <= HOLD) return h.c
  return all.filter(x => x.d <= SNAP).sort((a, b) =>
    Number(a.c.breaks !== '') - Number(b.c.breaks !== '') ||
    a.d - b.d || (a.c.id < b.c.id ? -1 : 1))[0]?.c ?? null
}
