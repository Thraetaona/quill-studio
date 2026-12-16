// Values, Model, Process and Evidence for the selected part.
import { coupler } from '../layout/cells'
import { ranked } from '../layout/rules'
import type { Issue } from '../layout/rules'
import * as Cmd from '../model/commands'
import { DECKS } from '../model/deck'
import { FILMS, WAFERS } from '../model/materials'
import { story } from '../model/presets'
import { KIND_TEXT, pdfLink, SOURCES } from '../model/provenance'
import type { Kind, Port, Project, Pt } from '../model/schema'
import { dbm, eng, pretty, trim } from '../model/units'
import { WARN } from '../kernel/abi'
import { recipeChain } from '../io/traveler'
import { badge, entry, kv, segmented } from './controls'
import { button, h } from './dom'
import type { Child } from './dom'
import { cardOf } from './bench'
import type { Bench } from './bench'
import { PORT_NAME } from '../model/schema'
import { MARK_NAMES, wantedPorts } from './stamp'
import type { Live, Store, Tab } from './store'

const TABS: [Tab, string][] = [
  ['values', 'Values'], ['model', 'Model'],
  ['process', 'Process'], ['evidence', 'Evidence']
]

type Group = 'dut' | 'witness' | 'coupon'

function groupOf(part: string): Group {
  return part === 'coupon' ? 'coupon'
    : part === 'short' || part.endsWith('-wit') ? 'witness'
      : 'dut'
}

interface Row {
  name: string
  value: string
  kind: Kind
  note: string
}

const row = (
  name: string, value: string, kind: Kind, note = ''
): Row => ({ name, value, kind, note })

const show = (r: Row): Child => kv(r.name, r.value,
  KIND_TEXT[r.kind] + (r.note ? '.  ' + r.note : ''))

const sci = (x: number | null | undefined, unit: string): string =>
  x === null || x === undefined ? 'unknown'
    : x.toExponential(4) + ' ' + unit

