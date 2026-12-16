// One provenance chain of process steps, its record, and the
// printable page.  Nothing here drives a tool.
import raw from '../assets/recipes.json'
import { SOURCES } from '../model/provenance'
import type { Project, TravelerStep } from '../model/schema'
import { hashJson } from './digest'

export interface Recipe {
  id: string
  verb: string
  title: string
  chain: 'all' | 'antony' | 'zaman' | 'graphene'
  needs: string[]
  view: View
  timer_s: number | null
  timerNote: string
  log: [string, string][]
  pass: string
  refs: [string, string, number][]
  unknown: string[]
}

export type View =
  | 'wafer' | 'etched' | 'stacked' | 'opened' | 'bridged' | 'bonded'

export const RECIPES = raw as unknown as Recipe[]
export const REVISION = 'recipes-1'

export function contactChain(p: Project): Recipe['chain'] {
  if (p.stack.layers.some(x => /graphene/i.test(x))) {
    return 'graphene'
  }
  return p.device.kind === 'strip' ? 'zaman' : 'antony'
}

// Exactly one contact step, so two recipes never mix.
export function recipeChain(p: Project): Recipe[] {
  const c = contactChain(p)
  const l = RECIPES.filter(r => r.chain === 'all' || r.chain === c)
  const contact = l.find(r => r.chain === c)?.id ?? '07'
  return l.map(r => ({
    ...r, needs: r.needs.map(n => n === '07' ? contact : n)
  }))
}

export type Act =
  | 'ready' | 'start' | 'pass' | 'hold' | 'fail' | 'resume'
  | 'repeat'

const NEXT: Record<Act, [TravelerStep['state'][],
  TravelerStep['state']]> = {
    ready: [['proposed'], 'ready'],
    start: [['ready'], 'running'],
    pass: [['running', 'held'], 'passed'],
    hold: [['running'], 'held'],
    fail: [['running', 'held'], 'failed'],
    resume: [['held'], 'running'],
    repeat: [['passed', 'failed'], 'proposed']
  }

export class StepError extends Error {}

// Newest record of one step.
export function current(p: Project, id: string): TravelerStep {
  const l = p.traveler.steps.filter(s => s.id === id)
  return l[l.length - 1] ?? {
    id, state: 'proposed', started: null, elapsed_s: 0,
    observed: '', operator: ''
  }
}

export function allowed(p: Project, id: string): Act[] {
  const s = current(p, id)
  const r = recipeChain(p).find(x => x.id === id)
  if (!r) return []
  return (Object.keys(NEXT) as Act[]).filter(a =>
    NEXT[a][0].includes(s.state) && (a !== 'ready' ||
      r.needs.every(n => current(p, n).state === 'passed')))
}

// A finished record is never edited.  A repeat adds a new one.
export function act(
  p: Project, id: string, a: Act, now: string,
  more: { observed?: string; operator?: string; spent_s?: number }
    = {}
): Project {
  if (!allowed(p, id).includes(a)) {
    throw new StepError('Step ' + id + ' cannot ' + a + ' now')
  }
  const s = current(p, id)
  const next: TravelerStep = a === 'repeat' ? {
    id, state: 'proposed', started: null, elapsed_s: 0,
    observed: '', operator: ''
  } : {
    ...s, state: NEXT[a][1],
    started: a === 'start' ? now : s.started,
    elapsed_s: s.elapsed_s + Math.max(0, more.spent_s ?? 0),
    observed: more.observed ?? s.observed,
    operator: more.operator ?? s.operator
  }
  if (a === 'pass' && p.traveler.mode !== 'practice' &&
    !(next.operator.trim() && next.observed.trim())) {
    throw new StepError('Record what you saw and who saw it')
  }
  const steps = [...p.traveler.steps]
  let at = -1
  for (const [i, x] of steps.entries()) if (x.id === id) at = i
  if (a === 'repeat' || at < 0) steps.push(next)
  else steps[at] = next
  return { ...p, traveler: { ...p.traveler, steps } }
}

// A step that was running when the app closed cannot know its own
// elapsed time.  It waits for a person.
export function recover(p: Project): Project {
  if (!p.traveler.steps.some(s => s.state === 'running')) return p
  return {
    ...p, traveler: {
      ...p.traveler, steps: p.traveler.steps.map(s =>
        s.state !== 'running' ? s : {
          ...s, state: 'held' as const, observed: (s.observed +
            '  Interrupted.  Check the elapsed time.').trim()
        })
    }
  }
}

export interface StepRecord {
  id: string
  title: string
  dependencies: string[]
  stack: string[]
  tool: string | null
  processRevision: string
  sources: { file: string; page: number; text: string }[]
  log: { name: string; unit: string; target: null
    approvedSetpoint: null; observed: null }[]
  criterion: string
  unknown: string[]
  state: string
  start: string | null
  stop: string | null
  elapsed_s: number
  observed: string
  operator: string
  attachments: string[]
}

