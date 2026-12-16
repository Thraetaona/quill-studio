// Shared test access to the built kernel and read-only oracles.
import { readFileSync } from 'node:fs'
import { Kernel } from '../src/kernel/host'

declare const __WASM_B64__: string

export const PLAN = new URL('../../studio_plan/', import.meta.url)
export const FIX = new URL('./fixtures/', import.meta.url)

export function openKernel(): Promise<Kernel> {
  return Kernel.open(
    new Uint8Array(Buffer.from(__WASM_B64__, 'base64'))
  )
}

export function oracle<T>(name: string): T {
  const u = new URL('checks/' + name, PLAN)
  return JSON.parse(readFileSync(u, 'utf8')) as T
}

export function oracleBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL('checks/' + name,
    PLAN)))
}

export function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(name, FIX), 'utf8')) as T
}

export function rel(a: number, b: number): number {
  return Math.abs(a - b) / Math.abs(b)
}
