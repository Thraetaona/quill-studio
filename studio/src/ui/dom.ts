// A small keyed renderer.  Nodes survive between frames, so focus,
// canvases and running gestures are never replaced underneath.
type Handler = (e: never) => void

export interface Props {
  key?: string
  on?: Record<string, Handler>
  // Trusted markup made by this program only.
  html?: string
  value?: string
  checked?: boolean
  disabled?: boolean
  ref?: (e: HTMLElement) => void
  [attribute: string]: unknown
}

export interface VNode { tag: string; props: Props; kids: Kid[] }
type Kid = VNode | string
export type Child = VNode | string | number | false | null |
  undefined | Child[]

function flat(x: Child[], out: Kid[] = []): Kid[] {
  for (const c of x) {
    if (Array.isArray(c)) flat(c, out)
    else if (typeof c === 'number') out.push(String(c))
    else if (c !== null && c !== undefined && c !== false &&
      c !== '') out.push(c)
  }
  return out
}

export function h(
  tag: string, props: Props | null, ...kids: Child[]
): VNode {
  return { tag, props: props ?? {}, kids: flat(kids) }
}

const KEY = Symbol('key')
const ON = Symbol('handlers')
const HTML = Symbol('html')

interface Live extends HTMLElement {
  [KEY]?: string | undefined
  [ON]?: Record<string, Handler>
  [HTML]?: string
}

const SPECIAL = new Set(['key', 'on', 'html', 'ref', 'value',
  'checked', 'disabled'])

function fire(this: Live, e: Event): void {
  const f = this[ON]?.[e.type]
  if (f) (f as (e: Event) => void).call(this, e)
}

function dress(e: Live, p: Props): void {
  for (const [k, v] of Object.entries(p)) {
    if (SPECIAL.has(k)) continue
    if (v === null || v === undefined || v === false) {
      e.removeAttribute(k)
    } else {
      const s = v === true ? '' : String(v)
      if (e.getAttribute(k) !== s) e.setAttribute(k, s)
    }
  }
  for (const a of [...e.attributes]) {
    if (!(a.name in p) && a.name !== 'disabled') {
      e.removeAttribute(a.name)
    }
  }
  const old = e[ON] ?? {}
  const now = p.on ?? {}
  for (const t of Object.keys(now)) {
    if (!(t in old)) e.addEventListener(t, fire)
  }
  for (const t of Object.keys(old)) {
    if (!(t in now)) e.removeEventListener(t, fire)
  }
  e[ON] = now
  const c = e as HTMLInputElement
  if (p.disabled !== undefined) c.disabled = p.disabled
  if (p.checked !== undefined) c.checked = p.checked
  if (p.value !== undefined && c.value !== p.value) {
    // Never overwrite what a person is typing.
    const typing = document.activeElement === e &&
      c.type !== 'range' && e.tagName !== 'SELECT'
    if (!typing) c.value = p.value
  }
}

export function patch(parent: Live, kids: Kid[]): void {
  const keyed = new Map<string, Live>()
  for (const c of parent.children) {
    const k = (c as Live)[KEY]
    if (k !== undefined) keyed.set(k, c as Live)
  }
  let at: ChildNode | null = parent.firstChild
  const used = new Set<ChildNode>()
  for (const v of kids) {
    while (at && used.has(at)) at = at.nextSibling
    if (typeof v === 'string') {
      if (at && at.nodeType === 3) {
        if (at.nodeValue !== v) at.nodeValue = v
      } else {
        const t = document.createTextNode(v)
        parent.insertBefore(t, at)
        at = t
      }
      used.add(at)
      at = at.nextSibling
      continue
    }
    const key = v.props.key
    let e: Live | null = null
    if (key !== undefined) {
      const k = keyed.get(key)
      if (k && k.localName === v.tag) e = k
    } else if (at instanceof Element && (at as Live)[KEY] ===
      undefined && at.localName === v.tag) e = at as Live
    if (!e) {
      e = document.createElement(v.tag) as Live
      e[KEY] = key
    }
    if (e !== at) parent.insertBefore(e, at)
    else at = at.nextSibling
    used.add(e)
    // Children first, so that a select finds its option.
    if (v.props.html !== undefined) {
      if (e[HTML] !== v.props.html) {
        e.innerHTML = v.props.html
        e[HTML] = v.props.html
      }
    } else patch(e, v.kids)
    dress(e, v.props)
    v.props.ref?.(e)
  }
  for (const c of [...parent.childNodes]) {
    if (!used.has(c)) c.remove()
  }
}

// ----- small shared pieces -----

export function button(
  label: Child, click: () => void, more: Props = {}
): VNode {
  return h('button', {
    type: 'button', ...more, on: { ...more.on, click }
  }, label)
}
