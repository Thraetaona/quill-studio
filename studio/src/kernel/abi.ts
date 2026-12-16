// Binary ABI v1.  One schema for packing in TS.  layout.mjs
// emits the same table as constants for AssemblyScript.

export const MAGIC = 0x514c4c31
export const ABI = 1
export const PAGES = 512
export const HEADER_BYTES = 1024
export const IN_LO = 1024
export const IN_HI = 4194304
export const OUT_HI = 8388608
export const SCRATCH_HI = 32505856
export const IN_SLOT = 8
export const OUT_SLOT = 40
export const MAX_IN = 8
export const MAX_OUT = 6

export type Cell = 'f64' | 'i32' | 'u32' | 'u8'
export const CELL_CODE: Record<Cell, number> = {
  f64: 1, i32: 2, u32: 3, u8: 4
}
export const CELL_SIZE: Record<Cell, number> = {
  f64: 8, i32: 4, u32: 4, u8: 1
}

export interface Desc {
  type: Cell
  cols: readonly string[]
  // Allowed row counts.  Outputs use min as required capacity.
  min: number
  max: number
}

export interface OpSpec {
  code: number
  name: string
  in: readonly Desc[]
  out: readonly Desc[]
}

const BIG = 4194304

function row(type: Cell, cols: string, min = 1, max = 1): Desc {
  return { type, cols: cols.split(','), min, max }
}

function wide(type: Cell, name: string, n: number): Desc {
  const cols: string[] = []
  for (let i = 0; i < n; i++) cols.push(name + i)
  return { type, cols, min: 1, max: 1 }
}

const LINE = 'Z,v,alpha,l,R0,Lbond,Cc'
const LOAD = 'Rc,Llead,LJ,CJ,Gp,D2,D3,Lstrip,Cgt,Cgb,Cg0,Ggate'
const PUMP = 'ks,ki,kes,kei,DeltaS,DeltaI,gRe,gIm,psi'

export const OPS: readonly OpSpec[] = [
  {
    code: 1, name: 'CPW',
    in: [row('f64', 'W,S,Hs,t,er,LsqC,LsqG,eeOverride')],
    out: [row('f64', 'ee,CperM,LmPerM,gc,gg,LkPerM,Z,v,alphaK')]
  },
  {
    code: 2, name: 'CPR',
    in: [
      row('f64', 'I1,I2,delta,Ib,CJ,phiPrev,PhiEff,area,dSelf,' +
        'lambdaL,dFilm'),
      row('u32', 'fieldTrial,hasPrev,hasSelf,hasFilm')
    ],
    out: [
      row('f64', 'phi0,D1,D2,D3,LJ,IcPlus,IcMinus,wp,LambdaP,' +
        'lambdaJ'),
      row('u32', 'hasWp,hasPearl,hasLambdaJ')
    ]
  },
  {
    code: 3, name: 'LEADS',
    in: [
      row('f64', 'length,width,thickness,Lsheet', 1, BIG),
      row('f64', 'Lpads,signedMutualSum')
    ],
    out: [row('f64', 'Lgeom,Lkin,Llead')]
  },
  {
    code: 4, name: 'MODE',
    in: [
      row('f64', LINE), row('f64', LOAD),
      row('u32', 'topology,action'),
      row('f64', 'fTarget,minL,maxL,stepL')
    ],
    out: [
      row('f64', 'l,f0,kappa,ke,ki,kc,Ql,Qex,Qi,Ltot,p,phiZpf,' +
        'g3,g4,K'),
      row('u32', 'hasQex,hasQi,hasJJ,hasK')
    ]
  },
  {
    code: 5, name: 'REFLECTION',
    in: [
      row('f64', LINE), row('f64', LOAD), row('u32', 'topology'),
      row('f64', 'f_Hz', 1, BIG)
    ],
    out: [row('f64', 'realS,imagS', 1, BIG)]
  },
  {
    code: 6, name: 'GAIN',
    in: [row('f64', PUMP), row('f64', 'Omega', 1, BIG)],
    out: [row('f64', 'rRe,rIm,tRe,tIm,Gsignal,Gpsi,Gmin,Gmax',
      1, BIG)]
  },
  {
    code: 7, name: 'COMPRESSION',
    in: [
      row('f64', PUMP),
      row('f64', 'omegaSignal,Omega,Kss,Ksi,Kis,Kii'),
      row('u32', 'kind')
    ],
    out: [
      row('f64', 'peakGain,peakOmega,BW_Hz,GBP_Hz,P1_W'),
      row('u32', 'hasBandwidth,hasCrossing')
    ]
  },
  {
    code: 8, name: 'CHAIN',
    in: [
      row('f64', 'f_Hz,Tin,Pin_W,duty'),
      row('f64', 'T,A_dB', 1, BIG)
    ],
    out: [row('f64', 'nOut,Pout_W,Pheat_W', 1, BIG)]
  },
  {
    code: 9, name: 'REGISTER',
    in: [
      row('f64', 'u,v,x_nm,y_nm', 4, 4),
      row('f64', 'u,v', 1, BIG),
      row('f64', 'sigma_px,placement_nm')
    ],
    out: [
      wide('f64', 'H', 9), wide('f64', 'Hinv', 9),
      row('f64', 'x_nm,y_nm,sigmaMax_nm', 1, BIG),
      row('f64', 'cond')
    ]
  },
  {
    code: 10, name: 'ROUTE',
    in: [
      row('i32', 'x0,y0,step,nx,ny,sx,sy,tx,ty'),
      row('u8', 'edgeMask', 1, 401 * 401),
      row('u8', 'nearMask', 1, 401 * 401),
      row('u32', 'workLimit,resume')
    ],
    out: [
      row('i32', 'ix,iy', 1, BIG), row('f64', 'cost_um'),
      row('u32', 'expanded,firstBlockedIndex')
    ]
  },
  {
    code: 11, name: 'OUTLINE',
    in: [
      row('i32', 'x_nm,y_nm', 2, 8192),
      row('i32', 'width_nm,grid_nm,chamfer_nm')
    ],
    out: [
      row('i32', 'x_nm,y_nm', 1, BIG), row('f64', 'length_m')
    ]
  },
  {
    code: 12, name: 'PAIRS',
    in: [row('i32', 'ax,ay,bx,by,cx,cy,dx,dy,required_nm',
      1, 65536)],
    out: [
      row('u32', 'class,needsExact', 1, BIG),
      row('f64', 'minDistanceSquared_nm2', 1, BIG)
    ]
  },
  {
    code: 13, name: 'CIRCLE',
    in: [
      row('f64', 'f_Hz,re,im', 81, 65536),
      row('f64', 'loDelay_s,hiDelay_s'),
      row('u32', 'usePrior,robust')
    ],
    out: [
      row('f64', 'f0,Ql,Qex,Qi,ke,ki,tau,theta,Br,Bi,m,Cr,Ci,' +
        'rms,corr'),
      wide('f64', 'covFit', 64), wide('f64', 'covOut', 36),
      row('f64', 'fitRe,fitIm', 1, BIG),
      row('u32', 'validFields')
    ]
  },
  {
    code: 14, name: 'AGMK',
    in: [row('f64', 'k', 1, BIG)],
    out: [row('f64', 'K', 1, BIG)]
  }
]

