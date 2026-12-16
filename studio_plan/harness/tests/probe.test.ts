import { expect, it } from 'vitest'
import { elliptic, openKernel } from '../src/probe'

it('starts the pinned Wasm binary', async () => {
  const k = await openKernel()
  expect(k.memory.buffer.byteLength).toBe(512 * 65536)
  expect(k.base()).toBeLessThan(65536)
})

it('uses k as modulus and rejects a singular endpoint', async () => {
  expect(await elliptic(0)).toBeCloseTo(Math.PI / 2, 14)
  expect(await elliptic(0.5)).toBeCloseTo(1.685750354812596, 14)
  await expect(elliptic(1)).rejects.toThrow('modulus')
  await expect(elliptic(NaN)).rejects.toThrow('modulus')
})
