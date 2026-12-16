"""Run one reviewed measurement plan for a witness and a device.

python run.py plan.json                      rehearse, no hardware
python run.py --verify plan.json --profile profile.json
python run.py --live plan.json --profile profile.json

The rehearsal uses only the standard library.  Live mode needs an
approved local profile and PyVISA.  Every exit path turns the pump
off first, then the probe, and reads both states back.
"""
import argparse
import datetime
import hashlib
import json
import math
import os
import random
import re
import signal
import sys
import time

SCHEMA = 1
VERSION = "quill-run-1"
UTC = datetime.timezone.utc

# Model pattern per adapter.  Nothing outside this table can run.
ADAPTERS = {
    "keysight-pna": r"^Keysight Technologies,N52\d\dB?,",
    "keysight-psg": r"^(Keysight|Agilent) Technologies, ?E82\d\dD",
    "keysight-11713": r"^(Keysight|Agilent) Technologies, ?11713",
}


class Fault(Exception):
    """The run must stop and the outputs must go off."""


class Refused(Exception):
    """The plan or profile is not acceptable.  Nothing was opened."""


def canonical(x):
    return json.dumps(x, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=True, allow_nan=False)


def digest(x):
    return hashlib.sha256(canonical(x).encode("ascii")).hexdigest()


def load(path):
    if os.path.getsize(path) > 4 << 20:
        raise Refused("%s is larger than 4 MiB" % path)

    def no_twice(pairs):
        d = {}
        for k, v in pairs:
            if k in d:
                raise Refused("%s repeats the key %s" % (path, k))
            d[k] = v
        return d

    def finite(x):
        """NaN passes every "greater than the limit" test."""
        if isinstance(x, float) and not math.isfinite(x):
            raise Refused("%s holds a number that is not finite"
                          % path)
        for v in (x.values() if isinstance(x, dict) else
                  x if isinstance(x, list) else ()):
            finite(v)
        return x

    with open(path, encoding="utf-8") as f:
        return finite(json.load(f, object_pairs_hook=no_twice))


def now_utc():
    return datetime.datetime.now(UTC)


def stamp(t):
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def parse_time(s):
    t = datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
    if t.tzinfo is None:
        raise ValueError("a time needs its zone")
    return t


# ---------------------------------------------------------------- plan

def number(d, key, low=-math.inf, high=math.inf):
    x = d.get(key)
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        raise Refused("%s must be a number" % key)
    if not math.isfinite(x) or x < low or x > high:
        raise Refused("%s is out of range" % key)
    return x


PLAN_KEYS = {
    "schema", "runId", "projectHash", "calibrationHash",
    "profileHash", "channels", "pump", "probeLevels_dBm",
    "repetitions", "deadlineUTC", "limitsId",
    "expectedTemperature_K", "field_T", "gate_V", "model"}
CHANNEL_KEYS = {
    "id", "route", "fStart_Hz", "fStop_Hz", "points", "ifbw_Hz",
    "power_dBm", "averages", "referencePlane"}


def check_plan(p):
    if not isinstance(p, dict) or p.get("schema") != SCHEMA:
        raise Refused("The plan schema is not supported")
    odd = set(p) ^ PLAN_KEYS
    if odd:
        raise Refused("Unexpected or missing plan fields: %s"
                      % ", ".join(sorted(odd)))
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", str(p["runId"])):
        raise Refused("runId must be a short plain name")
    if not re.fullmatch(r"[0-9a-f]{64}", str(p["projectHash"])):
        raise Refused("projectHash is not a digest")
    ids = []
    if not p["channels"]:
        raise Refused("The plan has no channels")
    for c in p["channels"]:
        odd = set(c) ^ CHANNEL_KEYS
        if odd:
            raise Refused("Unexpected or missing channel fields: %s"
                          % ", ".join(sorted(odd)))
        if c["id"] not in ("witness", "device"):
            raise Refused("A channel must be witness or device")
        ids.append(c["id"])
        a = number(c, "fStart_Hz", 1e6, 1e11)
        b = number(c, "fStop_Hz", 1e6, 1e11)
        if not a < b:
            raise Refused("A sweep must rise in frequency")
        n = number(c, "points", 2, 100001)
        k = number(c, "averages", 1, 100000)
        if n != int(n) or k != int(k):
            raise Refused("Points and averages must be whole")
        number(c, "ifbw_Hz", 0.1, 1e7)
        number(c, "power_dBm", -200, 30)
    if len(set(ids)) != len(ids):
        raise Refused("A channel is listed twice")
    u = p["pump"]
    if u.get("mode") not in ("off", "3wm", "4wm"):
        raise Refused("The pump mode is unknown")
    if u["mode"] == "off" and (u["f_Hz"] or u["level_dBm"]):
        raise Refused("A pump-off plan lists pump points")
    if u["mode"] != "off" and not (u["f_Hz"] and u["level_dBm"]):
        raise Refused("A pumped plan needs frequencies and levels")
    for f in u["f_Hz"]:
        if not 1e6 < f < 1e11:
            raise Refused("A pump frequency is out of range")
    lv = u["level_dBm"]
    if any(b <= a for a, b in zip(lv, lv[1:])):
        raise Refused("Pump levels must rise")
    ladder = p["probeLevels_dBm"]
    if any(b <= a for a, b in zip(ladder, ladder[1:])):
        raise Refused("Probe levels must rise")
    number(u, "settle_s", 0, 3600)
    r = number(p, "repetitions", 1, 10000)
    if r != int(r):
        raise Refused("Repetitions must be whole")
    if len(p["field_T"]) != 3:
        raise Refused("field_T needs three components")
    number(p, "expectedTemperature_K", 0, 400)
    return p


