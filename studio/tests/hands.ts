// Operate the page as a person does, with a real mouse, a real
// keyboard and the text on the buttons.
import { writeFileSync } from 'node:fs'
import type { Page } from './browser'

export type Spot = [number, number]

export class Hands {
  readonly p: Page
  constructor(p: Page) { this.p = p }

  // Center of the first visible match, in page pixels.
  async find(sel: string, text = ''): Promise<Spot> {
    const js = `(() => {
      const want = ${JSON.stringify(text)}
      const l = [...document.querySelectorAll(${JSON.stringify(
      sel)})].filter(e => !want || e.textContent.trim() === want ||
        e.getAttribute('aria-label') === want)
      for (const e of l) {
        e.scrollIntoView({ block: 'nearest' })
        const r = e.getBoundingClientRect()
        if (r.width && r.height) {
          return [r.left + r.width / 2, r.top + r.height / 2]
        }
      }
      return null
    })()`
    const at = await this.p.eval<Spot | null>(js)
    if (!at) throw Error('Nothing to click for ' + sel + ' ' + text)
    return at
  }

  async press(text: string, within = ''): Promise<void> {
    const sel = within + ' button'
    await this.p.until(`[...document.querySelectorAll(${
      JSON.stringify(sel)})].some(e => !e.disabled &&
      (e.textContent.trim() === ${JSON.stringify(text)} ||
      e.getAttribute('aria-label') === ${JSON.stringify(text)}))`)
    const [x, y] = await this.find(sel, text)
    await this.p.click(x, y)
    await this.settle()
  }

  // Two frames, so the next read sees the result.
  async settle(): Promise<void> {
    await this.p.eval('new Promise(r => requestAnimationFrame(() ' +
      '=> requestAnimationFrame(() => r(1))))')
  }

  async idle(): Promise<void> {
    await this.p.until('!quill.store.ui.busy', 30000)
    await this.settle()
  }

  // A point of the photo or the chip in page pixels.
  async at(space: 'photo' | 'die', q: Spot): Promise<Spot> {
    return this.p.eval<Spot>(`(() => {
      const b = quill.shell.bench
      const r = b.canvas.getBoundingClientRect()
      const s = b.${space}.screen([${q[0]}, ${q[1]}])
      return [r.left + s[0], r.top + s[1]] })()`)
  }

  async project<T>(path: string): Promise<T> {
    return this.p.eval<T>('quill.store.history.project' + path)
  }

  async see(file: string): Promise<void> {
    writeFileSync(file, await this.p.shot())
  }
}
