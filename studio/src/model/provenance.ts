// Where each number came from, and how that status travels.
import raw from '../assets/sources.json'
import type { Kind, Property } from './schema'

export interface Source {
  file: string
  path: string | null
  pages: number[]
  pageCount: number
  locator: string
  sha256: string | null
}

export const SOURCES = raw as unknown as Record<string, Source>

export function property(
  value: number | null, unit: string, kind: Kind,
  more: Partial<Property> = {}
): Property {
  return {
    value, unit, kind, sourceIds: [], conditions: '',
    uncertainty: null, validRange: null, revision: 0, ...more
  }
}

// Least trustworthy input wins.  Synthetic data always shows.
export function inherit(kinds: readonly Kind[]): Kind {
  const rank: Kind[] = [
    'synthetic', 'unknown', 'bound', 'design', 'published-model',
    'calculated', 'published-measured', 'calibrated', 'measured'
  ]
  for (const k of rank) if (kinds.includes(k)) return k
  return 'unknown'
}

export const KIND_TEXT: Record<Kind, string> = {
  design: 'Chosen', measured: 'Measured',
  'published-measured': 'Published measurement',
  'published-model': 'Published model', calibrated: 'Calibrated',
  calculated: 'Calculated', bound: 'Bound',
  synthetic: 'Practice data', unknown: 'Unknown'
}

// Link from dist/ into the local library, useful only beside it.
export function pdfLink(key: string, page: number): string | null {
  const s = SOURCES[key]
  if (!s?.path) return null
  return '../../' + s.path + '#page=' + page
}
