// Foreground and background kernels.  A channel keeps only its
// newest request, and a reply is used only if still current.
import { Kernel, wasmBytes } from './host'
import { runHere } from './fallback'
import type { JobKind, JobMap } from './jobs'

declare const __WASM_B64__: string
declare const __WORKER_JS__: string

export class StaleJob extends Error {
  constructor() { super('A newer request replaced this one') }
}

interface Pending {
  channel: string
  resolve(x: unknown): void
  reject(x: unknown): void
}

interface WorkerReply {
  type: string; jobId: number; status: string; payload?: unknown
  message?: string
}

export type Mode = 'worker' | 'fallback'

export class Executor {
  // Small interactive solves run here, synchronously.
  readonly front: Kernel
  mode: Mode = 'fallback'
  // Why the worker is missing, for the Evidence tab.
  reason = ''
  private worker: Worker | null = null
  private back: Kernel | null = null
  private next = 0
  private readonly pending = new Map<number, Pending>()
  private readonly newest = new Map<string, number>()
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(front: Kernel) { this.front = front }

  static async open(wantWorker = true): Promise<Executor> {
    const bytes = wasmBytes(__WASM_B64__)
    const x = new Executor(await Kernel.open(bytes))
    if (wantWorker && __WORKER_JS__) {
      try {
        await x.startWorker(bytes)
        x.mode = 'worker'
      } catch (e) {
        x.reason = e instanceof Error ? e.message : String(e)
        x.worker?.terminate()
        x.worker = null
      }
    } else x.reason = 'No worker source in this build'
    if (x.mode === 'fallback') x.back = await Kernel.open(bytes)
    return x
  }

  private startWorker(bytes: Uint8Array<ArrayBuffer>):
    Promise<void> {
    return new Promise((done, fail) => {
      const blob = new Blob([__WORKER_JS__],
        { type: 'text/javascript' })
      const url = URL.createObjectURL(blob)
      const timer = setTimeout(
        () => fail(Error('The worker did not answer')), 4000
      )
      const w = new Worker(url)
      this.worker = w
      w.onerror = e => {
        clearTimeout(timer)
        fail(Error(e.message || 'The worker was blocked'))
        this.abandon(e.message || 'The worker stopped')
      }
      w.onmessage = (e: MessageEvent<WorkerReply>) => {
        if (e.data.type === 'ready') {
          clearTimeout(timer)
          URL.revokeObjectURL(url)
          done()
        } else if (e.data.type === 'failed') {
          clearTimeout(timer)
          fail(Error(e.data.message))
        } else this.settle(e.data)
      }
      const copy = bytes.slice().buffer
      w.postMessage({ type: 'boot', wasm: copy }, [copy])
    })
  }

  private abandon(why: string): void {
    for (const p of this.pending.values()) p.reject(Error(why))
    this.pending.clear()
  }

  private settle(m: WorkerReply): void {
    const p = this.pending.get(m.jobId)
    if (!p) return
    this.pending.delete(m.jobId)
    if (this.newest.get(p.channel) !== m.jobId) {
      p.reject(new StaleJob())
    } else if (m.status === 'ok') p.resolve(m.payload)
    else p.reject(Error(m.message ?? 'The job failed'))
  }

  busy(): number { return this.pending.size }

  submit<T extends JobKind>(
    kind: T, revision: number, payload: JobMap[T]['in'],
    channel: string = kind
  ): Promise<JobMap[T]['out']> {
    const jobId = ++this.next
    this.newest.set(channel, jobId)
    return new Promise((resolve, reject) => {
      const p: Pending = {
        channel, reject,
        resolve: x => resolve(x as JobMap[T]['out'])
      }
      this.pending.set(jobId, p)
      if (this.worker && this.mode === 'worker') {
        this.worker.postMessage({
          type: 'job', jobId, revision, kind, payload
        })
        return
      }
      const stale = (): boolean =>
        this.newest.get(channel) !== jobId
      this.queue = this.queue.then(async () => {
        const reply: WorkerReply = {
          type: 'reply', jobId, status: 'ok'
        }
        try {
          if (!stale()) {
            reply.payload = await runHere(
              this.back as Kernel, kind, payload, stale
            )
          }
        } catch (e) {
          reply.status = 'error'
          reply.message = e instanceof Error ? e.message : ''
        }
        this.settle(reply)
      })
    })
  }
}
