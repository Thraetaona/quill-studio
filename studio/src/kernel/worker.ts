// Background executor.  Built as its own classic script and
// injected into the page as a string.
import { Kernel } from './host'
import { runJob } from './jobs'
import type { JobKind } from './jobs'

interface Boot { type: 'boot'; wasm: ArrayBuffer }
interface Job {
  type: 'job'; jobId: number; revision: number; kind: JobKind
  payload: never
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Boot | Job>) => void) | null
  postMessage(m: unknown): void
}

let kernel: Promise<Kernel> | null = null

scope.onmessage = e => {
  const m = e.data
  if (m.type === 'boot') {
    kernel = Kernel.open(new Uint8Array(m.wasm))
    kernel.then(
      () => scope.postMessage({ type: 'ready' }),
      (x: unknown) => scope.postMessage({
        type: 'failed', message: String(x)
      })
    )
    return
  }
  const head = {
    type: 'reply', jobId: m.jobId, revision: m.revision,
    kind: m.kind
  }
  kernel?.then(k => {
    const payload = runJob(k, m.kind, m.payload)
    scope.postMessage({ ...head, status: 'ok', payload })
  }).catch((x: unknown) => {
    const message = x instanceof Error ? x.message : String(x)
    scope.postMessage({ ...head, status: 'error', message })
  })
}
