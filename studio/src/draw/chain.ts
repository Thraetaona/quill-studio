// One wiring graph.  It is checked, budgeted and drawn from the
// same nodes, on screen and on the exported sheet.
import type { Study } from '../model/derive'
import type { Project } from '../model/schema'
import { eng, trim } from '../model/units'

export interface Part {
  id: string
  // Index of the cold plate, warmest first.
  stage: number
  label: string
  ports: string[]
  // Allowed directed passages between its ports.
  routes: [string, string][]
}

export interface Cable { from: string; to: string; kind: Kind }
export type Kind = 'probe' | 'pump' | 'return' | 'dc'

export interface Wiring { parts: Part[]; cables: Cable[] }

const part = (
  id: string, stage: number, label: string, ports: string[],
  routes: [string, string][] = []
): Part => ({ id, stage, label, ports, routes })

// Ports are written as part.port.
export function wiring(p: Project): Wiring {
  const parts = [
    part('vna', 0, 'VNA source', ['out']),
    part('pump', 0, 'Pump source', ['out']),
    part('add', 0, 'Combiner', ['a', 'b', 'out'],
      [['a', 'out'], ['b', 'out']]),
    part('in50', 1, 'Cable anchor', ['in', 'out'], [['in', 'out']]),
    part('in4', 2, 'Attenuator, filter', ['in', 'out'],
      [['in', 'out']]),
    part('in100', 3, 'Attenuator', ['in', 'out'], [['in', 'out']]),
    part('in15', 4, 'Attenuator, IR filter', ['in', 'out'],
      [['in', 'out']]),
    part('circ', 4, 'Circulator', ['1', '2', '3'],
      [['1', '2'], ['2', '3'], ['3', '1']]),
    part('switch', 4, 'Cold switch', ['com', 'w', 'd'],
      [['com', 'w'], ['com', 'd'], ['w', 'com'], ['d', 'com']]),
    part('witness', 4, 'Witness launch', ['rf'], [['rf', 'rf']]),
    part('device', 4, 'Device launch', ['rf'], [['rf', 'rf']]),
    part('iso', 4, 'Isolator', ['in', 'out', 'load'],
      [['in', 'out'], ['out', 'load']]),
    part('isoload', 4, 'Termination', ['in']),
    part('lna', 2, 'Cold amplifier', ['in', 'out'],
      [['in', 'out']]),
    part('room', 0, 'Room amplifier', ['in', 'out'],
      [['in', 'out']]),
    part('rx', 0, 'VNA receiver', ['in']),
    part('dc', 0, 'Source meter, 4 wires', ['out']),
    part('dcf', 3, 'DC filter', ['in', 'out'], [['in', 'out']]),
    part('coupon', 4, 'DC coupon', ['in'])
  ]
  const c = (from: string, to: string, kind: Kind): Cable =>
    ({ from, to, kind })
  const cables = [
    c('vna.out', 'add.a', 'probe'), c('pump.out', 'add.b', 'pump'),
    c('add.out', 'in50.in', 'probe'),
    c('in50.out', 'in4.in', 'probe'),
    c('in4.out', 'in100.in', 'probe'),
    c('in100.out', 'in15.in', 'probe'),
    c('in15.out', 'circ.1', 'probe'),
    c('circ.2', 'switch.com', 'probe'),
    c('switch.com', 'circ.2', 'return'),
    c('switch.w', 'witness.rf', 'probe'),
    c('witness.rf', 'switch.w', 'return'),
    c('switch.d', 'device.rf', 'probe'),
    c('device.rf', 'switch.d', 'return'),
    c('circ.3', 'iso.in', 'return'),
    c('iso.load', 'isoload.in', 'return'),
    c('iso.out', 'lna.in', 'return'),
    c('lna.out', 'room.in', 'return'),
    c('room.out', 'rx.in', 'return'),
    c('dc.out', 'dcf.in', 'dc'), c('dcf.out', 'coupon.in', 'dc')
  ]
  if (p.probes.gate) {
    parts.push(part('gs', 0, 'Gate source', ['out']),
      part('gf', 3, 'Gate filter', ['in', 'out'],
        [['in', 'out']]),
      part('gate', 4, 'Gate pad', ['in']))
    cables.push(c('gs.out', 'gf.in', 'dc'),
      c('gf.out', 'gate.in', 'dc'))
  }
  return { parts, cables }
}

