// Files for a new ADS 2027 library.  The netlist lines follow the
// JJ3 order seen in the installed amplifier example, two electrical
// pins and then the phase node.
import { csvTable } from '../data/csv'
import { londonDepth } from '../kernel/physics'
import { coupler } from '../layout/cells'
import { buildMother } from '../layout/mother'
import { LANDING, PAD } from '../layout/patch'
import type { PatchResult } from '../layout/patch'
import type { Study } from '../model/derive'
import type { Port, Project } from '../model/schema'
import { trim } from '../model/units'
import { EM_POLICY, MOTHER_POLICY, PATCH_POLICY, readGds } from
  './gdsRead'

type Cell = string | number | null

export interface LayerRole {
  layer: number
  name: string
  pass: 'mother' | 'patch'
  purpose: string
  operation: string
  polarity: string
  print: boolean
}

export const ROLES: readonly LayerRole[] = [
  { layer: 1, name: 'BASE', pass: 'mother', print: true,
    purpose: 'Retained superconducting film', operation: 'etch',
    polarity: 'metal is drawn' },
  { layer: 2, name: 'HOLE_GUIDE', pass: 'mother', print: false,
    purpose: 'Vortex pinning holes', operation: 'none',
    polarity: 'guide' },
  { layer: 3, name: 'MARK_GUIDE', pass: 'mother', print: false,
    purpose: 'Crosses, key, checks and vernier',
    operation: 'none', polarity: 'guide' },
  { layer: 4, name: 'HOST', pass: 'mother', print: false,
    purpose: 'Hosting window', operation: 'none',
    polarity: 'guide' },
  { layer: 5, name: 'DICE', pass: 'mother', print: false,
    purpose: 'Saw border', operation: 'none', polarity: 'guide' },
  { layer: 6, name: 'PORT', pass: 'mother', print: false,
    purpose: 'Port datums', operation: 'none', polarity: 'guide' },
  { layer: 20, name: 'OPEN_HBN', pass: 'patch', print: true,
    purpose: 'Openings in the hBN cap', operation: 'etch',
    polarity: 'removed area is drawn' },
  { layer: 21, name: 'BRIDGE', pass: 'patch', print: true,
    purpose: 'Superconducting bridges and landings',
    operation: 'deposit and lift off',
    polarity: 'metal is drawn' },
  { layer: 22, name: 'GATE', pass: 'patch', print: true,
    purpose: 'Gate metal', operation: 'deposit and lift off',
    polarity: 'metal is drawn' },
  { layer: 24, name: 'REF', pass: 'patch', print: false,
    purpose: 'Outlines of the mother marks', operation: 'none',
    polarity: 'guide' }
]

const EM_ROWS: readonly [string, number][] = [
  ['cond drawing', 1], ['2_cond drawing', 21],
  ['3_cond drawing', 22], ['boundary drawing', 90],
  ['keepout drawing', 91], ['2_keepout drawing', 92],
  ['3_keepout drawing', 93]
]

function present(data: Uint8Array, policy = EM_POLICY): Set<number> {
  return new Set(readGds(data, policy).polygons.map(p => p.layer))
}

// One line per layer that the EM stream really holds.
export function layerMap(em: Uint8Array): string {
  const on = present(em)
  return EM_ROWS.filter(r => on.has(r[1]))
    .map(r => r[0] + ' ' + r[1] + ' 0\n').join('')
}

export function maskLayerMap(
  mother: Uint8Array, patch: Uint8Array | null
): string {
  const on = present(mother, MOTHER_POLICY)
  if (patch) {
    for (const l of present(patch, PATCH_POLICY)) on.add(l)
  }
  return ROLES.filter(r => on.has(r.layer))
    .map(r => r.name + ' drawing ' + r.layer + ' 0\n').join('')
}