def steps(p):
    """Every acquisition in order.  Low power and pump-off first."""
    by = {c["id"]: c for c in p["channels"]}
    out = []

    def add(name, channel, pump=None, probe=None, kind="sweep"):
        out.append({"id": name, "channel": by[channel]["id"],
                    "pump": pump, "probe": probe, "kind": kind})

    for r in range(int(p["repetitions"])):
        for c in ("witness", "device"):
            if c in by:
                add("r%d-start-%s" % (r, c), c)
        if "device" in by:
            for i, f in enumerate(p["pump"]["f_Hz"]):
                for j, lv in enumerate(p["pump"]["level_dBm"]):
                    tag = "r%d-f%d-p%d" % (r, i, j)
                    add(tag + "-off", "device")
                    add(tag + "-on", "device", (f, lv))
                    if p["probeLevels_dBm"]:
                        add(tag + "-ladder", "device", (f, lv),
                            list(p["probeLevels_dBm"]), "ladder")
        for c in ("witness", "device"):
            if c in by:
                add("r%d-end-%s" % (r, c), c)
    return out


def forecast(p):
    """Seconds and bytes for the whole plan."""
    by = {c["id"]: c for c in p["channels"]}
    seconds = 0.0
    size = 0
    plan = steps(p)
    for s in plan:
        c = by[s["channel"]]
        n = len(s["probe"]) if s["kind"] == "ladder" else c["points"]
        seconds += 1.2 * n * c["averages"] / c["ifbw_Hz"] + 0.5
        if s["pump"]:
            seconds += p["pump"]["settle_s"]
        size += 60 * n + 600
    return {"acquisitions": len(plan), "seconds": seconds,
            "bytes": size}


# ------------------------------------------------------------- profile

def interpolate(table, f):
    """Loss at f.  Never extrapolate a calibration."""
    if len(table) < 2:
        raise Refused("A path loss table needs two points")
    for (a, x), (b, y) in zip(table, table[1:]):
        if not a < b:
            raise Refused("A path loss table must rise")
        if a <= f <= b:
            return x + (y - x) * (f - a) / (b - a)
    raise Refused("%.6g Hz is outside the calibrated band" % f)