// SI value beside the entry unit of every number.
function rowsOf(l: Live, part: string): Row[] {
  const { p, s } = l
  const now = l.wired ?? s
  const out: Row[] = []
  const line = part === '' || /^(line|coupler|short)/.test(part)
  if (line) {
    const wit = part === 'short' || part.endsWith('-wit')
    const m = wit ? now.witness : now.device
    const L = wit ? s.spec.witness_l_nm : s.spec.l_nm
    out.push(
      row('Length', trim(L / 1e6, 6) + ' mm', p.mother.status ===
        'frozen' ? 'design' : 'calculated', sci(L * 1e-9, 'm')),
      row('Impedance', trim(s.cross.Z, 5) + ' \u03a9',
        'calculated', 'From the cross section'),
      row('Wave speed', eng(s.cross.v, 'm/s', 5), 'calculated',
        trim(s.cross.alphaK * 100, 3) + '% of the inductance is ' +
        'kinetic'),
      row('Film sheet', eng(p.stack.film.sheet_H, 'H/square', 3),
        'design', FILMS[p.stack.film.id]?.note ?? ''),
      row('Line Q', trim(p.line.Qline, 6), p.line.Qmeasured
        ? 'measured' : 'design', WAFERS[p.stack.wafer.id].note),
      row('Coupler', coupler(wit ? s.spec.witnessCouplerId
        : s.spec.couplerId).label + ', ' +
        eng(m.coupler.Cc_F, 'F', 3), 'published-model',
      'Simulated on another stack')
    )
    if (m.mode) {
      out.push(
        row('Resonance', trim(m.mode.f0 / 1e9, 7) + ' GHz',
          'calculated', sci(m.mode.f0, 'Hz')),
        row('Passive width', eng(m.mode.kappa / (2 * Math.PI),
          'Hz', 4), 'calculated', sci(m.mode.kappa, 'rad/s')),
        row('Port Q', trim(m.mode.Qex ?? NaN, 5), 'calculated'),
        row('Internal Q', m.mode.Qi === null ? 'unknown'
          : trim(m.mode.Qi, 5), 'calculated',
        'From chosen losses, not a measurement')
      )
    }
  }
  if (part === '' || /^(window|land|marks|vernier|junction)/
    .test(part)) {
    const d = p.device
    const j = now.junction
    if (d.kind === 'jj') {
      out.push(
        row('Critical current', eng(d.I1_A, 'A', 4),
          d.I1_A === null ? 'unknown' : 'design'),
        row('Junction inductance', eng(j?.LJ, 'H', 5),
          j ? 'calculated' : 'unknown', now.junctionReason),
        row('Plasma frequency', j?.wp ? eng(j.wp / (2 * Math.PI),
          'Hz', 4) : 'unknown', j?.wp ? 'calculated' : 'unknown'),
        row('Pearl length', eng(j?.LambdaP, 'm', 3), j?.LambdaP
          ? 'calculated' : 'unknown', j?.LambdaP ? ''
          : 'Needs the flake depth and thickness')
      )
    } else if (d.kind === 'strip') {
      out.push(row('Strip inductance', eng(d.strip_H, 'H', 4),
        'published-measured', 'Z p. 12, device D6'))
    }
    out.push(
      row('Both leads', eng(now.lead_H, 'H', 5),
        now.leadSource === 'routed' ? 'calculated' : 'design',
        now.leadSource === 'routed' ? 'From the routed wires'
          : 'A trial value until a wire is routed'),
      row('Contact loss', eng(d.Rc_ohm, '\u03a9', 4), 'design',
        'Both contacts together'),
      row('Junction area', trim(d.area_m2 * 1e12, 4) +
        ' \u00b5m\u00b2', 'design')
    )
  }
  if (part === '' || /^launch/.test(part)) {
    out.push(
      row('Launch inductance', eng(p.line.Lbond_H, 'H', 3),
        'design', 'About 1 nH per mm of bond'),
      row('Photons at the chip', trim(s.n_device, 4),
        'calculated', 'Thermal, at the resonance')
    )
  }
  if (part === '' || part === 'crosses') {
    out.push(
      row('Field along the film', trim(s.Bpar_T, 5) + ' T',
        'calculated'),
      row('Field through the film', eng(s.Bperp_T, 'T', 4),
        'calculated', 'From the tilt'),
      row('One flux quantum per hole', eng(s.Bmatch_T, 'T', 4),
        s.Bmatch_T === null ? 'unknown' : 'calculated',
        s.Bmatch_T === null ? 'No holes in this design' : '')
    )
  }
  return out
}

