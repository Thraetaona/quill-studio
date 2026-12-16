// Run jobs on the main thread when a worker cannot start.  Long
// fits yield between bounded kernel calls.
import type { Kernel } from './host'
import { runJob, runJobSteps } from './jobs'
import type { JobKind, JobMap } from './jobs'

const BUDGET_MS = 8

function breathe(): Promise<void> {
  return new Promise(done => setTimeout(done, 0))
}

export async function runHere<T extends JobKind>(
  k: Kernel, kind: T, input: JobMap[T]['in'],
  cancelled: () => boolean
): Promise<JobMap[T]['out']> {
  await breathe()
  const steps = runJobSteps(k, kind, input)
  if (!steps) return runJob(k, kind, input)
  let t = performance.now()
  while (true) {
    const r = steps.next()
    if (r.done) return r.value
    if (cancelled()) throw Error('cancelled')
    if (performance.now() - t > BUDGET_MS) {
      await breathe()
      t = performance.now()
    }
  }
}
