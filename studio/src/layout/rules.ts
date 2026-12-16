// Eighteen checks on plain facts.  A check never edits anything
// and never turns missing evidence into a pass.
import { DECKS } from '../model/deck'
import { PORT_NAME } from '../model/schema'
import type { MotherSpec, Project } from '../model/schema'
import type { Study } from '../model/derive'
import { eng, trim } from '../model/units'
import { WARN } from '../kernel/abi'
import { FIELD, HOST } from './cells'
import type { Rect } from './cells'
import { buildMother, motherLayers } from './mother'
import type { MotherModel } from './mother'
import type { PatchResult } from './patch'
import { WHY_TEXT } from './register'
import { measure } from './regions'
import type { Narrow } from './regions'
import { checkNets } from './topology'
import type { NetReport } from './topology'

// M first mask, P patch, R radio claim, T traveler, L live sweep.
export type Gate = 'M' | 'P' | 'R' | 'T' | 'L'
export type State = 'pass' | 'fail' | 'pending' | 'off'

export interface Issue {
  id: string
  gates: Gate[]
  severity: 'block' | 'warn'
  state: State
  message: string
  detail: string
  measured: number | null
  limit: number | null
  unit: string
  part: string
  // Die nm, or null for an issue without a place.
  at: [number, number] | null
  sources: [string, number][]
  fix: string | null
  // Identity of this warning at this measured value.
  ackKey: string
  acknowledged: boolean
}

export type Group = 'dut' | 'witness' | 'coupon'

// What the geometry job returns about one mother.
export interface MotherFacts {
  specKey: string
  extents: Record<Group, Rect>
  // Smallest distance to the saw street, negative outside.
  margin_nm: number
  worst: { group: Group; at: [number, number] }
  marks: number
  offGrid: number
  narrow: Narrow[]
  nets: NetReport
  holes: number
  holesTried: number
  holeSize_nm: number
  holeDensity_um2: number
  rects: number
  area: string
  legPitch_nm: number
  legNeed_nm: number
}

export const MARKS = 9 + 11

const groupOf = (part: string): Group =>
  part === 'coupon' ? 'coupon'
    : part === 'short' || part.endsWith('-wit') ? 'witness' : 'dut'

export function motherFacts(
  spec: MotherSpec, specKey: string
): { facts: MotherFacts; model: MotherModel; rects: Int32Array } {
  const m = buildMother(spec)
  const deck = DECKS[spec.deckId]
  const { region, narrow } = measure(motherLayers(m), {
    line: deck.line_nm, space: deck.space_nm
  })
  const wide = (): [number, number, number, number] =>
    [Infinity, Infinity, -Infinity, -Infinity]
  const ext = { dut: wide(), witness: wide(), coupon: wide() }
  let offGrid = 0
  let marks = 0
  for (const s of [...m.hot, ...m.marks]) {
    if (s.part === 'window') continue
    const e = ext[groupOf(s.part)]
    e[0] = Math.min(e[0], s.r[0])
    e[1] = Math.min(e[1], s.r[1])
    e[2] = Math.max(e[2], s.r[2])
    e[3] = Math.max(e[3], s.r[3])
    if (s.r.some(x => x % deck.grid_nm !== 0)) offGrid++
  }
  for (const s of m.cuts) {
    const ok = s.r[0] >= FIELD[0] && s.r[1] >= FIELD[1] &&
      s.r[2] <= FIELD[2] && s.r[3] <= FIELD[3]
    if (ok) marks++
  }
  // Two arms per cross, one key and two check squares.
  marks += m.marks.filter(s => s.part === 'marks' &&
    Math.abs((s.r[0] + s.r[2]) / 2 - m.host[0]) <= 100000 &&
    Math.abs((s.r[1] + s.r[3]) / 2 - m.host[1]) <= 100000).length
  let margin = Infinity
  let worst: MotherFacts['worst'] = { group: 'dut', at: [0, 0] }
  for (const g of ['dut', 'witness', 'coupon'] as const) {
    const e = ext[g]
    const d = [
      e[0] - FIELD[0], e[1] - FIELD[1], FIELD[2] - e[2],
      FIELD[3] - e[3]
    ]
    const k = d.indexOf(Math.min(...d))
    if ((d[k] as number) < margin) {
      margin = d[k] as number
      worst = {
        group: g, at: [
          k === 0 ? e[0] : k === 2 ? e[2] : (e[0] + e[2]) / 2,
          k === 1 ? e[1] : k === 3 ? e[3] : (e[1] + e[3]) / 2
        ]
      }
    }
  }
  return {
    model: m, rects: region.rects,
    facts: {
      specKey, extents: ext, margin_nm: margin, worst, marks,
      offGrid, narrow, nets: checkNets(region.rects, m.seeds),
      holes: m.pins.holes.length, holesTried: m.pins.tried,
      holeSize_nm: m.pins.size_nm,
      holeDensity_um2: m.pins.density_um2,
      rects: region.rects.length / 4, area: region.area.toString(),
      legPitch_nm: 130000,
      legNeed_nm: spec.W_nm + 2 * spec.S_nm +
        Math.max(10000, deck.line_nm)
    }
  }
}

