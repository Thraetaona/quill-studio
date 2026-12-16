// The five launch cards as complete projects.  Anything a source
// does not state is a scenario and is listed as an assumption.
import stories from '../assets/stories.json'
import { BRIDGE, FILMS, WAFERS, YANG_LAYERS } from './materials'
import type {
  Fridge, Patch, Project, Stamp, Traveler, Wafer
} from './schema'
import { DEG } from './units'

export interface Story {
  id: string
  title: string
  short: string
  point: string
  caution: string
  // Label, value, source key and PDF page.
  published: [string, string, string, number][]
  copies: string[]
}

export const STORIES = stories as unknown as Story[]

export function story(id: string): Story {
  const s = STORIES.find(x => x.id === id)
  if (!s) throw Error('Unknown story ' + id)
  return s
}

export const EMPTY_STAMP: Stamp = {
  source: 'none', scene: null, imageHash: null, width: 0,
  height: 0, quarterTurns: 0, mirrored: false, marks_px: [],
  key_px: null, checks_px: [], sigma_px: 0.5
}

export const EMPTY_PATCH: Patch = {
  motherHash: null, imageHash: null, traces: [], targets: {},
  waypoints: { T: [], B: [], G: [] }, width_nm: 3000,
  opening_nm: 4000, capture_nm: 8000, accepted: false
}

const FRIDGE: Fridge = {
  nodes: [
    { id: 'n300', label: '300 K', T_K: 300, dB: 0,
      part: 'VNA source' },
    { id: 'n50', label: '50 K', T_K: 50, dB: 0,
      part: 'Cable anchor' },
    { id: 'n4', label: '4 K', T_K: 4, dB: 20,
      part: 'Attenuator and filter' },
    { id: 'n100', label: '100 mK', T_K: 0.1, dB: 20,
      part: 'Attenuator' },
    { id: 'n15', label: '15 mK', T_K: 0.015, dB: 20,
      part: 'Attenuator, IR filter and circulator' }
  ],
  probe_W: 1e-9, duty: 1, limit_n: 0.01, limitsId: null,
  capacity_W: [null, null, null, null, null]
}

const TRAVELER: Traveler = { mode: 'practice', steps: [] }

export function wafer(id: Wafer['id']): Wafer {
  const w = WAFERS[id]
  return { id: w.id, er: w.er, thickness_m: w.thickness_m }
}

export function film(id: string): Project['stack']['film'] {
  const f = FILMS[id]
  if (!f) throw Error('Unknown film ' + id)
  return { id: f.id, thickness_m: f.thickness_m, sheet_H: f.sheet_H }
}

function base(id: string, name: string, storyId: string): Project {
  return {
    schema: 1, id, name, storyId, revision: 0, parent: null,
    purpose: 'design-study', activeStage: 'build',
    intent: {
      target_Hz: 5.5e9, externalBW_Hz: 15e6, field_T: 0,
      tilt_rad: 0.01 * DEG, Zreq_ohm: 50, tuneTo: 'device'
    },
    stack: {
      wafer: wafer('si-high'), film: film('nb'),
      bridge: { ...BRIDGE }, layers: [...YANG_LAYERS],
      deckId: 'P', patchDeckId: 'E', materialId: 'scenario',
      crossDielectric: true
    },
    line: {
      W_nm: 12000, S_nm: 6000, l_nm: null, couplerId: null,
      R0_ohm: 50, Lbond_H: 0.5e-9, Qline: 1e5, Qmeasured: false,
      eeOverride: null, pins: 'off', pinShape: 'square',
      pinStrip: false
    },
    device: {
      kind: 'jj', cardId: 'scenario', I1_A: 2e-6, I2_A: 0,
      delta_rad: 0, Ib_A: 0, CJ_F: 20e-15, Rp_ohm: 1e7,
      Rc_ohm: 2e-4, contact: 'superconducting', strip_H: 0,
      trialLead_H: 100e-12, area_m2: 40e-12, side_m: 10e-6,
      dSelf_m: null, dFlux_m: null, lambdaL_m: null,
      flake_m: null, fieldModel: 'none'
    },
    gate: {
      enabled: false, voltage_V: 0, Cgt_F: 0, Cgb_F: 0, Cg0_F: 0,
      Ggate_S: 0, table: [], filterChecked: false,
      insulatorQualified: false
    },
    probes: { kelvin: 'short', gate: false },
    placement: { dut: [0, 0], witness: [0, 0], coupon: [0, 0] },
    package: {
      bonds: [
        { id: 'DUT', arc_m: 0.8e-3, returns: 2 },
        { id: 'REF', arc_m: 0.8e-3, returns: 2 }
      ],
      viaPitch_m: 0.5e-3, erBoard: 3.66, fMax_Hz: 12e9,
      anchored: true
    },
    mother: {
      status: 'draft', revision: 0, spec: null,
      geometryHash: null, gdsHash: null
    },
    stamp: { ...EMPTY_STAMP }, patch: { ...EMPTY_PATCH },
    fridge: structuredClone(FRIDGE),
    pump: { kind: '4wm', gOverKappa: 0.4, calibrationId: null },
    runs: [], fits: [], cards: [], traveler: { ...TRAVELER },
    assumptions: [
      'Critical current 2 \u00b5A, CJ 20 fF and Rp 10 M\u03a9 are ' +
        'chosen',
      'The two leads total 100 pH until a wire is routed',
      'Coupler capacitances come from simulations of another stack',
      'Line Q of 100000 is a scenario'
    ],
    acknowledged: []
  }
}

