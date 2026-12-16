// Compare the metal that actually touches with the intended nets.
import type { Seed } from './mother'
import { components, locate } from './regions'

export interface NetReport {
  ok: boolean
  // Intended separate nets found joined.
  shorts: { a: string; b: string; at: [number, number] }[]
  // One intended net found in pieces or missing.
  opens: Seed[]
  count: number
}

export function checkNets(
  rects: Int32Array, seeds: readonly Seed[]
): NetReport {
  const comp = components(rects)
  const owner = new Map<number, string>()
  const home = new Map<string, number>()
  const shorts: NetReport['shorts'] = []
  const opens: Seed[] = []
  for (const s of seeds) {
    const i = locate(rects, s.at[0], s.at[1])
    if (i < 0) {
      opens.push(s)
      continue
    }
    const c = comp[i] as number
    const first = home.get(s.net)
    if (first === undefined) home.set(s.net, c)
    else if (first !== c) opens.push(s)
    const o = owner.get(c)
    if (o === undefined) owner.set(c, s.net)
    else if (o !== s.net &&
      !shorts.some(x => x.a === o && x.b === s.net)) {
      shorts.push({ a: o, b: s.net, at: s.at })
    }
  }
  return {
    ok: shorts.length === 0 && opens.length === 0, shorts, opens,
    count: new Set(comp).size
  }
}
