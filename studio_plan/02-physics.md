# 2.  Physics kernel

## 2.1  Units and validity

Everything entering this kernel is SI, f64.  Geometry crosses once
from signed integer nm to meters.  UI GHz, MHz, fF, pH, uA, mohm,
mT and mK scale by 1e9, 1e6, 1e-15, 1e-12, 1e-6, 1e-3, 1e-3 and
1e-3 respectively.  Hz is cycles/s.  Lowercase w below means angular
frequency in rad/s except in explicitly geometric equations.  Kappa
is an **energy** decay rate.  Amplitudes decay at kappa/2.  Use
exp(+i w t), Laplace s=i w, stable poles Re(s)<0.  The complex
functions and file import all use this convention.

```text
h = 6.62607015e-34 J s            e = 1.602176634e-19 C
kB = 1.380649e-23 J/K             c = 299792458 m/s
mu0 = 1.25663706127e-6 H/m        eps0 = 1/(mu0 c^2)
hbar = h/(2 pi)                    Phi0 = h/(2 e)
phiB = Phi0/(2 pi)                 w = 2 pi f
Qm = w0/kappa_m                    BW_Hz = kappa/(2 pi)
P_W = 1e-3 10^(dBm/10)             dBm = 10 log10(P_W/1e-3)
```

Source keys are in [the register](08-evidence.md).  Quantities absent
from the selected model have a missing bit.  Zero conductance means
an open shunt.  No JSON Infinity or NaN.  Require finite inputs, all
dimensions, frequencies, temperatures and positive component values
in range, nonnegative dissipation, and nonzero denominators.  Allow
T=0 by its limit.  Use dimensionless scaling, hypot and scaled complex
division (divide both parts by max absolute denominator component
first).  When a sum cancels to below 1e-13 of the sum of term moduli,
switch to an equivalent reciprocal formulation or mark singular.
Never silently floor a derivative, residual loss, pole or Q.
All tolerances and limits below are design decisions unless cited.

## 2.2  Coplanar waveguide

Two slots isolate a center strip from ground.  Compute the capacitance
per meter C' and inductance per meter L'.  Their ratio sets impedance,
their product sets propagation time.  For width W, slot S, wafer
height Hs, metal thickness t and relative dielectric constant er,
use SI pp. 34,39-40 and GO p. 3.  This is an unbacked single dielectric
with wide grounds and negligible metal thickness in the electrostatics.

```text
a = W/2, b = a+S, k = a/b, kc = sqrt((1-k)(1+k))
K(k) = pi/[2 AGM(1,kc)]            (modulus, not parameter k^2)
r(k) = K(k)/K(kc)
kh = sinh(pi a/(2 Hs))/sinh(pi b/(2 Hs))
ee = 1 + (er-1) r(kh)/(2 r(k))
C' = 4 eps0 ee r(k)                F/m
Lm' = mu0/[4 r(k)]                 H/m

u = pi - k [log1p(k) - log1p(-k)]
D = 4 a K(k)^2 (1-k^2)
gc = [u + ln(4 pi a/t)]/D
gg = k [u + ln(4 pi b/t)]/D
Lk' = gc Lsheet_center + gg Lsheet_ground
L' = Lm' + Lk'
Z = sqrt(L'/C')                    ohm
v = 1/sqrt(L' C')                  m/s
alpha_k = Lk'/L'
```

Initialize AGM at x=1, y=kc.  In parallel update x=(x+y)/2,
y=sqrt(old_x old_y).  Stop at |x-y|<=2e-15 x within 32 iterations,
return pi/(x+y).  For K(kc) use k as its complement directly.
Use log sinh(x)=x+log(-expm1(-2x))-log(2) for x>0.  For kh<1e-8
use r(kh)=(pi/2)/[ln(4)-ln(kh)].  Reject degenerate slots and
1-k<1e-12.  As Hs grows ee approaches (1+er)/2.  Allow a fitted
ee from control data in place of the model.  A backing conductor,
anisotropic sapphire or layered oxide needs an extracted cross section
or an explicit approximation flag.  Do not add kinetic inductance to
an already measured total L'.

