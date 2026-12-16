// Serializable commits with compare-and-swap, undo as a fresh
// revision, and a checkpoint every fifty actions.
import { canonical } from '../io/digest'
import type { Project } from './schema'

export interface Change {
  path: (string | number)[]
  op: 'set' | 'add' | 'del'
  before: unknown
  after: unknown
}

export interface Commit {
  id: string
  baseRevision: number
  revision: number
  kind: string
  label: string
  changes: Change[]
  // Revision this commit reverses, for undo.
  reverses: number | null
}

export class ConflictError extends Error {}

type Bag = Record<string | number, unknown>

const isBag = (x: unknown): x is Bag =>
  typeof x === 'object' && x !== null

// Smallest set of path changes from a to b.
export function diff(
  a: unknown, b: unknown, path: (string | number)[] = [],
  out: Change[] = []
): Change[] {
  if (Object.is(a, b)) return out
  const list = Array.isArray(a) && Array.isArray(b)
  const both = isBag(a) && isBag(b) &&
    Array.isArray(a) === Array.isArray(b)
  if (!both) {
    out.push({ path, op: 'set', before: a, after: b })
    return out
  }
  if (list) {
    const p = a as unknown[]
    const q = b as unknown[]
    const plain = (l: unknown[]): boolean =>
      l.every(x => !isBag(x) || Array.isArray(x))
    if (plain(p) && plain(q)) {
      if (canonical(p) !== canonical(q)) {
        out.push({ path, op: 'set', before: a, after: b })
      }
      return out
    }
    const n = Math.min(p.length, q.length)
    for (let i = 0; i < n; i++) diff(p[i], q[i], [...path, i], out)
    for (let i = p.length - 1; i >= n; i--) {
      out.push({
        path: [...path, i], op: 'del', before: p[i], after: null
      })
    }
    for (let i = n; i < q.length; i++) {
      out.push({
        path: [...path, i], op: 'add', before: null, after: q[i]
      })
    }
    return out
  }
  const p = a as Bag
  const q = b as Bag
  for (const k of Object.keys(p)) {
    if (!(k in q)) {
      out.push({
        path: [...path, k], op: 'del', before: p[k], after: null
      })
    } else diff(p[k], q[k], [...path, k], out)
  }
  for (const k of Object.keys(q)) {
    if (!(k in p)) {
      out.push({
        path: [...path, k], op: 'add', before: null, after: q[k]
      })
    }
  }
  return out
}

export function invertChanges(c: readonly Change[]): Change[] {
  const flip = { set: 'set', add: 'del', del: 'add' } as const
  return c.map(x => ({
    path: x.path, op: flip[x.op], before: x.after, after: x.before
  })).reverse()
}

function edit(root: unknown, c: Change, depth: number): unknown {
  const key = c.path[depth]
  if (key === undefined) {
    if (canonical(root) !== canonical(c.before)) {
      throw new ConflictError('A value changed underneath')
    }
    return c.after
  }
  if (!isBag(root) || key === '__proto__') {
    throw new ConflictError('A path no longer exists')
  }
  const copy = (Array.isArray(root) ? [...root]
    : { ...root }) as Bag
  if (depth === c.path.length - 1 && c.op !== 'set') {
    const has = Object.hasOwn(copy, key)
    if (c.op === 'add') {
      if (has) throw new ConflictError('A value already exists')
      copy[key] = c.after
    } else {
      if (!has || canonical(copy[key]) !== canonical(c.before)) {
        throw new ConflictError('A value changed underneath')
      }
      if (Array.isArray(copy)) copy.splice(Number(key), 1)
      else delete copy[key]
    }
    return copy
  }
  if (!Object.hasOwn(copy, key)) {
    throw new ConflictError('A path no longer exists')
  }
  copy[key] = edit(copy[key], c, depth + 1)
  return copy
}

export function applyCommit(p: Project, c: Commit): Project {
  if (p.revision !== c.baseRevision) {
    throw new ConflictError('The project moved to a newer revision')
  }
  let q: unknown = p
  for (const x of c.changes) q = edit(q, x, 0)
  return { ...q as Project, revision: c.revision }
}

const EVERY = 50

export interface Saved { start: Project; commits: Commit[] }

export class History {
  project: Project
  commits: Commit[] = []
  checkpoints: Project[]
  private done: Commit[] = []
  private undone: Commit[] = []

  constructor(start: Project) {
    this.project = start
    this.checkpoints = [start]
  }

  private put(
    kind: string, label: string, changes: Change[],
    reverses: number | null
  ): Commit {
    const base = this.project.revision
    const c: Commit = {
      id: 'c' + (base + 1), baseRevision: base, revision: base + 1,
      kind, label, changes, reverses
    }
    this.project = applyCommit(this.project, c)
    this.commits.push(c)
    if (this.commits.length % EVERY === 0) {
      this.checkpoints.push(this.project)
    }
    return c
  }

  // Null when nothing changed.
  commit(
    kind: string, label: string, next: Project,
    baseRevision: number = this.project.revision
  ): Commit | null {
    if (baseRevision !== this.project.revision) {
      throw new ConflictError('The edit started from an old revision')
    }
    const changes = diff(this.project,
      { ...next, revision: this.project.revision })
    if (changes.length === 0) return null
    const c = this.put(kind, label, changes, null)
    this.done.push(c)
    this.undone = []
    return c
  }

  get undoLabel(): string | null {
    return this.done[this.done.length - 1]?.label ?? null
  }

  get redoLabel(): string | null {
    return this.undone[this.undone.length - 1]?.label ?? null
  }

  undo(): Commit | null {
    const c = this.done.pop()
    if (!c) return null
    this.undone.push(c)
    return this.put('undo', 'Undo ' + c.label,
      invertChanges(c.changes), c.revision)
  }

  redo(): Commit | null {
    const c = this.undone.pop()
    if (!c) return null
    this.done.push(c)
    return this.put('redo', 'Redo ' + c.label, c.changes,
      null)
  }

  save(): Saved {
    return {
      start: this.checkpoints[0] as Project, commits: this.commits
    }
  }

  // Replay a saved log.  It must end at the saved project, and
  // each state on the way must be a valid project.
  static load(
    s: Saved, end: Project, check: (p: unknown) => Project
  ): History {
    const h = new History(s.start)
    for (const [i, c] of s.commits.entries()) {
      h.project = check(applyCommit(h.project, c))
      h.commits.push(c)
      if ((i + 1) % EVERY === 0) h.checkpoints.push(h.project)
      if (c.kind === 'undo') {
        const u = h.done.pop()
        if (u) h.undone.push(u)
      } else if (c.kind === 'redo') {
        const u = h.undone.pop()
        if (u) h.done.push(u)
      } else {
        h.done.push(c)
        h.undone = []
      }
    }
    if (canonical(h.project) !== canonical(end)) {
      throw new ConflictError('The event log does not match')
    }
    return h
  }
}