function editors(s: Store, l: Live, part: string): Child {
  const { p } = l
  const out: Child[] = []
  const line = part === '' || /^(line|coupler|short)/.test(part)
  if (line) {
    out.push(
      entry(s, {
        id: 'i-W', label: 'Center width', unit: '\u00b5m',
        value: p.line.W_nm / 1e3, min: 0.5, max: 100,
        set: (q, v) => Cmd.setLine(q, { W_nm: Math.round(v * 1e3) })
      }),
      entry(s, {
        id: 'i-S', label: 'Gap', unit: '\u00b5m',
        value: p.line.S_nm / 1e3, min: 0.5, max: 100,
        set: (q, v) => Cmd.setLine(q, { S_nm: Math.round(v * 1e3) })
      }),
      entry(s, {
        id: 'i-l', label: 'Length', unit: 'mm',
        value: l.s.spec.l_nm / 1e6, min: 1, max: 12, digits: 7,
        set: (q, v) => Cmd.setLine(q, { l_nm: Math.round(v * 1e6) })
      }),
      entry(s, {
        id: 'i-Q', label: 'Line Q', unit: '',
        value: p.line.Qline, min: 1, max: 1e9,
        set: (q, v) => Cmd.setLine(q,
          { Qline: v, Qmeasured: false })
      })
    )
  }
  if (/^(window|land|marks|vernier|junction)?$/.test(part) &&
    p.device.kind === 'jj') {
    const d = p.device
    out.push(
      entry(s, {
        id: 'i-I2', label: 'Second harmonic', unit: '\u00b5A',
        value: d.I2_A * 1e6, min: -100, max: 100,
        set: (q, v) => Cmd.setDevice(q, { I2_A: v * 1e-6 })
      }),
      entry(s, {
        id: 'i-d', label: 'Its phase', unit: 'rad',
        value: d.delta_rad, min: -Math.PI, max: Math.PI,
        set: (q, v) => Cmd.setDevice(q, { delta_rad: v })
      }),
      entry(s, {
        id: 'i-Ib', label: 'Bias current', unit: '\u00b5A',
        value: d.Ib_A * 1e6, min: -1000, max: 1000,
        set: (q, v) => Cmd.setDevice(q, { Ib_A: v * 1e-6 })
      }),
      entry(s, {
        id: 'i-CJ', label: 'Junction capacitance', unit: 'fF',
        value: d.CJ_F * 1e15, min: 0, max: 1e5,
        set: (q, v) => Cmd.setDevice(q, { CJ_F: v * 1e-15 })
      }),
      entry(s, {
        id: 'i-Rc', label: 'Contact loss', unit: 'm\u03a9',
        value: d.Rc_ohm * 1e3, min: 0, max: 1e8,
        set: (q, v) => Cmd.setDevice(q, { Rc_ohm: v * 1e-3 })
      }),
      d.I2_A === 0 ? button('Try two harmonics', () => {
        const q = s.history.project
        const note = 'The second harmonic is illustrative'
        s.commit('edit', 'Try two harmonics', {
          ...Cmd.setDevice(q,
            { I2_A: 0.15e-6, delta_rad: Math.PI / 3 }),
          assumptions: q.assumptions.includes(note)
            ? q.assumptions : [...q.assumptions, note]
        }, true)
      }, { class: 'fix' }) : null
    )
  }
  if (part === '' || part === 'crosses') {
    out.push(entry(s, {
      id: 'i-tilt', label: 'Field tilt', unit: 'deg',
      value: p.intent.tilt_rad * 180 / Math.PI, min: 0, max: 90,
      set: (q, v) => Cmd.setTilt(q, v * Math.PI / 180)
    }))
  }
  if (/^launch/.test(part)) {
    const i = part.endsWith('wit') ? 1 : 0
    const b = p.package.bonds[i]
    if (b) {
      const put = (
        q: Project, x: Partial<typeof b>
      ): Project => ({
        ...q, package: {
          ...q.package, bonds: q.package.bonds.map((y, n) =>
            n === i ? { ...y, ...x } : y)
        }
      })
      out.push(
        entry(s, {
          id: 'i-arc', label: 'Bond length', unit: 'mm',
          value: b.arc_m * 1e3, min: 0.1, max: 10,
          set: (q, v) => put(q, { arc_m: v * 1e-3 })
        }),
        entry(s, {
          id: 'i-ret', label: 'Ground bonds', unit: '',
          value: b.returns, min: 0, max: 20,
          set: (q, v) => put(q, { returns: Math.round(v) })
        })
      )
    }
  }
  if (part && part !== 'crosses' && l.p.activeStage === 'build') {
    const g = groupOf(part)
    for (const i of [0, 1] as const) {
      out.push(entry(s, {
        id: 'i-p' + i, label: i ? 'Move up' : 'Move right',
        unit: '\u00b5m', value: p.placement[g][i] / 1e3, min: -5000,
        max: 5000, set: (q, v) => {
          const o: [number, number] = [...q.placement[g]]
          const u = DECKS[q.stack.deckId].grid_nm
          o[i] = Math.round(v * 1e3 / u) * u
          return { ...q, placement: { ...q.placement, [g]: o } }
        }
      }))
    }
  }
  return out
}