export function travelerRecord(p: Project): {
  format: string; project: string; revision: number
  mode: string; motherHash: string | null; recipeHash: string
  steps: StepRecord[]
} {
  const list = recipeChain(p)
  return {
    format: 'quill-traveler-1', project: p.id,
    revision: p.revision, mode: p.traveler.mode,
    motherHash: p.mother.geometryHash, recipeHash: hashJson(list),
    steps: list.map(r => {
      const s = current(p, r.id)
      return {
        id: r.id, title: r.title, dependencies: r.needs,
        stack: p.stack.layers, tool: null,
        processRevision: REVISION,
        sources: r.refs.map(x => ({
          file: SOURCES[x[1]]?.file ?? x[1], page: x[2], text: x[0]
        })),
        log: r.log.map(x => ({
          name: x[0], unit: x[1], target: null,
          approvedSetpoint: null, observed: null
        })),
        criterion: r.pass, unknown: r.unknown, state: s.state,
        start: s.started, stop: null, elapsed_s: s.elapsed_s,
        observed: s.observed, operator: s.operator,
        attachments: []
      }
    })
  }
}

// Cross section of the sample after each kind of step.
export function sampleView(v: View): string {
  const n = ['wafer', 'etched', 'stacked', 'opened', 'bridged',
    'bonded'].indexOf(v)
  const o: string[] = []
  const box = (
    x: number, y: number, w: number, h: number, c: string
  ): void => {
    o.push('<rect x="' + x + '" y="' + y + '" width="' + w +
      '" height="' + h + '" fill="' + c + '"/>')
  }
  const text = (x: number, y: number, t: string): void => {
    o.push('<text x="' + x + '" y="' + y + '">' + t + '</text>')
  }
  box(10, 92, 300, 30, '#B9AFCF')
  text(18, 111, 'Substrate')
  if (n === 0) box(10, 80, 300, 12, '#93A2A8')
  else {
    box(10, 80, 62, 12, '#93A2A8')
    box(248, 80, 62, 12, '#93A2A8')
  }
  text(n === 0 ? 18 : 254, 76, 'Film')
  if (n >= 2) {
    box(112, 84, 84, 8, '#4C7F9E')
    box(126, 78, 60, 6, '#C2702B')
    box(120, 70, 88, 8, '#4C7F9E')
    if (n === 2) box(100, 58, 120, 12, '#A9D6C0')
    else {
      box(100, 58, 14, 12, '#A9D6C0')
      box(126, 58, 68, 12, '#A9D6C0')
      box(206, 58, 14, 12, '#A9D6C0')
    }
    text(132, 52, 'hBN')
  }
  if (n >= 4) {
    const bridge = (d: string): void => {
      o.push('<path d="' + d + '" fill="none" stroke="#135AA6" ' +
        'stroke-width="7"/>')
    }
    bridge('M52 77H88V54H120V68')
    bridge('M268 77H232V54H200V68')
    text(60, 44, 'Bridge')
  }
  if (n === 5) {
    for (const x of [30, 290]) {
      o.push('<path d="M' + x + ' 80C' + x + ' 20 ' +
        (x < 160 ? 4 : 316) + ' 20 ' + (x < 160 ? 2 : 318) +
        ' 60" fill="none" stroke="#884B05" stroke-width="3"/>')
    }
    text(22, 20, 'Bond')
  }
  return '<svg viewBox="0 0 320 126" role="img" aria-label="' +
    'Cross section, ' + v + '" font-size="11" fill="#162A32" ' +
    'font-family="system-ui, Segoe UI, sans-serif">' + o.join('') +
    '</svg>'
}

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')

const CSS = `
body{font:15px/22px system-ui,"Segoe UI",sans-serif;margin:0;
background:#F6F6F2;color:#162A32}
main{max-width:860px;margin:0 auto;padding:24px}
article{background:#fff;border-radius:16px;padding:24px;
margin:0 0 20px;break-inside:avoid;border:1px solid #D3DCDE}
h1{font-size:28px;line-height:32px;margin:0 0 8px}
h2{font-size:28px;line-height:32px;margin:0}
.no{color:#455C64}.warn{color:#884B05}
.row{display:flex;gap:24px;flex-wrap:wrap}
.row>*{flex:1 1 300px;min-width:0}
table{width:100%;border-collapse:collapse}
td{padding:6px 4px;border-bottom:1px solid #D3DCDE}
input{font:inherit;width:100%;box-sizing:border-box;padding:6px;
border:1px solid #8DA0A7;border-radius:8px;min-height:36px}
button{font:inherit;min-height:44px;padding:0 18px;border:0;
border-radius:10px;background:#135AA6;color:#fff}
small{color:#455C64}output{font-size:28px;line-height:44px;
font-variant-numeric:tabular-nums;margin-left:16px}
@media print{button,output{display:none}body{background:#fff}
article{border-radius:0}}`

