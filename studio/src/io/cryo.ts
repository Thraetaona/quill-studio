// The wiring sheet and its numbers.
import { csvTable } from '../data/csv'
import { checkWiring, wiring, wiringSvg } from '../draw/chain'
import type { Study } from '../model/derive'
import type { Project } from '../model/schema'

export function wiringSheet(p: Project, s: Study): string {
  const bad = checkWiring(wiring(p))
  if (bad.length) throw Error(bad.join('.  '))
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    wiringSvg(p, s)
}

export function chainTable(p: Project, s: Study): string {
  const rows: (string | number | null)[][] = [[
    'id', 'stage', 'T_K', 'attenuation_dB', 'part', 'photons_out',
    'P_out_W', 'P_heat_W', 'capacity_W', 'status'
  ]]
  for (const [i, n] of p.fridge.nodes.entries()) {
    const q = s.stages[i]
    const cap = p.fridge.capacity_W[i] ?? null
    rows.push([
      n.id, n.label, n.T_K, n.dB, n.part, q?.n ?? null,
      q?.pout ?? null, q?.heat ?? null, cap,
      cap === null ? 'cooling power unknown'
        : (q?.heat ?? 0) > cap ? 'over budget' : 'within budget'
    ])
  }
  return csvTable(rows)
}

// Bond list with the rough series inductance of each launch.
export function bondTable(p: Project): string {
  const rows: (string | number | null)[][] = [[
    'launch', 'pad_net', 'signal_arc_mm', 'signal_wires',
    'ground_wires', 'series_L_nH', 'measured_arc_mm', 'operator'
  ]]
  for (const b of p.package.bonds) {
    rows.push([
      b.id, b.id === 'DUT' ? 'DUT_IN' : 'WIT_IN', b.arc_m * 1e3, 3,
      b.returns, p.line.Lbond_H * 1e9, null, null
    ])
  }
  const dc = ['I+', 'V+', 'V-', 'I-']
  if (p.probes.gate) dc.push('GATE')
  for (const id of dc) {
    rows.push(['DC', id, null, 1, 0, null, null, null])
  }
  return csvTable(rows)
}
