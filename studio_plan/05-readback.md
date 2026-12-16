# 5.  Measure and learn

## 5.1  Data contract

Every trace has immutable raw bytes or reproducible synthetic inputs,
digest, channel (witness, DUT or coupon), port topology, units and
reference impedance, reference plane, calibration id, sweep direction,
temperature, vector field, gate, timestamp, pump state, device-plane
power or unknown, revision and origin.  Source labels are synthetic,
imported, or measured with calibration.  A new upload cannot silently
inherit the previous run's conditions.  The passive extractor requires
one isolated linear resonance with the pump off.

- Read Touchstone 1.x one-port S data.  Remove UTF-8 BOM, strip
  ! comments through end of line, skip blank lines, require a #
  option line before triples.  Case insensitive.  Defaults on a bare
  # are GHz S MA R 50.  Accept Hz/kHz/MHz/GHz, S, RI or MA or DB
  and positive real R.  Parse finite decimal scientific notation.
  Reject contradictory repeated headers, bracketed multiport or
  unsupported version keywords, non-S parameters, incomplete rows,
  arbitrary text, and unknown units with a line number.  Support
  comments with QUILLSIM=1, channel and run id to retain provenance.
  See the [IBIS reference](08-evidence.md).
- CSV accepts named columns f_Hz,re,im or f_GHz,mag_dB,phase_deg or
  an explicit three-column mapping with frequency and angle units.
  Also permit magnitude and phase in linear units, phase in radians.
  Handle quoted fields, CRLF and UTF-8.  Reject magnitude-only fitting,
  nonfinite entries and ambiguous decimal separators.  Keep extra
  columns as metadata.  No silent filtering or resampling.
- RI maps to a+i b.  MA maps to a exp(i pi b/180), a>=0.  DB maps
  to 10^(a/20) exp(i pi b/180).  Reject overflow.  Either keep the
  declared R as R0 or explicitly renormalize at a calibrated plane
  via Z=R(1+S)/(1-S), Snew=(Z-R0)/(Z+R0).  Use the combined rational
  formula at S=1.  Never renormalize an uncalibrated cable gain.
- Cap raw input at 64 MiB and one million samples.  Split monotone
  sweeps on reversals.  Preserve order and original indices, reverse
  descending for fitting, refuse duplicates until the user chooses
  separate sweeps or coherent averaging at identical frequency and
  bias.  Fit 81..65536 samples selected from one sweep.  Require
  positive frequencies, >=10 samples/FWHM, >=4 FWHM on either side,
  and no internal frequency gap >0.25 FWHM near the resonance.
  Warn or refit a narrower region for multiple minima.  No hidden
  downsampling.  A display envelope may use per-pixel extrema.

## 5.2  Practice run

"Simulate Realistic 15 mK Cooldown Trace" freezes the selected
revision, sets simulation temperature 0.015 K, pump off, keeps
field, gate and loss assumptions and uses separate one-port sweeps.
If T changes, reevaluate the material data at that T.  No extrapolation
of measured tables.  Invalid hardware may produce a broad exact
spectrum without a fit.  A failed DUT does not hide the spectator.

1. Evaluate ch. 2 at 1601 equally spaced points over f0 +/-8 f0/Ql.
   For an unresolved state use the requested band 4..8 GHz and
   label the lack of a resonance.  Recenter the VNA span around the
   predicted device, never around the published value.  Draw both
   models from the current geometry.  The quick lesson uses the
   isolated-pole form below with the calculated f0 and rates.
   "Full circuit" uses the exact S11 including the coupler and bond,
   normalized by a separately saved smooth off-resonance background.
   To define that background take the same network with q=0 for the
   far-end reflection **only when** its magnitude stays above 0.5.
   Otherwise require a calibrated reference.  A broad circuit that
   violates the one-pole approximation must visibly fail diagnostics.
2. Let x=(f-fmid)/F, F=half span in Hz.  Multiply by
   (0.8+0.27i)(1+0.014x) exp(-i 2 pi (f-fmid) tau).
   Default tau is 38 ns witness, 12 ns DUT.  In the isolated-pole
   lesson use Im(C)=0.03 Re(C).  In the full sweep do not add that
   mismatch twice.  Add independent zero-mean Gaussian noise sigma
   2e-4 per quadrature using ch. 3 xorshift32, seeds 0x13579BDF and
   0x2468ACE1 XOR run index, map zero seed to 1.  Transform pairs
   with sqrt(-2 ln u1)(cos(2 pi u2),sin(2 pi u2)), u=(uint+0.5)/2^32.
   Thermal occupation and digitizer noise are separate quantities.
