// Minimal DevTools driver for an installed Chromium browser.  Uses
// only Node built-ins, so the lockfile stays as supplied.
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync }
  from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CANDIDATES = [
  process.env['QUILL_BROWSER'] ?? '',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome'
]

export function findBrowser(): string | null {
  return CANDIDATES.find(p => p !== '' && existsSync(p)) ?? null
}

type Json = Record<string, unknown>

const sleep = (ms: number): Promise<void> =>
  new Promise(r => setTimeout(r, ms))

export class Page {
  private id = 0
  private readonly waits = new Map<number, {
    ok(x: Json): void; bad(e: Error): void
  }>()
  requests: string[] = []
  errors: string[] = []
  version = ''
  private readonly ws: WebSocket
  private readonly proc: ChildProcess
  private readonly dir: string

  private constructor(
    ws: WebSocket, proc: ChildProcess, dir: string
  ) {
    this.ws = ws
    this.proc = proc
    this.dir = dir
    ws.onmessage = e => this.receive(String(e.data))
  }

  static async open(
    exe: string, width = 1440, height = 900,
    flags: string[] = []
  ): Promise<Page> {
    const dir = mkdtempSync(join(tmpdir(), 'quill-browser-'))
    const proc = spawn(exe, [
      '--headless=new', '--remote-debugging-port=0',
      '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-sync',
      '--disable-component-update',
      '--disable-background-networking',
      '--force-device-scale-factor=1', '--user-data-dir=' + dir,
      '--window-size=' + width + ',' + height, ...flags,
      'about:blank'
    ], { stdio: 'ignore' })
    const file = join(dir, 'DevToolsActivePort')
    for (let i = 0; i < 100 && !existsSync(file); i++) {
      await sleep(100)
    }
    await sleep(100)
    const port = readFileSync(file, 'utf8').split('\n')[0]
    const root = 'http://127.0.0.1:' + port
    const v = await (await fetch(root + '/json/version')).json() as
      Json
    const tabs = await (await fetch(root + '/json')).json() as
      Json[]
    const tab = tabs.find(t => t['type'] === 'page') as Json
    const ws = new WebSocket(String(tab['webSocketDebuggerUrl']))
    await new Promise<void>((ok, bad) => {
      ws.onopen = () => ok()
      ws.onerror = () => bad(Error('DevTools socket'))
    })
    const p = new Page(ws, proc, dir)
    p.version = String(v['Browser'])
    await p.send('Page.enable')
    await p.send('Runtime.enable')
    await p.send('Network.enable')
    await p.size(width, height)
    return p
  }

  private receive(text: string): void {
    const m = JSON.parse(text) as Json
    if (typeof m['id'] === 'number') {
      const w = this.waits.get(m['id'])
      this.waits.delete(m['id'])
      const e = m['error'] as Json | undefined
      if (e) w?.bad(Error(String(e['message'])))
      else w?.ok((m['result'] ?? {}) as Json)
      return
    }
    const p = (m['params'] ?? {}) as Json
    if (m['method'] === 'Network.requestWillBeSent') {
      this.requests.push(String((p['request'] as Json)['url']))
    }
    if (m['method'] === 'Runtime.exceptionThrown') {
      const d = p['exceptionDetails'] as Json
      const x = d['exception'] as Json | undefined
      this.errors.push(String(x?.['description'] ?? d['text']))
    }
    if (m['method'] === 'Runtime.consoleAPICalled' &&
      p['type'] === 'error') {
      this.errors.push(JSON.stringify(p['args']))
    }
  }

  send(method: string, params: Json = {}): Promise<Json> {
    const id = ++this.id
    return new Promise((ok, bad) => {
      this.waits.set(id, { ok, bad })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async size(width: number, height: number, touch = false):
    Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: touch
    })
  }

  async go(url: string): Promise<void> {
    await this.send('Page.navigate', { url })
    await sleep(150)
  }

  async eval<T>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true
    })
    const x = r['exceptionDetails'] as Json | undefined
    if (x) {
      const e = x['exception'] as Json | undefined
      throw Error(String(e?.['description'] ?? x['text']))
    }
    return (r['result'] as Json)['value'] as T
  }

  async until(expression: string, ms = 15000): Promise<void> {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await this.eval<boolean>('!!(' + expression + ')')) return
      await sleep(40)
    }
    throw Error('Timed out waiting for ' + expression + '  ' +
      this.errors.join('\n'))
  }

  async shot(): Promise<Buffer> {
    const r = await this.send('Page.captureScreenshot',
      { format: 'png' })
    return Buffer.from(String(r['data']), 'base64')
  }

  async mouse(
    type: 'mousePressed' | 'mouseReleased' | 'mouseMoved',
    x: number, y: number, clickCount = 1
  ): Promise<void> {
    await this.send('Input.dispatchMouseEvent', {
      type, x, y, clickCount,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mousePressed' ? 1 : 0
    })
  }

  async click(x: number, y: number): Promise<void> {
    await this.mouse('mouseMoved', x, y)
    await this.mouse('mousePressed', x, y)
    await this.mouse('mouseReleased', x, y)
  }

  async drag(
    x0: number, y0: number, x1: number, y1: number, steps = 12,
    release = true
  ): Promise<void> {
    await this.mouse('mouseMoved', x0, y0)
    await this.mouse('mousePressed', x0, y0)
    for (let i = 1; i <= steps; i++) {
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', button: 'left', buttons: 1,
        x: x0 + (x1 - x0) * i / steps,
        y: y0 + (y1 - y0) * i / steps
      })
    }
    if (release) await this.mouse('mouseReleased', x1, y1)
  }

  async key(
    key: string, code = key, modifiers = 0, vk = 0
  ): Promise<void> {
    // A button is pressed by the character, not by the key code.
    const text = key === 'Enter' ? '\r'
      : key.length === 1 && !(modifiers & 2) ? key : ''
    const base = {
      key, code, modifiers, windowsVirtualKeyCode: vk
    }
    await this.send('Input.dispatchKeyEvent',
      { type: 'keyDown', text, ...base })
    await this.send('Input.dispatchKeyEvent',
      { type: 'keyUp', ...base })
  }

  async close(): Promise<void> {
    await this.send('Browser.close').catch(() => undefined)
    this.ws.close()
    for (let i = 0; i < 40 && this.proc.exitCode === null; i++) {
      await sleep(50)
    }
    if (this.proc.exitCode === null) this.proc.kill()
    await sleep(200)
    // A locked profile folder only costs temporary space.
    try {
      rmSync(this.dir, {
        recursive: true, force: true, maxRetries: 5,
        retryDelay: 200
      })
    } catch { /* left for the system cleanup */ }
  }
}
