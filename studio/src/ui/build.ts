// The Build dock.  Each card holds only its own few controls.
import * as Cmd from '../model/commands'
import { FILMS, WAFERS } from '../model/materials'
import { tryScenario } from '../model/presets'
import type { PinKind, Project, Wafer } from '../model/schema'
import { eng, trim } from '../model/units'
import { coupler } from '../layout/cells'
import { button, h } from './dom'
import type { Child } from './dom'
import { check, choose, entry, segmented, slider } from
  './controls'
import type { CardId, Live, Store } from './store'

export interface CardView {
  id: CardId
  title: string
  value: string
  body: () => Child
}

export function frozenNote(p: Project): Child {
  return p.mother.status === 'frozen' ? h('p', {
    class: 'small soft'
  }, 'The first mask is frozen.  A change here starts a new ' +
    'branch.') : null
}

function field(s: Store, l: Live): Child {
  const { p } = l
  return [
    slider(s, {
      id: 'field-B', label: 'Field along the film', unit: 'T',
      value: p.intent.field_T, min: 0, max: 6, step: 0.01,
      digits: 3, set: Cmd.setField
    }),
    h('p', { class: 'small soft' }, p.intent.field_T === 0
      ? 'No field.  Vortices and flux are not in play.'
      : 'A tilt of ' + trim(p.intent.tilt_rad * 180 / Math.PI, 3) +
        '\u00b0 puts ' + eng(l.s.Bperp_T, 'T', 4) +
        ' through the film.' + (p.device.fieldModel === 'none'
        ? '  No field model is selected, so the resonance stays.'
        : ''))
  ]
}

function film(s: Store, l: Live): Child {
  const { p } = l
  return [
    choose('film-id', 'Film', p.stack.film.id, Object.values(FILMS)
      .map(f => [f.id, f.name + ', ' + eng(f.thickness_m, 'm', 3)]),
    v => {
      s.commit('edit', 'Film ' + (FILMS[v]?.name ?? v),
        Cmd.setFilm(s.history.project, v))
    }),
    choose<Wafer['id']>('wafer-id', 'Substrate', p.stack.wafer.id,
      Object.values(WAFERS).map(w => [w.id, w.name]), v => {
        s.commit('edit', 'Substrate ' + WAFERS[v].name,
          Cmd.setWafer(s.history.project, v, WAFERS[v].Q))
      }),
    segmented<PinKind>('Vortex holes', p.line.pins, [
      ['off', 'Off'], ['optical', '3 \u00b5m'],
      ['fine', '0.3 \u00b5m']
    ], v => {
      s.commit('edit', 'Vortex holes ' + v,
        Cmd.setLine(s.history.project, { pins: v }))
    }),
    p.line.pins === 'off' ? null : h('p', { class: 'small soft' },
      l.facts ? l.facts.holes.toLocaleString('en-US') + ' holes, ' +
        trim(l.facts.holeDensity_um2, 3) + ' per \u00b5m\u00b2'
        : 'Placing holes'),
    frozenNote(p)
  ]
}

function line(s: Store, l: Live): Child {
  const { p } = l
  const c = coupler(l.s.spec.couplerId)
  const fixed = p.line.l_nm !== null
  const draft = p.mother.status !== 'frozen'
  return [
    slider(s, {
      id: 'line-f', label: 'Frequency', unit: 'GHz',
      value: p.intent.target_Hz / 1e9, min: 4, max: 8, step: 0.001,
      digits: 4, set: (q, v) => Cmd.setTarget(q, v * 1e9)
    }),
    slider(s, {
      id: 'line-bw', label: 'Port bandwidth', unit: 'MHz',
      value: p.intent.externalBW_Hz / 1e6, min: 0.02, max: 80,
      step: 1.01, log: true, digits: 3,
      set: (q, v) => Cmd.setBandwidth(q, v * 1e6)
    }),
    h('p', { class: 'small soft' }, 'Coupler ' + c.label + ', ' +
      'line ' + trim(l.s.spec.l_nm / 1e6, 5) + ' mm' +
      (fixed ? ', length held' : '')),
    fixed && draft ? button('Tune line to target', () => {
      s.commit('edit', 'Tune line to target', Cmd.setTarget(
        s.history.project, p.intent.target_Hz))
    }, { class: 'fix' }) : null,
    frozenNote(p)
  ]
}