// Typed coordinates for every click and bend on the photo.
function photoFields(s: Store, l: Live): Child {
  const { p } = l
  const st = p.stamp
  const pair = (
    id: string, name: string, at: Pt, unit: string, scale: number,
    set: (q: Project, v: Pt) => Project
  ): Child => h('div', { class: 'field', key: id },
    h('span', { class: 'small' }, name),
    ([0, 1] as const).map(i => entry(s, {
      id: id + i, label: i ? 'y' : 'x', unit, digits: 7,
      value: at[i] / scale, min: -1e6, max: 1e6, set: (q, v) => {
        const z: Pt = [at[0], at[1]]
        z[i] = v * scale
        return set(q, z)
      }
    })))
  const swap = <T>(a: readonly T[], i: number, v: T): T[] =>
    a.map((x, n) => n === i ? v : x)
  const ways = wantedPorts(p).flatMap((port: Port) =>
    p.patch.waypoints[port].map((w, i) => pair('w' + port + i,
      'Bend ' + (i + 1) + ', ' + PORT_NAME[port] + ' wire', w,
      '\u00b5m', 1000, (q, v) => Cmd.setWaypoints(q, port,
        swap(q.patch.waypoints[port], i,
          [Math.round(v[0]), Math.round(v[1])])))))
  return [
    st.marks_px.map((m, i) => pair('m' + i, 'The ' + MARK_NAMES[i],
      m, 'px', 1, (q, v) => Cmd.setStamp(q,
        { marks_px: swap(q.stamp.marks_px, i, v) }))),
    st.key_px ? pair('key', 'The ' + MARK_NAMES[4], st.key_px,
      'px', 1, (q, v) => Cmd.setStamp(q, { key_px: v })) : null,
    st.checks_px.map((m, i) => pair('c' + i, 'The ' +
      MARK_NAMES[5 + i], m, 'px', 1, (q, v) => Cmd.setStamp(q,
      { checks_px: swap(q.stamp.checks_px, i, v) }))),
    wantedPorts(p).map(port => {
      const t = p.patch.targets[port]
      return t ? pair('t' + port, 'Contact, ' + PORT_NAME[port], t,
        'px', 1, (q, v) => Cmd.setTarget2(q, port, v)) : null
    }),
    ways,
    wantedPorts(p).filter(x => p.patch.targets[x]).map(port =>
      button('Add a bend to the ' + PORT_NAME[port] + ' wire',
        () => {
          const q = s.history.project
          const w = q.patch.waypoints[port]
          const at: Pt = port === 'G' ? [0, -55000]
            : [port === 'T' ? -50000 : 50000, 12000]
          s.commit('route', 'Add a bend', Cmd.setWaypoints(q, port,
            [...w, at]))
        }, { class: 'tiny' }))
  ]
}

function values(s: Store, l: Live, b: Bench): Child {
  const photo = l.p.activeStage === 'stamp' &&
    l.p.stamp.source !== 'none'
  const part = s.ui.part ?? ''
  return [
    photo ? photoFields(s, l) : [
      editors(s, l, part),
      h('div', { class: 'rows' }, rowsOf(l, part).map(show))
    ],
    photo ? null : h('div', null, h('h3', null, 'Parts'),
      h('div', { class: 'parts' }, l.model.parts.map(q =>
        button(q.label, () => {
          const card = cardOf(q.id)
          s.set({
            part: q.id, ...(card && l.p.activeStage === 'build'
              ? { card } : {})
          })
          b.focus(q.id)
        }, {
          class: 'tiny', key: q.id,
          'aria-pressed': String(part === q.id)
        }))))
  ]
}

// ----- model -----

const eq = (text: string): Child => h('div', { class: 'eq' }, text)