export function maskLayers(
  p: Project, mother: Uint8Array, patch: Uint8Array | null
): string {
  const on = present(mother, MOTHER_POLICY)
  if (patch) {
    for (const l of present(patch, PATCH_POLICY)) on.add(l)
  }
  const rows: Cell[][] = [[
    'gds_layer', 'gds_datatype', 'role', 'file', 'purpose',
    'material', 'z_bottom_nm', 'z_top_nm', 'operation', 'polarity',
    'print'
  ]]
  const base = p.stack.film.thickness_m * 1e9
  const wire = p.stack.bridge.thickness_m * 1e9
  for (const r of ROLES) {
    if (!on.has(r.layer)) continue
    const m: [string, Cell, Cell] = r.layer === 1
      ? [p.stack.film.id, 0, base]
      : r.layer === 21 || r.layer === 22
        ? [p.stack.bridge.id, base, base + wire]
        : r.layer === 20 ? ['hBN', null, null] : ['', null, null]
    rows.push([
      r.layer, 0, r.name, r.pass === 'mother' ? 'mother_chip.gds'
        : 'flake_bridge_patch.gds', r.purpose, ...m, r.operation,
      r.polarity, r.print ? 'yes' : 'no'
    ])
  }
  return csvTable(rows)
}

const ascii = (s: string): string => s.replace(/\u00b5/g, 'u')
  .replace(/[^\x20-\x7e]/g, '?')

const ASSUMED = 'assumed'
const REPORTED = 'calculated'

