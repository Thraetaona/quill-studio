// The built page itself: one file, no server, no network.  A real
// browser opens it from disk and a real mouse and keyboard use it.
import { createHash } from 'node:crypto'
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { deflateSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  camera, renderScene, scene, truth
} from '../src/draw/microscope'
import { MOTHER_POLICY, PATCH_POLICY, readGds } from
  '../src/io/gdsRead'
import { loadProject } from '../src/io/project'
import { crc32, readZip } from '../src/io/zip'
import type { Project } from '../src/model/schema'
import { findBrowser, Page } from './browser'
import { Hands } from './hands'
import type { Spot } from './hands'
import { oracleBytes, rel } from './load'

const ROOT = new URL('../', import.meta.url)
const sha = (b: Uint8Array | string): string =>
  createHash('sha256').update(b).digest('hex')

let html = ''
let box = ''
let url = ''
beforeAll(async () => {
  const m = await import(new URL('build.mjs', ROOT).href) as {
    bundle(): Promise<string>
  }
  html = await m.bundle()
  expect(await m.bundle()).toBe(html)
  box = mkdtempSync(join(tmpdir(), 'quill portable '))
  const dir = join(box, 'Lab #2 (50% copy)')
  mkdirSync(dir)
  const file = join(dir, 'Studio v1.html')
  writeFileSync(file, html)
  url = pathToFileURL(file).href
}, 120000)
afterAll(() => rmSync(box, {
  recursive: true, force: true, maxRetries: 5, retryDelay: 200
}))

// The page script between the only pair of script tags.
function script(): string {
  const a = html.indexOf('<script>') + 8
  const b = html.lastIndexOf('</script>')
  return html.slice(a, b)
}

