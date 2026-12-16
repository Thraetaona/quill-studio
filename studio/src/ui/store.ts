// One owner of the project, its derived state and the screen state.
// Every committed edit goes through History.  Previews never do.
import { hashJson, canonical, sha256 } from '../io/digest'
import type { Asset, Assets } from '../io/project'
import { loadProject, neededAssets, saveProject } from
  '../io/project'
import type { Build } from '../io/bundle'
import { luminance } from '../draw/microscope'
import type { Gray, SceneId } from '../draw/microscope'
import type { JobMap } from '../kernel/jobs'
import { StaleJob } from '../kernel/executor'
import type { Executor } from '../kernel/executor'
import { reflection } from '../kernel/physics'
import type { CircleFit } from '../kernel/physics'
import { buildMother, localMarks } from '../layout/mother'
import type { MotherModel } from '../layout/mother'
import { patchKey, sketchLead } from '../layout/patch'
import type { PatchInput, PatchResult } from '../layout/patch'
import { repair } from '../layout/issueActions'
import type { Repair } from '../layout/issueActions'
import { review } from '../layout/rules'
import type { Issue, MotherFacts } from '../layout/rules'
import * as Cmd from '../model/commands'
import { study } from '../model/derive'
import type { ChannelModel, Study } from '../model/derive'
import { History } from '../model/history'
import { preset } from '../model/presets'
import { parseProject } from '../model/schema'
import type {
  Channel, MotherSpec, Port, Project, Pt, Stage, Trace
} from '../model/schema'
import { recover } from '../io/traveler'
import type { ColumnMap } from '../data/csv'
import type { Learned } from '../data/uncertainty'
import type { View as PlotView } from '../draw/traces'

export type CardId =
  | 'field' | 'film' | 'line' | 'device' | 'probes' | 'fridge'
  | 'photo' | 'marks' | 'tabs' | 'wires'
  | 'sweeps' | 'fit' | 'learn'

export type Sheet =
  | 'stories' | 'export' | 'search' | 'revisions' | 'traveler'
  | 'card'

export type Tab = 'values' | 'model' | 'process' | 'evidence'

export type Tool =
  | 'pan' | 'marks' | 'trace' | 'contact' | 'route'

export interface Ask {
  name: string
  bytes: Uint8Array<ArrayBuffer>
  why: 'channel' | 'columns' | 'repeat'
  channel: Channel | null
  header: string[]
  map: ColumnMap | null
  average: boolean
}

export interface Ui {
  card: CardId
  inspector: boolean
  tab: Tab
  part: string | null
  hover: string | null
  sheet: Sheet | null
  story: string
  published: boolean
  query: string
  tool: Tool
  // Next mark to click: 0..3 crosses, 4 key, 5 and 6 checks.
  mark: number
  trace: { role: Trace['role']; points: Pt[] } | null
  port: Port
  plot: PlotView
  cursor: number | null
  band: Partial<Record<Channel, [number, number]>>
  toast: { text: string; undo: boolean } | null
  coach: boolean
  busy: string
  error: string
  lens: Pt | null
  // A dropped trace with an open question.
  ask: Ask | null
  // Channel shown large in the Measure stage.
  channel: Channel
  full: boolean
  stress: string[]
  step: string
  rail: CardId | null
  bottom: 0 | 1 | 2
}

export interface PhotoView {
  hash: string
  canvas: HTMLCanvasElement
  width: number
  height: number
  gray: Gray | null
}

export interface Live {
  p: Project
  s: Study
  model: MotherModel
  facts: MotherFacts | null
  holes: Int32Array | null
  patch: PatchResult | null
  // The last valid route, shown gray while a newer one runs.
  lastPatch: PatchResult | null
  patchBusy: boolean
  // Same chip with the routed wires instead of the trial value.
  wired: Study | null
  // True while that study rests on a sketch of a moving wire.
  rough: boolean
  issues: Issue[]
}

// Runs one job at a time and then only the newest request.
class Lane<T> {
  key = ''
  value: T | null = null
  error = ''
  private running = false
  private next: { key: string; run: () => Promise<T> } | null = null
  private readonly done: () => void