def check_live(p, q, now, attended=False):
    """Everything that must hold before a port is opened."""
    if q.get("modelId") != "quill-lab" or \
            q.get("adapterVersion") != VERSION:
        raise Refused("The profile is for another runner version")
    if not q.get("approvalId"):
        raise Refused("The profile has no local approval")
    try:
        end = parse_time(q["validUntil"])
    except (KeyError, ValueError, AttributeError, TypeError):
        raise Refused("The approval has no valid end date")
    if now >= end:
        raise Refused("The approval expired on %s" % stamp(end))
    if p["profileHash"] != digest(q):
        raise Refused("The plan names another profile.  This one "
                      "is %s" % digest(q))
    if p["calibrationHash"] != digest(q["calibrations"]):
        raise Refused("The plan names another calibration.  This "
                      "one is %s" % digest(q["calibrations"]))
    for role in ("vna", "pump", "switch"):
        if role == "pump" and p["pump"]["mode"] == "off" and \
                role not in q["resources"]:
            raise Refused("The pump source must be listed, so it "
                          "can be proven off")
        if role not in q["resources"]:
            raise Refused("No resource for the %s" % role)
        r = q["resources"][role]
        if r["adapter"] == "manual" and role == "switch":
            continue
        if r["adapter"] not in ADAPTERS:
            raise Refused("No adapter named %s" % r["adapter"])
        if not r.get("address"):
            raise Refused("No address for the %s" % role)
        if not re.fullmatch(r"[0-9a-f]{64}",
                            str(r.get("transcriptHash"))):
            raise Refused("No saved hardware transcript for the %s"
                          % role)
    manual = q["resources"]["switch"]["adapter"] == "manual"
    if manual and (not attended or len(p["channels"]) > 1):
        raise Refused("A manual switch needs one attended run per "
                      "channel")
    if not q.get("interlockSource") and not attended:
        raise Refused("An unattended run needs an independent "
                      "interlock")
    if not q.get("telemetryFile"):
        raise Refused("No telemetry file")
    for key in ("expectedTemperature_K", "gate_V"):
        band = q["allowedConditions"].get(key, [0, 0])
        if not band[0] <= p[key] <= band[1]:
            raise Refused("%s is outside the allowed conditions"
                          % key)
    lim = q["limits"]
    for c in p["channels"]:
        if c["route"] not in q["routeMap"]:
            raise Refused("Route %s is not mapped" % c["route"])
        if not re.fullmatch(r"S\d_?\d",
                            str(q["receiverMap"].get(c["id"]))):
            raise Refused("No receiver is mapped for the %s"
                          % c["id"])
        cal = [k for k in q["calibrations"]
               if k["channel"] == c["id"]]
        if not cal:
            raise Refused("No calibration for the %s" % c["id"])
        if c["fStart_Hz"] < cal[0]["fMin_Hz"] or \
                c["fStop_Hz"] > cal[0]["fMax_Hz"]:
            raise Refused("The %s sweep leaves its calibrated band"
                          % c["id"])
        for f in (c["fStart_Hz"], c["fStop_Hz"]):
            levels = [c["power_dBm"]]
            if c["id"] == "device":
                levels += p["probeLevels_dBm"]
            for lv in levels:
                if lv > lim["maxProbe_dBm"]:
                    raise Refused("A probe level exceeds the limit")
                g = lv + interpolate(q["pathLoss"]["probe"], f)
                if g > lim["maxGenerator_dBm"]:
                    raise Refused("The analyzer cannot reach that "
                                  "probe level")
    for f in p["pump"]["f_Hz"]:
        for lv in p["pump"]["level_dBm"]:
            if lv > lim["maxPump_dBm"]:
                raise Refused("A pump level exceeds the limit")
            g = lv + interpolate(q["pathLoss"]["pump"], f)
            if g > lim["maxGenerator_dBm"]:
                raise Refused("The generator cannot reach that "
                              "pump level")
    if max(abs(x) for x in p["field_T"]) > lim["maxField_T"]:
        raise Refused("The field is outside the component limits")
    if not p["deadlineUTC"]:
        raise Refused("A live plan needs a deadline")
    t = forecast(p)
    if now + datetime.timedelta(seconds=t["seconds"]) > \
            parse_time(p["deadlineUTC"]):
        raise Refused("The plan cannot finish before its deadline")
    if t["bytes"] > lim["maxBytes"]:
        raise Refused("The plan would write too much data")


# ---------------------------------------------------------------- rigs

class Simulated:
    """A resonator with a parametric pump.  It opens nothing."""

    corrected = True
    synthetic = True

    def __init__(self, plan):
        self.plan = plan
        self.rng = random.Random(plan["runId"])
        self.pump_on = False
        self.probe_on = False
        self.channel = None
        self.pump = None
        self.level = None

    def connect(self):
        pass

    def identify(self):
        return {"rig": "rehearsal model"}

    def all_off(self):
        self.pump_on = False
        self.probe_on = False

    def pump_off(self):
        self.pump_on = False

    def probe_off(self):
        self.probe_on = False

    def outputs(self):
        return {"pump": self.pump_on, "probe": self.probe_on}

    def read_conditions(self):
        return {"T_K": self.plan["expectedTemperature_K"],
                "field_T": self.plan["field_T"],
                "gate_V": self.plan["gate_V"], "interlock": True,
                "age_s": 0.0, "source": "rehearsal"}

    def route(self, channel):
        if self.pump_on or self.probe_on:
            raise Fault("The switch moved with a source on")
        self.channel = channel

    def verify_route(self, channel):
        if self.channel is not channel:
            raise Fault("The switch did not follow")

    def configure_vna(self, channel, level):
        self.level = level

    def configure_pump(self, f, level):
        self.pump = (f, level)

    def enable_probe(self):
        self.probe_on = True

    def enable_pump(self):
        self.pump_on = True

    def verify_setpoints(self):
        pass

    def trigger_wait(self, timeout, watch):
        watch()

    def grid(self):
        c = self.channel
        n = int(c["points"])
        d = (c["fStop_Hz"] - c["fStart_Hz"]) / (n - 1)
        return [c["fStart_Hz"] + i * d for i in range(n)]

    def response(self, f):
        m = self.plan["model"][self.channel["id"]]
        if m is None:
            return 0.9 + 0.1j
        ke = m["ke"]
        k = ke + m["ki"]
        d = 2 * math.pi * (f - m["f0_Hz"])
        a = complex(k / 2, d)
        g2 = 0.0
        if self.pump_on:
            top = self.plan["pump"]["level_dBm"][-1]
            g = m["gOverKappa"] * k
            g *= 10 ** ((self.pump[1] - top) / 20)
            p1 = m["p1_dBm"]
            if p1 is not None:
                # One decibel of gain is lost near this level.
                g /= 1 + 0.02 * 10 ** ((self.level - p1) / 10)
            g2 = g * g
        return 1 - ke * a / (a * a - g2)

    def read_complex(self):
        f = self.grid()
        s = 2e-4
        z = [self.response(x) + complex(self.rng.gauss(0, s),
                                        self.rng.gauss(0, s))
             for x in f]
        return f, z

    def read_single(self, f):
        return self.response(f)

    def errors(self):
        return []

    def close(self):
        pass


