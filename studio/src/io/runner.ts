// The measurement package.  The plan is data, run.py is a fixed
// reviewed file, and no instrument address is ever guessed.
import requirements from '../assets/requirements.txt?raw'
import runner from '../assets/run.py?raw'
import profile from '../assets/profile.json'
import type { ChannelModel, Study } from '../model/derive'
import type { Project } from '../model/schema'
import { dbm } from '../model/units'
import { hashJson } from './digest'

export const RUN_PY = runner
export const REQUIREMENTS = requirements

export interface PlanChannel {
  id: 'witness' | 'device'
  route: string
  fStart_Hz: number
  fStop_Hz: number
  points: number
  ifbw_Hz: number
  power_dBm: number
  averages: number
  referencePlane: string
}

interface Pole {
  f0_Hz: number; ke: number; ki: number; gOverKappa: number
  p1_dBm: number | null
}

export interface Plan {
  schema: 1
  runId: string
  projectHash: string
  calibrationHash: string | null
  profileHash: string | null
  channels: PlanChannel[]
  pump: {
    mode: 'off' | '3wm' | '4wm'; f_Hz: number[]
    level_dBm: number[]; settle_s: number
  }
  probeLevels_dBm: number[]
  repetitions: number
  deadlineUTC: string | null
  limitsId: string | null
  expectedTemperature_K: number
  field_T: [number, number, number]
  gate_V: number
  // Used by the rehearsal only.
  model: Record<'witness' | 'device', Pole | null>
}

function channel(
  id: PlanChannel['id'], c: ChannelModel, power: number
): PlanChannel {
  const m = c.mode
  const span = m ? 16 * m.f0 / m.Ql : 4e9
  const mid = m ? m.f0 : 6e9
  return {
    id, route: id, fStart_Hz: Math.round(mid - span / 2),
    fStop_Hz: Math.round(mid + span / 2), points: 801,
    ifbw_Hz: 100, power_dBm: power, averages: 10,
    referencePlane: 'chip launch'
  }
}

// Levels are at the chip plane.  Pump levels are trial values
// because no pump calibration exists in the browser.
export function measurePlan(p: Project, s: Study): Plan {
  const last = s.stages[s.stages.length - 1]
  const probe = Math.round(dbm(last?.pout ?? 1e-15))
  const low = Math.min(-110, probe)
  const m = s.device.mode
  const on = s.pump.state === 'ok' && m !== null
  // Sweep the device 10 dB below its estimated compression.
  const p1 = on && s.pump.p1_W ? Math.round(dbm(s.pump.p1_W)) : null
  const weak = p1 === null ? low : Math.min(low, p1 - 10)
  const three = p.pump.kind === '3wm'
  const pole = (c: ChannelModel, g: number): Pole | null =>
    c.mode ? {
      f0_Hz: c.mode.f0, ke: c.mode.ke, ki: c.mode.ki,
      gOverKappa: g, p1_dBm: g && s.pump.p1_W
        ? dbm(s.pump.p1_W) : null
    } : null
  const B = p.intent.field_T
  const t = p.intent.tilt_rad
  return {
    schema: 1,
    runId: 'r' + p.revision + '-' + hashJson(p).slice(0, 8),
    projectHash: hashJson(p), calibrationHash: null,
    profileHash: null,
    channels: [channel('witness', s.witness, low),
      channel('device', s.device, weak)],
    pump: on ? {
      mode: three ? '3wm' : '4wm',
      f_Hz: [-0.5, 0, 0.5].map(x => Math.round((three ? 2 : 1) *
        (m.f0 + x * m.kappa / (2 * Math.PI)))),
      level_dBm: [-102, -99, -96, -93], settle_s: 1
    } : { mode: 'off', f_Hz: [], level_dBm: [], settle_s: 0 },
    probeLevels_dBm: on ? [-15, -10, -5, 0, 5]
      .map(x => (p1 ?? -120) + x) : [],
    repetitions: 1, deadlineUTC: null,
    limitsId: p.fridge.limitsId,
    expectedTemperature_K:
      p.fridge.nodes[p.fridge.nodes.length - 1]?.T_K ?? 0.015,
    field_T: [B * Math.cos(t), 0, B * Math.sin(t)],
    gate_V: p.gate.enabled ? p.gate.voltage_V : 0,
    model: {
      witness: pole(s.witness, 0),
      device: pole(s.device, on ? p.pump.gOverKappa : 0)
    }
  }
}

export function profileTemplate(): string {
  return JSON.stringify(profile, null, 2) + '\n'
}

export function planText(p: Plan): string {
  return JSON.stringify(p, null, 2) + '\n'
}

export const MEASURE_README = [
  'Measurement package',
  '===================',
  '',
  'Rehearse first.  This opens no instrument and needs only Python.',
  '',
  '    python run.py plan.json',
  '',
  'The results folder then holds both channels, pump-off and pump-on',
  'sweeps, a probe ladder, gain tables and events.jsonl.  Drop the',
  '.s1p files on the Measure stage.  They keep their Practice label.',
  '',
  'Check a local profile without opening a port:',
  '',
  '    python run.py --verify plan.json --profile my_profile.json',
  '',
  'Live use needs your own approved copy of profile.json.  It must',
  'name the addresses, identity patterns, route and path-loss tables,',
  'limits, telemetry file, approval id and end date.  receiverMap',
  'names the S-parameter of CALC1:MEAS1 for each channel, such as',
  '"S21" through a circulator.  allowedConditions gives a low and a',
  'high value for expectedTemperature_K and gate_V.  Each adapter',
  'also needs the digest of a transcript saved from that unit.  The',
  'template refuses live mode on purpose.',
  '',
  '    python run.py --live plan.json --profile my_profile.json',
  '',
  'Power levels in plan.json are at the chip.  run.py adds the path',
  'loss and refuses, never clamps, a level that breaks a limit.  The',
  'pump levels in this plan are trial values.  Every exit turns the',
  'pump off first, then the probe, and reads both back.  If it says',
  'URGENT, turn the sources off by hand.  A power cut on the PC is',
  'not covered.  Unattended runs need an independent interlock.',
  '',
  'The telemetry file is one JSON object per line from your fridge',
  'log: {"utc": "...Z", "T_K": 0.015, "field_T": [0,0,0],',
  '"gate_V": 0, "interlock": true}.  run.py never sets the field or',
  'the gate.  It only refuses to measure when they differ from the',
  'plan.',
  ''
].join('\n')