GA pp. 69-71, especially Eq. (3.49), gives the inverse-meter factors
gc and gg.  Use the approximation with t/a<0.05 and k<0.8.  Else
flag extrapolation and request EM or measured L'.  This is a
geometric approximation even inside those bounds for a strongly
kinetic sheet.  Prefer measured Lsheet(B,T).  A local London trial is
mu0 lambdaL coth(t/lambdaL), approaching mu0 lambdaL^2/t for thin
film.  Implement coth as 1/tanh.  Never assign the few-layer
terminal sheet to the entire mother film.

## 2.3  Frequency and external coupling

One end is driven capacitively from a matched port R0.  The other
end carries the device.  The ideal bare quarter wave has l=v/(4 f0).
Normalize the open-end voltage to 1.  Its mode capacitance is
Cm=C'l/2=pi/(4 w0 Z).  The current-antinode equivalent inductance is
Lm=L'l/2=pi Z/(4 w0).  These have **different** reference coordinates.
Do not combine them into a lumped LC oscillator.  At the voltage end
the parallel inductance is 1/(w0^2 Cm).

```text
X = w Lbond - 1/(w Cc)
Yport = (R0-i X)/(R0^2+X^2)
Gport = Re(Yport)
kappa_ex_seed = Gport/Cm
Qex_seed = w0 Cm/Gport
Gtarget = Cm kappa_ex_target
Cc_seed = 1/[w0 (w0 Lbond + sqrt(R0/Gtarget-R0^2))]
Cc_weak = sqrt(Cm/(w0 R0 Qex_target))
```

The seed uses the capacitive branch, requires 0<Gtarget<1/R0 and
ignores stored energy in the coupler.  For two equal ports on a
half wave, **add** both conductances (GO pp. 4-5).  Do not double
the one-port rate.  Use the discrete geometry table in ch. 3.  For
each candidate compute length from phase, realize geometry, recompute
pole and port rate, then minimize absolute log rate ratio with ties
by fewer fingers and smaller footprint.  Report discrete mismatch.
The seeding formulas are never the authoritative spectrum.

Treat a short launch as a lumped series inductance or use a
de-embedded 50 ohm reference at the coupling plane.  For one wire
Lbond=1e-6 H/m times arc length (W p. 2, HU p. 5).  For N symmetric
parallel wires with measured mutual M, Leq=(L+(N-1)M)/N.  With M
unknown show [L/N,L] for positive symmetric coupling and use a
declared nominal value, never divide by N without reporting the
assumption.  Add ground return and subtract twice the signal-return
mutual if supplied.  Long launches require the measured two-port
cascade, not a second fitted cable phase.

For each complete jumper j use routed centerline length d (Euclidean
on chamfers), uniform width u and thickness t.  Sum across both
series jumpers.  Use the isolated straight-strip estimate from Fig.
9.9 in the register.  Bends, pads and mutual coupling require EM.

```text
q = (u+t)/d
Lg_j = mu0 d/(2 pi) [ln(2/q) + 0.5 + 0.2235 q]
Lk_j = Lsheet_j d/u
Llead = sum_j (Lg_j+Lk_j) + Lpads + 2 sum_signed_mutual
```

A missing jumper is an open circuit.  A solid ground termination uses
zero jumper length by topology.  If q>0.2 mark the strip estimate
outside the slender regime.  Lpads and mutual default to zero with
an assumption flag.  A return wire carrying opposite current has
negative mutual contribution.  Reject nonpositive total inductance
for any nonzero wire.  Recompute the full pole after a wire edit.

## 2.4  The five pins

