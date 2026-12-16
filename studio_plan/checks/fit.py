"""Independent noisy one-port reference using SciPy refinement."""
import json
from pathlib import Path

import numpy as np
from scipy.optimize import least_squares

HERE = Path(__file__).resolve().parent
X = np.linspace(-1, 1, 801)


def response(p):
    mid, lw, cr, ci, br, bi, delay, m = p
    ref = (br+1j*bi)*(1+m*X)*np.exp(-1j*delay*X)
    return ref*(1-(cr+1j*ci)/(1+1j*(X-mid)/np.exp(lw)))


def initial(y):
    edge = abs(X) > 0.8
    d = -np.median(np.angle(y[1:]/y[:-1])[edge[1:]])*400
    norm = y*np.exp(1j*d*X)
    base = norm[edge].mean()
    z = norm/base
    a = np.stack([2*z.real, 2*z.imag, np.ones(len(z))]).T
    u, v, _ = np.linalg.lstsq(a, abs(z)**2, rcond=None)[0]
    cen = u+1j*v
    j = np.argmax(abs(z-1))
    width = (abs(z-1) > abs(z[j]-1)/np.sqrt(2)).sum()/800
    c = 2*(1-cen)
    return [X[j], np.log(width), c.real, c.imag,
            base.real, base.imag, d, 0]


def recover(p, fref, span):
    f = fref+span*p[0]
    q = f/(2*span*np.exp(p[1]))
    return np.array([f, q, 2*q/p[2], q/(1-p[2]/2)])


def trial(index, fref, qe, qi, delay, sigma):
    rng = np.random.default_rng(index)
    ql = 1/(1/qi+1/qe)
    span = 8*fref/ql
    cr = 2*ql/qe
    p = [0.031, np.log(1/16), cr, cr*0.03, 0.8, 0.27,
         2*np.pi*span*delay, 0.014]
    y = response(p)
    y += sigma*(rng.normal(size=y.size)+1j*rng.normal(size=y.size))

    def err(x):
        return (response(x)-y).view(float)

    fit = least_squares(err, initial(y), xtol=1e-13, gtol=1e-13)
    expected = recover(p, fref, span)
    actual = recover(fit.x, fref, span)
    assert fit.success
    if index == 0:
        name = "witness" if qi > 1e4 else "device"
        data = np.column_stack([fref+span*X, y.real, y.imag])
        np.savetxt(HERE/(name+".s1p"), data, fmt="%.16g",
                   header=f"! QUILLSIM=1 channel={name}\n"
                          "# Hz S RI R 50", comments="")
    return expected, abs(actual/expected-1)


def run():
    jobs = {
        "witness": (5.95e9, 40000, 100000, 38e-9, 0.0002),
        "device": (5.849e9, 5849/22, 5849/1.9, 12e-9, 0.0002),
    }
    result = {}
    for name, args in jobs.items():
        tests = [trial(i, *args) for i in range(32)]
        worst = np.max([e for _, e in tests], axis=0)
        assert worst.max() < 0.01
        result[name] = dict(
            f_Ql_Qex_Qi=tests[0][0].tolist(),
            max_rel_errors=worst.tolist(), seeds=32,
        )
    data = json.dumps(result, indent=2, allow_nan=False)
    (HERE/"fit.json").write_text(data+"\n", encoding="ascii")
    print(data)


if __name__ == "__main__":
    run()
