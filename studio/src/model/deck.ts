// Provisional process profiles.  Simulation only, never a PDK.
import decks from '../assets/decks.json'
import type { DeckId } from './schema'
import type { Nm } from './units'

export interface Deck {
  name: string
  grid_nm: Nm
  line_nm: Nm
  space_nm: Nm
  placement_nm: Nm
  check_nm: Nm
  vernier_nm: Nm
  diagonals: boolean
  use: string
  status: string
}

export const DECKS: Record<DeckId, Deck> = decks

// Smallest even grid count that is at least w and the rule.
export function legalWidth(w: number, d: Deck): Nm {
  const g = 2 * d.grid_nm
  return Math.ceil(Math.max(w, d.line_nm) / g - 1e-9) * g
}

export function legalSpace(s: number, d: Deck): Nm {
  const g = d.grid_nm
  return Math.ceil(Math.max(s, d.space_nm) / g - 1e-9) * g
}