// Empty when every source reaches the receiver only by way of a
// launch and no port is left open.
export function checkWiring(w: Wiring): string[] {
  const bad: string[] = []
  const used = new Set(w.cables.flatMap(c => [c.from, c.to]))
  const byId = new Map(w.parts.map(p => [p.id, p]))
  for (const p of w.parts) {
    for (const q of p.ports) {
      if (!used.has(p.id + '.' + q)) {
        bad.push(p.label + ' port ' + q + ' is open')
      }
    }
  }
  for (const c of w.cables) {
    for (const e of [c.from, c.to]) {
      const [id, port] = e.split('.') as [string, string]
      if (!byId.get(id)?.ports.includes(port)) {
        bad.push('A cable ends at ' + e + ', which does not exist')
      }
    }
  }
  if (bad.length) return bad
  for (const src of ['vna', 'pump']) {
    for (const dut of ['witness', 'device']) {
      let direct = false
      let good = false
      // A state is a driven output port and whether it has passed
      // the selected launch.
      const seen = new Set<string>()
      const todo: [string, boolean][] = [[src + '.out', false]]
      while (todo.length) {
        const [from, via] = todo.pop() as [string, boolean]
        const key = from + via
        if (seen.has(key)) continue
        seen.add(key)
        for (const c of w.cables) {
          if (c.from !== from) continue
          const [id, port] = c.to.split('.') as [string, string]
          if (id === 'rx') {
            if (via) good = true
            else direct = true
            continue
          }
          if (id !== dut && (id === 'witness' || id === 'device')) {
            continue
          }
          for (const [a, b] of (byId.get(id) as Part).routes) {
            if (a === port) {
              todo.push([id + '.' + b, via || id === dut])
            }
          }
        }
      }
      const name = (byId.get(src) as Part).label
      if (!good) {
        bad.push(name + ' never returns from the ' + dut)
      }
      if (direct) bad.push(name + ' reaches the receiver directly')
    }
  }
  return bad
}