  constructor(done: () => void) { this.done = done }

  want(key: string, run: () => Promise<T>): T | null {
    if (key === this.key) return this.value
    if (this.next?.key !== key && this.active !== key) {
      this.next = { key, run }
      this.pump()
    }
    return null
  }

  private active = ''

  private pump(): void {
    const n = this.next
    if (this.running || !n) return
    this.next = null
    this.running = true
    this.active = n.key
    n.run().then(v => {
      this.key = n.key
      this.value = v
      this.error = ''
    }, (e: unknown) => {
      if (e instanceof StaleJob) return
      this.key = n.key
      this.value = null
      this.error = e instanceof Error ? e.message : String(e)
    }).finally(() => {
      this.running = false
      this.active = ''
      this.pump()
      this.done()
    })
  }

  get busy(): boolean { return this.running }
}

let serial = 0

export function newId(prefix = 'x'): string {
  serial++
  const b = new Uint8Array(6)
  globalThis.crypto?.getRandomValues(b)
  return prefix + Array.from(b, x => x.toString(16)
    .padStart(2, '0')).join('') + serial.toString(36)
}

export class Store {
  readonly x: Executor
  readonly build: Build
  history: History
  assets: Assets = new Map()
  preview: Project | null = null
  before: { project: Project; study: Study } | null = null
  savedRevision = 0
  ui: Ui
  photo: PhotoView | null = null
  // Full fit results by run id.  Rebuilt on demand after a load.
  fits = new Map<string, CircleFit>()
  fitErrors = new Map<string, string>()
  learned: { key: string; value: Learned } | null = null
  learnError = ''
  onChange: () => void = () => undefined
  say: (text: string) => void = () => undefined
  private readonly mother: Lane<JobMap['mother']['out']>
  private readonly route: Lane<PatchResult>
  readonly masks: Lane<JobMap['masks']['out']>
  private lastPatch: PatchResult | null = null
  private lastFrame = ''
  private live: Live | null = null
  private liveKey: unknown[] = []
  private readonly studies = new WeakMap<Project,
    Map<number | null, Study>>()
  private models = new Map<string, MotherModel>()

  constructor(x: Executor, build: Build) {
    this.x = x
    this.build = build
    const ping = (): void => this.onChange()
    this.mother = new Lane(ping)
    this.route = new Lane(ping)
    this.masks = new Lane(ping)
    this.history = new History(preset('chip1', newId('q')))
    this.ui = {
      card: 'line', inspector: false, tab: 'values', part: null,
      hover: null, sheet: null, story: 'chip1', published: false,
      query: '', tool: 'pan', mark: 0, trace: null, port: 'T',
      plot: 'phase', cursor: null, band: {}, toast: null,
      channel: 'device',
      coach: false, busy: '', error: '', lens: null, ask: null,
      full: false, stress: [], step: '01', rail: null, bottom: 0
    }
  }

  get project(): Project {
    return this.preview ?? this.history.project
  }

  get dirty(): boolean {
    return this.history.project.revision !== this.savedRevision
  }

  set(u: Partial<Ui>): void {
    this.ui = { ...this.ui, ...u }
    this.onChange()
  }

  // ----- edits -----

  show(next: Project): void {
    this.preview = next
    this.onChange()
  }

  cancel(): void {
    if (this.preview) {
      this.preview = null
      this.onChange()
    }
  }

  private electrical(s: Study): string {
    const c = (m: ChannelModel): unknown =>
      [m.line, m.load, m.topology, m.mode?.f0 ?? null]
    return canonical([c(s.device), c(s.witness)])
  }