Expose T (upper superconductor), B (lower superconductor), G
(insulated gate), F (field/flux input) and H (electron temperature).
Only T, B and an enabled G are electrical mask nets.  F and H are
controls.  Add an optional gate-to-T, gate-to-B and gate-to-ground
capacitance plus a measured gate-line impedance.  With B grounded,
Ytt=i w Cgt, Ygg=i w(Cgt+Cgb+Cg0)+1/Zgate.  Eliminate G to add
Ytt-Ytt^2/Ygg at T.  A truly floating, uncoupled G contributes zero.
A distributed gate requires a measured admittance.  The observable
two-terminal response cannot separate these capacitors from CJ.

The signed current is positive T to B.  Use a table of I1,I2,delta,
CJ,Rp,Rc and Lsheet versus field, temperature and gate.  Interpolate
only within the same sample, field direction, bias branch and sweep
direction.  Use multilinear interpolation inside a complete cell
and unwrap phases first.  Never infer these tables from a DC diode
ratio.  Provide independent modes for a measured table, short-junction
trial or constant illustrative parameters.  Show extrapolation as
unknown.  A field-calibrated table already includes the field response.

```text
Bpar = B cos(theta), Bperp = B sin(theta)
Phi_eff = Aeff_par Bpar + Aeff_perp Bperp + Phi_offset
Aeff_par = Wj d_flux              uniform overlap trial only
x = pi Phi_eff/Phi0
sinc(x) = sin(x)/x
In(B) = In(0) sinc(n x)          n = 1,2
LambdaP = 2 lambdaL^2/d          d << lambdaL
lambdaJ = sqrt(phiB/(mu0 d_self Jc))
Jc = max_abs_Ic_zero_field / junction_area
Bmatch = Phi0 n_holes
```

The sinc follows from averaging sin(n(phi+2xu)+delta_n) for
-1/2<=u<=1/2.  It retains the sign.  At |x|<1e-4 use
1-x^2/6+x^4/120.  The displayed Fraunhofer envelope for one harmonic
is its absolute value.  For two harmonics maximize the full CPR.
The uniform local model assumes negligible self-field, a short
junction and known focusing.  d_flux and d_self need separate
calibration.  A thick-electrode local trial for either is barrier
thickness plus the two London depths.  Do not equate that trial with
a thin-film solution.  Flag max lateral size/lambdaJ>0.2, d/lambdaL
above 0.1 for the Pearl approximation, screening width comparable
to LambdaP, or missing effective thicknesses.  FR p. 1 shows why
bulk lambdaL is unreliable in few layers.  Bmatch is one flux quantum
per hole, a scale for Bperp only.  It cannot guarantee pinning,
alignment, or survival of any material in Bpar.

```text
I(phi) = I1 sin(phi) + I2 sin(2 phi+delta)
U = -phiB [I1 cos(phi) + (I2/2) cos(2 phi+delta) + Ib phi]
D1 = I1 cos(phi) + 2 I2 cos(2 phi+delta)
D2 = -I1 sin(phi) - 4 I2 sin(2 phi+delta)
D3 = -I1 cos(phi) - 8 I2 cos(2 phi+delta)
I(phi0) = Ib, D1(phi0)>0
LJ = phiB/D1(phi0)
wp = 1/sqrt(LJ CJ)               if CJ>0
```

Solve on a period for stationary points D1=0, then bracket Ib on
each monotone interval.  A reproducible root isolator substitutes
u=tan(phi/2), sin(phi)=2u/(1+u^2), cos(phi)=(1-u^2)/(1+u^2),
sin(2phi)=2 sin(phi)cos(phi) and cos(2phi)=cos^2(phi)-sin^2(phi).
Multiply by (1+u^2)^2.  Solve the resulting degree <=4 polynomial
on [-1,1] by recursively splitting at real roots of its derivative,
including near-zero turning points.  Repeat on the chart phi+pi
(negate I1), deduplicate within 1e-10 rad.  Bisect to 1e-13 rad
or 80 iterations.  Evaluate I at every extremum for signed Ic+
and Ic-.  Normalize currents by |I1|+2|I2|, fail if zero, derivative
below 1e-8 of scale, or no stable root.  At zero bias choose lowest
U then smallest |phi| then lower signed phase.  Under bias track
the nearest stable unwrapped branch from zero.  On a lost branch stop
and ask for a new branch.  Never select a running state as an inductor.