function model(s: Store, l: Live): Child {
  const now = l.wired ?? l.s
  const { p } = l
  const c = now.cross
  const m = now.device.mode
  const j = now.junction
  const d = now.device
  const flags: string[] = []
  const w = c.warnings | (m?.warnings ?? 0) | (j?.warnings ?? 0)
  if (w & WARN.extrapolated) {
    flags.push('An input is outside the range of its formula')
  }
  if (w & WARN.approximate) {
    flags.push('A geometric approximation is in use')
  }
  flags.push(...now.pump.flags)
  if (p.device.fieldModel === 'none' && p.intent.field_T > 0) {
    flags.push('The field does not act on the device here')
  }
  const b = now.pump.budget
  const bare = m ? m.ke / m.kappa : null
  const ki = m ? m.ki / (2 * Math.PI) : 0
  return [
    h('h3', null, 'Line'),
    eq("Z = sqrt(L'/C')\n  = sqrt(" +
      (1 / (c.C * c.v * c.v)).toExponential(4) + ' / ' +
      c.C.toExponential(4) + ')\n  = ' + trim(c.Z, 6) + ' ohm'),
    eq("v = 1/sqrt(L' C') = " + c.v.toExponential(5) + ' m/s\n' +
      'quarter wave v/(4 l) = ' + trim(c.v / (4 * d.line.l) / 1e9,
      6) + ' GHz'),
    p.device.kind === 'jj' ? [
      h('h3', null, 'Junction'),
      j ? eq('I = I1 sin(phi) + I2 sin(2 phi + delta)\n' +
        'D1 = dI/dphi = ' + j.D1.toExponential(4) + ' A at phi = ' +
        trim(j.phi0, 4) + '\nLJ = Phi0/(2 pi D1) = ' +
        eng(j.LJ, 'H', 5).replace('\u00b5', 'u') +
        '\nIc+ = ' + j.IcPlus.toExponential(3) + ', Ic- = ' +
        j.IcMinus.toExponential(3) + ' A')
        : h('p', { class: 'small amber' }, now.junctionReason + '.')
    ] : null,
    h('h3', null, 'Reflection'),
    eq('rL = (ZL - Z)/(ZL + Z),  q = rL exp(-2 gamma l)\n' +
      'S11 = [(Zs-R0)(1-q) + Z(1+q)] /\n' +
      '      [(Zs+R0)(1-q) + Z(1+q)]\n' +
      'resonance at 1 - re q = 0'),
    m ? [
      eq('f0 = ' + trim(m.f0 / 1e9, 8) + ' GHz\n' +
        'kappa/2pi = ' + trim(m.kappa / (2e6 * Math.PI), 5) +
        ' MHz\n  port     ' + trim(m.ke / (2e6 * Math.PI), 5) +
        ' MHz\n  internal ' + trim(ki / 1e6, 5) + ' MHz' +
        '\n  contact  ' + trim(m.kc / (2e6 * Math.PI), 4) +
        ' MHz\n1/Ql = 1/Qex + 1/Qi = 1/' + trim(m.Ql, 5)),
      button('Match the dip', () => {
        const q = Cmd.matchDip(s.history.project, now)
        const after = s.studyOf(q).device.mode
        s.commit('edit', 'Match the dip', q)
        if (after) {
          s.note('Port ' + eng(after.ke / (2 * Math.PI), 'Hz', 3) +
            ' against internal ' + eng(after.ki / (2 * Math.PI),
            'Hz', 3) + ', the closest stock coupler', true)
        }
      }, { class: 'fix', disabled: !(ki > 0) })
    ] : h('p', { class: 'small red' }, 'No usable resonance.  ' +
      d.reason + '.'),
    m && p.device.kind === 'jj' && m.K !== null ? [
      h('h3', null, 'Kerr'),
      eq('p = LJ/Ltot = ' + trim(m.p, 4) + '\nphi_zpf = ' +
        m.phiZpf.toExponential(3) + '\ng3/2pi = ' +
        eng(m.g3 / (2 * Math.PI), 'Hz', 3).replace('\u00b5', 'u') +
        '\nK = 12 (g4 - 5 g3^2/w0)\nK/2pi = ' +
        eng(m.K / (2 * Math.PI), 'Hz', 4).replace('\u00b5', 'u'))
    ] : null,
    h('h3', null, 'Pump'),
    segmented<Project['pump']['kind']>('Scenario', p.pump.kind, [
      ['off', 'Off'], ['4wm', '4-wave'], ['3wm', '3-wave']
    ], v => s.commit('edit', 'Pump ' + v, {
      ...s.history.project, pump: { ...p.pump, kind: v }
    })),
    p.pump.kind === 'off' ? null : entry(s, {
      id: 'i-g', label: 'g / kappa', unit: '',
      value: p.pump.gOverKappa, min: 0, max: 0.6,
      set: (q, v) => ({ ...q, pump: { ...q.pump, gOverKappa: v } })
    }),
    now.pump.state === 'ok' ? h('div', { class: 'rows' },
      kv('Signal gain', trim(now.pump.gain_dB as number, 4) + ' dB'),
      kv('Pumped width', eng(now.pump.bandwidth_Hz, 'Hz', 4)),
      kv('Gain times width', eng(now.pump.gbp_Hz, 'Hz', 4)),
      kv('1 dB compression', now.pump.p1_W === null
        ? 'unavailable' : trim(dbm(now.pump.p1_W), 4) + ' dBm',
      'Detuning estimate.  No depletion, heating or ' +
        'intermodulation'))
      : h('p', { class: 'small amber' }, now.pump.reason + '.'),
    bare !== null ? [
      h('h3', null, 'Entanglement budget'),
      h('div', { class: 'rows' },
        kv('Port share of the loss', trim(bare, 5),
          'Weak-pump limit of the rate over g'),
        b ? kv('Rate over g at this pump', trim(b.ratio, 5),
          'Vacuum benchmark, PRA Eq. rext') : null,
        b ? kv('Limit at threshold', trim(b.atThreshold, 5)) : null)
    ] : null,
    flags.length ? h('div', null, flags.map(x =>
      h('p', { class: 'small amber' }, x + '.'))) : null
  ]
}

