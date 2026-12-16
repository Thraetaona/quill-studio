"""Independent references for the Vitest suites.

Run from any folder with NumPy and SciPy and without bytecode:
    python -B make.py
It reads the oracle traces in studio_plan/checks and writes only
next to itself.
"""
import json
import math
from pathlib import Path

import numpy as np
from scipy.integrate import quad
from scipy.special import ellipk, ellipkm1

HERE = Path(__file__).resolve().parent
PLAN = HERE.parents[2] / "studio_plan" / "checks"
X = np.linspace(-1, 1, 801)


def grid():
    """K(k) for the modulus k, safe against 1 - k*k rounding."""
    ks = [0.0, 1e-8, 1e-4]
    ks += [i / 64 for i in range(1, 64)]
    ks += [1 - 10.0**-e for e in range(2, 11)]
    out = []
    for k in ks:
        m1 = (1 - k) * (1 + k)
        v = ellipkm1(m1) if k > 0.5 else ellipk(k * k)
        out.append([k, float(v)])
    return out


def response(p):
    mid, lw, cr, ci, br, bi, delay, m = p
    ref = (br + 1j*bi) * (1 + m*X) * np.exp(-1j*delay*X)
    return ref * (1 - (cr + 1j*ci) / (1 + 1j*(X - mid)/np.exp(lw)))


def trace(index, fref, qe, qi, delay, sigma):
    """The noisy sweep of studio_plan/checks/fit.py, same seed."""
    rng = np.random.default_rng(index)
    ql = 1 / (1/qi + 1/qe)
    span = 8 * fref / ql
    cr = 2 * ql / qe
    p = [0.031, np.log(1/16), cr, cr*0.03, 0.8, 0.27,
         2*np.pi*span*delay, 0.014]
    y = response(p)
    y += sigma * (rng.normal(size=y.size)
                  + 1j*rng.normal(size=y.size))
    f = fref + span*p[0]
    q = f / (2*span*np.exp(p[1]))
    truth = [f, q, 2*q/p[2], q/(1 - p[2]/2)]
    return fref + span*X, y, truth


JOBS = {
    "witness": (5.95e9, 40000, 100000, 38e-9, 0.0002),
    "device": (5.849e9, 5849/22, 5849/1.9, 12e-9, 0.0002),
}


def sweeps():
    """Rows of f, re, im for 32 seeds of both channels."""
    out, truth = [], {}
    for name, args in JOBS.items():
        for i in range(32):
            f, y, t = trace(i, *args)
            out.append(np.column_stack([f, y.real, y.imag]))
            if i == 0:
                truth[name] = t
                ref = np.loadtxt(PLAN / (name + ".s1p"),
                                 comments=["!", "#"])
                assert np.allclose(ref, out[-1], rtol=0, atol=1e-9)
    data = np.concatenate(out).astype("<f8")
    (HERE / "sweeps.f64").write_bytes(data.tobytes())
    return truth


def squeezing():
    """Closed form against a numerical integral of -ln(Sminus)."""
    out = []
    for eta in (0.5, 0.9, 0.99, 1.0):
        for x in (0.01, 0.2, 0.4, 0.49):
            b = 0.5 + x
            d = math.hypot(0.5 - x, math.sqrt(2*(1 - eta)*x))

            def f(t):
                w = math.tan(t)
                s = (w*w + d*d) / (w*w + b*b)
                return -math.log(s) / math.cos(t)**2

            v, _ = quad(f, 0, math.pi/2, epsabs=1e-13, epsrel=1e-13,
                        limit=800)
            out.append([eta, x, v / (2*math.pi)])
    return out


if __name__ == "__main__":
    refs = {"ellipk": grid(), "truth": sweeps(),
            "squeezing": squeezing()}
    text = json.dumps(refs, indent=1, allow_nan=False)
    (HERE / "refs.json").write_text(text + "\n", encoding="ascii")
    print("ok", len(refs["ellipk"]), len(refs["squeezing"]))
