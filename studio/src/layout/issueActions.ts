// One proposed edit per rule.  Each returns a new project, or the
// reason why nothing can be proposed.
import type { Kernel } from '../kernel/host'
import { cpw } from '../kernel/physics'
import { DECKS, legalSpace, legalWidth } from '../model/deck'
import * as C from '../model/commands'
import type { Project, Pt } from '../model/schema'
import { eng, snap } from '../model/units'
import { FIELD } from './cells'
import { depth, hull, segmentToPolygon, toPolygon } from './polygon'
import { mapPoint } from './register'
import type { Facts, Group, Issue } from './rules'

export type Repair =
  | { project: Project; label: string }
  | { reason: string }

type Ctx = Facts & { kernel: Kernel }

const done = (project: Project, label: string): Repair =>
  ({ project, label })

// Closest grid center whose whole opening is safe.
export function nearestContact(
  own: readonly Pt[], other: readonly Pt[], at: Pt, half: number,
  U: number
): Pt | null {
  let best: Pt | null = null
  let d = Infinity
  const x0 = Math.min(...own.map(p => p[0]))
  const x1 = Math.max(...own.map(p => p[0]))
  const y0 = Math.min(...own.map(p => p[1]))
  const y1 = Math.max(...own.map(p => p[1]))
  for (let x = Math.ceil(x0 / 500) * 500; x <= x1; x += 500) {
    for (let y = Math.ceil(y0 / 500) * 500; y <= y1; y += 500) {
      const r = (x - at[0]) ** 2 + (y - at[1]) ** 2
      if (r >= d) continue
      const c: Pt[] = [
        [x - half, y - half], [x + half, y - half],
        [x + half, y + half], [x - half, y + half]
      ]
      if (c.some(p => depth(own, p[0], p[1]) < U)) continue
      if (toPolygon(other, x, y) < half + U) continue
      if (c.some((p, i) => segmentToPolygon(other, p,
        c[(i + 1) % 4] as Pt) < U)) continue
      best = [x, y]
      d = r
    }
  }
  return best
}

function contact(c: Ctx): Repair {
  const q = c.patch
  const p = c.project
  if (!q?.reg.Hinv) return { reason: 'Register the photo first' }
  const top = q.traces.find(t => t.role === 'top')?.ring
  const bottom = q.traces.find(t => t.role === 'bottom')?.ring
  if (!top || !bottom) return { reason: 'Trace both plates first' }
  const deck = DECKS[p.stack.patchDeckId]
  let next = p
  for (const x of q.contacts) {
    if (x.own_nm >= 0 && x.foreign_nm >= 0) continue
    const at = nearestContact(x.port === 'T' ? top : bottom,
      hull(x.port === 'T' ? bottom : top), x.at,
      p.patch.opening_nm / 2, q.reg.U_nm)
    if (!at) {
      return { reason: 'No part of this tab is wide enough.  ' +
        'Trace it again or pick a smaller opening.' }
    }
    next = C.setTarget2(next, x.port, mapPoint(q.reg.Hinv, at))
  }
  const need = Math.max(deck.line_nm,
    deck.placement_nm * Math.SQRT2)
  if (p.patch.capture_nm < p.patch.opening_nm + 2 * need) {
    const g = 2 * deck.grid_nm
    next = C.setPatch(next, {
      capture_nm: Math.ceil((p.patch.opening_nm + 2 * need) / g) * g
    })
  }
  return done(next, 'Move the opening onto its tab')
}

function shiftBack(c: Ctx): Repair {
  const m = c.mother
  if (!m) return { reason: 'The geometry check is still running' }
  const p = c.project
  const place = { ...p.placement }
  for (const g of ['dut', 'witness', 'coupon'] as Group[]) {
    const e = m.extents[g]
    const move = (lo: number, hi: number, i: 0 | 1): number =>
      lo < FIELD[i] ? FIELD[i] - lo
        : hi > FIELD[i + 2 as 2 | 3] ? FIELD[i + 2 as 2 | 3] - hi
          : 0
    place[g] = [
      place[g][0] + move(e[0], e[2], 0),
      place[g][1] + move(e[1], e[3], 1)
    ]
  }
  return done({ ...p, placement: place }, 'Move the part back')
}