export interface Facts {
  project: Project
  study: Study
  // Null while the geometry job runs.
  mother: MotherFacts | null
  // Null before a photo or while the route job runs.
  patch: PatchResult | null
}

type Found = Partial<Pick<Issue, 'detail' | 'measured' | 'limit' |
  'unit' | 'part' | 'at' | 'fix' | 'severity'>> & { state: State }

interface Rule {
  id: string
  gates: Gate[]
  severity: 'block' | 'warn'
  message: string
  sources: [string, number][]
  check(f: Facts): Found
}

const PASS: Found = { state: 'pass' }
const um = (x: number): string => trim(x / 1000, 4) + ' \u00b5m'
const pct = (x: number): string => trim(100 * x, 3) + '%'
const host = (p: Project): [number, number] => [
  HOST[0] + p.placement.dut[0], HOST[1] + p.placement.dut[1]
]

// Maximum photo-to-mask deviation allowed for this claim.
function field14(f: Facts): Found {
  const p = f.project
  if (p.intent.field_T === 0) return PASS
  const { Bperp_T: b, Bmatch_T: m } = f.study
  if (p.line.pins !== 'off' && m !== null && b > m) {
    return {
      state: 'fail', measured: b, limit: m, unit: 'T',
      detail: 'The perpendicular field exceeds one flux quantum ' +
        'per hole', fix: 'Study it at zero field'
    }
  }
  return {
    state: 'fail', measured: p.intent.field_T, limit: 0, unit: 'T',
    detail: 'No film, contact, flake or package here is qualified ' +
      'in field.  The tilt alone puts ' + eng(b, 'T', 4) +
      ' through the film',
    fix: 'Study it at zero field'
  }
}