class VisaBus:
    """Thin PyVISA transport.  Tests replace it with a transcript."""

    def __init__(self, backend, timeout_ms):
        import pyvisa
        self.rm = pyvisa.ResourceManager(backend)
        self.timeout = timeout_ms
        self.open = {}

    def connect(self, name, address):
        r = self.rm.open_resource(
            address, access_mode=1, open_timeout=self.timeout)
        r.timeout = self.timeout
        self.open[name] = r

    def write(self, name, text):
        self.open[name].write(text)

    def query(self, name, text):
        return self.open[name].query(text).strip()

    def close(self):
        for r in self.open.values():
            try:
                r.close()
            except Exception as e:  # the next resource still closes
                print("close: %s" % e, file=sys.stderr)
        self.open = {}


def read_telemetry(path):
    """Last line of the refrigerator's own JSON log."""
    with open(path, "rb") as f:
        f.seek(0, os.SEEK_END)
        f.seek(max(0, f.tell() - 65536))
        rows = [r for r in f.read().split(b"\n") if r.strip()]
    if not rows:
        raise Fault("The telemetry file is empty")
    d = json.loads(rows[-1])
    age = (now_utc() - parse_time(d["utc"])).total_seconds()
    return {"T_K": float(d["T_K"]), "field_T": d["field_T"],
            "gate_V": float(d.get("gate_V", 0)),
            "interlock": d.get("interlock") is True, "age_s": age,
            "source": os.path.basename(path)}