// Blank values keep their reason in the status column.
export function parameters(p: Project, s: Study): string {
  const rows: Cell[][] = [[
    'id', 'role', 'name', 'value_si', 'unit_si', 'display_value',
    'ads_unit', 'source', 'status'
  ]]
  let n = 0
  const put = (
    role: string, name: string, value: number | null, unit: string,
    scale: number, ads: string, source: string, status: string
  ): void => {
    n++
    rows.push([
      'p' + String(n).padStart(2, '0'), role, name, value, unit,
      value === null ? null : Number((value * scale)
        .toPrecision(12)), ads, source, status
    ])
  }
  const { spec, device: d } = s
  const w = p.stack.wafer
  const f = p.stack.film
  const b = p.stack.bridge
  const m = d.mode
  const why = d.reason || 'no isolated resonance'
  put('mother', 'W', spec.W_nm * 1e-9, 'm', 1e6, 'um', 'mask',
    'drawn')
  put('mother', 'S', spec.S_nm * 1e-9, 'm', 1e6, 'um', 'mask',
    'drawn')
  put('mother', 'l_device', spec.l_nm * 1e-9, 'm', 1e6, 'um',
    'mask centerline', 'drawn')
  put('mother', 'l_witness', spec.witness_l_nm * 1e-9, 'm', 1e6,
    'um', 'mask centerline', 'drawn')
  put('substrate', 'H', w.thickness_m, 'm', 1e6, 'um', w.id,
    ASSUMED)
  put('substrate', 'er', w.er, '1', 1, '', w.id, ASSUMED)
  put('substrate', 'tan_delta', null, '1', 1, '', '',
    'unknown: no loss tangent was measured')
  const film = (
    role: string, x: typeof f, source: string
  ): void => {
    put(role, 'thickness', x.thickness_m, 'm', 1e9, 'nm', source,
      ASSUMED)
    put(role, 'Tc', null, 'K', 1, 'K', '',
      'unknown: record the film lot')
    put(role, 'Lsheet', x.sheet_H, 'H/square', 1e12, 'pH', source,
      ASSUMED)
    put(role, 'lambdaL', londonDepth(x.sheet_H, x.thickness_m), 'm',
      1e9, 'nm', 'local London inversion of Lsheet', REPORTED)
  }
  film('mother', f, f.id)
  film('bridge', b, b.id)
  if (p.probes.gate) film('gate', b, b.id)
  put('flake', 'lambdaL', p.device.lambdaL_m, 'm', 1e9, 'nm', '',
    p.device.lambdaL_m === null ? 'unknown: not measured' : ASSUMED)
  put('flake', 'thickness', p.device.flake_m, 'm', 1e9, 'nm', '',
    p.device.flake_m === null ? 'unknown: not measured' : ASSUMED)
  put('all', 'T', p.fridge.nodes[p.fridge.nodes.length - 1]?.T_K ??
    null, 'K', 1, 'K', 'wiring', 'planned')
  put('all', 'B', p.intent.field_T, 'T', 1, 'T', 'intent',
    'planned')
  put('line', 'Z0', s.cross.Z, 'Ohm', 1, 'Ohm', 'op 1', REPORTED)
  put('line', 'v', s.cross.v, 'm/s', 1, 'm/s', 'op 1', REPORTED)
  put('line', 'alpha', d.line.alpha, 'Np/m', 1, 'Np/m',
    'line Q ' + p.line.Qline, p.line.Qmeasured ? 'measured'
      : ASSUMED)
  put('port', 'Cc', d.line.Cc, 'F', 1e15, 'fF', 'GO Table II, ' +
    ascii(coupler(spec.couplerId).label), 'published simulation of ' +
    'another stack')
  put('port', 'Cc_witness', s.witness.line.Cc, 'F', 1e15, 'fF',
    'GO Table II, ' + ascii(coupler(spec.witnessCouplerId).label),
    'published simulation of another stack')
  put('port', 'Lbond', p.line.Lbond_H, 'H', 1e9, 'nH', 'scenario',
    ASSUMED)
  put('device', 'Llead', s.lead_H, 'H', 1e12, 'pH',
    s.leadSource === 'routed' ? 'routed patch' : 'trial value',
    s.leadSource === 'routed' ? REPORTED : ASSUMED)
  put('device', 'Rc_total', p.device.Rc_ohm, 'Ohm', 1, 'Ohm',
    p.device.contact, ASSUMED)
  const jj = p.device.kind === 'jj'
  const noJJ = 'not applicable: no junction in this design'
  const j = s.junction
  put('device', 'LJ', j?.LJ ?? null, 'H', 1e12, 'pH', 'op 2',
    jj ? j ? REPORTED : 'unknown: ' + s.junctionReason : noJJ)
  put('device', 'Ic_plus', j?.IcPlus ?? null, 'A', 1e6, 'uA',
    'op 2', jj ? j ? REPORTED : 'unknown: ' + s.junctionReason
      : noJJ)
  put('device', 'Ic_minus', j?.IcMinus ?? null, 'A', 1e6, 'uA',
    'op 2', jj ? j ? REPORTED : 'unknown: ' + s.junctionReason
      : noJJ)
  put('device', 'I1', jj ? p.device.I1_A : null, 'A', 1e6, 'uA',
    'scenario', jj ? p.device.I1_A === null
      ? 'unknown: not measured' : ASSUMED : noJJ)
  put('device', 'I2', jj ? p.device.I2_A : null, 'A', 1e6, 'uA',
    'scenario', jj ? ASSUMED : noJJ)
  put('device', 'delta', jj ? p.device.delta_rad : null, 'rad', 1,
    'rad', 'scenario', jj ? ASSUMED : noJJ)
  put('device', 'Ib', jj ? p.device.Ib_A : null, 'A', 1e6, 'uA',
    'scenario', jj ? ASSUMED : noJJ)
  put('device', 'CJ', jj ? p.device.CJ_F : null, 'F', 1e15, 'fF',
    'scenario', jj ? ASSUMED : noJJ)
  put('device', 'Rp', jj ? p.device.Rp_ohm : null, 'Ohm', 1e-6,
    'MOhm', 'scenario', jj ? ASSUMED : noJJ)
  if (p.device.kind === 'strip') {
    put('device', 'Lstrip', p.device.strip_H, 'H', 1e12, 'pH',
      'Z p. 12', 'published measurement copied')
  }
  put('mode', 'f0', m?.f0 ?? null, 'Hz', 1e-9, 'GHz', 'op 4',
    m ? REPORTED : 'unknown: ' + why)
  put('mode', 'kappa_ex_over_2pi', m ? m.ke / (2 * Math.PI) : null,
    'Hz', 1e-6, 'MHz', 'op 4', m ? REPORTED : 'unknown: ' + why)
  put('mode', 'kappa_int_over_2pi', m ? m.ki / (2 * Math.PI) : null,
    'Hz', 1e-6, 'MHz', 'op 4', m ? REPORTED : 'unknown: ' + why)
  const good = [...p.fits].reverse().find(x =>
    x.channel === 'device' && x.good)
  put('fit', 'f0_sigma', good ? Math.sqrt(good.covOut[0] ?? 0)
    : null, 'Hz', 1, 'Hz', good ? 'fit ' + good.id : '',
  good ? good.synthetic ? 'practice data' : 'fitted'
    : 'unknown: no accepted device fit')
  const g = p.gate
  for (const [name, x] of [['Cgt', g.Cgt_F], ['Cgb', g.Cgb_F],
    ['Cg0', g.Cg0_F]] as const) {
    put('gate', name, p.probes.gate ? x : null, 'F', 1e15, 'fF',
      'scenario', p.probes.gate ? ASSUMED
        : 'not applicable: no gate in this design')
  }
  return csvTable(rows)
}