3. Offer repeatable stress toggles, each labeled as synthetic.
   Examples are a second pole three linewidths away with 0.3 of the
   original diameter, a single +0.05 real spike at sample 700 and
   a ripple 0.003 exp(i 6 pi x).  Use the product of normalized
   transfer functions for the second pole.  The rejection suite
   expects a diagnostic, never a plausible-looking material update.

## 5.3  Reflection fit

P pp. 2-4 is a **transmission notch** derivation.  Reuse its circle,
delay and centered phase geometry, then use the following one-port
normalization derived from input-output reflection.  Mixing the
two diameters introduces a factor-of-two error.

```text
fmid = (first+last)/2, F = (last-first)/2, x=(f-fmid)/F
x0 = (f0-fmid)/F, b = f0/(2 Ql F), u=(x-x0)/b
d = 2 pi F tau
B = Br+i Bi, C = Cr+i Ci
H = B (1+m x) exp(-i d x)
model = H [1-C/(1+i u)]
Cr = 2 Ql/Qex, theta = atan2(Ci,Cr)
Qex = 2 Ql/Cr
1/Qi = (1-Cr/2)/Ql
1/Qc_complex = C/(2 Ql)
```

Here m is a small **real** baseline slope, C is a complex diameter
vector after normalization.  Report Qc as the physical Qex, and
the complex value separately.  Use Re(C), not |C|.  Only calibrated
reference planes justify an intrinsic Qi under appreciable mismatch.
A lossless resonant reflection has C=2, S=-1 at resonance and
circle radius 1.  At critical coupling C=1 and S=0.  An S21 notch
would instead have Cr=Ql/Qex.  Reject S21 as S11 input.

### Deterministic initializer

1. Estimate delay on both outer tenths using the median of
   -arg(y[j+1] conj(y[j]))/(x[j+1]-x[j]) for adjacent nonzero pairs.
   Constrain to a supplied cable interval if available.  If expected
   phase advance reaches pi between adjacent points, request a
   delay prior or denser acquisition.  An evenly sampled trace
   cannot resolve delay aliases.  De-rotate by exp(+i d x).
2. Use the complex mean of both outer tenths as B.  Estimate m from
   the least-squares slope of real(de-rotated/B) on those samples.
   Cap its initial absolute value at 0.1.  Reject |B|<1e-12 times
   peak input.  Divide by H.  For a trial delay fit a circle and
   score mean squared radial deviations divided by radius squared.
   Search d_seed +/-0.5 in 33 equal steps, refining the nearest
   bracketed minimum by 24 golden steps.  Recompute B and m at
   every step.  Keep the raw edge seed as a second starting point
   to the final solve.  Mark an ambiguous solution if distinct
   final delays yield indistinguishable residuals.
3. Center z=(Re,Im) on its centroid and divide by its RMS radius.
   For each normalized (X,Y), Z=X^2+Y^2, row a=[Z,X,Y,1].
   Accumulate M=mean(a^T a) using compensated sums.  With unknown
   vector v=[A,Bx,Cy,D] solve P Eqs. (3)-(11).

```text
T = [[ 0,0,0,-2],
     [ 0,1,0, 0],
     [ 0,0,1, 0],
     [-2,0,0, 0]]
M v = lambda T v,  v^T T v = 1
center = -(Bx+i Cy)/(2 A)
radius = sqrt(Bx^2+Cy^2-4 A D)/(2 abs(A))
```

   One SVD-free implementation forms the polynomial
   det(M-lambda T) by 24 signed permutations and multiplication of
   degree-one factors.  Normalize coefficients by largest magnitude,
   trim leading coefficients <1e-14 relative and bound roots by
   1+max |a_j/a_lead|.  Recursively isolate nonnegative real roots
   between derivative zeros, testing endpoints and repeated roots.
   Bisect up to 96 steps to 1e-13 scaled tolerance.  Include zero
   for noiseless data.  For each candidate take the largest-norm
   column of the adjugate of M-lambda T (3 by 3 cofactors).
   Normalize with the T form.  Require residual <=1e-7 relative,
   |A|>1e-10 in normalized coordinates, positive finite radius and
   positive T norm.  Use the smallest admissible lambda.  Restore
   scale and centroid.  For ill-conditioned roots use QR on rows
   [2X,2Y,1] against Z as a labeled algebraic initializer, never
   as the final fit.  Reject a rank-deficient arc.  This fallback
   is the initializer in the supplied independent fit script.

