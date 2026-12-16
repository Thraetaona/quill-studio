// Ready-made projects for the suites: a frozen mother, a practice
// photo with exact clicks, outlines and contacts.
import { camera, disk, scene, truth } from
  '../src/draw/microscope'
import type { SceneId } from '../src/draw/microscope'
import { hashJson } from '../src/io/digest'
import type { Kernel } from '../src/kernel/host'
import { buildMother, localMarks } from '../src/layout/mother'
import { solvePatch } from '../src/layout/patch'
import type { PatchInput, PatchResult } from '../src/layout/patch'
import { motherFacts } from '../src/layout/rules'
import type { Facts, MotherFacts } from '../src/layout/rules'
import * as C from '../src/model/commands'
import { study } from '../src/model/derive'
import type { Study } from '../src/model/derive'
import { preset } from '../src/model/presets'
import type { MotherSpec, Project, Pt, Trace } from
  '../src/model/schema'

export const IMAGE = 'a'.repeat(64)

export function practice(
  k: Kernel, id: SceneId, from: Project = preset('chip1', 'x')
): Project {
  const gate = id === 'gate'
  let p = C.setProbes(from, { gate })
  p = C.freezeMother(p, study(p, k).spec, null)
  const c = scene(id)
  const t = truth()
  const px = (q: readonly Pt[]): Pt[] =>
    q.map(a => camera(a[0], a[1]))
  const traces: Trace[] = [
    { id: 'top', role: 'top', points_px: px(c.top) },
    { id: 'bottom', role: 'bottom', points_px: px(c.bottom) },
    { id: 'hbn', role: 'hbn', points_px: px(c.hbn) },
    ...c.bubbles.map((b, i): Trace => ({
      id: 'bubble' + (i + 1), role: 'bubble',
      points_px: px(disk(b))
    }))
  ]
  if (gate && c.corridor) {
    traces.push({
      id: 'gate-tip', role: 'gate-tip', points_px: px(c.corridor)
    })
  }
  const g = c.targets.G
  return C.setPatch(C.setStamp(p, {
    source: 'practice', scene: id, imageHash: IMAGE, width: 1536,
    height: 1536, marks_px: t.marks, key_px: t.key,
    checks_px: t.checks
  }), {
    motherHash: p.mother.geometryHash, imageHash: IMAGE, traces,
    targets: {
      T: camera(...c.targets.T), B: camera(...c.targets.B),
      ...(gate && g ? { G: camera(...g) } : {})
    }
  })
}

export function input(p: Project): PatchInput {
  const spec = p.mother.spec as MotherSpec
  const m = buildMother({ ...spec, pins: 'off' })
  return {
    host: m.host, marks: localMarks(m), gate: spec.gate,
    stamp: p.stamp, patch: p.patch, deckId: p.stack.patchDeckId,
    bridge: p.stack.bridge,
    crossDielectric: p.stack.crossDielectric
  }
}

export const solve = (k: Kernel, p: Project): PatchResult =>
  solvePatch(k, input(p))

const seen = new Map<string, MotherFacts>()

export function facts(k: Kernel, p: Project): Facts {
  const r = p.mother.status === 'frozen' &&
    p.stamp.source !== 'none' ? solve(k, p) : null
  const s: Study = study(p, k,
    p.patch.accepted && r?.ok ? r.lead_H : null)
  const key = hashJson(s.spec)
  let m = seen.get(key)
  if (!m) {
    m = motherFacts(s.spec, key).facts
    seen.set(key, m)
  }
  return { project: p, study: s, mother: m, patch: r }
}