describe('Single file', () => {
  it('refers to nothing outside itself', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true)
    // The traveler template holds escaped tags as plain text.
    expect(html.match(/<\/script/gi)).toHaveLength(1)
    expect(html).not.toContain('<!--')
    const head = html.replace(script(), '')
    expect(head).not.toMatch(/<link|<img|<iframe|src=|href=/i)
    const js = script()
    const urls = [...js.matchAll(
      /(https?|wss?|ftp):\/\/[^\s"'`\\)<]+/g)].map(m => m[0])
    expect([...new Set(urls)]).toEqual(
      ['http://www.w3.org/2000/svg'])
    expect(/\bimport\(|\bimportScripts\b/.test(js)).toBe(false)
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket',
      'EventSource', 'sendBeacon', 'localStorage', 'sessionStorage',
      'indexedDB', 'serviceWorker', 'SharedArrayBuffer',
      'instantiateStreaming']) {
      expect(new RegExp('\\b' + name + '\\b').test(js), name)
        .toBe(false)
    }
    expect(html).not.toMatch(/[A-Z]:[\\/]Users|file:\/\//i)
    expect(Buffer.byteLength(html)).toBeLessThan(2e6)
  })

  it('carries the kernel and the worker inside', () => {
    const wasm = readFileSync(new URL('kernel.wasm', ROOT))
    const has = (t: string): boolean => html.includes(t)
    expect(has(wasm.toString('base64'))).toBe(true)
    expect(has('__WASM_B64__') || has('__WORKER_JS__')).toBe(false)
    expect(html.includes('The worker was blocked')).toBe(true)
    expect(/new Worker\(/.test(html)).toBe(true)
    const lib = WebAssembly.Module
    const m = new lib(wasm)
    expect(lib.imports(m).filter(x => x.module !== 'env'))
      .toEqual([])
  })

  it('is what dist/ holds when the sources are the same', () => {
    const u = new URL('dist/index.html', ROOT)
    const old = existsSync(u) ? readFileSync(u, 'utf8') : ''
    const id = /__BUILD_DIGEST__|"([0-9a-f]{64})"/
    const now = digests(html)
    const fresh = now.some(d => digests(old).includes(d) &&
      old.length === html.length)
    console.log('built page', Buffer.byteLength(html), 'bytes',
      sha(html), fresh ? 'same as dist' : 'dist is older')
    expect(id.test(html)).toBe(true)
    if (fresh) expect(sha(old)).toBe(sha(html))
  })

  it('works in a bare engine without a page', async () => {
    const c = createContext({
      WebAssembly, TextDecoder, TextEncoder, atob, console: {},
      performance, structuredClone
    })
    runInContext(script() + '\nglobalThis.Q = Quill', c)
    const r = await (c['Q'] as {
      selfTest(): Promise<Record<string, number | string>>
    }).selfTest()
    console.log(JSON.stringify(r))
    expect(rel(r['K'] as number, 1.685750354812596))
      .toBeLessThan(1e-14)
    expect(rel(r['f0_Hz'] as number, 5.5e9)).toBeLessThan(1e-5)
    expect(rel(r['fit_f0_Hz'] as number, r['f0_Hz'] as number))
      .toBeLessThan(1e-6)
    expect(r['gates']).toBe(0)
    expect(r['motherHash']).toMatch(/^[0-9a-f]{64}$/)
  })
})

const digests = (t: string): string[] =>
  [...t.matchAll(/["'`]([0-9a-f]{64})["'`]/g)].map(m => m[1] as
    string)

describe('Sources', () => {
  const walk = (dir: string): string[] =>
    readdirSync(new URL(dir, ROOT), { withFileTypes: true })
      .flatMap(e => e.isDirectory() ? walk(dir + e.name + '/')
        : [dir + e.name])
  it('are plain ASCII within 72 columns', () => {
    const list = [...walk('assembly/'), ...walk('src/'),
      ...walk('tests/'), 'build.mjs', 'layout.mjs', 'source.mjs',
      'vite.config.mjs', 'index.html']
      .filter(f => /\.(ts|mjs|css|py|html|txt|md)$/.test(f))
    const bad: string[] = []
    for (const f of list) {
      const l = readFileSync(new URL(f, ROOT), 'latin1').split('\n')
      for (const [i, t] of l.entries()) {
        if (t.length > 72 || /[^\x09\x20-\x7e]/.test(t)) {
          bad.push(f + ':' + (i + 1))
        }
      }
    }
    expect(bad).toEqual([])
    expect(list.length).toBeGreaterThan(80)
  })

  it('hold no unfinished work', () => {
    for (const f of [...walk('assembly/'), ...walk('src/')]) {
      if (!/\.(ts|css|py)$/.test(f)) continue
      const t = readFileSync(new URL(f, ROOT), 'utf8')
      expect(/TODO|FIXME|XXX|ot implemented|@ts-ignore|as any\b/
        .test(t), f).toBe(false)
    }
  })
})

// A plain PNG of one practice scene, as a camera would save it.
function png(): Uint8Array {
  const s = renderScene('first')
  const row = s.width * 4
  const raw = Buffer.alloc((row + 1) * s.height)
  const px = Buffer.from(s.rgba.buffer, s.rgba.byteOffset,
    s.rgba.length)
  for (let y = 0; y < s.height; y++) {
    px.copy(raw, y * (row + 1) + 1, y * row, (y + 1) * row)
  }
  const chunk = (name: string, data: Buffer): Buffer => {
    const b = Buffer.concat([Buffer.from(name, 'latin1'), data])
    const out = Buffer.alloc(b.length + 8)
    out.writeUInt32BE(data.length, 0)
    b.copy(out, 4)
    out.writeUInt32BE(crc32(b), b.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(s.width, 0)
  head.writeUInt32BE(s.height, 4)
  head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const exe = findBrowser()
if (!exe) console.warn('No Chromium browser found')

describe.skipIf(!exe)('In a browser', () => {
  const visit = async (
    run: (p: Page, h: Hands) => Promise<void>,
    more: { query?: string; before?: string; size?: Spot } = {}
  ): Promise<void> => {
    const [w, t] = more.size ?? [1440, 900]
    const p = await Page.open(exe as string, w, t)
    try {
      // No network at all from here on.
      await p.send('Network.emulateNetworkConditions', {
        offline: true, latency: 0, downloadThroughput: 0,
        uploadThroughput: 0
      })
      if (more.before) {
        await p.send('Page.addScriptToEvaluateOnNewDocument',
          { source: more.before })
      }
      await p.go(url + (more.query ?? ''))
      const h = new Hands(p)
      await run(p, h)
      expect(p.errors).toEqual([])
      const out = p.requests.filter(r =>
        !r.startsWith('blob:') && !r.startsWith('data:') &&
        !r.startsWith(url))
      expect(out).toEqual([])
    } finally { await p.close() }
  }
  const ready = async (p: Page, h: Hands): Promise<string> => {
    await p.until('document.body.dataset.mode')
    await h.settle()
    return p.eval<string>('document.body.dataset.mode')
  }
  const project = (p: Page): Promise<Project> =>
    p.eval<Project>('quill.store.history.project')
  const saved = async (
    dir: string, name: RegExp
  ): Promise<Uint8Array> => {
    for (let i = 0; i < 200; i++) {
      const f = readdirSync(dir).find(x => name.test(x))
      if (f) return new Uint8Array(readFileSync(join(dir, f)))
      await new Promise(r => setTimeout(r, 50))
    }
    throw Error('No download ' + name + ' in ' + readdirSync(dir))
  }

  it('goes from the diode to Chip #2 by hand', async () => {
    const down = join(box, 'down')
    mkdirSync(down)
    await visit(async (p, h) => {
      console.log(p.version)
      await p.send('Browser.setDownloadBehavior',
        { behavior: 'allow', downloadPath: down })
      expect(await ready(p, h)).toBe('worker')

      // The diode dies, and two pills bring it back.
      const mode = (): Promise<{ f0: number; Qi: number } | null> =>
        p.eval('quill.store.now().s.device.mode')
      await h.press('Chip QuILL Chip #1.  Choose a chip')
      await h.press("Open Dr. Yang's 2025 DC Diode at 5 GHz " +
        '(Watch Why It Dies)')
      expect(await mode()).toBeNull()
      await h.press('Change substrate', '.pill')
      await h.press('Bridge the contact', '.pill')
      expect((await mode())?.Qi).toBeGreaterThan(50000)

      // A slider drag is one undo step.  Typing is exact.
      const id = await p.eval<string>(
        'document.querySelector("input[type=range]").id')
      const r = await p.eval<[number, number, number]>(`(() => {
        const r = document.getElementById('${id}')
          .getBoundingClientRect()
        return [r.left, r.top + r.height / 2, r.width] })()`)
      const x = (f: number): number =>
        r[0] + 8 + (r[2] - 16) * (f - 4) / 4
      const rev = (await project(p)).revision
      await p.drag(x(5), r[1], x(5.5), r[1], 30)
      await h.settle()
      expect((await project(p)).revision).toBe(rev + 1)
      expect((await project(p)).intent.target_Hz / 1e9)
        .toBeCloseTo(5.5, 1)
      await p.eval(`(() => { const i = document.getElementById(
        '${id}-n'); i.focus(); i.select() })()`)
      await p.send('Input.insertText', { text: '5.5' })
      await p.key('Enter', 'Enter', 0, 13)
      await h.settle()
      expect(rel((await mode())?.f0 ?? 0, 5.5e9)).toBeLessThan(1e-4)

      await h.press('Stamp & Wire', '.act')
      await h.idle()
      expect((await project(p)).mother.status).toBe('frozen')

      // Rough clicks snap to the crosses.
      await h.press('Bubble', '.dock')
      await h.idle()
      await p.until('quill.store.photo')
      await h.settle()
      const t = truth()
      const off: Spot[] = [[5, -4], [-6, 3], [4, 5], [-3, -5]]
      for (const [i, m] of t.marks.entries()) {
        const o = off[i] as Spot
        const a = await h.at('photo', [m[0] + o[0], m[1] + o[1]])
        await p.click(a[0], a[1])
        await h.settle()
      }
      const marks = (await project(p)).stamp.marks_px
      const miss = Math.max(...marks.map((m, i) => Math.hypot(
        m[0] - (t.marks[i] as Spot)[0],
        m[1] - (t.marks[i] as Spot)[1])))
      console.log('worst snapped cross, pixels', miss)
      expect(miss).toBeLessThan(0.5)
      await h.press('Confirm the squares')
      for (const k of ['T', 'B'] as const) {
        const c = scene('bubble').targets[k] as Spot
        const a = await h.at('photo', camera(c[0], c[1]))
        await p.click(a[0] + 2, a[1] - 2)
        await h.idle()
      }
      await p.until('quill.store.now().patch?.ok')
      await h.idle()

      // Pull the top wire into the bubble, then let the pill fix it.
      const w = await p.eval<Spot[]>('quill.store.now().patch' +
        '.wires.find(w => w.port === "T").path')
      const seg = w.slice(1).map((b, i) => [w[i] as Spot, b] as
        const).sort((a, b) => Math.hypot(b[0][0] - b[1][0],
        b[0][1] - b[1][1]) - Math.hypot(a[0][0] - a[1][0],
        a[0][1] - a[1][1]))[0] as readonly [Spot, Spot]
      const a = await h.at('photo', camera(
        (seg[0][0] + seg[1][0]) / 2000,
        (seg[0][1] + seg[1][1]) / 2000))
      const b = await h.at('photo', camera(-46, 2))
      await p.drag(a[0], a[1], b[0], b[1], 20)
      await p.until('quill.store.now().patch?.blocked')
      expect(await p.eval('quill.store.now().patch.blocked.object'))
        .toBe('a bubble')
      await h.press('Route around it', '.pill')
      await h.idle()
      await p.until('quill.store.now().patch?.ok')

      // Both masks leave as real files on one origin.
      await h.press('Export')
      for (const n of ['mother_chip.gds', 'flake_bridge_patch.gds',
        'ADS 2027 bundle', 'Cleanroom Traveler', 'Cryo Wiring',
        'Measurement package']) {
        await h.press('Download ' + n)
      }
      const mother = await saved(down, /^mother_chip\.gds$/)
      const patch = await saved(down, /^flake_bridge_patch\.gds$/)
      expect(readGds(mother, MOTHER_POLICY).polygons.length)
        .toBeGreaterThan(10)
      expect(sha(mother)).toBe((await project(p)).mother.gdsHash)
      const on = readGds(patch, PATCH_POLICY).polygons
      expect(new Set(on.map(q => q.layer)).has(21)).toBe(true)
      const ads = readZip(await saved(down, /_ads\.zip$/))
      expect([...ads.keys()]).toContain('ads/layer.map')
      const lab = readZip(await saved(down, /_measure\.zip$/))
      expect(sha(lab.get('measure/run.py') as Uint8Array)).toBe(
        sha(readFileSync(new URL('src/assets/run.py', ROOT))))
      await saved(down, /^traveler\.html$/)
      await saved(down, /^wiring\.svg$/)
      await p.key('Escape', 'Escape', 0, 27)
      await h.settle()

      await h.press('Measure & Learn', '.act')
      await h.idle()
      await h.press('Simulate cooldown', '.dock')
      await h.idle()
      await h.press('Compare', '.act')
      await h.idle()
      await h.press('Update card', '.act')
      await h.press('Add the practice card')
      const q = await project(p)
      expect(q.cards).toHaveLength(1)
      expect(q.cards[0]?.synthetic).toBe(true)
      expect(q.fits.every(f => f.good)).toBe(true)

      // Ctrl+S saves a file that Node can open and replay.
      await p.key('s', 'KeyS', 2, 83)
      const o = loadProject(await saved(down, /\.quill$/))
      expect(o.notes).toEqual([])
      expect(o.history.project).toEqual(q)
    })
  }, 180000)

  it('carries a card to its socket', async () => {
    await visit(async (p, h) => {
      await ready(p, h)
      const film = (): Promise<string> =>
        p.eval('quill.store.project.stack.film.id')
      const go = (x: number, y: number): Promise<unknown> =>
        p.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved', button: 'left', buttons: 1, x, y
        })
      const lift = async (): Promise<Spot[]> => {
        const a = await h.find('.card > button[title=Film]')
        await p.drag(a[0], a[1], a[0] + 200, a[1] + 40, 8, false)
        const b = await h.at('die', [2500000, 2500000])
        await go(b[0], b[1])
        await h.settle()
        // Middle of every row that the list shows.
        return p.eval<Spot[]>(`(() => {
          const b = quill.shell.bench
          const r = b.canvas.getBoundingClientRect()
          const o = b.carry.fan
          return b.carry.list.map((c, i) => [r.left + o[0] + 90,
            r.top + o[1] + i * 44 + 18]) })()`)
      }
      const q0 = await project(p)
      expect(await film()).toBe('nb')
      let rows = await lift()
      expect(rows).toHaveLength(3)
      const al = rows[1] as Spot
      await go(al[0], al[1])
      await h.settle()
      expect(await film()).toBe('al')
      expect((await project(p)).stack.film.id).toBe('nb')
      if (process.env['QUILL_SHOTS']) {
        await h.see(join(process.env['QUILL_SHOTS'], 'carry.png'))
      }

      // Escape restores the base, and later motion stays quiet.
      await p.key('Escape', 'Escape', 0, 27)
      await go(al[0], al[1] + 2)
      await h.settle()
      expect(await film()).toBe('nb')
      expect(await p.eval('quill.shell.bench.carry')).toBeNull()
      await p.mouse('mouseReleased', al[0], al[1])
      await h.settle()
      expect(await project(p)).toEqual(q0)

      // A release is one step in the history.
      rows = await lift()
      await go(al[0], al[1])
      await p.mouse('mouseReleased', al[0], al[1])
      await h.settle()
      const q = await project(p)
      expect(q.stack.film.id).toBe('al')
      expect(q.revision).toBe(q0.revision + 1)
      expect(await p.eval('quill.store.history.undoLabel'))
        .toBe('Film Al')

      // The next click on the same card still works.
      const open = (): Promise<string> =>
        p.eval('String(quill.store.ui.rail)')
      const was = await open()
      const c = await h.find('.card > button[title=Film]')
      await p.click(c[0], c[1])
      await h.settle()
      expect(await open()).not.toBe(was)
      await h.press('Undo Film Al')
      expect((await project(p)).stack.film.id).toBe('nb')
    })
  }, 60000)

  it('shrinks the plot while two fingers move', async () => {
    await visit(async (p, h) => {
      await p.size(390, 844, true)
      await p.send('Emulation.setTouchEmulationEnabled',
        { enabled: true })
      await ready(p, h)
      const look = (): Promise<{ strip: number; at: Spot;
        k: number; pinch: boolean }> => p.eval(`(() => {
        const b = quill.shell.bench
        return { k: b.die.k, at: b.die.screen([0, 0]),
          strip: document.querySelector('.strip').clientHeight,
          pinch: document.getElementById('app')
            .hasAttribute('data-pinch') } })()`)
      const touch = async (
        type: string, l: Spot[]
      ): Promise<void> => {
        await p.send('Input.dispatchTouchEvent', {
          type, touchPoints: l.map(([x, y], id) => ({ x, y, id }))
        })
        await h.settle()
      }
      const a = await look()
      expect(a.strip).toBeGreaterThan(140)
      await touch('touchStart', [[150, 250]])
      await touch('touchStart', [[150, 250], [250, 250]])
      await touch('touchMove', [[150, 250], [250.5, 250]])
      const b = await look()
      if (process.env['QUILL_SHOTS']) {
        await h.see(join(process.env['QUILL_SHOTS'], 'pinch.png'))
      }
      expect(b.pinch).toBe(true)
      expect(b.strip).toBeLessThan(50)
      // Half a pixel of motion moves the drawing about as little.
      expect(Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]))
        .toBeLessThan(2.5)
      await touch('touchMove', [[100, 250], [300.5, 250]])
      expect((await look()).k / b.k).toBeCloseTo(2, 1)
      await touch('touchEnd', [])
      const c = await look()
      expect(c.pinch).toBe(false)
      expect(c.strip).toBe(a.strip)
      expect((await project(p)).revision).toBe(0)
    })
  }, 60000)

  it('takes dropped files', async () => {
    const dir = join(box, 'drop')
    mkdirSync(dir)
    const photo = join(dir, 'stamp photo.png')
    writeFileSync(photo, png())
    for (const n of ['witness', 'device']) {
      writeFileSync(join(dir, n + '.s1p'), oracleBytes(n + '.s1p'))
    }
    writeFileSync(join(dir, 'bad.s1p'), 'not a sweep')
    const drop = async (
      p: Page, h: Hands, file: string
    ): Promise<void> => {
      const data = {
        items: [], files: [file], dragOperationsMask: 1
      }
      const [x, y] = await h.find('#bench')
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await p.send('Input.dispatchDragEvent',
          { type, x, y, data })
      }
      await h.settle()
      await h.idle()
    }
    await visit(async (p, h) => {
      await ready(p, h)
      await h.press('Stamp & Wire', '.act')
      await h.idle()
      await drop(p, h, photo)
      await p.until('quill.store.photo')
      const s = (await project(p)).stamp
      expect(s.source).toBe('photo')
      expect([s.width, s.height]).toEqual([1536, 1536])
      expect(s.imageHash).toBe(sha(readFileSync(photo)))
      await h.settle()
      const t = truth()
      for (const m of t.marks) {
        const a = await h.at('photo', [m[0] + 3, m[1] - 2])
        await p.click(a[0], a[1])
        await h.settle()
      }
      const got = (await project(p)).stamp.marks_px
      expect(got).toHaveLength(4)
      for (const [i, m] of got.entries()) {
        const a = t.marks[i] as Spot
        expect(Math.hypot(m[0] - a[0], m[1] - a[1]))
          .toBeLessThan(0.5)
      }

      // Two sweeps name their own channel or ask for it.
      await h.press('Measure', '.top')
      await h.idle()
      for (const n of ['Witness', 'Device']) {
        await drop(p, h, join(dir, n.toLowerCase() + '.s1p'))
        if (await p.eval('quill.store.ui.ask !== null')) {
          await h.press(n === 'Witness' ? 'Spectator' : 'Device')
          await h.idle()
        }
      }
      const q = await project(p)
      expect(q.runs.map(r => r.channel)).toEqual(
        ['witness', 'device'])
      expect(q.fits.every(f => f.good)).toBe(true)
      const rev = q.revision
      await drop(p, h, join(dir, 'bad.s1p'))
      await p.until('quill.store.ui.error || quill.store.ui.ask')
      expect((await project(p)).revision).toBe(rev)
    })
  }, 120000)

  it('finishes the practice run by keyboard alone', async () => {
    await visit(async (p, h) => {
      await ready(p, h)
      const press = async (text: string): Promise<void> => {
        for (let i = 0; i < 120; i++) {
          const at = await p.eval<string>('(document.activeElement' +
            '?.textContent ?? "").trim() + "|" + (document' +
            '.activeElement?.getAttribute("aria-label") ?? "")')
          if (at.split('|').includes(text)) {
            await p.key('Enter', 'Enter', 0, 13)
            await h.settle()
            return
          }
          await p.key('Tab', 'Tab', 0, 9)
        }
        throw Error('Tab never reached ' + text)
      }
      // Search finds a command and runs it.
      await p.key('k', 'KeyK', 2, 75)
      await h.settle()
      await p.send('Input.insertText', { text: 'practice' })
      await h.settle()
      await p.key('Enter', 'Enter', 0, 13)
      await h.settle()
      await p.until('document.querySelector(".coach")')
      const step = '((document.querySelector(".coach")' +
        '?.textContent ?? "") + quill.store.history.project' +
        '.revision)'
      let n = 0
      for (; n < 30; n++) {
        const was = await p.eval<string>(step)
        if (!was.includes('Show me')) break
        await press('Show me')
        await h.idle()
        await p.until(step + ' !== ' + JSON.stringify(was))
        await h.idle()
      }
      await press('Update card')
      await press('Add the practice card')
      const q = await project(p)
      console.log('keyboard practice, steps shown', n)
      expect(q.cards).toHaveLength(1)
      const rev = q.revision
      await p.eval('document.activeElement?.blur()')
      await p.key('z', 'KeyZ', 2, 90)
      await h.settle()
      const u = await project(p)
      expect(u.revision).toBe(rev + 1)
      expect(u.cards).toHaveLength(0)
      await p.key('z', 'KeyZ', 10, 90)
      await h.settle()
      expect((await project(p)).cards).toHaveLength(1)
    })
  }, 180000)

  const loop = async (p: Page, h: Hands): Promise<void> => {
    await h.press('Stamp & Wire', '.act')
    await h.idle()
    await h.press('Measure', '.top')
    await h.idle()
    await h.press('Simulate cooldown', '.dock')
    await h.idle()
    const q = await project(p)
    expect(q.mother.status).toBe('frozen')
    expect(q.fits).toHaveLength(2)
    expect(q.fits.every(f => f.good)).toBe(true)
  }

  it('runs on the page thread when asked', async () => {
    await visit(async (p, h) => {
      expect(await ready(p, h)).not.toBe('worker')
      await loop(p, h)
    }, { query: '?worker=off' })
  }, 120000)

  it('runs when workers and storage are blocked', async () => {
    const no = '() => { throw new DOMException("no", ' +
      '"SecurityError") }'
    await visit(async (p, h) => {
      expect(await ready(p, h)).not.toBe('worker')
      await loop(p, h)
    }, {
      before: 'window.Worker = function () { throw new Error(' +
        '"blocked") };' + ['localStorage', 'sessionStorage',
        'indexedDB', 'caches'].map(n => 'Object.defineProperty(' +
        'window, "' + n + '", { get: ' + no + ' });').join('')
    })
  }, 120000)

  it('explains a browser without WebAssembly', async () => {
    await visit(async p => {
      await p.until('document.body.textContent.includes(' +
        '"WebAssembly is required")')
      expect(await p.eval('document.querySelectorAll(' +
        '"input[type=file]").length')).toBe(1)
    }, { before: 'delete window.WebAssembly' })
  }, 60000)

  it('fits small, tall and dark screens', async () => {
    await visit(async (p, h) => {
      await ready(p, h)
      for (const [w, t] of [[1024, 700], [720, 450], [390, 844],
        [360, 780], [320, 568], [560, 800], [760, 900],
        [1920, 1080]] as const) {
        for (const scheme of ['light', 'dark']) {
          await p.size(w, t)
          await p.send('Emulation.setEmulatedMedia', {
            features: [
              { name: 'prefers-color-scheme', value: scheme },
              { name: 'prefers-reduced-motion', value: 'reduce' }]
          })
          await h.settle()
          await h.settle()
          const wide = await p.eval<number>(
            'document.documentElement.scrollWidth')
          expect(wide, w + ' ' + scheme).toBeLessThanOrEqual(w)
          // Every button of the top bar can be seen and hit.
          const l = await p.eval<[number, number, number, number,
            string][]>(`[...document.querySelectorAll(
            '.top button')].map(e => {
              const r = e.getBoundingClientRect()
              return [r.left, r.top, r.right, r.bottom,
                e.getAttribute('aria-label') || e.textContent]
            }).filter(r => r[2] > r[0])`)
          expect(l.length).toBeGreaterThan(6)
          for (const [i, a] of l.entries()) {
            const name = w + ' ' + a[4]
            expect(a[0], name).toBeGreaterThanOrEqual(0)
            expect(a[2], name).toBeLessThanOrEqual(w)
            expect(a[2] - a[0], name).toBeGreaterThanOrEqual(44)
            for (const b of l.slice(i + 1)) {
              expect(Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1
                && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1,
              name + ' / ' + b[4]).toBe(false)
            }
          }
          if (process.env['QUILL_SHOTS']) {
            await h.see(join(process.env['QUILL_SHOTS'],
              w + '.png'))
          }
        }
      }
    })
  }, 60000)
})
