// Starting materials.  Every entry is a scenario unless its note
// names a page.
import type { Film, Wafer } from './schema'

export const WAFERS: Record<Wafer['id'], Wafer & {
  name: string; Q: number; note: string
}> = {
  'si-high': {
    id: 'si-high', er: 11.7, thickness_m: 500e-6,
    name: 'High-resistivity Si', Q: 1e5,
    note: 'Scenario line Q of 100000.  Not measured here.'
  },
  'si-lossy': {
    id: 'si-lossy', er: 11.7, thickness_m: 500e-6,
    name: 'Lossy Si', Q: 25,
    note: 'Illustrative line Q of 25.  Not a measured wafer.'
  },
  sapphire: {
    id: 'sapphire', er: 10, thickness_m: 500e-6,
    name: 'Sapphire', Q: 1e5,
    note: 'Scalar er of 10 ignores the crystal anisotropy.'
  }
}

export const FILMS: Record<string, Film & {
  name: string; note: string
}> = {
  nb: {
    id: 'nb', thickness_m: 200e-9, sheet_H: 0.2e-12, name: 'Nb',
    note: '200 nm.  Trial sheet 0.20 pH/square.'
  },
  al: {
    id: 'al', thickness_m: 250e-9, sheet_H: 0.1e-12, name: 'Al',
    note: '250 nm, Z p. 5.  Trial sheet 0.1 pH/square.'
  },
  nbtin: {
    id: 'nbtin', thickness_m: 22e-9, sheet_H: 4e-12,
    name: 'NbTiN', note: '22 nm, KK p. 5.  Trial 4 pH/square.'
  }
}

export const BRIDGE: Film = {
  id: 'bridge-al', thickness_m: 100e-9, sheet_H: 0.2e-12
}

export const YANG_LAYERS = [
  'hBN cap', 'Top NbSe2', 'NiI2, 4 monolayers', 'Bottom NbSe2'
]
