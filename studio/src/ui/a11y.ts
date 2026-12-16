// One polite voice, focus kept inside sheets, and plain names.
let box: HTMLElement | null = null
let last = ''

export function voice(): HTMLElement {
  if (!box) {
    box = document.createElement('div')
    box.className = 'gone'
    box.setAttribute('aria-live', 'polite')
    box.setAttribute('role', 'status')
    document.body.append(box)
  }
  return box
}

export function say(text: string): void {
  const v = voice()
  // Repeat the same words by changing an invisible space.
  v.textContent = text === last ? text + '\u00a0' : text
  last = v.textContent
}

const REACH = 'button:not(:disabled), input:not(:disabled), ' +
  'select:not(:disabled), textarea, a[href], [tabindex="0"]'

let before: HTMLElement | null = null

export function holdFocus(sheet: HTMLElement | null): void {
  if (!sheet) {
    if (before?.isConnected) before.focus()
    before = null
    return
  }
  if (sheet.contains(document.activeElement)) return
  if (!before) before = document.activeElement as HTMLElement | null
  const first = sheet.querySelector<HTMLElement>('[data-first]') ??
    sheet.querySelector<HTMLElement>(REACH)
  first?.focus()
}

export function trapTab(e: KeyboardEvent, sheet: HTMLElement):
  void {
  if (e.key !== 'Tab') return
  const l = [...sheet.querySelectorAll<HTMLElement>(REACH)]
    .filter(x => x.offsetParent !== null)
  const a = l[0]
  const z = l[l.length - 1]
  if (!a || !z) return
  if (e.shiftKey && document.activeElement === a) {
    e.preventDefault()
    z.focus()
  } else if (!e.shiftKey && document.activeElement === z) {
    e.preventDefault()
    a.focus()
  }
}