4. In calibrated coordinates center c=1-C/2.  Initialize C=2(1-c).
   Locate j maximizing |z-1|.  Estimate full width between linearly
   interpolated |z-1|=peak/sqrt(2) crossings, b=half that width
   in x.  If crossings are absent, request a wider band.  For the
   centered circle unwrap arg(z-c).  Fit P Eq. (12) in these units
   as phi0-2 atan((x-x0)/b), initialized with center phase at j.
   Use columns [1,2/(b(1+u^2)),2u/(1+u^2)] for phi0,x0,ln b.
   Up to 12 damped steps, with the same least-squares routine below.
   Retain the better complex-residual initialization.

### Full complex solve and uncertainty

Optimize [x0,ln b,Cr,Ci,Br,Bi,d,m].  Let L=1/(1+i u), V=1-C L,
E=exp(-i d x), yhat=H V.  Stack real and imaginary residuals
y-yhat with analytic derivative columns of yhat in that order.

```text
[-i H C L^2/b, -i H C u L^2, -H L, -i H L,
 (1+m x) E V, i(1+m x) E V, -i x yhat, B x E V]
```

Solve min ||J step-res||^2 + lambda ||D step||^2 by streaming
Givens QR on the stacked 2N rows and eight extra damping rows.
Djj=max(column norm,1e-12).  Start lambda=1e-3.  Accept lower SSE
with |x0|<1, 0<b<1, |m|<=0.2 and within cable prior.  On success
divide lambda by 3, else multiply by 10.  Stop at scaled step <1e-10
or relative SSE change <1e-12 twice, maximum 60 attempts.  Compare
both delay starts.  No clipping of Cr into its physical interval.
Flag a spike above 8 robust standard deviations.  A separate optional
Huber refit may downweight outliers at 2.5 sigma but always retain
the original residuals and mark the edit.  No automatic outlier
deletion in a calibrated run.

```text
f0 = fmid+F x0
Ql = f0/(2 F b)
kappa = 2 pi f0/Ql
kappa_ex = kappa Cr/2
kappa_int = kappa (1-Cr/2)
sigma2 = SSE/(2N-8)
cov_p = sigma2 inverse(J^T J)
cov_outputs = J_outputs cov_p J_outputs^T
```

Compute covariance through the undamped triangular QR factor.  Check
scaled rank (min/max diagonal >1e-10), finite uncertainties, >270 deg
unwrapped phase coverage of the centered circle and |C|>20 times
quadrature residual RMS normalized to |B|.  Require 0<Cr<2, no
diagnostic from sampling, unaliased delay, |theta|<=0.2 rad,
complex RMS/|B|<=0.005, and absolute lag-one residual correlation
<0.25 for the single-pole automatic path.  Use
abs(sum e[j] conj(e[j-1]))/sum abs(e)^2, zero for noiseless data.
For 2-Cr<=3 sigma_Cr, report a lower confidence bound on Qi using
the upper confidence bound on internal rate.  Never return a negative
Qi.  If the reference plane or baseline is uncertain report an
effective linewidth alone.  No card write on unresolved or failing
fits.  Store all quality flags, fit interval, fitted spectrum,
covariance and residuals.

## 5.4  What the pair can identify

Example intuition.  A slower line and a larger inductor both move a
resonance down.  A witness can fix one common line parameter.  It
cannot tell which of several resistors dissipated the remaining power.

- Match cooldown, field vector, temperature, bias history, low-power
  regime, launch, reference planes and material revision.  Use
  separate actual lengths, contacts and couplers.  Correct the
  witness for its known permanent short and port pulling.  In an
  ideal matched pair with equal lengths and weak coupling
  v=4 l fW and Lextra=Z cot(pi fD/(2 fW))/(2 pi fD).
  Z p. 28 Eq. (12) assumes the same line.  Compute cot=cos/sin.
  For small fW-fD use tan(pi(fW-fD)/(2 fW)).  Unphysical shifts
  or a difference compatible with zero give a bound.