export function repair(id: Issue['id'], c: Ctx): Repair {
  const p = c.project
  const deck = DECKS[p.stack.deckId]
  switch (id) {
    case '01': return shiftBack(c)
    case '02': {
      const e = DECKS[p.stack.patchDeckId]
      const g = deck.grid_nm
      const at = (o: [number, number]): [number, number] =>
        [snap(o[0], g), snap(o[1], g)]
      return done({
        ...p, line: {
          ...p.line, W_nm: legalWidth(p.line.W_nm, deck),
          S_nm: legalSpace(p.line.S_nm, deck)
        },
        placement: {
          dut: at(p.placement.dut), witness: at(p.placement.witness),
          coupon: at(p.placement.coupon)
        },
        patch: {
          ...p.patch, width_nm: legalWidth(p.patch.width_nm, e),
          opening_nm: legalWidth(p.patch.opening_nm, e)
        }
      }, 'Round edges to the tool')
    }
    case '03': return done({
      ...p, placement: { dut: [0, 0], witness: [0, 0],
        coupon: [0, 0] }
    }, 'Put the stock parts back')
    case '04': {
      let best = p.line.S_nm
      let err = Infinity
      for (let s = Math.max(2000, deck.space_nm); s <= 30000;
        s += Math.max(deck.grid_nm, 100)) {
        const z = cpw(c.kernel, {
          W: p.line.W_nm * 1e-9, S: s * 1e-9,
          Hs: p.stack.wafer.thickness_m,
          t: p.stack.film.thickness_m, er: p.stack.wafer.er,
          Lc: p.stack.film.sheet_H, Lg: p.stack.film.sheet_H
        }).Z
        const e = Math.abs(z - p.intent.Zreq_ohm)
        const tie = Math.abs(e - err) < 1e-9 &&
          Math.abs(s - p.line.S_nm) < Math.abs(best - p.line.S_nm)
        if (e < err - 1e-9 || tie) {
          best = s
          err = e
        }
      }
      if (err / p.intent.Zreq_ohm > 0.1) {
        return { reason: 'No gap from 2 to 30 \u00b5m reaches this ' +
          'impedance at this width' }
      }
      return done(C.setLine(p, { S_nm: best }), 'Match the gap')
    }
    case '05': {
      const d = DECKS[p.stack.deckId]
      const need = p.line.W_nm + 2 * p.line.S_nm +
        Math.max(10000, d.line_nm)
      const q = need > 130000
        ? C.setLine(p, { W_nm: 12000, S_nm: 6000 }) : p
      if (p.line.l_nm !== null) {
        return done(C.setLine(q, { l_nm: c.study.spec.l_nm }),
          'Use the nearest length')
      }
      const m = c.study.design.mode ?? c.study.witness.mode
      const f = m ? m.f0 : c.study.cross.v /
        (4e-9 * c.study.spec.l_nm)
      return done(C.setLine(C.setTarget(q,
        Math.round(f / 1e6) * 1e6), { l_nm: c.study.spec.l_nm }),
      'Use the nearest length')
    }
    case '06': {
      if (p.line.couplerId !== null || p.line.l_nm !== null) {
        return done(C.setLine(p, { couplerId: null, l_nm: null }),
          'Pick the closest coupler')
      }
      // The best stock cell is already in place, so the request
      // moves to what it gives.
      const m = c.study.design.mode
      if (!m) return { reason: 'No design resonance to compare' }
      const bw = m.ke / (2 * Math.PI)
      if (Math.abs(bw / p.intent.externalBW_Hz - 1) > 0.15) {
        return done(C.setBandwidth(p, Number(bw.toPrecision(3))),
          'Ask for ' + eng(bw, 'Hz', 3))
      }
      const f = p.intent.tuneTo === 'control'
        ? c.study.witness.mode?.f0 ?? m.f0 : m.f0
      return done(C.setTarget(p, Math.round(f / 1e6) * 1e6),
        'Aim at ' + eng(f, 'Hz', 4))
    }
    case '07': return done(C.setLine(p, { pins: 'off' }),
      'Turn the holes off')
    case '08': {
      const r = c.patch?.reg.reasons[0]
      const s = r === 'checks' ? { checks_px: [] }
        : r === 'key' ? { key_px: null, marks_px: [] }
          : { marks_px: [], key_px: null, checks_px: [] }
      return done(C.setPatch(C.setStamp(p, s), {
        imageHash: p.stamp.imageHash
      }), 'Clear the suspect clicks')
    }
    case '09': return contact(c)
    case '10': {
      const w = p.patch.waypoints
      if (w.T.length + w.B.length + w.G.length === 0) {
        return { reason: 'No open corridor is left.  Move a ' +
          'contact, or retrace the obstacle.' }
      }
      return done(C.setPatch(p, {
        waypoints: { T: [], B: [], G: [] }
      }), 'Route around it')
    }
    case '11': return done({
      ...p, gate: { ...p.gate, enabled: false },
      probes: { ...p.probes, gate: false },
      patch: {
        ...p.patch, waypoints: { ...p.patch.waypoints, G: [] }
      }
    }, 'Continue without the gate')
    case '12': return done(C.fixSubstrate(p), 'Change substrate')
    case '13': return done({
      ...C.fixContact(p),
      assumptions: p.assumptions.includes(BRIDGE_NOTE)
        ? p.assumptions : [...p.assumptions, BRIDGE_NOTE]
    }, 'Bridge the contact')
    case '14': return done({
      ...C.setField(p, 0), pump: { ...p.pump, kind: 'off' },
      assumptions: [...p.assumptions, 'The requested ' +
        p.intent.field_T + ' T is kept as the long-term goal']
    }, 'Study it at zero field')
    case '15': return p.device.Ib_A !== 0
      ? done(C.setDevice(p, { Ib_A: 0 }), 'Set the bias to zero')
      : { reason: 'Measure the field response or a mode spectrum ' +
        'before using one small junction here' }
    case '16': return done({
      ...p, package: {
        ...p.package, anchored: true,
        bonds: p.package.bonds.map(b => ({
          ...b, arc_m: Math.min(b.arc_m, 0.8e-3),
          returns: Math.max(2, b.returns)
        })),
        viaPitch_m: Math.min(p.package.viaPitch_m, Math.floor(
          299792458 / Math.sqrt(p.package.erBoard) /
          (20 * p.package.fMax_Hz) / 5e-5) * 5e-5)
      }
    }, 'Shorten the bonds')
    case '17': return done({
      ...p, traveler: { ...p.traveler, mode: 'rehearsal' }
    }, 'Switch to coupon rehearsal')
    case '18': return done({
      ...p, pump: { ...p.pump, kind: 'off' },
      fridge: {
        ...p.fridge, nodes: p.fridge.nodes.map(n =>
          ['n4', 'n100', 'n15'].includes(n.id)
            ? { ...n, dB: Math.max(20, n.dB) } : n)
      }
    }, 'Make it a dry run')
    default: return { reason: 'This check has no automatic edit' }
  }
}

export const BRIDGE_NOTE =
  'The 0.2 m\u03a9 joint is a hypothesis until a contact coupon'