  commit(
    kind: string, label: string, next: Project,
    toast = false
  ): boolean {
    const from = this.history.project
    const s = Cmd.settle(from, next, () => newId('q'))
    this.preview = null
    const old = this.studyOf(from)
    let done: boolean
    try {
      // Whatever enters the history can be saved and reopened.
      parseProject(s.project)
      done = this.history.commit(kind, label, s.project) !== null
    } catch (e) {
      this.fail(e)
      return false
    }
    if (done) {
      this.remember(from, old)
      if (s.forked) {
        this.note('New branch.  The frozen chip is unchanged.',
          true)
        this.ui = { ...this.ui, card: 'line' }
      } else if (toast) this.note(label, true)
      else this.ui = { ...this.ui, toast: null }
      this.say(label)
    }
    this.onChange()
    return done
  }

  private remember(p: Project, s: Study): void {
    const now = this.studyOf(this.history.project)
    if (this.electrical(now) !== this.electrical(s)) {
      this.before = { project: p, study: s }
    }
  }

  undo(): void { this.back(() => this.history.undo()) }
  redo(): void { this.back(() => this.history.redo()) }

  private back(f: () => { label: string } | null): void {
    this.preview = null
    const p = this.history.project
    const s = this.studyOf(p)
    const c = f()
    if (c) {
      this.remember(p, s)
      this.ui = { ...this.ui, toast: null }
      this.say(c.label)
    }
    this.onChange()
  }

  private timer = 0

