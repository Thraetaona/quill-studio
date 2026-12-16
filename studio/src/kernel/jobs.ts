// Job registry shared by the worker and the fallback.
import { simulate } from '../data/simulate'
import type { SimInput, SimTrace } from '../data/simulate'
import { learn } from '../data/uncertainty'
import type { Learned, LearnInput } from '../data/uncertainty'
import { renderScene } from '../draw/microscope'
import type { Photo, SceneId } from '../draw/microscope'
import { emMask, motherMask, patchMask } from '../io/masks'
import type { Mask } from '../io/masks'
import { buildMother } from '../layout/mother'
import { solvePatch } from '../layout/patch'
import type { PatchInput, PatchResult } from '../layout/patch'
import { motherFacts } from '../layout/rules'
import type { MotherFacts } from '../layout/rules'
import type { DeckId, MotherSpec } from '../model/schema'
import type { Kernel } from './host'
import { circleCapacity, circleInput, circleResult } from './physics'
import type { CircleFit } from './physics'

export interface JobMap {
  fit: {
    in: {
      rows: Float64Array; prior: [number, number] | null
      robust: boolean
    }
    out: CircleFit
  }
  mother: {
    in: { spec: MotherSpec; specKey: string }
    out: { facts: MotherFacts; rects: Int32Array; holes: Int32Array }
  }
  patch: { in: PatchInput; out: PatchResult }
  scene: { in: { id: SceneId }; out: Photo }
  simulate: { in: SimInput; out: SimTrace }
  learn: { in: LearnInput; out: Learned }
  masks: {
    in: {
      spec: MotherSpec; patch: PatchResult | null
      patchDeck: DeckId
    }
    out: { mother: Mask; patch: Mask | null; em: Mask }
  }
}

export type JobKind = keyof JobMap

type Steps<T> = Generator<null, T>

type Runner<T extends JobKind> = (
  k: Kernel, i: JobMap[T]['in']
) => JobMap[T]['out']

const RUN: { [T in Exclude<JobKind, 'fit'>]: Runner<T> } = {
  mother: (_, i) => {
    const r = motherFacts(i.spec, i.specKey)
    return {
      facts: r.facts, rects: r.rects,
      holes: Int32Array.from(r.model.pins.holes.flat())
    }
  },
  patch: solvePatch,
  scene: (_, i) => renderScene(i.id),
  simulate,
  learn,
  masks: (_, i) => {
    const m = buildMother(i.spec)
    const mother = motherMask(i.spec)
    return {
      mother, patch: i.patch?.ok ? patchMask(i.patch, mother.data,
        m.host, i.patchDeck, i.spec.gate) : null,
      em: emMask(m, i.patch?.ok ? i.patch : null)
    }
  }
}

function* fitSteps(
  k: Kernel, i: JobMap['fit']['in']
): Steps<CircleFit> {
  for (const r of k.steps(13,
    circleInput(i.rows, i.prior, i.robust),
    circleCapacity(i.rows))) {
    if (r) return circleResult(r)
    yield null
  }
  throw Error('The fit stopped early')
}

export function runJobSteps<T extends JobKind>(
  k: Kernel, kind: T, input: JobMap[T]['in']
): Steps<JobMap[T]['out']> | null {
  if (kind === 'fit') {
    return fitSteps(k, input as JobMap['fit']['in'])
  }
  return null
}

export function runJob<T extends JobKind>(
  k: Kernel, kind: T, input: JobMap[T]['in']
): JobMap[T]['out'] {
  const s = runJobSteps(k, kind, input)
  if (s) {
    while (true) {
      const r = s.next()
      if (r.done) return r.value
    }
  }
  const f = RUN[kind as Exclude<T, 'fit'>] as unknown as Runner<T>
  return f(k, input)
}