export const RULES: readonly Rule[] = [
  {
    id: '01', gates: ['M'], severity: 'block',
    message: 'This part meets the saw street.',
    sources: [['Z', 23], ['KO', 3], ['KT', 49]],
    check({ mother: m }) {
      if (!m) return { state: 'pending', detail: 'Checking' }
      if (m.margin_nm < 0) {
        return {
          state: 'fail', measured: m.margin_nm / 1000, limit: 0,
          unit: '\u00b5m', part: m.worst.group, at: m.worst.at,
          detail: 'It reaches ' + um(-m.margin_nm) +
            ' past the 80 \u00b5m border', fix: 'Move it back'
        }
      }
      if (m.marks < MARKS) {
        return {
          state: 'fail', measured: m.marks, limit: MARKS,
          unit: 'shapes', part: 'crosses', at: [200000, 4800000],
          detail: 'A die or window mark is missing',
          fix: 'Move it back'
        }
      }
      return PASS
    }
  },
  {
    id: '02', gates: ['M', 'P'], severity: 'block',
    message: 'The tool cannot resolve this edge.',
    sources: [['GO', 2], ['H', 51]],
    check({ project: p, mother: m, patch: q }) {
      const d = DECKS[p.stack.deckId]
      const e = DECKS[p.stack.patchDeckId]
      const w = p.patch.width_nm
      const thin = Math.min(w, p.patch.opening_nm)
      if (q && (thin < e.line_nm || w % (2 * e.grid_nm) !== 0)) {
        return {
          state: 'fail', measured: thin / 1000,
          limit: e.line_nm / 1000, unit: '\u00b5m',
          part: 'bridge', at: host(p),
          detail: 'The bridge must be at least ' + um(e.line_nm) +
            ' wide on the ' + e.name + ' grid',
          fix: 'Round it to the tool'
        }
      }
      if (!m) return { state: 'pending', detail: 'Checking' }
      const n = m.narrow[0]
      if (n) {
        const lim = n.kind === 'space' ? d.space_nm : d.line_nm
        return {
          state: 'fail', measured: n.size / 1000,
          limit: lim / 1000, unit: '\u00b5m', part: 'line-dut',
          at: n.at,
          detail: (n.kind === 'space' ? 'A gap of ' : 'A line of ') +
            um(n.size) + ', the ' + d.name + ' tool needs ' +
            um(lim), fix: 'Round it to the tool'
        }
      }
      if (m.offGrid > 0) {
        return {
          state: 'fail', measured: m.offGrid, limit: 0,
          unit: 'shapes', part: 'line-dut', at: host(p),
          detail: m.offGrid + ' edges sit off the ' + d.grid_nm +
            ' nm grid', fix: 'Round it to the tool'
        }
      }
      return PASS
    }
  },
  {
    id: '03', gates: ['M'], severity: 'block',
    message: 'The wrong pads are connected.',
    sources: [['A', 3], ['KO', 4]],
    check({ mother: m }) {
      if (!m) return { state: 'pending', detail: 'Checking' }
      const s = m.nets.shorts[0]
      const o = m.nets.opens[0]
      if (s) {
        return {
          state: 'fail', measured: m.nets.shorts.length, limit: 0,
          unit: 'shorts', part: 'launch-dut', at: s.at,
          detail: s.a + ' touches ' + s.b,
          fix: 'Put the stock parts back'
        }
      }
      if (o) {
        return {
          state: 'fail', measured: m.nets.opens.length, limit: 0,
          unit: 'opens', part: 'launch-dut', at: o.at,
          detail: o.net + ' is broken here',
          fix: 'Put the stock parts back'
        }
      }
      return PASS
    }
  },
  {
    id: '04', gates: ['R'], severity: 'warn',
    message: 'This line needs a cross-section check.',
    sources: [['GO', 3], ['GA', 70]],
    check({ project: p, study: s }) {
      const z = p.intent.Zreq_ohm
      const off = Math.abs(s.cross.Z / z - 1)
      if (off > 0.1) {
        return {
          state: 'fail', measured: s.cross.Z, limit: z,
          unit: '\u03a9', part: 'line-dut',
          detail: 'The line is ' + trim(s.cross.Z, 4) +
            ' \u03a9, ' + pct(off) + ' from ' + z + ' \u03a9',
          fix: 'Match the gap'
        }
      }
      if (s.cross.warnings & WARN.extrapolated) {
        return {
          state: 'pending', part: 'line-dut',
          detail: 'The sheet formula is outside its stated range.' +
            '  Solve the cross section'
        }
      }
      return PASS
    }
  },
  {
    id: '05', gates: ['M'], severity: 'block',
    message: 'The line does not fit.',
    sources: [['KO', 5], ['GO', 3]],
    check({ study: s, mother: m }) {
      if (s.miss_nm !== 0) {
        return {
          state: 'fail', measured: s.miss_nm / 1000, limit: 0,
          unit: '\u00b5m', part: 'line-dut',
          detail: 'The nearest legal length is ' +
            um(s.spec.l_nm), fix: 'Use the nearest length'
        }
      }
      if (m && m.legPitch_nm < m.legNeed_nm) {
        return {
          state: 'fail', measured: m.legPitch_nm / 1000,
          limit: m.legNeed_nm / 1000, unit: '\u00b5m',
          part: 'line-dut', detail: 'The meander legs are too close',
          fix: 'Use the stock cross section'
        }
      }
      if (!s.design.mode) {
        return {
          state: 'fail', part: 'line-dut',
          detail: s.design.reason || 'No length reaches this target',
          fix: 'Use the nearest length'
        }
      }
      return PASS
    }
  },
  {
    id: '06', gates: ['R'], severity: 'warn',
    message: 'The coupler is an estimate.',
    sources: [['GO', 3], ['GO', 5]],
    check({ project: p, study: s }) {
      const m = s.design.mode
      if (!m) {
        return {
          state: 'pending', part: 'coupler-dut',
          detail: 'No design resonance to compare'
        }
      }
      const want = p.intent.externalBW_Hz
      const bw = m.ke / (2 * Math.PI)
      const off = Math.abs(bw / want - 1)
      // The control sets the length when it carries the target.
      const ref = p.intent.tuneTo === 'control'
        ? s.witness.mode?.f0 ?? m.f0 : m.f0
      const df = Math.abs(ref / p.intent.target_Hz - 1)
      if (off > 0.15) {
        return {
          state: 'fail', measured: bw / 1e6, limit: want / 1e6,
          unit: 'MHz', part: 'coupler-dut',
          detail: 'It gives ' + eng(bw, 'Hz', 3) + ', you asked for ' +
            eng(want, 'Hz', 3), fix: p.line.couplerId === null &&
            p.line.l_nm === null ? 'Ask for ' + eng(bw, 'Hz', 3)
            : 'Pick the closest coupler'
        }
      }
      if (df > 0.005) {
        return {
          state: 'fail', measured: ref / 1e9,
          limit: p.intent.target_Hz / 1e9, unit: 'GHz',
          part: 'line-dut',
          detail: 'It resonates ' + pct(df) + ' from the target',
          fix: p.line.couplerId === null && p.line.l_nm === null
            ? 'Aim at ' + eng(ref, 'Hz', 4)
            : 'Pick the closest coupler'
        }
      }
      return {
        state: 'pending', part: 'coupler-dut',
        detail: 'Cc comes from a published simulation of another ' +
          'stack.  Solve this cell or measure it'
      }
    }
  },
  {
    id: '07', gates: ['M'], severity: 'block',
    message: 'These holes cut the current path.',
    sources: [['KK', 4], ['KK', 5], ['BO', 2]],
    check({ project: p, mother: m }) {
      if (p.line.pins === 'off') return { state: 'off' }
      if (!m) return { state: 'pending', detail: 'Checking' }
      const d = DECKS[p.stack.deckId]
      if (m.holeSize_nm > 0 && m.holeSize_nm < d.line_nm) {
        return {
          state: 'fail', measured: m.holeSize_nm / 1000,
          limit: d.line_nm / 1000, unit: '\u00b5m', part: 'pins',
          detail: 'The ' + d.name + ' tool cannot print ' +
            um(m.holeSize_nm) + ' holes', fix: 'Turn the holes off'
        }
      }
      if (m.holes === 0) {
        return {
          state: 'fail', measured: 0, limit: 1, unit: 'holes',
          part: 'pins', detail: 'No hole fits beside this line',
          fix: 'Turn the holes off'
        }
      }
      return PASS
    }
  },
  {
    id: '08', gates: ['P'], severity: 'block',
    message: 'Check where the photo lands.',
    sources: [['BT', 85], ['KT', 49]],
    check({ project: p, patch: q }) {
      if (p.stamp.source === 'none') {
        return { state: 'pending', detail: 'No photo yet',
          part: 'marks' }
      }
      if (p.patch.imageHash !== null &&
        p.patch.imageHash !== p.stamp.imageHash) {
        return {
          state: 'fail', part: 'marks',
          detail: 'The outlines belong to another photo',
          fix: 'Clear the suspect clicks'
        }
      }
      if (!q) {
        return { state: 'pending', detail: 'Checking',
          part: 'marks' }
      }
      const r = q.reg.reasons[0]
      if (!r) return PASS
      const wait = r === 'marks' || r === 'key-missing' ||
        r === 'checks-missing'
      const tol = DECKS[p.stack.patchDeckId].check_nm
      const worst = r === 'key' ? q.reg.key_nm
        : r === 'checks' ? Math.max(...q.reg.checks_nm) : null
      return {
        state: wait ? 'pending' : 'fail', detail: WHY_TEXT[r],
        part: 'marks', at: host(p),
        measured: worst === null ? null : worst / 1000,
        limit: worst === null ? null : tol / 1000, unit: '\u00b5m',
        fix: wait ? null : 'Clear the suspect clicks'
      }
    }
  },
  {
    id: '09', gates: ['P'], severity: 'block',
    message: 'The opening might expose both plates.',
    sources: [['Z', 14], ['BT', 85]],
    check({ project: p, patch: q }) {
      if (!q || q.contacts.length === 0) {
        return { state: 'pending', part: 'window',
          detail: 'No contact chosen yet' }
      }
      for (const c of q.contacts) {
        const least = Math.min(c.own_nm, c.foreign_nm)
        const h = host(p)
        const at: [number, number] = [h[0] + c.at[0], h[1] + c.at[1]]
        if (least < 0) {
          return {
            state: 'fail', measured: least / 1000, limit: 0,
            unit: '\u00b5m', part: 'contact-' + c.port, at,
            detail: c.own_nm < c.foreign_nm
              ? 'The opening leaves its own tab by ' + um(-least)
              : 'The opening reaches the other plate by ' +
                um(-least),
            fix: 'Move it onto the tab'
          }
        }
        if (c.enclosure_nm < c.need_nm) {
          return {
            state: 'fail', measured: c.enclosure_nm / 1000,
            limit: c.need_nm / 1000, unit: '\u00b5m',
            part: 'contact-' + c.port, at,
            detail: 'The metal covers the opening by only ' +
              um(c.enclosure_nm), fix: 'Move it onto the tab'
          }
        }
      }
      return PASS
    }
  },
  {
    id: '10', gates: ['P'], severity: 'block',
    message: 'The bridge misses or shorts a pad.',
    sources: [['A', 2], ['Z', 5]],
    check({ project: p, patch: q }) {
      if (!q || q.missing.length || !q.reg.H) {
        return {
          state: 'pending', part: 'bridge',
          detail: q?.missing.length ? 'Waiting for ' + q.missing[0]
            : 'No route yet'
        }
      }
      const h = host(p)
      const b = q.blocked
      if (b) {
        return {
          state: 'fail', part: 'bridge',
          at: [h[0] + b.at[0], h[1] + b.at[1]],
          detail: 'The ' + PORT_NAME[b.port] +
            ' wire is stopped by ' +
            b.object, fix: 'Route around it'
        }
      }
      for (const w of q.wires) {
        if (w.slack_nm < 0) {
          const e = w.path[w.path.length - 1] as [number, number]
          return {
            state: 'fail', measured: w.slack_nm / 1000, limit: 0,
            unit: '\u00b5m', part: 'bridge',
            at: [h[0] + e[0], h[1] + e[1]],
            detail: 'The ' + PORT_NAME[w.port] + ' wire is ' +
              um(-w.slack_nm) + ' too close to ' + w.nearest,
            fix: 'Route around it'
          }
        }
      }
      return PASS
    }
  },
  {
    id: '11', gates: ['P', 'R'], severity: 'block',
    message: 'The gate could short or drain the signal.',
    sources: [['BS', 5], ['BS', 6]],
    check({ project: p }) {
      if (!p.gate.enabled && !p.probes.gate) return { state: 'off' }
      const why = !p.probes.gate
        ? 'The gate has no pad of its own'
        : !p.gate.insulatorQualified
          ? 'No measured insulator under this gate'
          : !p.gate.filterChecked
            ? 'No filter check through the signal, idler and pump'
            : ''
      return why ? {
        state: 'fail', detail: why, part: 'gate',
        at: [host(p)[0], 200000], fix: 'Continue without the gate'
      } : PASS
    }
  },
  {
    id: '12', gates: ['R'], severity: 'warn',
    message: 'The substrate can absorb the resonance.',
    sources: [['Z', 5], ['GO', 2]],
    check({ project: p }) {
      const Qex = p.intent.target_Hz / p.intent.externalBW_Hz
      const Q = p.line.Qline
      if (Q < 10 * Qex || p.stack.wafer.id === 'si-lossy') {
        return {
          state: 'fail', measured: Q, limit: 10 * Qex, unit: 'Q',
          part: 'line-dut',
          detail: 'Line Q is ' + trim(Q, 4) + ', this port needs ' +
            'above ' + trim(10 * Qex, 4), fix: 'Change substrate'
        }
      }
      return p.line.Qmeasured ? PASS : {
        state: 'pending', part: 'line-dut',
        detail: 'Line Q of ' + trim(Q, 6) +
          ' is a scenario until a spectator is measured'
      }
    }
  },
  {
    id: '13', gates: ['R'], severity: 'block',
    message: 'Too much power disappears at the joint.',
    sources: [['Y', 6], ['A', 3], ['A', 4]],
    check({ project: p, study: s }) {
      const m = s.device.mode
      const part = 'bridge'
      const at = host(p)
      const fix = p.device.Rc_ohm > 2e-4 ||
        p.device.contact === 'normal' ? 'Bridge the contact' : null
      if (p.device.contact === 'normal') {
        return {
          state: 'fail', measured: p.device.Rc_ohm, limit: 2e-4,
          unit: '\u03a9', part, at, fix,
          detail: 'A normal joint of ' + eng(p.device.Rc_ohm,
            '\u03a9', 3) + ' ends this ' + trim(s.cross.Z, 3) +
            ' \u03a9 line'
        }
      }
      if (!m) {
        return s.junctionReason ? {
          state: 'pending', part, at, detail: s.junctionReason
        } : {
          state: 'fail', part, at, detail: s.device.reason, fix
        }
      }
      if (m.kc >= m.ke) {
        return {
          state: 'fail', measured: m.kc / (2 * Math.PI),
          limit: m.ke / (2 * Math.PI), unit: 'Hz', part, at, fix,
          detail: 'The joint loses power faster than the port ' +
            'reads it'
        }
      }
      return PASS
    }
  },
  {
    id: '14', gates: ['R', 'L'], severity: 'block',
    message: 'This field is outside the tested stack.',
    sources: [['KK', 5], ['ZO', 3], ['JA', 6]],
    check: field14
  },
  {
    id: '15', gates: ['R'], severity: 'block',
    message: 'A single small junction cannot describe this state.',
    sources: [['FR', 1], ['SD', 2], ['D', 1]],
    check({ project: p, study: s }) {
      if (p.device.kind !== 'jj') return { state: 'off' }
      const part = 'junction'
      const at = host(p)
      const j = s.junction
      if (!j) {
        const bias = p.device.Ib_A !== 0
        return {
          state: bias ? 'fail' : 'pending', part, at,
          detail: s.junctionReason,
          fix: bias ? 'Set the bias to zero' : null
        }
      }
      if (j.lambdaJ !== null) {
        const r = p.device.side_m / j.lambdaJ
        if (r > 0.2) {
          return {
            state: 'fail', measured: r, limit: 0.2, unit: '',
            part, at, detail: 'The junction is ' + trim(r, 3) +
              ' screening lengths wide',
            fix: p.device.Ib_A !== 0 ? 'Set the bias to zero' : null
          }
        }
      }
      const m = s.device.mode
      if (m && j.wp !== null) {
        const r = 2 * Math.PI * m.f0 / j.wp
        if (r > 0.5) {
          return {
            state: 'fail', measured: r, limit: 0.5, unit: '', part,
            at, detail: 'The signal is ' + trim(r, 3) +
              ' of the junction plasma frequency', fix: null
          }
        }
      }
      if (p.intent.field_T > 0 && (p.device.dSelf_m === null ||
        p.device.dFlux_m === null)) {
        return {
          state: 'fail', part, at, fix: null,
          detail: 'The flux-carrying thickness is unknown in field'
        }
      }
      return PASS
    }
  },
  {
    id: '16', gates: ['T'], severity: 'warn',
    message: 'The return path may ring.',
    sources: [['W', 2], ['HU', 5], ['CH', 2]],
    check({ project: p }) {
      const k = p.package
      const part = 'launch-dut'
      const fix = 'Shorten the bonds'
      for (const b of k.bonds) {
        if (b.arc_m > 1e-3) {
          return {
            state: 'fail', measured: b.arc_m * 1e3, limit: 1,
            unit: 'mm', part, fix, detail: 'The ' + b.id +
              ' bond is ' + eng(b.arc_m, 'm', 3) + ' long'
          }
        }
        if (b.returns < 2) {
          return {
            state: 'fail', measured: b.returns, limit: 2,
            unit: 'bonds', part, fix, detail: 'The ' + b.id +
              ' launch needs a ground bond on each side'
          }
        }
      }
      // Speed of light over sqrt(er) over twenty samples.
      const lim = 299792458 / Math.sqrt(k.erBoard) /
        (20 * k.fMax_Hz)
      if (k.viaPitch_m > lim) {
        return {
          state: 'fail', measured: k.viaPitch_m * 1e3,
          limit: lim * 1e3, unit: 'mm', part, fix,
          detail: 'Board vias are ' + eng(k.viaPitch_m, 'm', 3) +
            ' apart'
        }
      }
      if (!k.anchored) {
        return {
          state: 'fail', part, fix,
          detail: 'The chip ground is not tied to the board'
        }
      }
      return PASS
    }
  },
  {
    id: '17', gates: ['T'], severity: 'block',
    message: 'This recipe has no verified transfer.',
    sources: [['Y', 6], ['A', 2], ['Z', 24], ['BT', 89]],
    check({ project: p }) {
      const bad = p.traveler.steps.find(s => s.state === 'failed')
      if (bad) {
        return {
          state: 'fail', part: 'bridge', detail: 'Step ' + bad.id +
            ' failed and needs a decision',
          fix: 'Switch to coupon rehearsal'
        }
      }
      return {
        state: p.traveler.mode === 'approved' ? 'fail' : 'pending',
        part: 'bridge',
        detail: 'No etch rate, mill endpoint or hold time is ' +
          'qualified for this stack',
        fix: p.traveler.mode === 'rehearsal' ? null
          : 'Switch to coupon rehearsal'
      }
    }
  },
  {
    id: '18', gates: ['L'], severity: 'block',
    message: 'The sweep is outside the verified setup.',
    sources: [['KP', 7], ['KP', 9], ['F', 5], ['BS', 4]],
    check({ project: p, study: s }) {
      const lim = p.fridge.limit_n
      const part = 'launch-dut'
      const fix = 'Make it a dry run'
      if (s.n_device > lim) {
        return {
          state: 'fail', measured: s.n_device, limit: lim,
          unit: 'photons', part, fix,
          detail: 'The line delivers ' + trim(s.n_device, 3) +
            ' thermal photons, above ' + lim
        }
      }
      for (const [i, x] of s.stages.entries()) {
        const cap = p.fridge.capacity_W[i]
        if (cap !== null && cap !== undefined && x.heat > cap) {
          return {
            state: 'fail', measured: x.heat, limit: cap, unit: 'W',
            part, fix, detail: (p.fridge.nodes[i]?.label ?? '') +
              ' takes ' + eng(x.heat, 'W', 3)
          }
        }
      }
      if (p.pump.kind !== 'off' && p.pump.calibrationId === null) {
        return {
          state: 'pending', part, fix,
          detail: 'The pump path has no calibration'
        }
      }
      return {
        state: 'pending', part, fix: null,
        detail: 'Live use needs an approved instrument profile'
      }
    }
  }
]