  note(text: string, undo = false): void {
    this.ui = { ...this.ui, toast: { text, undo } }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.set({ toast: null }),
      7000) as unknown as number
    this.say(text)
    this.onChange()
  }

  fail(e: unknown): void {
    const t = e instanceof Error ? e.message : String(e)
    this.ui = { ...this.ui, error: t, busy: '' }
    this.say(t)
    this.onChange()
  }

  // ----- derived state -----

  private studyWith(p: Project, lead: number | null): Study {
    let m = this.studies.get(p)
    if (!m) this.studies.set(p, m = new Map())
    let s = m.get(lead)
    if (!s) m.set(lead, s = study(p, this.x.front, lead))
    return s
  }

  // The accepted route counts only while it matches the project.
  routed(p: Project): number | null {
    const r = this.lastPatch
    if (!p.patch.accepted || !r?.ok) return null
    const i = this.patchInput(p)
    return i && patchKey(i) === r.key ? r.lead_H : null
  }

  studyOf(p: Project): Study {
    return this.studyWith(p, this.routed(p))
  }

  model(spec: MotherSpec): MotherModel {
    // Fine holes come from the worker.
    const key = hashJson({ ...spec, pins: 'off' })
    let m = this.models.get(key)
    if (!m) {
      m = buildMother({ ...spec, pins: 'off' })
      if (this.models.size > 24) this.models = new Map()
      this.models.set(key, m)
    }
    return m
  }

  patchInput(p: Project): PatchInput | null {
    const spec = p.mother.spec
    if (p.mother.status !== 'frozen' || !spec ||
      p.stamp.source === 'none' || p.stamp.marks_px.length !== 4) {
      return null
    }
    const m = this.model(spec)
    return {
      host: m.host, marks: localMarks(m), gate: spec.gate,
      stamp: p.stamp, patch: p.patch, deckId: p.stack.patchDeckId,
      bridge: p.stack.bridge,
      crossDielectric: p.stack.crossDielectric
    }
  }

  now(): Live {
    const p = this.project
    const key = [p, this.mother.key, this.route.key,
      this.mother.value, this.route.value]
    if (this.live && key.every((x, i) => x === this.liveKey[i])) {
      return this.live
    }
    const input = this.patchInput(p)
    let patch: PatchResult | null = null
    if (input) {
      const k = patchKey(input)
      patch = this.route.want(k, () =>
        this.x.submit('patch', p.revision, input))
      // A valid route stays visible only on the same clicks.
      const frame = canonical([p.stamp.imageHash, p.stamp.marks_px,
        p.mother.geometryHash])
      if (frame !== this.lastFrame) {
        this.lastFrame = frame
        this.lastPatch = null
      }
      if (patch?.ok) this.lastPatch = patch
    } else this.lastPatch = null
    const s = this.studyOf(p)
    const specKey = hashJson(s.spec)
    const mo = this.mother.want(specKey, () =>
      this.x.submit('mother', p.revision,
        { spec: s.spec, specKey }))
    const rough = input && !patch && this.preview && this.lastPatch
      ? sketchLead(this.x.front, input, this.lastPatch) : null
    const wired = patch?.ok && !p.patch.accepted
      ? this.studyWith(p, patch.lead_H)
      : rough !== null ? this.studyWith(p, rough) : null
    const facts = mo?.facts ?? null
    this.live = {
      p, s, model: this.model(s.spec), facts,
      holes: mo && mo.holes.length ? mo.holes : null, patch,
      lastPatch: this.lastPatch,
      patchBusy: input !== null && patch === null, wired,
      rough: rough !== null,
      issues: review({ project: p, study: wired ?? s,
        mother: facts, patch })
    }
    this.liveKey = [p, this.mother.key, this.route.key,
      this.mother.value, this.route.value]
    return this.live
  }

  get pending(): boolean {
    return this.mother.busy || this.route.busy || this.masks.busy
  }

  fix(i: Issue): Repair {
    const l = this.now()
    return repair(i.id, {
      project: l.p, study: l.wired ?? l.s, mother: l.facts,
      patch: l.patch, kernel: this.x.front
    })
  }

  applyFix(i: Issue): void {
    const r = this.fix(i)
    if ('project' in r) this.commit('fix', r.label, r.project, true)
    else this.note(r.reason)
  }

  wantMasks(): JobMap['masks']['out'] | null {
    const l = this.now()
    const spec = l.s.spec
    if (l.patchBusy) return null
    const deck = l.p.stack.patchDeckId
    const key = hashJson([spec, l.patch?.key ?? null, deck])
    return this.masks.want(key, () => this.x.submit('masks',
      l.p.revision, { spec, patch: l.patch, patchDeck: deck }))
  }

  // ----- curves -----

  curve(c: ChannelModel, f: Float64Array): Float64Array {
    return reflection(this.x.front, c.line, c.load, c.topology, f)
  }

  // ----- project files -----

  async freeze(): Promise<void> {
    const p = this.history.project
    if (p.mother.status === 'frozen') {
      this.commit('stage', 'Stamp & Wire',
        Cmd.setStage(p, 'stamp'))
      return
    }
    this.set({ busy: 'Writing the first mask' })
    try {
      const spec = this.studyOf(p).spec
      const m = await this.x.submit('masks', p.revision,
        { spec, patch: null, patchDeck: p.stack.patchDeckId },
        'freeze')
      if (!m.mother.report.ok) {
        throw Error('The written mask differs from the design')
      }
      if (this.history.project !== p) {
        throw Error('The design changed while the mask was written')
      }
      const q = Cmd.freezeMother(p, spec, m.mother.report.sha256)
      this.ui = {
        ...this.ui, busy: '', card: 'photo', part: null,
        inspector: false
      }
      this.commit('freeze', 'Freeze the mother chip',
        Cmd.setStage(q, 'stamp'))
    } catch (e) {
      this.fail(e)
    }
  }

  go(stage: Stage): void {
    const p = this.history.project
    this.ui = {
      ...this.ui, tool: 'pan', trace: null,
      card: stage === 'build' ? 'line' : stage === 'stamp'
        ? 'photo' : 'sweeps'
    }
    if (p.activeStage !== stage) {
      this.commit('stage', stage === 'build' ? 'Build'
        : stage === 'stamp' ? 'Stamp & Wire' : 'Measure & Learn',
      Cmd.setStage(p, stage))
    } else this.onChange()
  }

  // A fresh history for one story.
  openStory(id: string, change?: (p: Project) => Project): void {
    const p = preset(id, newId('q'))
    this.replace(new History(p), new Map())
    if (change) {
      const q = change(p)
      this.commit('fix', 'Fix it', q)
    }
  }

  private replace(h: History, assets: Assets): void {
    this.history = h
    this.assets = assets
    this.preview = null
    this.before = null
    this.photo = null
    this.lastPatch = null
    this.live = null
    this.fits = new Map()
    this.fitErrors = new Map()
    this.learned = null
    this.learnError = ''
    this.savedRevision = h.project.revision
    this.ui = {
      ...this.ui, story: h.project.storyId, sheet: null,
      part: null, trace: null, tool: 'pan', band: {}, error: '',
      ask: null, toast: null,
      card: h.project.activeStage === 'build' ? 'line'
        : h.project.activeStage === 'stamp' ? 'photo' : 'sweeps'
    }
    this.onChange()
  }

  saveBytes(): Uint8Array<ArrayBuffer> {
    const keep: Assets = new Map()
    // Undo may bring back an original, so keep every one used.
    for (const [k, v] of this.assets) keep.set(k, v)
    const b = saveProject(this.history, keep, this.build.id)
    this.savedRevision = this.history.project.revision
    this.onChange()
    return b
  }

  async openBytes(b: Uint8Array): Promise<void> {
    try {
      const o = loadProject(b)
      const p = recover(o.history.project)
      this.replace(o.history, o.assets)
      if (p !== o.history.project) {
        this.commit('traveler', 'Hold interrupted steps', p)
      }
      this.say('Opened ' + p.name)
      if (o.notes.length) this.note(o.notes.join('  '))
      await this.restorePhoto()
    } catch (e) {
      this.fail(e)
    }
  }

  async restorePhoto(): Promise<void> {
    const s = this.history.project.stamp
    if (s.source === 'practice' && s.scene) {
      const v = await this.sceneView(s.scene)
      this.photo = v
    } else if (s.source === 'photo' && s.imageHash) {
      const a = this.assets.get(s.imageHash)
      if (a) {
        this.photo = await this.decode(a, s.quarterTurns,
          s.mirrored, s.imageHash)
      }
    }
    this.onChange()
  }

  missing(): string[] {
    return neededAssets(this.history.project)
      .filter(h => !this.assets.has(h))
  }

  // ----- photos -----

  async sceneView(id: SceneId): Promise<PhotoView> {
    const s = await this.x.submit('scene', 0, { id })
    const c = document.createElement('canvas')
    c.width = s.width
    c.height = s.height
    c.getContext('2d')?.putImageData(
      new ImageData(s.rgba, s.width, s.height), 0, 0)
    return {
      hash: await sha256(new Uint8Array(s.rgba.buffer)),
      canvas: c, width: s.width, height: s.height, gray: null
    }
  }

  async decode(
    a: Asset, turns: number, mirror: boolean, hash: string
  ): Promise<PhotoView> {
    if (/svg|gif/i.test(a.type) || /\.(svg|gif)$/i.test(a.name)) {
      throw Error('Save this photo as PNG, JPEG or WebP first')
    }
    let b: ImageBitmap
    try {
      b = await createImageBitmap(new Blob([
        new Uint8Array(a.bytes)], { type: a.type }))
    } catch {
      throw Error('This browser cannot read ' + a.name +
        '.  Save it as PNG or JPEG.')
    }
    if (b.width * b.height > 64e6) {
      throw Error('The photo is larger than 64 megapixels')
    }
    const odd = turns % 2 === 1
    const c = document.createElement('canvas')
    c.width = odd ? b.height : b.width
    c.height = odd ? b.width : b.height
    const g = c.getContext('2d')
    if (!g) throw Error('No canvas is available')
    g.translate(c.width / 2, c.height / 2)
    if (mirror) g.scale(-1, 1)
    g.rotate(turns * Math.PI / 2)
    g.drawImage(b, -b.width / 2, -b.height / 2)
    b.close()
    return {
      hash, canvas: c, width: c.width, height: c.height, gray: null
    }
  }

  gray(): Gray | null {
    const p = this.photo
    if (!p) return null
    if (!p.gray) {
      const g = p.canvas.getContext('2d')
      if (!g) return null
      const d = g.getImageData(0, 0, p.width, p.height)
      p.gray = {
        width: p.width, height: p.height,
        data: luminance({
          width: p.width, height: p.height,
          rgba: d.data as Uint8ClampedArray<ArrayBuffer>
        })
      }
    }
    return p.gray
  }
}
