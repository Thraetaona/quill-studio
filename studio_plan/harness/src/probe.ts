declare const __WASM_B64__: string

type Kernel = {
  abi(): number
  base(): number
  probe(): number
  memory: WebAssembly.Memory
}

export async function openKernel(): Promise<Kernel> {
  const bytes = Uint8Array.from(
    atob(__WASM_B64__), c => c.charCodeAt(0)
  )
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error('Wasm abort') } }
  })
  const k = instance.exports as unknown as Kernel
  if (k.abi() !== 1 || k.base() % 16) throw Error('ABI')
  return k
}

export async function elliptic(x: number): Promise<number> {
  const k = await openKernel()
  const slot = new DataView(k.memory.buffer, k.base(), 16)
  slot.setFloat64(0, x, true)
  if (k.probe() !== 0) throw RangeError('modulus')
  return slot.getFloat64(8, true)
}