class Instruments:
    """Analyzer, pump source and switch behind one fixed dialect.

    Command strings follow the maker's programming guides.  Each
    adapter stays locked until the profile names a saved transcript
    from the actual unit.
    """

    synthetic = False

    def __init__(self, plan, profile, bus):
        self.plan = plan
        self.q = profile
        self.bus = bus
        self.corrected = bool(profile.get("correctedData"))
        self.channel = None
        self.want = {}
        self.linked = set()

    def connect(self):
        for name, r in sorted(self.q["resources"].items()):
            if r["adapter"] == "manual":
                continue
            self.bus.connect(name, r["address"])
            self.linked.add(name)

    def identify(self):
        out = {}
        for name in sorted(self.linked):
            r = self.q["resources"][name]
            s = self.bus.query(name, "*IDN?")
            local = self.q["idnPatterns"][name]
            if not re.search(ADAPTERS[r["adapter"]], s) or \
                    not re.search(local, s):
                raise Fault("The %s answered as %r" % (name, s))
            out[name] = s
        return out

    def off(self, name):
        if name not in self.linked:
            return
        self.bus.write(name, "OUTP OFF")
        if int(float(self.bus.query(name, "OUTP?"))) != 0:
            raise Fault("The %s output is still on" % name)

    def pump_off(self):
        self.off("pump")

    def probe_off(self):
        if "vna" in self.linked:
            self.bus.write("vna", "SENS1:SWE:MODE HOLD")
        self.off("vna")

    def all_off(self):
        self.pump_off()
        self.probe_off()

    def outputs(self):
        out = {"pump": None, "probe": None}
        for key, name in (("pump", "pump"), ("probe", "vna")):
            if name in self.linked:
                out[key] = int(float(
                    self.bus.query(name, "OUTP?"))) != 0
        return out

    def read_conditions(self):
        return read_telemetry(self.q["telemetryFile"])

    def route(self, channel):
        state = self.outputs()
        if state["pump"] is not False or state["probe"] is not False:
            raise Fault("The switch must not move with a source on")
        self.channel = channel
        lane = self.q["routeMap"][channel["route"]]
        if "switch" in self.linked:
            self.bus.write("switch", "ROUT:CLOS (@%d)" % int(lane))

    def verify_route(self, channel):
        lane = self.q["routeMap"][channel["route"]]
        if "switch" in self.linked:
            s = self.bus.query("switch",
                               "ROUT:CLOS? (@%d)" % int(lane))
            if int(float(s)) != 1:
                raise Fault("The switch did not follow")

    def configure_vna(self, channel, level):
        mid = 0.5 * (channel["fStart_Hz"] + channel["fStop_Hz"])
        loss = interpolate(self.q["pathLoss"]["probe"], mid)
        self.want = {
            "SENS1:FREQ:STAR": channel["fStart_Hz"],
            "SENS1:FREQ:STOP": channel["fStop_Hz"],
            "SENS1:SWE:POIN": int(channel["points"]),
            "SENS1:BAND": channel["ifbw_Hz"],
            "SENS1:AVER:COUN": int(channel["averages"]),
            "SENS1:AVER": 1,
            "SOUR1:POW1": level + loss}
        self.words = {"TRIG:SOUR": "IMM", "SENS1:AVER:MODE": "POIN"}
        self.bus.write("vna", "SENS1:SWE:MODE HOLD")
        self.bus.write("vna", "FORM:DATA ASC,0")
        for k, v in self.words.items():
            self.bus.write("vna", "%s %s" % (k, v))
        for k, v in self.want.items():
            self.bus.write("vna", "%s %.12g" % (k, v))

    def configure_pump(self, f, level):
        g = level + interpolate(self.q["pathLoss"]["pump"], f)
        self.pump_want = {"FREQ": f, "POW": g}
        for k, v in self.pump_want.items():
            self.bus.write("pump", "%s %.12g" % (k, v))
        for k, v in self.pump_want.items():
            got = float(self.bus.query("pump", k + "?"))
            if abs(got - v) > max(1e-9 * abs(v), 0.01):
                raise Fault("The pump holds %s %g, not %g"
                            % (k, got, v))

    def enable_probe(self):
        self.bus.write("vna", "OUTP ON")

    def enable_pump(self):
        self.bus.write("pump", "OUTP ON")
        if int(float(self.bus.query("pump", "OUTP?"))) != 1:
            raise Fault("The pump did not turn on")

    def verify_setpoints(self):
        for k, v in self.want.items():
            got = float(self.bus.query("vna", k + "?"))
            if abs(got - v) > max(1e-9 * abs(v), 0.01):
                raise Fault("The analyzer holds %s %g, not %g"
                            % (k, got, v))
        for k, v in self.words.items():
            got = self.bus.query("vna", k + "?")
            if not got.upper().startswith(v):
                raise Fault("The analyzer holds %s %s, not %s"
                            % (k, got, v))
        want = self.q["receiverMap"][self.channel["id"]]
        got = self.bus.query("vna", "CALC1:MEAS1:PAR?")
        if got.strip("'\" ") != want:
            raise Fault("The analyzer measures %s, not %s"
                        % (got, want))
        if self.corrected and int(float(
                self.bus.query("vna", "SENS1:CORR?"))) != 1:
            raise Fault("The analyzer correction is off")

    def trigger_wait(self, timeout, watch):
        """One sweep.  Conditions are watched until it ends."""
        self.bus.query("vna", "*ESR?")  # reading clears old events
        self.bus.write("vna", "SENS1:SWE:MODE SING")
        self.bus.write("vna", "*OPC")
        end = time.monotonic() + timeout
        while True:
            bits = int(float(self.bus.query("vna", "*ESR?")))
            if bits & 0x3c:
                raise Fault("The analyzer reports event %d" % bits)
            if bits & 1:
                return
            watch()
            if time.monotonic() > end:
                raise Fault("The sweep did not finish in %.0f s"
                            % timeout)
            time.sleep(0.2)

    @staticmethod
    def numbers(text):
        x = [float(v) for v in text.split(",") if v.strip()]
        if not all(math.isfinite(v) for v in x):
            raise Fault("The analyzer returned a bad number")
        return x

    def read_complex(self):
        f = self.numbers(self.bus.query("vna", "CALC1:MEAS1:X?"))
        x = self.numbers(
            self.bus.query("vna", "CALC1:MEAS1:DATA:SDAT?"))
        n = int(self.channel["points"])
        z = [complex(x[i], x[i + 1])
             for i in range(0, len(x) - 1, 2)]
        if len(f) != n or len(x) != 2 * n:
            e = Fault("The analyzer returned %d values for %d points"
                      % (len(x), n))
            e.partial = (f, z)
            raise e
        c = self.channel
        if abs(f[0] - c["fStart_Hz"]) > 1 or \
                abs(f[-1] - c["fStop_Hz"]) > 1:
            raise Fault("The analyzer swept another band")
        return f, z

    def read_single(self, f):
        x, z = self.read_complex()
        i = min(range(len(x)), key=lambda k: abs(x[k] - f))
        return z[i]

    def errors(self):
        out = []
        for name in sorted(self.linked):
            s = self.bus.query(name, "SYST:ERR?")
            if int(float(s.split(",")[0])) != 0:
                out.append("%s: %s" % (name, s))
        return out

    def close(self):
        self.bus.close()


