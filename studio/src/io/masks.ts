// Emit each mask, read its own bytes back and refuse to release
// them unless the geometry is exactly the intended one.
import { DECKS } from '../model/deck'
import type { DeckId, MotherSpec } from '../model/schema'
import { DIE, FIELD, rect } from '../layout/cells'
import type { Rect } from '../layout/cells'
import { buildMother, motherGuides, motherLayers } from
  '../layout/mother'
import type { MotherModel } from '../layout/mother'
import { PAD } from '../layout/patch'
import type { PatchResult } from '../layout/patch'
import { measure, sweep } from '../layout/regions'
import { checkNets } from '../layout/topology'
import { sha256Sync } from './digest'
import {
  EM_POLICY, MOTHER_POLICY, PATCH_POLICY, readGds
} from './gdsRead'
import type { Boundary, Stream } from './gdsRead'
import { rectPoly, writeGds } from './gdsWrite'
import type { Poly } from './gdsWrite'
import {
  alignmentError, boxes, clip, coveredArea, pointIndex, sameEdges,
  sumArea, xorArea
} from './readback'

export interface Verdict { name: string; ok: boolean; value: string }

export interface MaskReport {
  cell: string
  bytes: number
  sha256: string
  polygons: number
  layers: { layer: number; count: number; area_nm2: string }[]
  bbox_nm: [number, number, number, number]
  checks: Verdict[]
  ok: boolean
}

export interface Mask {
  data: Uint8Array<ArrayBuffer>
  report: MaskReport
}

const on = (s: Stream, layer: number): Boundary[] =>
  s.polygons.filter(p => p.layer === layer)

function summary(
  data: Uint8Array, s: Stream, checks: Verdict[]
): MaskReport {
  const layers = [...new Set(s.polygons.map(p => p.layer))]
    .sort((a, b) => a - b)
  const b: [number, number, number, number] =
    [Infinity, Infinity, -Infinity, -Infinity]
  for (const p of s.polygons) {
    for (let i = 0; i < p.ring.length; i += 2) {
      b[0] = Math.min(b[0], p.ring[i] as number)
      b[1] = Math.min(b[1], p.ring[i + 1] as number)
      b[2] = Math.max(b[2], p.ring[i] as number)
      b[3] = Math.max(b[3], p.ring[i + 1] as number)
    }
  }
  return {
    cell: s.cell, bytes: data.length, sha256: sha256Sync(data),
    polygons: s.polygons.length,
    layers: layers.map(layer => ({
      layer, count: on(s, layer).length,
      area_nm2: areaOf(on(s, layer)).toString()
    })),
    bbox_nm: b, checks, ok: checks.every(c => c.ok)
  }
}

function areaOf(l: readonly Boundary[]): bigint {
  let a = 0n
  for (const { ring: r } of l) {
    let s = 0
    const n = r.length
    const ox = r[0] as number
    const oy = r[1] as number
    for (let i = 0; i < n; i += 2) {
      s += ((r[i] as number) - ox) *
        ((r[(i + 3) % n] as number) - oy) -
        ((r[(i + 2) % n] as number) - ox) *
        ((r[i + 1] as number) - oy)
    }
    a += BigInt(s)
  }
  return a / 2n
}

const check = (
  name: string, ok: boolean, value: string | number
): Verdict => ({ name, ok, value: String(value) })

export function motherPolys(m: MotherModel): {
  polys: Poly[]; rects: Int32Array
} {
  const { rects } = sweep(motherLayers(m))
  const polys: Poly[] = []
  for (let i = 0; i < rects.length; i += 4) {
    polys.push(rectPoly(1, [
      rects[i] as number, rects[i + 1] as number,
      rects[i + 2] as number, rects[i + 3] as number
    ]))
  }
  for (const g of motherGuides(m)) polys.push(rectPoly(g.layer, g.r))
  return { polys: unique(polys), rects }
}