// Port datums, landing planes and vertical contacts in die nm.
export function portTable(
  p: Project, s: Study, r: PatchResult | null
): string {
  const m = buildMother(s.spec)
  const rows: Cell[][] = [[
    'id', 'net', 'reference', 'layer', 'x_nm', 'y_nm', 'extent_nm',
    'kind', 'plane', 'connects_to'
  ]]
  const at = (id: string): [number, number] =>
    m.ports.find(x => x.id === id)?.at ?? [0, 0]
  const name = { DUT_IN: 'DUT_IN', WIT_IN: 'REF_IN' } as const
  for (const id of ['DUT_IN', 'WIT_IN'] as const) {
    rows.push([
      name[id], id, 'GND', 'cond', ...at(id), 200000, 'launch',
      'pad center', 'coaxial launch and bond wires'
    ])
  }
  if (p.probes.gate) {
    rows.push(['GATE', 'GATE', 'GND', 'cond', ...at('GATE'),
      200000, 'dc', 'pad center', 'filtered gate source'])
  }
  const [hx, hy] = m.host
  if (r?.ok) {
    for (const c of r.contacts) {
      const top = c.port === 'T'
      rows.push([
        top ? 'J_TOP' : 'J_BOTTOM', top ? 'DUT' : 'GND',
        top ? 'J_BOTTOM' : 'J_TOP', '2_cond', hx + c.at[0],
        hy + c.at[1], p.patch.opening_nm, 'internal',
        'bridge at the flake opening',
        top ? 'top electrode' : 'bottom electrode'
      ])
    }
    const pads: Port[] = r.wires.map(w => w.port)
    for (const port of pads) {
      const [x, y] = LANDING[port]
      const h = PAD / 2
      const layer = port === 'G' ? '3_cond' : '2_cond'
      const net = port === 'T' ? 'DUT' : port === 'B' ? 'GND'
        : 'GATE'
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        rows.push([
          'VIA_' + port, net, '', 'cond',
          hx + x + h * (a as number), hy + y + h * (b as number),
          PAD, 'via vertex', 'cond to ' + layer, layer
        ])
      }
    }
  }
  return csvTable(rows)
}

const n6 = (x: number): string => trim(x, 12)

