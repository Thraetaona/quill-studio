// Line icons drawn here, so nothing is fetched.
const wrap = (d: string): string =>
  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" ' +
  'stroke-width="1.6" stroke-linecap="round" stroke-linejoin=' +
  '"round" width="20" height="20" aria-hidden="true">' + d +
  '</svg>'

const p = (d: string): string => wrap('<path d="' + d + '"/>')

export const ICON = {
  field: p('M10 17V4M5 8l5-5 5 5M4 14c3 3 9 3 12 0'),
  film: p('M2 6h16v4H2zM2 13h16M2 16h16'),
  line: p('M2 10h3V4h4v12h4V4h3v6h2'),
  device: p('M2 10h5M13 10h5M7 6l6 8M13 6l-6 8'),
  probes: p('M4 3v7a6 6 0 0 0 12 0V3M4 3h3M13 3h3M10 16v2'),
  fridge: p('M6 2h8v16H6zM6 8h8M8 5v1M8 11v3'),
  photo: p('M3 5h3l2-2h4l2 2h3v11H3zM10 13a3 3 0 1 0 0-6 3 3 0 0 ' +
    '0 0 6z'),
  marks: p('M10 2v16M2 10h16M6 6h8v8H6z'),
  tabs: p('M3 5l9-2 5 5-3 8-9 1-3-6z'),
  wires: p('M2 15h5V6h6v9h5'),
  sweeps: p('M2 5h5c2 0 2 10 4 10s2-10 4-10h3'),
  fit: p('M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM10 10l5-4'),
  learn: p('M4 4h9l3 3v9H4zM7 9h6M7 12h6'),
  undo: p('M7 4L3 8l4 4M3 8h9a5 5 0 0 1 0 10H9'),
  redo: p('M13 4l4 4-4 4M17 8H8a5 5 0 0 0 0 10h3'),
  info: p('M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM10 9v5M10 6v.2'),
  export: p('M10 2v11M6 9l4 4 4-4M3 17h14'),
  close: p('M5 5l10 10M15 5L5 15'),
  down: p('M5 8l5 5 5-5'),
  search: p('M9 15A6 6 0 1 0 9 3a6 6 0 0 0 0 12zM13.5 13.5L18 18'),
  fitAll: p('M3 7V3h4M17 7V3h-4M3 13v4h4M17 13v4h-4'),
  pan: p('M10 2v16M2 10h16M8 4l2-2 2 2M8 16l2 2 2-2M4 8l-2 2 2 2M' +
    '16 8l2 2-2 2'),
  plus: p('M10 4v12M4 10h12'),
  minus: p('M4 10h12'),
  window: p('M3 3h14v14H3zM3 10h4M13 10h4')
} as const

export type IconName = keyof typeof ICON