// Runs inside the exported page only.
const JS = `
(function () {
  var data = JSON.parse(
    document.getElementById('record').textContent)
  document.querySelectorAll('article[data-step]').forEach(
    function (card, i) {
      var step = data.steps[i]
      var start = null, spent = 0
      var button = card.querySelector('button')
      var out = card.querySelector('output')
      card.querySelectorAll('input').forEach(function (e, j) {
        e.addEventListener('input', function () {
          if (j < step.log.length) step.log[j].observed = e.value
          else step.operator = e.value
        })
      })
      function show() {
        var t = spent + (start === null ? 0
          : (performance.now() - start) / 1000)
        out.textContent = t.toFixed(1) + ' s'
        step.elapsed_s = t
        if (start !== null) requestAnimationFrame(show)
      }
      button.addEventListener('click', function () {
        if (start === null) {
          start = performance.now()
          if (!step.start) step.start = new Date().toISOString()
          button.textContent = 'Stop timer'
          show()
        } else {
          spent += (performance.now() - start) / 1000
          start = null
          step.stop = new Date().toISOString()
          button.textContent = 'Continue timer'
          show()
        }
      })
    })
  document.getElementById('save').addEventListener('click',
    function () {
      var a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob(
        [JSON.stringify(data, null, 1)],
        { type: 'application/json' }))
      a.download = 'traveler-' + Date.now() + '.json'
      a.click()
      setTimeout(function () { URL.revokeObjectURL(a.href) }, 1000)
    })
})()`

export function travelerHtml(p: Project, practice: boolean):
  string {
  const list = recipeChain(p)
  const record = JSON.stringify(travelerRecord(p))
    .replace(/</g, '\\u003c')
  const cards = list.map((r, i) => {
    const s = current(p, r.id)
    const next = list[i + 1]
    return '<article data-step="' + r.id + '" id="s' + r.id +
      '"><p class="no">Step ' + r.id + ' of ' + esc(p.name) +
      '</p><h2>' + esc(r.verb) + '</h2><p>' + esc(r.title) +
      '.  Status: ' + s.state + '.</p><div class="row"><div>' +
      sampleView(r.view) + '<p><b>Pass when</b> ' + esc(r.pass) +
      '</p>' + (r.unknown.length ? '<p class="warn"><b>Unknown ' +
      'here</b> ' + r.unknown.map(esc).join('.  ') + '.</p>' : '') +
      '</div><div><table>' + r.log.map(x => '<tr><td>' + esc(x[0]) +
      (x[1] ? ' <small>' + esc(x[1]) + '</small>' : '') +
      '</td><td><input aria-label="' + esc(x[0]) + '"></td></tr>')
        .join('') + '<tr><td>Operator</td><td><input ' +
      'aria-label="Operator"></td></tr></table><p><button ' +
      'type="button">Start timer</button><output></output></p>' +
      (r.timer_s ? '<p><small>Reference ' + r.timer_s + ' s.  ' +
        esc(r.timerNote) + '</small></p>' : r.timerNote
        ? '<p><small>' + esc(r.timerNote) + '</small></p>' : '') +
      '</div></div><p><small>' + r.refs.map(x => esc(x[0]) +
      ' (' + esc(SOURCES[x[1]]?.file ?? x[1]) + ', p. ' + x[2] +
      ')').join('<br>') + '</small></p>' + (next
      ? '<p><a href="#s' + next.id + '">Next: ' + esc(next.verb) +
      '</a></p>' : '') + '</article>'
  })
  return '<!doctype html>\n<html lang="en"><head><meta ' +
    'charset="utf-8"><meta name="viewport" content="width=' +
    'device-width"><title>Cleanroom traveler, ' + esc(p.name) +
    '</title><style>' + CSS + '</style></head><body><main>' +
    '<article><h1>Cleanroom traveler</h1><p>' + esc(p.name) +
    ', revision ' + p.revision + '.  Mother ' +
    (p.mother.geometryHash?.slice(0, 12) ?? 'not frozen') +
    '.</p><p class="warn">' + (practice ? 'SIMULATION.  ' : '') +
    'The published numbers are references from other tools.  Use ' +
    'only your approved local recipe.  A timer records time and ' +
    'controls nothing.</p><button id="save" type="button">Save ' +
    'this record</button></article>' + cards.join('') +
    '</main><script type="application/json" id="record">' + record +
    '</script><script>' + JS + '</script></body></html>\n'
}