For a negligible-loop-inductance two-junction SQUID add the two
currents at phi +/- pi Phi_loop/Phi0 before differentiating.
For sinusoidal arms Ic_eff^2=Ia^2+Ib^2+2 Ia Ib cos(2 pi Phi_loop/Phi0).
Keep individual C and Rp in parallel.  Finite screening needs a loop
solve or ADS.  Do not generate a fictitious SQUID mask for one flake.
The strip option replaces the entire Josephson branch by s Lstrip,
Lstrip=Lsheet length/width, with its own loss.  A bypass short uses
ZL=0 exactly.

## 2.5  Exact linear termination and decay rates

No expansion in contact resistance is used in the sweep.  Reference
plane just before the launch and coupling network.  Under the uniform
distortionless-line approximation hold alpha fixed throughout the
local pole solve.  Use a measured amplitude attenuation in Np/m or
alpha=wref/(2 v Qline), wref=2 pi target frequency.  Loss in dB/m
converts by ln(10)/20.  Do not count the same loss twice.

```text
YJ = 1/Rp + s CJ + 1/(s LJ) + Ygate
ZJ = 1/YJ
ZL = Rc + s Llead + ZJ
Zseries = s Lbond + 1/(s Cc)
Ze = R0 + Zseries
gamma = alpha + s/v
rL = (ZL-Z)/(ZL+Z)
re = (Ze-Z)/(Ze+Z)
q = rL exp(-2 gamma l)
Zline = Z (1+q)/(1-q)
Zin = Zseries + Zline
S11 = (Zin-R0)/(Zin+R0)
    = [(Zseries-R0)(1-q)+Z(1+q)] /
      [(Zseries+R0)(1-q)+Z(1+q)]
F(s) = 1-re q
```

Use the last reflection expression near q=1.  For YJ near zero,
multiply numerator and denominator of rL by YJ.  For a bare open
rL=+1, ideal short rL=-1.  For Rc=Z and no other load reactance
rL=0, hence no cavity.  At isolated positive frequencies passive
|S11|<=1+1e-10 is mandatory.  For measured two-ports cascade ABCD
matrices in source-to-load order using [1,Zs;0,1] for series,
[1,0;Y,1] for shunt and [cosh(gamma l), Z sinh(gamma l);
sinh(gamma l)/Z,cosh(gamma l)] for the line.  Transform load by
(A ZL+B)/(C ZL+D).  Complex pole continuation of tabulated data
requires a validated causal fit.  Otherwise show only the sweep.

**Synthesis.**  For the fundamental unwrap arg(rL) from +pi at a
short and arg(re) from zero at an open.  At target w form
l=v [arg(rL)+arg(re)]/(2 w).  Reject an unphysical branch instead
of adding a half wave.  Adjust l with a safeguarded secant/bisection
on Im(s_p)/(2 pi)-f_target on [0.8,1.2] times the seed intersected
with legal lengths.  Expand to the full legal interval if needed,
tracking the same fundamental.  Stop at 1 nm or 100 Hz, 40 steps.
Test the nearest two fabricable lengths.  If unbracketed report the
nearest feasible frequency.  With high loss design a *reference*
short/low-loss state first and evaluate the actual lossy state on
that same geometry, as in the diode story.

**Analysis.**  Solve F(s)=0 near the lossless fundamental.  Find
the first continuous round-trip phase zero on the inductive branch
via a 257-point scan over [0.25,2] times the reference frequency
capped below wp, then bisect.  Continue from the previous solution
on edits with a fallback scan.  Set

