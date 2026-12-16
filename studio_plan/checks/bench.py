"""Independent high-Q mode, chip fit and gain checks."""
import cmath
import json
import math

import numpy as np
from scipy.integrate import quad
from scipy.optimize import brentq, root

from golden import HERE, H, PHI, PI, budget, cpw


def mode(line, cap, target, lj, lead, length=None):
    z, v = line["Z_ohm"], line["v"]
    wt = 2*PI*target
    alpha = wt/(2*v*1e5)
    rc = 0.0002 if lj else 0.0
    cj, gp, lb = 20e-15, 1e-7, 0.5e-9

    def zj(s):
        return 1/(1/(s*lj)+s*cj+gp) if lj else 0j

    def r(zz):
        return (zz-z)/(zz+z)

    def re(s):
        return r(50+s*lb+1/(s*cap))

    def rl(s):
        return r(rc+s*lead+zj(s))

    def solve(d):
        def error(x):
            s = wt*complex(*x)
            g = alpha+s/v
            residual = 1-re(s)*rl(s)*cmath.exp(-2*g*d)
            return [residual.real, residual.imag]
        res = root(error, [-0.001, v/(4*d*target)*0.95],
                   tol=1e-12)
        assert max(map(abs, error(res.x))) < 1e-10
        return wt*complex(*res.x)

    if length is None:
        phase = cmath.phase(re(1j*wt))+cmath.phase(rl(1j*wt))
        d0 = v*phase/(2*wt)
        length = brentq(lambda d: solve(d).imag-wt,
                        d0*0.95, d0*1.05, xtol=1e-15)
        length = 0.0015967+round((length-0.0015967)/2e-7)*2e-7
    s = solve(length)
    gamma = alpha+s/v
    q = rl(s)*cmath.exp(-2*gamma*length)
    nodes, weights = np.polynomial.legendre.leggauss(32)
    x = length*(1+nodes)/2
    a = np.exp(-gamma*x)
    vsq = abs(a+q/a)**2
    isq = abs((a-q/a)/z)**2

    def integral(y):
        return float(length*weights@y/2)

    i0 = (1-q)/z
    il = cmath.exp(-gamma*length)*(1-rl(s))/z
    vj = il*zj(s)
    ij = vj/(s*lj) if lj else 0j
    powers = [50*abs(i0)**2, rc*abs(il)**2, gp*abs(vj)**2,
              alpha*integral(z*isq+vsq/z)]
    mag = (line["L_H_m"]*integral(isq)+lb*abs(i0)**2
           + lead*abs(il)**2+lj*abs(ij)**2)
    elec = (line["C_F_m"]*integral(vsq)+cj*abs(vj)**2
            + abs(i0/s)**2/cap)
    k = -2*s.real
    assert abs(2*sum(powers)/(mag+elec)/k-1) < 1e-8
    ke = k*powers[0]/sum(powers)
    eta = ke/k
    p = lj*abs(ij)**2/mag
    zpf = math.sqrt(H*s.imag*p*lj/(4*PI))/PHI
    kerr = -PHI*2e-6*zpf**4*PI/H
    result = dict(length_um=length*1e6, f_Hz=s.imag/(2*PI),
                  kex_Hz=ke/(2*PI), kint_Hz=(k-ke)/(2*PI),
                  p=p, phi_zpf=zpf, K_Hz=kerr/(2*PI), eta=eta)
    if lj:
        result.update(gain(k, ke, kerr, s.imag))
    return result


def gain(k, ke, kerr, ws):
    g = 0.4*k

    def scattering(det, off):
        a = k/2+1j*(off-det)
        d = k/2+1j*(off+det)
        m = a*d-g*g
        r = 1-ke*d/m
        n = ke*(abs(d)**2+g*g)/abs(m)**2
        return abs(r)**2, n

    peak, _ = scattering(0, 0)
    half = brentq(lambda x: scattering(0, x)[0]-peak/2, 0, k*5)
    low = peak*10**(-0.1)
    dz = brentq(lambda x: scattering(x, 0)[0]-low, -10*k, 0)
    pw = H*ws/(2*PI)*(dz/kerr)/scattering(dz, 0)[1]
    return dict(gain_dB=10*math.log10(peak),
                bw_Hz=half/PI, p1_proxy_dBm=10*math.log10(pw/1e-3))


def map_test():
    m = np.array([[6.1, -0.32, 0], [-0.28, -6.18, 0],
                  [0.00018, -0.00011, 1]])
    m[:2] += 768*m[2]

    def apply(matrix, xy):
        p = matrix @ [*xy, 1]
        return p[:2]/p[2]

    a, rhs = [], []
    for x, y in [(-80, 80), (80, 80), (80, -80), (-80, -80)]:
        u, v = apply(m, (x, y))
        a.append([u, v, 1, 0, 0, 0, -u*x, -v*x])
        a.append([0, 0, 0, u, v, 1, -u*y, -v*y])
        rhs.extend([x, y])
    h = np.append(np.linalg.solve(a, rhs), 1).reshape(3, 3)
    err = 0
    for x in range(-100, 101, 25):
        for y in range(-100, 101, 25):
            pos = (x, y)
            test = apply(h, apply(m, pos))
            err = max(float(np.linalg.norm(test-pos))*1000, err)
    assert err < 0.01
    return err


def check_budget(eta, g):
    b = 0.5+g
    delta = 2*eta*g

    def spectrum(x):
        return -math.log1p(-delta/(x*x+b*b))

    rate = quad(spectrum, 0, np.inf, epsabs=1e-13)[0]/(2*PI)
    rel = abs(rate/g-budget(eta, g))
    assert rel < 1e-10
    return rel


if __name__ == "__main__":
    line = cpw(12e-6, 6e-6, 200e-9, 0.2e-12)
    caps = [3.98, 11.3, 18, 26.4, 35.4, 42.9, 48.6, 56.4]
    candidates = []
    for cap in caps:
        res = mode(line, cap*1e-15, 5.5e9, PHI/2e-6, 100e-12)
        candidates.append((abs(math.log(res["kex_Hz"]/15e6)),
                           cap, res))
    _, cap, dut = min(candidates)
    length = dut["length_um"]*1e-6
    wit = mode(line, 3.98e-15, 5.5e9, 0, 0, length)
    e_um = (length*1e6-1596.7)/2
    assert 60 < e_um/5 < 850
    assert abs(dut["f_Hz"]/5.5e9-1) < 5e-5
    assert abs(dut["kex_Hz"]/15e6-1) < 0.15
    result = dict(
        Cc_fF=cap, mean_tooth_um=e_um/5,
        DUT=dut, witness=wit, max_error_nm=map_test(),
        max_abs_ratio_error=max(check_budget(e, g)
                                for e in (0.5, 0.99, 1)
                                for g in (0.02, 0.4, 0.49)),
    )
    text = json.dumps(result, indent=2, allow_nan=False)
    (HERE/"bench.json").write_text(text+"\n", encoding="ascii")
    print(text)
