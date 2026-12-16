// One Wasm instance and typed wrappers for its fourteen jobs.
import { ABI, OPS, PAGES, SCRATCH_HI, STATUS } from './abi'
import { readReply, writeJob } from './pack'
import type { Numbers, Reply } from './pack'

interface Exports {
  memory: WebAssembly.Memory
  abi(): number
  base(): number
  run(op: number): number
}

export class KernelError extends Error {
  readonly op: string
  readonly status: number
  readonly detail: number
  readonly reply: Reply | null
  constructor(op: string, status: number, reply: Reply | null) {
    super(op + ': ' + (STATUS[status] ?? 'trap'))
    this.op = op
    this.status = status
    this.detail = reply ? reply.detail : 0
    this.reply = reply
  }
}

export const TRAP = 99

export function wasmBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

// Refuse anything but the one declared import and fixed memory.
export function audit(
  module: WebAssembly.Module, x: Exports
): void {
  for (const i of WebAssembly.Module.imports(module)) {
    if (i.module !== 'env' || i.name !== 'abort') {
      throw Error('Unexpected Wasm import ' + i.name)
    }
  }
  const names = WebAssembly.Module.exports(module)
    .map(e => e.name).sort().join()
  if (names !== 'abi,base,memory,run') {
    throw Error('Unexpected Wasm exports ' + names)
  }
  const b = x.base()
  if (x.abi() !== ABI || b % 16 || b > 65536) {
    throw Error('The Wasm ABI does not match')
  }
  if (x.memory.buffer.byteLength !== PAGES * 65536) {
    throw Error('The Wasm memory has the wrong size')
  }
  if (b + SCRATCH_HI > x.memory.buffer.byteLength) {
    throw Error('The Wasm arena does not fit')
  }
}

const imports = {
  env: {
    abort(): never { throw Error('Wasm abort') }
  }
}

export class Kernel {
  readonly module: WebAssembly.Module
  x: Exports
  private seq = 0
  // Replaced instances since start.  A trap costs one.
  restarts = 0

  private constructor(m: WebAssembly.Module, x: Exports) {
    this.module = m
    this.x = x
  }

  static async open(
    bytes: Uint8Array<ArrayBuffer>
  ): Promise<Kernel> {
    const r = await WebAssembly.instantiate(bytes, imports)
    const x = r.instance.exports as unknown as Exports
    audit(r.module, x)
    return new Kernel(r.module, x)
  }

  private restart(): void {
    const i = new WebAssembly.Instance(this.module, imports)
    this.x = i.exports as unknown as Exports
    this.restarts++
    this.seq = 0
  }

  // Run to completion.  Status is returned, never thrown here.
  call(
    op: number, inputs: readonly Numbers[], cap: readonly number[]
  ): Reply {
    for (const step of this.steps(op, inputs, cap)) {
      if (step) return step
    }
    throw Error('unreachable')
  }

  // One bounded Wasm call per iteration, for chunked execution.
  *steps(
    op: number, inputs: readonly Numbers[], cap: readonly number[]
  ): Generator<Reply | null, void> {
    const mem = this.x.memory.buffer
    const base = this.x.base()
    const seq = ++this.seq
    const x = this.x
    const placed = writeJob(mem, base, op, seq, inputs, cap)
    while (true) {
      let status: number
      try {
        status = x.run(op)
      } catch {
        this.restart()
        const name = OPS[op - 1]?.name ?? String(op)
        throw new KernelError(name, TRAP, null)
      }
      if (status !== 10) break
      yield null
      if (this.x !== x || this.seq !== seq) {
        throw Error('The kernel job was superseded')
      }
      // Route resumes through its own flag.
      if (op === 10) this.resumeRoute(base)
    }
    yield readReply(mem, base, op, seq, placed)
  }

  private resumeRoute(base: number): void {
    const v = new DataView(this.x.memory.buffer, base)
    const at = v.getUint32(4 * (8 + 12), true)
    v.setUint32(at + 4, 1, true)
  }

  // Throw a typed error unless the job succeeded.
  ok(
    op: number, inputs: readonly Numbers[], cap: readonly number[]
  ): Reply {
    const r = this.call(op, inputs, cap)
    if (r.status !== 0) {
      throw new KernelError(OPS[op - 1]?.name ?? '', r.status, r)
    }
    return r
  }
}