// ----- process -----

const STATE: Record<Issue['state'], string> = {
  pass: 'Passes', fail: 'Needs work', pending: 'Needs evidence',
  off: 'Not used'
}

// Neutral names for checks that are not failing.
const TOPIC: Record<string, string> = {
  '01': 'Parts inside the saw line', '02': 'Edges for the tool',
  '03': 'Connected pads', '04': 'Line impedance',
  '05': 'Line length', '06': 'Coupler strength',
  '07': 'Vortex holes', '08': 'Photo registration',
  '09': 'Contact openings', '10': 'Wire routes',
  '11': 'Gate line', '12': 'Substrate loss',
  '13': 'Contact loss', '14': 'Field range',
  '15': 'Junction size', '16': 'Ground return',
  '17': 'Process recipe', '18': 'Cryogenic sweep'
}

export function issueView(s: Store, i: Issue): Child {
  const live = i.state === 'fail'
  return h('div', {
    class: 'issue', key: i.id, 'data-state': i.state,
    'data-level': i.severity
  },
  h('div', { class: 'row' }, h('b', { class: 'grow' },
    i.id + '  ' + (live ? i.message : TOPIC[i.id] ?? '')),
  badge(i.acknowledged && live ? 'Accepted' : STATE[i.state])),
  i.detail && i.state !== 'pass' ? h('p', { class: 'small' },
    i.detail + '.') : null,
  i.measured !== null && i.limit !== null ? h('p', {
    class: 'small soft'
  }, 'Now ' + trim(i.measured, 5) + ', limit ' +
    trim(i.limit, 5) + ' ' + i.unit) : null,
  h('div', { class: 'row' },
    i.fix && live ? button(i.fix, () => s.applyFix(i),
      { class: 'tiny fix' }) : null,
    live && i.severity === 'warn' && !i.acknowledged
      ? button('Accept this', () => {
        s.commit('accept', 'Accept check ' + i.id,
          Cmd.acknowledge(s.history.project, i.ackKey))
      }, { class: 'tiny' }) : null,
    h('small', { class: 'soft' }, i.sources.map(x => x[0] + ' p. ' +
      x[1]).join(', '))))
}

function process(s: Store, l: Live): Child {
  const list = ranked(l.issues)
  const n = list.filter(i => i.state === 'fail').length
  const deck = DECKS[l.p.stack.deckId]
  return [
    h('p', { class: 'small' }, n ? n + ' of 18 checks need work.'
      : 'No check is failing.'),
    list.map(i => issueView(s, i)),
    h('h3', null, 'First mask tool'),
    segmented('Profile', l.p.stack.deckId, [
      ['P', 'Optical'], ['L', 'Writer'], ['E', 'E-beam']
    ], v => s.commit('edit', 'Mask tool ' + v, {
      ...s.history.project, stack: {
        ...s.history.project.stack, deckId: v
      }
    })),
    h('p', { class: 'small soft' }, deck.name + '.  ' + deck.status),
    h('h3', null, 'Cleanroom steps'),
    h('div', { class: 'rows' }, recipeChain(l.p).map(r =>
      kv(r.id + '  ' + r.verb, r.timer_s ? r.timer_s + ' s'
        : 'no timer'))),
    button('Open the traveler', () => s.set({ sheet: 'traveler' }))
  ]
}

// ----- evidence -----

const BESIDE = typeof location !== 'undefined' &&
  /jj_builder_library\/studio\/dist\//.test(
    decodeURI(location.pathname))