# --------------------------------------------------------------- files

class Store:
    """Append-only run folder.  A finished file is never reopened."""

    def __init__(self, folder, plan, resume):
        self.folder = folder
        self.plan = plan
        self.done = []
        mark = os.path.join(folder, "checkpoint.json")
        if os.path.isdir(folder) and os.listdir(folder):
            if not resume:
                raise Refused("%s already holds a run.  Resuming "
                              "needs --resume" % folder)
            d = load(mark)
            if d["planHash"] != digest(plan):
                raise Refused("The saved run used another plan")
            for x in d["done"]:
                with open(os.path.join(folder, x["file"]), "rb") \
                        as f:
                    h = hashlib.sha256(f.read()).hexdigest()
                if h != x["sha256"]:
                    raise Refused("%s changed on disk" % x["file"])
            self.done = d["done"]
        elif resume:
            raise Refused("There is no run to resume")
        os.makedirs(folder, exist_ok=True)

    def path(self, name):
        return os.path.join(self.folder, name)

    def atomic(self, name, text):
        data = text.encode("ascii")
        part = self.path(name + ".part")
        with open(part, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(part, self.path(name))
        return hashlib.sha256(data).hexdigest()

    def event(self, kind, **more):
        d = {"utc": stamp(now_utc()), "mono_s": time.monotonic(),
             "kind": kind}
        d.update(more)
        with open(self.path("events.jsonl"), "a",
                  encoding="ascii", newline="\n") as f:
            f.write(canonical(d) + "\n")
            f.flush()
            os.fsync(f.fileno())

    def attempt(self, point):
        n = 0
        while os.path.exists(self.path("%s.a%d.csv" % (point, n))):
            n += 1
        return n

    def trace(self, point, f, z, note, ok, sweep=True):
        base = "%s.a%d" % (point, self.attempt(point))
        head = "f_Hz" if sweep else "level_dBm"
        rows = [head + ",re,im"]
        rows += ["%r,%r,%r" % (a, b.real, b.imag)
                 for a, b in zip(f, z)]
        h = self.atomic(base + ".csv", "\n".join(rows) + "\n")
        extra = None
        if ok and sweep and note["corrected"]:
            sim = " QUILLSIM=1" if note["synthetic"] else ""
            text = ["! %s CHANNEL=%s RUN=%s"
                    % (sim.strip() or "measured", note["channel"],
                       self.plan["runId"]), "# Hz S RI R 50"]
            text += ["%r %r %r" % (a, b.real, b.imag)
                     for a, b in zip(f, z)]
            extra = base + ".s1p"
            self.atomic(extra, "\n".join(text) + "\n")
        self.event("trace", point=point, file=base + ".csv",
                   s1p=extra, sha256=h, accepted=ok, **note)
        if ok:
            self.done = [d for d in self.done if d["id"] != point]
            self.done.append({"id": point, "file": base + ".csv",
                              "sha256": h})
            self.checkpoint()

    def checkpoint(self):
        self.atomic("checkpoint.json", canonical(
            {"planHash": digest(self.plan), "done": self.done})
            + "\n")


class Mirror:
    """Optional QCoDeS copy of every accepted sweep."""

    def __init__(self, plan, folder):
        from qcodes.dataset import (
            Measurement, initialise_or_create_database_at,
            load_or_create_experiment)
        initialise_or_create_database_at(
            os.path.join(folder, "qcodes.db"))
        self.exp = load_or_create_experiment(
            "quill", plan["runId"])
        self.kind = Measurement
        self.run_id = plan["runId"]

    def save(self, step, probe, f, z):
        m = self.kind(exp=self.exp, name=step["id"])
        keys = ["run", "channel", "pump_f_Hz", "pump_dBm",
                "probe_dBm", "f_Hz"]
        for k in keys:
            text = k in ("run", "channel")
            m.register_custom_parameter(
                k, paramtype="text" if text else "numeric")
        for k in ("re", "im"):
            m.register_custom_parameter(k, setpoints=keys)
        pf, pl = step["pump"] or (0.0, -999.0)
        with m.run() as d:
            for a, b in zip(f, z):
                d.add_result(
                    ("run", self.run_id),
                    ("channel", step["channel"]), ("pump_f_Hz", pf),
                    ("pump_dBm", pl), ("probe_dBm", probe),
                    ("f_Hz", a), ("re", b.real), ("im", b.imag))


# -------------------------------------------------------------- runner

class Runner:
    def __init__(self, plan, limits, rig, store, mirror=None):
        self.plan = plan
        self.lim = limits
        self.rig = rig
        self.store = store
        self.mirror = mirror
        self.stop = None
        self.by = {c["id"]: c for c in plan["channels"]}
        self.last = None

    def cancel(self, *_):
        self.stop = "cancelled by the operator"

    def guard(self):
        """Conditions that must hold before and after each step."""
        if self.stop:
            raise Fault(self.stop)
        end = self.plan["deadlineUTC"]
        if end and now_utc() >= parse_time(end):
            raise Fault("The deadline passed")
        c = self.rig.read_conditions()
        if c["age_s"] > self.lim["telemetryMaxAge_s"] or \
                c["age_s"] < -5:
            raise Fault("The telemetry is %.0f s old" % c["age_s"])
        if not c["interlock"]:
            raise Fault("The interlock is open")
        if c["T_K"] > self.lim["maxTemperature_K"]:
            raise Fault("The sample is at %g K" % c["T_K"])
        if abs(c["gate_V"] - self.plan["gate_V"]) > 1e-3:
            raise Fault("The gate is not at the planned voltage")
        for a, b in zip(c["field_T"], self.plan["field_T"]):
            if abs(a - b) > self.lim["fieldTolerance_T"]:
                raise Fault("The field is not the planned one")
        e = self.rig.errors()
        if e:
            raise Fault("Instrument error: " + "; ".join(e))
        return c

    def shutdown(self):
        """Pump first, then probe.  Each is tried on its own."""
        bad = []
        for name, off in (("pump", self.rig.pump_off),
                          ("probe", self.rig.probe_off)):
            try:
                off()
            except Exception as e:  # the other source still goes off
                bad.append("%s: %s" % (name, e))
        try:
            state = self.rig.outputs()
            for k, v in state.items():
                if v is not False:
                    bad.append("%s reads back %s" % (k, v))
        except Exception as e:  # no readback is itself a failure
            bad.append("readback: %s" % e)
        return bad

    def settle(self, seconds):
        end = time.monotonic() + seconds
        while True:
            self.guard()
            left = end - time.monotonic()
            if left <= 0:
                return
            time.sleep(min(left, 1.0))

    def overload(self, z, level):
        top = max(abs(v) for v in z)
        out = level + 20 * math.log10(max(top, 1e-12))
        if out > self.lim["maxOutput_dBm"]:
            raise Fault("The output reaches %.1f dBm" % out)

    def sweep(self, s):
        """One acquisition from sources off to sources off."""
        c = self.by[s["channel"]]
        rig = self.rig
        before = self.guard()
        rig.all_off()
        rig.route(c)
        rig.verify_route(c)
        levels = s["probe"] or [c["power_dBm"]]
        note = {"channel": c["id"], "pump": s["pump"],
                "probe_dBm": levels, "synthetic": rig.synthetic,
                "corrected": rig.corrected,
                "referencePlane": c["referencePlane"],
                "before": before}
        f, z = [], []
        ladder = s["kind"] == "ladder"
        try:
            rig.configure_vna(c, levels[0])
            rig.verify_setpoints()
            if s["pump"]:
                rig.configure_pump(*s["pump"])
                rig.enable_pump()
                if not rig.synthetic:
                    self.settle(self.plan["pump"]["settle_s"])
            rig.enable_probe()
            budget = 60 + 5 * c["points"] * c["averages"] / \
                c["ifbw_Hz"]
            if not ladder:
                rig.trigger_wait(budget, self.guard)
                f, z = rig.read_complex()
                self.overload(z, levels[0])
            else:
                mid = 0.5 * (c["fStart_Hz"] + c["fStop_Hz"])
                for lv in levels:
                    self.guard()
                    rig.configure_vna(c, lv)
                    rig.verify_setpoints()
                    rig.trigger_wait(budget, self.guard)
                    v = rig.read_single(mid)
                    f.append(lv)
                    z.append(v)
                    self.overload([v], lv)
            note["after"] = self.guard()
        except BaseException as e:
            part = getattr(e, "partial", None)
            if part:
                f, z = part
            if f and z:
                note["reason"] = str(e) or type(e).__name__
                self.store.trace(s["id"], f, z, note, False,
                                 not ladder)
            raise
        finally:
            bad = self.shutdown()
            if bad:
                self.store.event("rf-off-unverified", detail=bad)
        if bad:
            raise Fault("RF off was not verified")
        self.store.trace(s["id"], f, z, note, True, not ladder)
        if self.mirror and not ladder:
            self.mirror.save(s, levels[0], f, z)
        self.last = s["id"]
        return f, z

    def run(self):
        """Returns the exit code.  0 done, 2 stopped, 3 check RF."""
        done = {d["id"] for d in self.store.done}
        # A pump-off trace only pairs with the pump-on trace that
        # follows it.  Measure it again if the pair was cut.
        done -= {x for x in done if x.endswith("-off") and
                 x[:-3] + "on" not in done}
        code = 0
        pairs = {}
        try:
            self.rig.connect()
            who = self.rig.identify()
            self.rig.all_off()
            self.store.event("start", rig=who, version=VERSION,
                             plan=digest(self.plan),
                             resumed=sorted(done),
                             forecast=forecast(self.plan))
            for s in steps(self.plan):
                if s["id"] in done:
                    continue
                f, z = self.sweep(s)
                if s["kind"] == "sweep":
                    pairs[s["id"]] = (f, z)
                    if s["id"].endswith("-on"):
                        self.gain(s["id"], pairs)
            self.store.event("complete", last=self.last)
        except BaseException as e:
            code = 2
            why = str(e) or type(e).__name__
            self.store.event("stopped", reason=why, last=self.last)
            print("Stopped: " + why, file=sys.stderr)
        finally:
            bad = self.shutdown()
            if bad:
                code = 3
                self.store.event("rf-off-unverified", detail=bad)
                print("URGENT: RF OFF IS NOT VERIFIED.  Turn the "
                      "sources off by hand.  " + "; ".join(bad),
                      file=sys.stderr)
            else:
                self.store.event("rf-off-verified")
            self.rig.close()
        return code

    def gain(self, name, pairs):
        """Two different observables, stored apart."""
        ref = pairs.get(name[:-3] + "-off")
        if not ref:
            return
        f, on = pairs[name]
        rows = ["f_Hz,power_gain,on_off_ratio"]
        for x, a, b in zip(f, on, ref[1]):
            g = repr(abs(a) ** 2) if self.rig.corrected else ""
            r = repr(abs(a / b) ** 2) if abs(b) > 1e-3 else ""
            rows.append("%r,%s,%s" % (x, g, r))
        h = self.store.atomic(name + ".gain.csv",
                              "\n".join(rows) + "\n")
        self.store.event("gain", point=name, sha256=h)


DRY_LIMITS = {
    "telemetryMaxAge_s": 60, "maxTemperature_K": 400,
    "fieldTolerance_T": 1e-9, "maxOutput_dBm": 0}


def main(argv=None, bus=None):
    a = argparse.ArgumentParser(
        description="Run a reviewed QuILL measurement plan.")
    a.add_argument("plan")
    m = a.add_mutually_exclusive_group()
    m.add_argument("--dry-run", action="store_true",
                   help="rehearse without hardware (default)")
    m.add_argument("--verify", action="store_true",
                   help="check the plan and profile, then stop")
    m.add_argument("--live", action="store_true",
                   help="use the instruments in the profile")
    a.add_argument("--profile")
    a.add_argument("--out", default="results")
    a.add_argument("--resume", action="store_true")
    a.add_argument("--attended", action="store_true")
    a.add_argument("--qcodes", action="store_true")
    o = a.parse_args(argv)
    try:
        plan = check_plan(load(o.plan))
        t = forecast(plan)
        print("%d acquisitions, %.0f s, %d bytes"
              % (t["acquisitions"], t["seconds"], t["bytes"]))
        if o.live or o.verify:
            if not o.profile:
                raise Refused("This mode needs --profile")
            profile = load(o.profile)
            check_live(plan, profile, now_utc(), o.attended)
            if o.verify:
                print("The plan and profile agree")
                return 0
            if bus is None:
                bus = VisaBus(profile["visaBackend"],
                              int(profile["timeouts"]["io_ms"]))
            rig = Instruments(plan, profile, bus)
            limits = profile["limits"]
        else:
            rig = Simulated(plan)
            limits = DRY_LIMITS
        folder = os.path.join(o.out, plan["runId"])
        store = Store(folder, plan, o.resume)
        mirror = Mirror(plan, folder) if o.qcodes else None
    except (Refused, KeyError, TypeError, ValueError, OSError,
            ImportError) as e:
        print("Refused: %s" % (e or type(e).__name__),
              file=sys.stderr)
        return 1
    r = Runner(plan, limits, rig, store, mirror)
    old = None
    try:
        old = signal.signal(signal.SIGINT, r.cancel)
    except ValueError:
        pass  # not on the main thread
    try:
        return r.run()
    finally:
        if old is not None:
            signal.signal(signal.SIGINT, old)


if __name__ == "__main__":
    sys.exit(main())
