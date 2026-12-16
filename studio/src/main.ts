// QuILL 2D Quantum Studio.  One page, no server, no network.
import css from './theme.css?inline'
import { simulate } from './data/simulate'
import { loadProject } from './io/project'
import { Executor } from './kernel/executor'
import { Kernel, wasmBytes } from './kernel/host'
import { agmK } from './kernel/physics'
import { runJob } from './kernel/jobs'
import { bindKeys } from './keys'
import { study } from './model/derive'
import { preset } from './model/presets'
import { say, voice } from './ui/a11y'
import { Shell } from './ui/shell'
import { Store } from './ui/store'

declare const __WASM_B64__: string

export const version = __BUILD_ID__

export interface SelfTest {
  version: string
  K: number
  f0_Hz: number
  Qi: number
  fit_f0_Hz: number
  gates: number
  motherBytes: number
  motherHash: string
}

// The whole chain without a page.  Design, mask, sweep and fit.
export async function selfTest(): Promise<SelfTest> {
  const k = await Kernel.open(wasmBytes(__WASM_B64__))
  const p = preset('chip1', 'selftest')
  const s = study(p, k)
  const m = s.device.mode
  if (!m) throw Error(s.device.reason)
  const t = simulate(k, {
    channel: 'device', line: s.device.line, load: s.device.load,
    topology: s.device.topology, mode: m, full: false, stress: [],
    runIndex: 0, points: 1601
  })
  const rows = new Float64Array(3 * t.f.length)
  for (let i = 0; i < t.f.length; i++) {
    rows[3 * i] = t.f[i] as number
    rows[3 * i + 1] = t.re[i] as number
    rows[3 * i + 2] = t.im[i] as number
  }
  const z = runJob(k, 'fit', { rows, prior: null, robust: false })
  const g = runJob(k, 'masks',
    { spec: s.spec, patch: null, patchDeck: 'E' })
  return {
    version, K: agmK(k, [0.5])[0] as number, f0_Hz: m.f0,
    Qi: m.Qi ?? 0, fit_f0_Hz: z.f0, gates: z.gates,
    motherBytes: g.mother.data.length,
    motherHash: g.mother.report.sha256
  }
}

// Without WebAssembly a person can still read and keep a project.
function withoutKernel(root: HTMLElement, why: unknown): void {
  root.textContent = ''
  const add = (tag: string, text: string): HTMLElement => {
    const e = document.createElement(tag)
    e.textContent = text
    root.append(e)
    return e
  }
  root.setAttribute('style',
    'display:block;max-width:720px;margin:48px auto;padding:0 24px')
  add('h2', 'This browser cannot run the calculation engine')
  add('p', 'WebAssembly is required.  Try a current Edge, Chrome, ' +
    'Firefox or Safari.  You can still look inside a project here.')
  add('p', why instanceof Error ? why.message : String(why))
  const file = add('input', '') as HTMLInputElement
  file.type = 'file'
  file.accept = '.quill'
  const out = add('pre', '')
  file.addEventListener('change', () => {
    const f = file.files?.[0]
    if (!f) return
    f.arrayBuffer().then(b => {
      const o = loadProject(new Uint8Array(b))
      const text = JSON.stringify(o.history.project, null, 2)
      out.textContent = o.history.project.name + ', revision ' +
        o.history.project.revision + ', ' +
        o.history.commits.length + ' edits\n\n' +
        text.slice(0, 20000)
      const a = document.createElement('a')
      a.textContent = 'Save as JSON'
      a.download = 'project.json'
      a.href = URL.createObjectURL(new Blob([text],
        { type: 'application/json' }))
      out.before(a)
    }).catch((e: unknown) => {
      out.textContent = e instanceof Error ? e.message : String(e)
    })
  })
}

async function boot(): Promise<void> {
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  const root = document.createElement('div')
  root.id = 'app'
  document.body.append(root)
  let x: Executor
  try {
    x = await Executor.open(
      !/[?&]worker=off\b/.test(location.search))
  } catch (e) {
    withoutKernel(root, e)
    return
  }
  const s = new Store(x, {
    id: __BUILD_ID__, digest: __BUILD_DIGEST__
  })
  s.say = say
  voice()
  const sh = new Shell(s, root)
  bindKeys(sh)
  new ResizeObserver(() => sh.schedule()).observe(root)
  addEventListener('beforeunload', e => {
    if (s.dirty) e.preventDefault()
  })
  document.body.dataset['mode'] = x.mode
  // A handle for automated checks.  It holds no secrets.
  Object.assign(globalThis, { quill: { store: s, shell: sh } })
  sh.schedule()
}

if (typeof document !== 'undefined') {
  boot().catch((e: unknown) => {
    document.body.textContent = e instanceof Error ? e.message
      : String(e)
  })
}