export function preset(storyId: string, id: string): Project {
  const s = story(storyId)
  const p = base(id, s.short, storyId)
  if (storyId === 'diode') {
    return {
      ...p, intent: { ...p.intent, target_Hz: 5e9 },
      stack: { ...p.stack, wafer: wafer('si-lossy') },
      line: { ...p.line, Qline: 25 },
      device: { ...p.device, Rc_ohm: 50, contact: 'normal' },
      assumptions: [
        ...p.assumptions.slice(0, 3),
        'Line Q of 25 stands in for a lossy substrate',
        'A 50 \u03a9 feed-through stands in for a normal contact',
        'The line length comes from the low-loss 5 GHz reference'
      ]
    }
  }
  if (storyId === 'mit') {
    return {
      ...p,
      intent: {
        ...p.intent, target_Hz: 5.34e9, tuneTo: 'control'
      },
      stack: {
        ...p.stack, film: film('al'),
        layers: ['hBN cap', 'Few-layer NbSe2 strip', 'hBN']
      },
      device: {
        ...p.device, kind: 'strip', I1_A: null, strip_H: 274e-12,
        trialLead_H: 0, area_m2: 3.9e-6 * 8.6e-6, side_m: 8.6e-6
      },
      pump: { ...p.pump, kind: 'off' },
      assumptions: [
        'The 274 pH strip is copied from device D6',
        'The film sheet of 0.1 pH/square is a trial value',
        'This is a reflection design, the paper used a hanger'
      ]
    }
  }
  if (storyId === 'grenoble') {
    return {
      ...p,
      intent: {
        ...p.intent, target_Hz: 5.849e9, tuneTo: 'control'
      },
      stack: {
        ...p.stack,
        layers: ['hBN cap', 'Graphene weak link', 'hBN']
      },
      device: { ...p.device, I1_A: null },
      gate: { ...p.gate, enabled: true, voltage_V: 15 },
      probes: { ...p.probes, gate: true },
      assumptions: [
        'The gate table is blank until you measure Ic(Vg)',
        'The line is tuned to its shorted control',
        'This CPW is not the published microstrip'
      ]
    }
  }
  if (storyId === 'field') {
    return {
      ...p, intent: { ...p.intent, field_T: 6 },
      stack: {
        ...p.stack, wafer: wafer('sapphire'), film: film('nbtin'),
        deckId: 'E'
      },
      line: { ...p.line, pins: 'fine' },
      assumptions: [
        ...p.assumptions,
        'The 4 pH/square NbTiN sheet is a trial value',
        'No junction, bridge or package is qualified at 6 T',
        'The field does not move the predicted resonance here'
      ]
    }
  }
  return p
}

// The scenario numbers a blank branch may borrow on request.
export function tryScenario(p: Project): Project {
  return {
    ...p, device: { ...p.device, I1_A: 2e-6 },
    gate: { ...p.gate, enabled: false },
    assumptions: [
      ...p.assumptions,
      'Critical current 2 \u00b5A borrowed from the QuILL scenario'
    ]
  }
}