// One representation per part.  The EM block stays commented.
export function deviceInclude(p: Project, s: Study): string {
  const d = p.device
  const L = s.device.line
  const out = [
    '; QuILL device fragment, not a complete analysis deck.',
    '; Nodes FEED, RES_OPEN, CPW_END and RET belong to the',
    '; surrounding circuit.  Every value is listed with its status',
    '; in parameters.csv.'
  ]
  const strip = d.kind === 'strip'
  const linear = d.kind === 'jj' && (d.I2_A !== 0 || d.Ib_A !== 0)
  const j = s.junction
  const part: string[] = []
  if (d.kind === 'short') {
    part.push('R:QSH CPW_END RET R=0 Ohm')
  } else if (strip) {
    part.push('L:QLS N2 RET L=' + n6(d.strip_H * 1e12) + ' pH')
  } else if (!j) {
    out.push('; BLOCKED.  ' + (s.junctionReason ||
      'The junction has no model') + '.',
    '; No junction line is written for an unknown device.')
  } else if (linear) {
    out.push('; BLOCKED for pumped use.  This junction has a',
      '; second harmonic or a bias.  The inductor below is its',
      '; small-signal value only.  A validated nonlinear model is',
      '; needed before any gain analysis.')
    part.push('L:QLJ N2 RET L=' + n6(j.LJ * 1e12) + ' pH',
      'C:QCJ N2 RET C=' + n6(d.CJ_F * 1e15) + ' fF',
      'R:QRP N2 RET R=' + n6(d.Rp_ohm / 1e6) + ' MOhm')
  } else {
    part.push('; The third JJ3 node is a phase monitor.  Leave it',
      '; unloaded and never ground it.',
      'JJ3:QJ N2 RET PHIJ Level=1 Ic=' + n6((d.I1_A ?? 0) * 1e6) +
      ' uA C=' + n6(d.CJ_F * 1e15) + ' fF Rshunt=' +
      n6(d.Rp_ohm / 1e6) + ' MOhm BetaC=0')
  }
  if (d.kind === 'jj' && !j) return out.join('\n') + '\n'
  out.push('', '; ----- analytical mode -----',
    'C:QCC FEED RES_OPEN C=' + n6(L.Cc * 1e15) + ' fF')
  if (d.kind !== 'short') {
    const lead = s.lead_H > 0
    out.push('R:QRC CPW_END ' + (lead ? 'N1' : 'N2') + ' R=' +
      n6(d.Rc_ohm) + ' Ohm')
    if (lead) {
      out.push('L:QLD N1 N2 L=' + n6(s.lead_H * 1e12) + ' pH')
    }
  }
  out.push(...part)
  if (d.kind !== 'short') {
    out.push('', '; ----- EM mode, use instead of the block above',
      '; The EM ports replace QCC and QLD.  Nodes J_TOP and',
      '; J_BOTTOM come from ports.csv.',
      '; R:QRC J_TOP N2 R=' + n6(d.Rc_ohm) + ' Ohm',
      ...part.filter(x => !x.startsWith(';'))
        .map(x => '; ' + x.replace(/ RET /, ' J_BOTTOM ')))
  }
  return out.join('\n') + '\n'
}

export function adsReadme(practice: boolean): string {
  return [
    'ADS 2027 import',
    '===============',
    '',
    ...(practice ? ['SIMULATION.  The bridge comes from a drawn ' +
      'practice photo.', ''] : []),
    '1. Open a new project library with your quantum technology.',
    '   File > Import > Design > GDSII Stream Format.  Choose',
    '   quantumpro.gds, then Layers > Custom > layer.map.  Never',
    '   overwrite a production cell.',
    '2. Check the 5000 um die, the 200 um window, the handedness,',
    '   the empty slots and the separate nets.  The map assumes',
    '   the purpose name drawing.  Change it if your technology',
    '   uses another one, such as P10.',
    '3. Add the z stack, the contacts and the ports of ports.csv.',
    '   A via joins two levels only where the table lists one.',
    '   Overlap in the top view is not a connection.',
    '4. Solve the passive chip in Momentum or QuantumPro.  Refine',
    '   until two meshes agree to 0.2 percent in f0 and 5 percent',
    '   in Qex.  Record version, ports and convergence.',
    '5. Check the DC state and the pump-off response first.  Then',
    '   sweep the pump with the idler kept, and raise the order',
    '   until gain moves by less than 0.2 dB and compression by',
    '   less than 0.5 dB.',
    '',
    'Do not add the same film inductance in EM and in the circuit.',
    'boundary minus keepout is empty, so no ground is refilled.',
    'mask-layers.map belongs to the mask files, not to this copy.',
    'An ADS result is a simulation, not a measurement.',
    ''
  ].join('\n')
}