const esc = (s: string): string => s.replace(/[&<>"']/g, c =>
  '&#' + c.charCodeAt(0) + ';')

const W = 960
const ROW = 104
const TOP = 56
const INK = '#162A32'
const TINT = ['#F4EDE2', '#F1F0E6', '#EAF0EC', '#E4EDF1', '#DDE7F2']
const COLOR: Record<Kind, string> = {
  probe: '#135AA6', pump: '#884B05', return: '#08674F',
  dc: '#455C64'
}
const DASH: Record<Kind, string> = {
  probe: '', pump: '7 4', return: '', dc: '2 4'
}

// Column centers, so that the drawing reads left to right.
const AT: Record<string, [number, number]> = {
  vna: [150, 0.32], pump: [330, 0.32], add: [240, 0.74],
  in50: [240, 0.5], in4: [240, 0.5], in100: [240, 0.5],
  in15: [240, 0.24], circ: [430, 0.24], switch: [430, 0.82],
  witness: [330, 1.42], device: [530, 1.42], iso: [600, 0.24],
  isoload: [600, 0.82], lna: [600, 0.5], room: [600, 0.74],
  rx: [600, 0.28], dc: [750, 0.5], dcf: [750, 0.5],
  coupon: [750, 0.82], gs: [885, 0.5], gf: [885, 0.5],
  gate: [885, 0.82]
}

const size = (label: string): number =>
  Math.max(74, label.length * 6.4 + 18)

export function wiringSvg(p: Project, s: Study): string {
  const w = wiring(p)
  const n = p.fridge.nodes.length
  const H = TOP + n * ROW + 108
  const out: string[] = []
  const text = (
    x: number, y: number, t: string, more = ''
  ): void => {
    out.push('<text x="' + x + '" y="' + y + '" ' + more + '>' +
      esc(t) + '</text>')
  }
  out.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
    W + ' ' + H + '" font-family="system-ui, Segoe UI, sans-serif"' +
    ' font-size="12" fill="' + INK + '" role="img" ' +
    'aria-label="Cryostat wiring">')
  out.push('<rect width="' + W + '" height="' + H +
    '" fill="#FFFFFF"/>')
  text(24, 30, 'Cryostat wiring', 'font-size="18" ' +
    'font-weight="600"')
  text(W - 24, 30, 'Design estimate.  Not a qualified setup.',
    'text-anchor="end" fill="#884B05"')
  for (const [i, f] of p.fridge.nodes.entries()) {
    const y = TOP + i * ROW
    const h = i === n - 1 ? ROW + 72 : ROW
    out.push('<rect x="12" y="' + y + '" width="' + (W - 24) +
      '" height="' + (h - 6) + '" rx="10" fill="' +
      (TINT[i] ?? '#FFFFFF') + '"/>')
    text(26, y + 22, f.label, 'font-weight="600" font-size="14"')
    const q = s.stages[i]
    if (q) {
      text(26, y + 42, trim(f.dB, 3) + ' dB', 'fill="#455C64"')
      text(26, y + 59, trim(q.n, 3) + ' photons',
        'fill="#455C64"')
      text(26, y + 76, eng(q.heat, 'W', 3) + ' heat',
        'fill="#455C64"')
    }
  }
  const spot = (id: string): [number, number] => {
    const a = AT[id] ?? [0, 0]
    const st = w.parts.find(x => x.id === id)?.stage ?? 0
    return [a[0], TOP + st * ROW + a[1] * (ROW - 6)]
  }
  const drawn = new Set<string>()
  for (const c of w.cables) {
    const a = c.from.split('.')[0] as string
    const b = c.to.split('.')[0] as string
    const key = [a, b].sort().join()
    const two = w.cables.some(x => x.from === c.to &&
      x.to === c.from)
    if (two && drawn.has(key)) continue
    drawn.add(key)
    const [x1, y1] = spot(a)
    const [x2, y2] = spot(b)
    const mid = (y1 + y2) / 2
    const d = Math.abs(x1 - x2) < 1 || Math.abs(y1 - y2) < 1
      ? 'M' + x1 + ' ' + y1 + 'L' + x2 + ' ' + y2
      : 'M' + x1 + ' ' + y1 + 'V' + mid + 'H' + x2 + 'V' + y2
    out.push('<path d="' + d + '" fill="none" stroke="' +
      COLOR[c.kind] + '" stroke-width="2.5" stroke-linejoin=' +
      '"round"' + (DASH[c.kind] ? ' stroke-dasharray="' +
      DASH[c.kind] + '"' : '') + '/>')
  }
  for (const q of w.parts) {
    const [x, y] = spot(q.id)
    const half = size(q.label) / 2
    out.push('<rect x="' + (x - half) + '" y="' + (y - 13) +
      '" width="' + 2 * half + '" height="26" rx="8" ' +
      'fill="#FFFFFF" stroke="#8DA0A7"/>')
    text(x, y + 4, q.label, 'text-anchor="middle"')
  }
  const y = H - 16
  let x = 26
  for (const [k, t] of [
    ['probe', 'Probe, down'], ['pump', 'Pump'],
    ['return', 'Reflection, up'], ['dc', 'DC and gate']
  ] as const) {
    out.push('<path d="M' + x + ' ' + (y - 4) + 'h28" stroke="' +
      COLOR[k] + '" stroke-width="3"' + (DASH[k]
      ? ' stroke-dasharray="' + DASH[k] + '"' : '') + '/>')
    text(x + 36, y, t)
    x += 46 + t.length * 6.6 + 20
  }
  text(W - 24, y, 'Circulator order 1 > 2 > 3.  Spare ports end ' +
    'in a load.', 'text-anchor="end" fill="#455C64"')
  out.push('</svg>')
  return out.join('\n') + '\n'
}