// A guide may list one rectangle twice.  The stream may not.
function unique(l: readonly Poly[]): Poly[] {
  const seen = new Set<string>()
  return l.filter(p => {
    const k = p.layer + ':' + p.xy.join()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function verifyMother(
  data: Uint8Array, spec: MotherSpec
): MaskReport {
  const m = buildMother(spec)
  const intended = sweep(motherLayers(m)).rects
  const s = readGds(data, MOTHER_POLICY)
  const metal = boxes(on(s, 1))
  const deck = DECKS[spec.deckId]
  const list: Rect[] = []
  for (let i = 0; i < metal.length; i += 4) {
    list.push([
      metal[i] as number, metal[i + 1] as number,
      metal[i + 2] as number, metal[i + 3] as number
    ])
  }
  const again = measure({
    conductor: list, field: [], clear: [], cut: [], mark: []
  }, { line: deck.line_nm, space: deck.space_nm })
  const nets = checkNets(again.region.rects, m.seeds)
  const hit = pointIndex(metal)
  let filled = 0
  for (const h of m.pins.holes) {
    if (hit((h[0] + h[2]) / 2, (h[1] + h[3]) / 2)) filled++
  }
  const xor = xorArea(metal, intended)
  const twice = sumArea(metal) - coveredArea(metal)
  const r = summary(data, s, [
    check('Difference from the design, nm^2', xor === 0, xor),
    check('Metal drawn twice, nm^2', twice === 0, twice),
    check('Separate nets', nets.ok, nets.ok ? nets.count
      : nets.shorts.length + ' shorts, ' + nets.opens.length +
        ' opens'),
    check('Edges below the tool limit', again.narrow.length === 0,
      again.narrow.length),
    check('Holes that kept their metal', filled === 0, filled),
    check('Hole guides', on(s, 2).length === unique(
      m.pins.cuts.map(c => rectPoly(2, c))).length,
    on(s, 2).length)
  ])
  const inField = list.every(q => q[0] >= FIELD[0] &&
    q[1] >= FIELD[1] && q[2] <= FIELD[2] && q[3] <= FIELD[3])
  r.checks.push(check('Clear of the saw street', inField,
    inField ? 'yes' : 'no'))
  r.ok = r.checks.every(c => c.ok)
  return r
}

export function motherMask(spec: MotherSpec): Mask {
  const data = writeGds('MOTHER',
    motherPolys(buildMother(spec)).polys)
  return { data, report: verifyMother(data, spec) }
}

export function verifyPatch(
  data: Uint8Array, intended: readonly Poly[],
  mother: Uint8Array, host: readonly [number, number],
  deckId: DeckId, gate: boolean
): MaskReport {
  const s = readGds(data, PATCH_POLICY)
  const base = readGds(mother, MOTHER_POLICY)
  const checks: Verdict[] = []
  for (const layer of [20, 21, 22, 24]) {
    const a = on(s, layer)
    const b = intended.filter(p => p.layer === layer)
    if (a.length === 0 && b.length === 0) continue
    const ok = sameEdges(a.map(p => p.ring), b.map(p => p.xy))
    checks.push(check('Layer ' + layer + ' outline', ok,
      ok ? 'exact' : 'changed'))
  }
  const miss = alignmentError(base.polygons, s.polygons, host)
  checks.push(check('Overlay on the mother marks, nm^2',
    miss === 0, miss))
  // Each landing patch must sit wholly on its own mother pad.
  const metal = boxes(on(base, 1))
  const spots: [string, number, number, number][] = [
    ['T', -70000, 0, 21], ['B', 70000, 0, 21]
  ]
  if (gate) spots.push(['G', 0, -70000, 22])
  for (const [name, x, y, layer] of spots) {
    const pad = rect(host[0] + x, host[1] + y, PAD, PAD)
    const under = coveredArea(clip(metal, pad))
    // The patch metal over that square, straight shapes only.
    const above = on(s, layer).filter(p => p.ring.length === 8 &&
      p.ring.every((v, i) => v === p.ring[(i + 2) % 8] ||
        v === p.ring[(i + 6) % 8]))
    const over = coveredArea(clip(boxes(above), pad))
    checks.push(check('Landing ' + name + ' on its pad',
      under === PAD * PAD && over === PAD * PAD,
      Math.min(under, over) / 1e6 + ' um^2'))
  }
  const deck = DECKS[deckId]
  const coarse = s.polygons.filter(p =>
    p.ring.some(v => v % deck.grid_nm !== 0))
  checks.push(check('Vertices off the tool grid',
    coarse.length === 0, coarse.length))
  return summary(data, s, checks)
}

export function patchMask(
  r: PatchResult, mother: Uint8Array,
  host: readonly [number, number], deckId: DeckId, gate: boolean
): Mask {
  const polys = unique(r.polys)
  const data = writeGds('PATCH', polys)
  return {
    data, report: verifyPatch(data, polys, mother, host, deckId,
      gate)
  }
}

// Flattened copy for the field solver.  The boundary minus the
// keepout is empty, so the solver cannot refill the slots.
export function emMask(
  m: MotherModel, r: PatchResult | null
): Mask {
  const metal = motherPolys(m).polys.filter(p => p.layer === 1)
  const up = (r?.polys ?? []).filter(p =>
    p.layer === 21 || p.layer === 22)
  const die: Rect = [0, 0, DIE, DIE]
  const all = [...metal, ...unique(up), rectPoly(90, die),
    rectPoly(91, die)]
  if (up.some(p => p.layer === 21)) all.push(rectPoly(92, die))
  if (up.some(p => p.layer === 22)) all.push(rectPoly(93, die))
  const data = writeGds('QUANTUMPRO', all)
  const s = readGds(data, EM_POLICY)
  const fill = coveredArea(boxes(on(s, 90))) - coveredArea(
    clip(boxes(on(s, 91)), die))
  const same = xorArea(boxes(on(s, 1)), sweep(motherLayers(m)).rects)
  return {
    data, report: summary(data, s, [
      check('Derived ground fill, nm^2', fill === 0, fill),
      check('Difference from the mother, nm^2', same === 0, same)
    ])
  }
}