export const STATUS = [
  'ok', 'malformed', 'domain', 'no-convergence', 'unstable',
  'singular', 'capacity', 'no-route', 'no-mode', 'insufficient',
  'more-work'
] as const

export const WARN = {
  extrapolated: 1, approximate: 2, fitSuspect: 4, weak: 8,
  uncalibrated: 16, nearThreshold: 32, branchChange: 64,
  partial: 128
} as const

// Reason for status 8, in the detail slot.
export const MODE_REASON = [
  '', 'The wave is absorbed at the far end',
  'The round trip has no delay', 'The resonance is too broad',
  'The resonance left its branch', 'Two resonances overlap',
  'The junction plasma resonance is too close'
] as const

// Failed quality gates of op 13, a bit mask in the detail slot.
export const FIT_GATES = [
  'Fewer than 10 samples per linewidth',
  'Less than 4 linewidths on one side',
  'A frequency gap near the resonance',
  'Less than 270 degrees of the circle',
  'The circle is lost in the noise',
  'The coupling fraction is outside its physical range',
  'The baseline mismatch exceeds 0.2 rad',
  'The residual exceeds 0.5 percent',
  'The residual has structure',
  'A spike sits in the sweep',
  'The fit is rank deficient',
  'The cable delay is ambiguous'
] as const

export const MAX_ROW_INTS = 2 + MAX_IN * 4 + MAX_OUT * 3

// Rows of i32 in op order, for the generated AS table.
export function layoutTable(): number[] {
  const out: number[] = []
  for (const op of OPS) {
    out.push(op.in.length, op.out.length)
    for (let i = 0; i < MAX_IN; i++) {
      const d = op.in[i]
      if (d) {
        out.push(CELL_CODE[d.type],
          CELL_SIZE[d.type] * d.cols.length, d.min, d.max)
      } else out.push(0, 0, 0, 0)
    }
    for (let i = 0; i < MAX_OUT; i++) {
      const d = op.out[i]
      if (d) {
        out.push(CELL_CODE[d.type],
          CELL_SIZE[d.type] * d.cols.length, d.max)
      } else out.push(0, 0, 0)
    }
  }
  return out
}