export function review(f: Facts): Issue[] {
  return RULES.map((r): Issue => {
    const x = r.check(f)
    const key = r.id + '@' + (x.measured === null ||
      x.measured === undefined ? x.detail ?? ''
      : x.measured.toPrecision(6))
    return {
      id: r.id, gates: r.gates, severity: x.severity ?? r.severity,
      state: x.state, message: r.message, detail: x.detail ?? '',
      measured: x.measured ?? null, limit: x.limit ?? null,
      unit: x.unit ?? '', part: x.part ?? '', at: x.at ?? null,
      sources: r.sources, fix: x.fix ?? null, ackKey: key,
      acknowledged: f.project.acknowledged.includes(key)
    }
  })
}

// Failing first, then blockers, then rule order.
export function ranked(l: readonly Issue[]): Issue[] {
  const w = (i: Issue): number =>
    (i.state === 'fail' ? 0 : i.state === 'pending' ? 4 : 8) +
    (i.acknowledged ? 2 : 0) + (i.severity === 'block' ? 0 : 1)
  return [...l].sort((a, b) => w(a) - w(b) || (a.id < b.id ? -1 : 1))
}

// Reasons one output is not ready.  Warnings need a disposition.
export function blockers(
  l: readonly Issue[], gate: Gate
): Issue[] {
  return l.filter(i => i.gates.includes(gate) && (i.severity ===
    'block' ? i.state === 'fail' || i.state === 'pending'
    : i.state === 'fail' && !i.acknowledged))
}
