"""Run with Python 3.11, NumPy and SciPy.  No lab data required."""
import cmath
import hashlib
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.optimize import root
from scipy.special import ellipk

HERE = Path(__file__).resolve().parent
PI = math.pi
H = 6.62607015e-34
E = 1.602176634e-19
KB = 1.380649e-23
MU = 1.25663706127e-6
EPS = 1 / (MU * 299792458**2)
PHI = H / (4 * PI * E)


def real8(value):
    if value == 0:
        return bytes(8)
    assert math.isfinite(value)
    sign = 128 if value < 0 else 0
    x = abs(value)
    e = 64
    while x < 0.0625:
        e -= 1
        x *= 16
    while x >= 1:
        e += 1
        x /= 16
    m = round(x * 2**56)
    assert 0 <= e <= 127 and 2**52 <= m < 2**56
    return bytes([sign + e]) + m.to_bytes(7, "big")


def rec(kind, data=b""):
    assert len(data) % 2 == 0
    return struct.pack(">HH", 4 + len(data), kind) + data


def stream():
    date = struct.pack(">6h", 2000, 1, 1, 0, 0, 0)
    units = real8(1e-3) + real8(1e-9)
    assert units.hex() == "3e4189374bc6a7f03944b82fa09b5a54"
    xy = (-1, 2, 999, 2, 999, 502, -1, 502, -1, 2)
    data = b"".join([
        rec(0x0002, struct.pack(">h", 600)),
        rec(0x0102, date * 2), rec(0x0206, b"QUILL\x00"),
        rec(0x0305, units), rec(0x0502, date * 2),
        rec(0x0606, b"TEST"), rec(0x0800),
        rec(0x0D02, b"\x00\x01"), rec(0x0E02, bytes(2)),
        rec(0x1003, struct.pack(">10i", *xy)),
        rec(0x1100), rec(0x0700), rec(0x0400),
    ])
    path = HERE / "rect.gds"
    path.write_bytes(data)
    if "--gdstk" in sys.argv:
        import gdstk
        lib = gdstk.read_gds(str(path))
        assert lib.unit == 1e-6 and lib.precision == 1e-9
        cell, = lib.top_level()
        poly, = cell.polygons
        assert cell.name == "TEST"
        assert poly.layer == 1 and poly.datatype == 0
        assert np.isclose(poly.area(), 0.5)
        box = ((-0.001, 0.002), (0.999, 0.502))
        assert np.allclose(poly.bounding_box(), box)
        print("External rectangle readback passed", gdstk.__version__)
    return dict(size=len(data), sha256=hashlib.sha256(data).hexdigest())


def ratio(k):
    return ellipk(k*k) / ellipk(1 - k*k)


def cpw(w, gap, t, lk, ee=None):
    a = w / 2
    b = a + gap
    k = a / b
    if ee is None:
        x = PI / (2 * 500e-6)
        kh = math.sinh(x*a) / math.sinh(x*b)
        ee = 1 + 5.35 * ratio(kh) / ratio(k)
    c = 4 * EPS * ee * ratio(k)
    lm = MU / (4 * ratio(k))
    u = PI - k * math.log((1+k) / (1-k))
    geom = (u + math.log(4*PI*a/t) + k*(u + math.log(4*PI*b/t)))
    geom /= 4*a*ellipk(k*k)**2 * (1 - k*k)
    l = lm + lk * geom
    return dict(ee=ee, C_F_m=c, Lm_H_m=lm, g_m_inv=geom,
                L_H_m=l, Z_ohm=math.sqrt(l/c), v=1/math.sqrt(l*c))


def budget(eta, x):
    d = math.sqrt((0.5-x)**2 + 2*(1-eta)*x)
    return eta / (0.5+x+d)


def passive(line):
    z = line["Z_ohm"]
    v = line["v"]
    w = 2 * PI * 5.5e9
    cc = 26.4e-15
    lj = PHI / 2e-6
    cj = 20e-15
    lead = 100e-12
    rb = 50
    lb = 0.5e-9
    alpha = w / (2*v*1e5)

    def gam(zz):
        return (zz-z)/(zz+z)

    def zs(s):
        return rb+s*lb+1/(s*cc)

    def zl(s, rc):
        return rc+s*lead+1/(s*cj+1/(s*lj)+1/1e7)

    phase = cmath.phase(gam(zl(1j*w, 0.0002)))
    phase += cmath.phase(gam(zs(1j*w)))
    length = v * phase / (2*w)

    def error(p):
        s = w * complex(*p)
        r = gam(zl(s, 0.0002)) * gam(zs(s))
        den = 1-r*cmath.exp(-2*(s/v+alpha)*length)
        return [den.real, den.imag]

    res = root(error, [-0.001, 1], tol=1e-12)
    assert max(map(abs, error(res.x))) < 1e-11
    s = w * complex(*res.x)
    out = dict(LJ_H=lj, length_m=length, pole_rad_s=[s.real, s.imag],
               f_Hz=s.imag/(2*PI), QL=-s.imag/(2*s.real))
    for rc in (0.0002, 50):
        rad = 1j*w
        back = cmath.exp(-2*(alpha+rad/v)*length)
        q = gam(zl(rad, rc))*back
        zin = zs(rad)-rb+z*(1+q)/(1-q)
        refl = (zin-rb)/(zin+rb)
        out[f"S11_{rc}"] = [refl.real, refl.imag]
        assert abs(refl) <= 1
    return out


def results():
    line = cpw(12e-6, 6e-6, 200e-9, 0.2e-12)
    g = cpw(10e-6, 6.6e-6, 1e-7, 0, 5.05)
    f = 5.5e9

    def n(t):
        return 1 / math.expm1(H*f/(KB*t))

    chain = [n(300)]
    for t, db in [(50, 0), (4, 20), (0.1, 20), (0.015, 20)]:
        trans = 10**(-db/10)
        chain.append(trans*chain[-1] + (1-trans)*n(t))
    qs = [5849/r for r in (23.9, 22.0, 1.9)]
    l_d6 = 50 / (2*PI*4.79e9*math.tan(PI*4.79/(2*5.34)))
    assert abs(l_d6/0.274e-9 - 1) < 0.02
    assert abs(budget(0.99, 0.5) - 0.9) < 1e-14
    assert abs(g["v"]/0.02844/4.6846e9 - 1) < 0.01
    return dict(
        gds=stream(), line=line, passive=passive(line),
        goppl_5p05=g, goppl_5p22=cpw(10e-6, 6.6e-6, 1e-7, 0, 5.22),
        goppl_halfwave_Hz=g["v"]/0.02844, n15=n(0.015), chain=chain,
        zaman_D6_L_H=l_d6, zaman_sheet_pH=274*3.9/8.6,
        butseraen_QL_Qex_Qi=qs, budget_x0p4=budget(22/23.9, 0.4),
        weak_eff=22/23.9, threshold_eff=budget(22/23.9, 0.5),
        matched_reflection=abs((50-50)/(50+50)),
        rc_limit_50ohm_ohms=PI*50/(4*260000),
        tilt_6T_0p01deg_T=6*math.sin(math.radians(0.01)),
    )


if __name__ == "__main__":
    data = json.dumps(results(), indent=2, allow_nan=False)
    (HERE / "golden.json").write_text(data+"\n", encoding="ascii")
    print(data)