```text
tau = 2 l/v - d arg(re rL)/dw
s0 = ln(|re rL| exp(-2 alpha l))/tau + i w_phase
s_next = s - F(s)/F'(s)
w0 = Im(s_p), kappa = -2 Re(s_p), Ql = w0/kappa
```

Use logarithmic derivatives or centered differences of the complex
function with step 1e-6 wref.  For phase use Im(r'/r).  Scale s by
wref.  Halve a Newton step until |F| decreases, up to 12 halvings.
Allow 24 steps and require |F|<1e-10 and a stable positive-frequency
root.  Mark the mode unresolved for |re rL|<1e-6, tau<=0, Ql<5,
loss of branch, a neighboring pole within five linewidths, or
w0>0.5 wp for the single-mode reduction.  Keep the full reflection
curve.  Never turn a fit failure into zero internal loss.

**Partition the pole.**  For the stated passive lumped and uniform
line model, normalize the forward voltage at x=0 to one.  For the
pole s_p and x increasing toward the device use

```text
A(x) = exp(-gamma x), B(x) = q exp(+gamma x)
V(x) = A+B, I(x) = (A-B)/Z
Vj = I(l) ZJ, Ij = Vj/(s_p LJ)
Pex = R0 |I(0)|^2
Pc = Rc |I(l)|^2
Pp = |Vj|^2/Rp
Pl = integral_0^l alpha [Z |I|^2 + |V|^2/Z] dx
Psum = Pex+Pc+Pp+Pl+Pgate+Pother
kappa_m = kappa Pm/Psum
kappa_int = kappa (Pc+Pp+Pl+Pgate+Pother)/Psum
Qex = w0/kappa_ex, Qi = w0/kappa_int
```

The common phasor power factor cancels.  A useful energy-balance
assertion is kappa=2 Psum/(Dmag+Delec), where Dmag is defined below
and Delec=integral C' |V|^2 dx + CJ |Vj|^2 + Cc |I(0)/(s_p Cc)|^2
plus the corresponding C |V|^2 terms of every gate capacitor.
The reference calculation in checks/bench.py checks this identity.
Use the real component dissipations of the gate network, e.g.
|Vg|^2/Rg for a parallel resistor, Vg=Vj Ytt/Ygg.  Do not use Re(Ygate(s_p)) as dissipation
for reactive elements at complex s.  For an unknown lossy two-port
suppress the partition.  Compute integrals by 32-point Gauss-Legendre
on [0,l], doubling to check 1e-8 relative convergence.  In an ideal
lossless closed case all rates are zero.  For a weak series resistor
at an ideal quarter-wave short, delta(1/Qi)=4 Rc/(pi Z), equivalently
Rc/(w Cm Z^2) (A p. 3).  Use only as a check.  This approximation fails
near a matched load.

## 2.6  Participation, nonlinearities and pump

Use magnetic energy in a single weakly damped linear mode.  Normalize
to the **junction inductor current**, which differs from the line
current if CJ is appreciable.  Include inductive gate elements in
the sum when present.

```text
Dmag = integral L' |I(x)|^2 dx + Lbond |I(0)|^2
     + Llead |I(l)|^2 + LJ |Ij|^2 + sum Lother |Iother|^2
Ltot = Dmag/|Ij|^2
p = LJ/Ltot
Izpf = sqrt(hbar w0/(2 Ltot))
phi_zpf = LJ Izpf/phiB = sqrt(hbar w0 p LJ/2)/phiB
g3 = phiB D2 phi_zpf^3/(6 hbar)
g4 = phiB D3 phi_zpf^4/(24 hbar)
Kbare = 12 g4
K = 12 (g4 - 5 g3^2/w0)
```

No junction means p=0 and no CPR-based gain.  D2 and D3 are
evaluated at phi0.  In H/hbar use g3(a+a_dag)^3+g4(a+a_dag)^4,
K a_dag^2 a^2/2 in the rotating approximation (F pp. 3-4).
Units of K are rad/s per photon.  This single-mode perturbation
assumes no nearby harmonic, other modes or strong drive.  It omits
off-mode dressing, elimination of other nonlinear coordinates,
pump-dependent loss and higher orders.  Show "model only" for
Ql<20, phi_zpf>0.2, |g3|/w0>0.01, |K|/w0>0.01, or uncertainty
crossing K=0.  Do not promise high compression at Kerr cancellation.
A measured strip K can enter independently of this formula.

Normalize the linearized pump coupling by the equation
d a/dt=(-kappa/2+i Delta)a+g a_dag+sqrt(kappa_ex) a_in.
The phase of g includes the pump phase.  It is not g3.  For a
same-coordinate cubic pump with classical displacement
alpha_p exp(i wpump t)+c.c., |g|=6 |g3 alpha_p| near 2 w0 under
this Hamiltonian convention.  For the Kerr pump near w0,
|g|=|K| n_p, Delta=w0-wpump+2 K n_p.  For a stiff single-tone
four-wave drive, solve

```text
n_p [(kappa/2)^2 + (w0-wpump+K n_p)^2]
    = kappa_ex Ppump_chip/(hbar wpump)
```

Continue the stable positive branch from zero power.  Split the cubic
at derivative zeros and bracket by doubling the upper limit.  Reject
a fold unless a sweep direction and a stable continued solution
are established.  A distinct pump mode needs measured participation
and pump transfer.  Unless calibrated, use dimensionless g/kappa
and detuning controls and omit generator power.  In 3WM a distinct
pump field cannot be substituted for alpha_p without conversion.
Use an explicit pump-off state.  Never fold the pump into fitted Qi.

## 2.7  Gain and compression

For signal and idler rotating centers whose sum is the pump frequency
(three-wave) or twice it (four-wave), take Delta_j=w_j,dressed-center_j.
Signal at center_s+Omega pairs with idler at center_i-Omega.

```text
A = ks/2+i(Omega-Delta_s)
D = ki/2+i(Omega+Delta_i)
M = A D-|g|^2
r = 1-kes D/M
t = -sqrt(kes kei) g/M
Gsignal = |r|^2
```

ks,ki are total energy linewidths of the two modes and kes,kei
their monitored rates.  The conjugate idler input enters with t.
For one resonator with distinct sidebands use equal rates.  At
exact degeneracy with input phase psi use
G(psi)=|r+t exp(-2i psi)|^2.  Extremes are (|r| +/- |t|)^2.
Never label |r|^2 as degenerate quadrature gain.  Unpumped on
resonance r=1-2 kes/ks.  Lossless |r|^2-|t|^2=1.
Stability requires

```text
|g|^2 < ks ki/4 [1+4(Delta_s+Delta_i)^2/(ks+ki)^2]
```

This follows by setting the imaginary part of M to zero on the
real offset axis.  At equality or above show oscillation threshold.
Use margin 1e-8 relative at the threshold.  For equal tuned rates
the threshold is kappa/2.  Sweep 1025 offsets within +/-10 times
the largest linewidth or detuning, insert zero, and refine local
maxima by golden search.  Find nearest bracketing crossings of
Gpeak/2 on either side of the selected maximum by outward doubling
from 1e-8 times the smaller linewidth then bisect to 1 Hz.  For
split peaks label the selected lobe.  Without both crossings or with
Gpeak<=2 return unavailable.  Report full width (OmegaR-OmegaL)/(2 pi)
in Hz, and sqrt(Gpeak) times that width.  At large tuned equal-mode
gain this tends to kappa_ex/(2 pi) for signal-only gain.  A phase
sensitive experiment has a separate label and quadrature.

**Compression proxy.**  Hold the pump fixed and use a distinct
weak probe.  For one mode and separated sidebands, use the limiting
signal-only gain near zero offset, excluding the exact coherent
degeneracy.  Maintain the same offset throughout.  Define a scalar
common Kerr shift z=K n (rad/s) in both Delta values.  For one
incident photon/s solve the matrix above at each trial z.

```text
N(z) = kes (|D|^2+|g|^2)/|M|^2
Pchip(z) = hbar wsignal (z/K)/N(z)
G(z) = |1-kes D/M|^2
G1 = G(0) 10^(-0.1)
```

Sweep z along sign(K), starting at 1e-8 kappa and multiplying by
1.08 up to 10 kappa.  Follow increasing Pchip only.  Bisect the
first G(z)=G1 crossing to 1e-6 relative power, 64 iterations max.
No result on a fold, instability, weak gain (<3 dB), absent or
unresolved K, missing calibration for an asserted measurement,
or no crossing.  For a truly degenerate probe use
N=kes |D exp(i psi)+g exp(-i psi)|^2/|M|^2 and G(psi).
For separate modes require calibrated self/cross-Kerr coefficients
and solve z_j=sum_k Kjk n_k with
n_s=kes |D|^2 P/(hbar ws |M|^2),
n_i=kes |g|^2 P/(hbar ws |M|^2).  Use damped Newton continuation
in power and stop at folds.  This is a detuning estimate, not a
harmonic-balance prediction.  It omits depletion, nonlinear damping,
heating and intermodulation (F pp. 5-6).  Show the assumptions in
the same panel as P1dB.  Measured compression uses a calibrated
fixed pump, fixed frequency and first 1 dB crossing relative to
the low-power gain plateau with interpolation in dBm.

## 2.8  Noise and the PRA quantity

For every thermalized passive line element in propagation order
(KP pp. 6-9), with power loss A_dB>=0 and stage temperature T,

```text
n(T) = 1/expm1(h f/(kB T))
u = exp(-A_dB ln(10)/10)
n_out = u n_in + (1-u) n(T)
Pheat = (1-u) Pin duty
Pout = u Pin
```

Use zero for T=0 or exponent>700 and -expm1 for 1-u at small loss.
Combine incoherent paths with their power weights including unused
ports at their own temperatures.  Track the coherent pump separately.
Do not treat an amplifier as a passive attenuator.  A simple matched
phase-preserving gain stage with calibrated input-referred added
noise Nadd in symmetrized quanta gives nout+1/2=G(nin+1/2+Nadd).
Do not infer added noise or measured squeezing from a VNA trace.

For a tuned single resonator with passive vacuum baths, one monitored
port, g=|g| and 0<=g<kappa/2, PRA lines 566-596 give

```text
eta = kappa_ex/kappa
b = kappa/2 + g
d = hypot(kappa/2-g, sqrt(2 kappa_int g))
Sminus(Omega) = (Omega^2+d^2)/(Omega^2+b^2)
Rext = integral_0^infinity -ln(Sminus) dOmega/(2 pi)
     = (b-d)/2 = g kappa_ex/(b+d)
Rext/g = kappa_ex/(b+d)
```

The last expression avoids cancellation.  At g=0 display eta as
the **weak-pump limit** and Rext=0.  With no pump calibration a
passive fit yields eta alone.  The threshold limit is
1-sqrt(kappa_int/kappa).  At zero internal loss the ratio is 1.
This rate is a vacuum sideband entanglement budget in natural units
per second.  The paper's all-port bound R<=||G||_1 involves the
pump matrix, not power gain.  Do not extend the one-port expression
to multiple pumped modes, detuning, thermal input or downstream loss.
For thermal lines label the calculation "vacuum benchmark".

A useful numerical test is B p. 3.  Use f=5.849 GHz, kappa_ex/(2 pi)
=22.0 MHz and kappa_int/(2 pi)=1.90 MHz.  These give Qi=3078.42,
Qex=265.864, Ql=244.728 and eta=0.920502.  A hypothetical compensated
g/kappa=0.4 gives 0.785887.  At threshold the limit is 0.718046.
The pump setting and squeezing numbers are calculations.
