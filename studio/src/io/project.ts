// The .quill file.  Project, event log and every original byte
// that the project refers to, each under its digest.
import { openProject } from '../model/migrations'
import { History } from '../model/history'
import type { Change, Commit, Saved } from '../model/history'
import type { Project } from '../model/schema'
import { canonical, sha256Sync } from './digest'
import { readZip, writeZip, ZipError } from './zip'
import type { Files } from './zip'

// Original photos and traces, keyed by SHA-256.
export interface Asset {
  name: string
  type: string
  bytes: Uint8Array
}

export type Assets = Map<string, Asset>

export interface Opened {
  history: History
  assets: Assets
  // Things a person should know about this file.
  notes: string[]
}

const utf8 = new TextEncoder()

export function text(b: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(b)
}

// Digests of original files that the present project needs.
export function neededAssets(p: Project): string[] {
  const l = p.runs.filter(r => r.origin !== 'synthetic')
    .map(r => r.hash)
  if (p.stamp.source === 'photo' && p.stamp.imageHash) {
    l.push(p.stamp.imageHash)
  }
  return [...new Set(l)].sort()
}

export function saveProject(
  h: History, assets: Assets, build: string
): Uint8Array<ArrayBuffer> {
  const files: Files = new Map()
  files.set('project.json', utf8.encode(canonical(h.project)))
  files.set('history.json', utf8.encode(canonical(h.save())))
  const names: { hash: string; name: string; type: string }[] = []
  for (const [hash, a] of [...assets].sort(
    (x, y) => x[0] < y[0] ? -1 : 1)) {
    files.set('raw/' + hash, a.bytes)
    names.push({ hash, name: a.name, type: a.type })
  }
  const manifest = {
    format: 'quill', version: 1, build, project: h.project.id,
    revision: h.project.revision, assets: names,
    files: [...files].map(([path, b]) => ({
      path, bytes: b.length, sha256: sha256Sync(b)
    }))
  }
  files.set('manifest.json', utf8.encode(canonical(manifest)))
  return writeZip(files)
}

type Raw = Record<string, unknown>

const isRaw = (x: unknown): x is Raw =>
  typeof x === 'object' && x !== null && !Array.isArray(x)

function json(files: Files, path: string): unknown {
  const b = files.get(path)
  if (!b) throw new ZipError('The file has no ' + path)
  try {
    return JSON.parse(text(b))
  } catch {
    throw new ZipError(path + ' is not valid JSON')
  }
}

function parseChange(x: unknown): Change {
  if (!isRaw(x) || !Array.isArray(x['path']) ||
    !['set', 'add', 'del'].includes(String(x['op'])) ||
    x['path'].some(k => typeof k !== 'string' &&
      !(typeof k === 'number' && Number.isInteger(k) && k >= 0))) {
    throw new ZipError('The event log is damaged')
  }
  return {
    path: x['path'] as (string | number)[],
    op: x['op'] as Change['op'],
    before: x['before'] ?? null, after: x['after'] ?? null
  }
}

function parseSaved(x: unknown): Saved {
  if (!isRaw(x) || !Array.isArray(x['commits'])) {
    throw new ZipError('The event log is damaged')
  }
  const commits = x['commits'].map((c: unknown): Commit => {
    if (!isRaw(c) || !Array.isArray(c['changes'])) {
      throw new ZipError('The event log is damaged')
    }
    const back = c['reverses']
    return {
      id: String(c['id']), baseRevision: Number(c['baseRevision']),
      revision: Number(c['revision']), kind: String(c['kind']),
      label: String(c['label']).slice(0, 200),
      changes: c['changes'].map(parseChange),
      reverses: typeof back === 'number' ? back : null
    }
  })
  return { start: openProject(x['start']), commits }
}

export function loadProject(data: Uint8Array): Opened {
  const files = readZip(data)
  const m = json(files, 'manifest.json')
  if (!isRaw(m) || m['format'] !== 'quill' ||
    !Array.isArray(m['files']) || !Array.isArray(m['assets'])) {
    throw new ZipError('This is not a QuILL project')
  }
  if (m['version'] !== 1) {
    throw new ZipError('A newer Studio wrote this project')
  }
  const listed = new Set(['manifest.json'])
  for (const f of m['files'] as unknown[]) {
    const b = isRaw(f) ? files.get(String(f['path'])) : undefined
    if (!isRaw(f) || !b || b.length !== f['bytes'] ||
      sha256Sync(b) !== f['sha256']) {
      throw new ZipError('A stored file does not match its digest')
    }
    listed.add(String(f['path']))
  }
  for (const k of files.keys()) {
    if (!listed.has(k)) {
      throw new ZipError('The manifest does not list ' + k)
    }
  }
  const project = openProject(json(files, 'project.json'))
  const assets: Assets = new Map()
  const known = new Map((m['assets'] as unknown[]).filter(isRaw)
    .map(a => [String(a['hash']), a]))
  for (const [k, bytes] of files) {
    if (!k.startsWith('raw/')) continue
    const hash = k.slice(4)
    if (sha256Sync(bytes) !== hash) {
      throw new ZipError('A stored original does not match its name')
    }
    const a = known.get(hash)
    assets.set(hash, {
      name: String(a?.['name'] ?? hash.slice(0, 12)),
      type: String(a?.['type'] ?? ''), bytes
    })
  }
  const notes: string[] = []
  for (const h of neededAssets(project)) {
    if (!assets.has(h)) {
      notes.push('The original ' + h.slice(0, 12) +
        ' is not in this file')
    }
  }
  let history: History
  try {
    history = History.load(parseSaved(json(files, 'history.json')),
      project, openProject)
  } catch (e) {
    history = new History(project)
    notes.push('The undo history could not be replayed: ' +
      (e instanceof Error ? e.message : String(e)))
  }
  return { history, assets, notes }
}