function device(s: Store, l: Live): Child {
  const { p } = l
  const d = p.device
  const put = (text: string, x: Partial<Project['device']>): void =>
    void s.commit('edit', text, Cmd.setDevice(s.history.project, x))
  return [
    choose<Project['device']['kind']>('device-kind', 'Line end',
      d.kind, [['jj', 'Josephson junction'],
        ['strip', 'Superconducting strip'],
        ['short', 'Permanent short']],
      v => put('Line end ' + v, { kind: v })),
    d.kind === 'short' ? null : segmented<'superconducting' |
      'normal'>('Contact', d.contact === 'normal' ? 'normal'
      : 'superconducting', [['superconducting', 'Bridged'],
      ['normal', 'Normal metal']], v => {
      if (v === 'normal') {
        put('Normal contact', { contact: 'normal', Rc_ohm: 50 })
      } else {
        s.commit('edit', 'Bridge the contact',
          Cmd.fixContact(s.history.project))
      }
    }),
    d.kind === 'jj' ? entry(s, {
      id: 'device-Ic', label: 'Critical current', unit: '\u00b5A',
      value: d.I1_A === null ? null : d.I1_A * 1e6, min: 0.01,
      max: 1000, set: (q, v) => Cmd.setDevice(q,
        { I1_A: v * 1e-6 })
    }) : null,
    d.kind === 'strip' ? entry(s, {
      id: 'device-Ls', label: 'Strip inductance', unit: 'pH',
      value: d.strip_H * 1e12, min: 0, max: 1e5,
      set: (q, v) => Cmd.setDevice(q, { strip_H: v * 1e-12 })
    }) : null,
    l.s.junctionReason && d.kind === 'jj' ? [
      h('p', { class: 'small amber' }, l.s.junctionReason + '.'),
      d.I1_A === null ? button('Try Q assumptions', () => {
        s.commit('edit', 'Try Q assumptions',
          tryScenario(s.history.project))
      }, { class: 'fix' }) : null
    ] : null,
    h('p', { class: 'small soft' }, p.stack.layers.join(' / '))
  ]
}

function probes(s: Store, l: Live): Child {
  const { p } = l
  return [
    h('p', { class: 'small' }, 'Two microwave launches.  The ' +
      'spectator ends in a permanent short, so it shows what the ' +
      'line alone does.'),
    segmented<'short' | 'contact'>('DC coupon', p.probes.kelvin, [
      ['short', 'Film bar'], ['contact', 'Contact test']
    ], v => {
      s.commit('edit', 'DC coupon ' + v, Cmd.setProbes(
        s.history.project, { kelvin: v }))
    }),
    check('Gate line', p.probes.gate, v => {
      const q = Cmd.setProbes(s.history.project, { gate: v })
      s.commit('edit', v ? 'Add a gate line' : 'Remove the gate',
        { ...q, gate: { ...q.gate, enabled: v } })
    }),
    p.probes.gate ? entry(s, {
      id: 'gate-V', label: 'Gate voltage', unit: 'V',
      value: p.gate.voltage_V, min: -100, max: 100,
      set: (q, v) => ({ ...q, gate: { ...q.gate, voltage_V: v } })
    }) : null,
    frozenNote(p)
  ]
}

function fridge(s: Store, l: Live): Child {
  const { p } = l
  const cold = p.fridge.nodes[p.fridge.nodes.length - 1]
  return [
    h('p', { class: 'small' }, trim(l.s.n_device, 3) +
      ' thermal photons reach the chip at ' +
      eng(cold?.T_K ?? null, 'K', 3) + '.'),
    p.fridge.nodes.filter(n => n.dB > 0 || n.T_K < 10)
      .map(n => entry(s, {
        id: 'att-' + n.id, label: n.label, unit: 'dB', value: n.dB,
        min: 0, max: 60, set: (q, v) => ({
          ...q, fridge: {
            ...q.fridge, nodes: q.fridge.nodes.map(m =>
              m.id === n.id ? { ...m, dB: v } : m)
          }
        })
      })),
    button('Open the wiring sheet', () => s.set({
      sheet: 'card', step: 'wiring'
    }))
  ]
}

export function buildCards(s: Store, l: Live): CardView[] {
  const { p } = l
  const d = p.device
  return [
    {
      id: 'field', title: 'Field',
      value: trim(p.intent.field_T, 3) + ' T',
      body: () => field(s, l)
    },
    {
      id: 'film', title: 'Film',
      value: FILMS[p.stack.film.id]?.name ?? p.stack.film.id,
      body: () => film(s, l)
    },
    {
      id: 'line', title: 'Line',
      value: trim(p.intent.target_Hz / 1e9, 4) + ' GHz',
      body: () => line(s, l)
    },
    {
      id: 'device', title: 'Device',
      value: d.kind === 'strip' ? 'Strip' : d.kind === 'short'
        ? 'Short' : p.stack.layers.some(x => /NiI2/.test(x))
          ? '4 ML NiI2' : 'Graphene',
      body: () => device(s, l)
    },
    {
      id: 'probes', title: 'Probes',
      value: p.probes.gate ? '2 + DC + gate' : '2 + DC',
      body: () => probes(s, l)
    },
    {
      id: 'fridge', title: 'Fridge',
      value: eng(p.fridge.nodes[p.fridge.nodes.length - 1]?.T_K ??
        null, 'K', 3),
      body: () => fridge(s, l)
    }
  ]
}