- Production inverse uses the exact pole and dissipation partition.
  First fix Z or C' by prior calibration.  Solve only for **one**
  shared velocity parameter and one distributed loss alpha from the
  witness observations (fW,1/QiW).  With fixed C', update
  L'=1/(C' v^2), Z=1/(C' v).  With fixed Z use C'=1/(Z v), L'=Z/v.
  Then fit DUT series excess inductance and equivalent R to
  (fD,1/QiD) with those values and known port elements.  For a
  known identical loss law use alpha_D=alpha_W times the calibrated
  frequency ratio law.  Without it record the common-Q assumption
  alpha_D=alpha_W fD/fW as a systematic.  Compare Qex to its model
  independently.  Failure beyond 3 combined sigma or 15% in an
  uncalibrated model blocks automatic inference.
- Implement damped QR as above in log positive coordinates, initial
  v from the quarter wave and alpha from ch. 2.  Seed L by the ideal
  cotangent and resistance by pi Z(1/QiD-1/QiW)/4, allowing a
  zero-loss boundary trial.  Pass real residual covariance from
  both fits.  Reject multiple branches, rank loss or sensitivity
  to unbounded nuisance parameters.  A negative measured excess
  loss is an inconsistency or upper limit, never a negative resistor.
- For a known de-embedded series reactance X, subtract w Llead.
  In the lossless shunt approximation Xj=w LJ/(1-w^2 LJ CJ),
  LJ=Xj/(w+w^2 CJ Xj).  In the exact inverse put LJ inside ZJ
  directly with fixed CJ, Rp, gate and known leads.  With no such
  priors report **effective terminal inductance**, not LJ.  Only
  a sinusoidal unbiased junction gives Ic=phiB/LJ.  A known Ib and
  sinusoidal stable branch give Ic=hypot(Ib,phiB/LJ).  Two harmonics
  yield a measured slope D1 only.  Obtain independent phase-sensitive
  CPR or bias sweeps before claiming Ic+, Ic- or g3.
- Excess loss can include dielectric, interfaces, vortices, quasiparticles
  and Rp.  Report an equivalent aggregate series impedance or an
  upper bound on Rc conditional on a shared baseline and nonnegative
  other losses.  Resolve a contact-specific fit only with independent
  controls (for example a calibrated like-for-like bridge-only
  microwave coupon plus constrained Rp and film loss).  DC Kelvin
  is a separate consistency check.  Do not split two contacts in
  half without a symmetric-contact assumption.  A sheet result
  needs calibrated shape and lead subtraction.
- Propagate by the full Jacobian, then repeat with 512 seeded joint
  covariance draws for calibrated output, sampling shared nuisance
  variables once per pair.  Use Cholesky on positive definite
  covariance and preserve correlations.  Report median and 2.5/97.5
  percentiles, fraction of invalid branches, and systematic
  intervals from calibration endpoints.  Reject auto-update if >5%
  draws invalid, a parameter is not identifiable, cross-channel
  metadata differ or the interval crosses an unphysical boundary.

"Update 2D Material Card for Chip #2" opens a diff of identifiable
fields only.  Default to storing a terminal model and its frequency
and condition range.  The action creates a child card with source
trace hashes, accepted fit ids, uncertainties, conditions and branch.
Store bounds as bounds.  Preserve parent, mother and previous exports.
Simulated inputs can update only a sandbox child.  Missing calibration
creates a pending measurement entry with suggested independent coupon
or bias sweep.  Passive eta is calculated per ch. 2.  A pump sweep
or thermal-noise calibration is a different measurement.

## Reference replay

[fit.py](checks/fit.py) generates two seed-zero Touchstone traces
([witness](checks/witness.s1p), [device](checks/device.s1p)) and
[expected results](checks/fit.json).  It uses NumPy seeded noise, a
linear algebraic circle start and SciPy nonlinear refinement as an
independent oracle.  It deliberately offsets the center by 0.031
half spans.  Assert against the resulting truth vector, not the
nominal span center.  In 32 seeds per case the maximum relative error
over all four outputs was 0.000722 rounded upward.  This checks
recoverability on the stated model.  The browser fitter still has
to pass the tests in ch. 7.