// The whole library entry, with a hash check on a chosen copy.
export function sourceView(s: Store, key: string, pages: number[]):
  Child {
  const x = SOURCES[key]
  if (!x) return null
  const page = pages[0] ?? 1
  const link = BESIDE ? pdfLink(key, page) : null
  return h('div', { class: 'kv', key: 'src-' + key },
    h('span', { class: 'small' }, key + ', ' + (pages.length > 1
      ? 'pp. ' : 'p. ') + pages.join(', ')),
    h('span', { class: 'row' },
      link ? h('a', {
        href: link, target: '_blank', rel: 'noopener'
      }, 'Open page') : button('Open my copy', () => {
        const i = document.getElementById('pdf-file') as
          HTMLInputElement | null
        if (!i) return
        i.dataset['key'] = key
        i.dataset['page'] = String(page)
        i.click()
      }, { class: 'tiny' }),
      button('Copy name', () => {
        navigator.clipboard?.writeText(x.file).then(() =>
          s.note('Copied'), () => s.note(x.file))
      }, { class: 'tiny' })),
    h('small', null, x.file + '.  ' + x.locator))
}

function evidence(s: Store, l: Live): Child {
  const t = story(l.p.storyId)
  const pages = new Map<string, Set<number>>()
  for (const x of t.published) {
    pages.set(x[2], (pages.get(x[2]) ?? new Set()).add(x[3]))
  }
  for (const i of l.issues) {
    if (i.state === 'off') continue
    for (const [k, n] of i.sources) {
      pages.set(k, (pages.get(k) ?? new Set()).add(n))
    }
  }
  return [
    h('p', { class: 'small' }, t.caution),
    h('h3', null, 'Published'),
    h('table', { class: 'table' }, h('tbody', null,
      t.published.map(x => h('tr', null, h('td', null, x[0]),
        h('td', null, pretty(x[1])),
        h('td', { class: 'soft' }, x[2] +
          ' p. ' + x[3]))))),
    h('h3', null, 'Chosen, not measured'),
    h('ul', { class: 'small' }, l.p.assumptions.map(x =>
      h('li', null, x + '.'))),
    h('h3', null, 'Sources'),
    h('div', { class: 'rows' }, [...pages].map(([k, n]) =>
      sourceView(s, k, [...n].sort((a, b) => a - b)))),
    h('h3', null, 'This program'),
    h('div', { class: 'rows' },
      kv('Build', s.build.id),
      kv('Source digest', s.build.digest.slice(0, 16)),
      kv('Heavy work runs in', s.x.mode === 'worker'
        ? 'a background worker' : 'this window', s.x.reason),
      kv('Kernel memory', '32 MiB fixed'),
      kv('Project revision', String(l.p.revision)))
  ]
}

export function inspectorView(s: Store, l: Live, b: Bench): Child {
  if (!s.ui.inspector) return null
  const t = s.ui.tab
  const name = l.model.parts.find(q => q.id === s.ui.part)?.label
  const body = t === 'values' ? values(s, l, b)
    : t === 'model' ? model(s, l)
      : t === 'process' ? process(s, l) : evidence(s, l)
  const step = (e: KeyboardEvent): void => {
    const i = TABS.findIndex(x => x[0] === t)
    const d = e.key === 'ArrowRight' ? 1
      : e.key === 'ArrowLeft' ? 3 : 0
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    const next = (TABS[(i + d) % 4] as [Tab, string])[0]
    s.set({ tab: next })
    document.getElementById('tab-' + next)?.focus()
  }
  return h('aside', {
    class: 'inspector', key: 'inspector', 'aria-label': 'Inspector'
  },
  h('div', { class: 'tabs', role: 'tablist' },
    TABS.map(([id, label]) => button(label, () =>
      s.set({ tab: id }), {
      id: 'tab-' + id, role: 'tab', 'aria-selected':
        String(id === t), tabindex: id === t ? 0 : -1,
      on: { keydown: step }
    })), h('span', { class: 'grow' }),
    button('Close', () => s.set({ inspector: false }),
      { class: 'plain' })),
  h('div', { class: 'page', key: 'page-' + t, role: 'tabpanel',
    'aria-labelledby': 'tab-' + t, tabindex: 0 },
  h('h2', null, t === 'values' && name ? name : t === 'values'
    ? 'This chip' : TABS.find(x => x[0] === t)?.[1] ?? ''),
  body))
}
