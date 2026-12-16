"""Tests for run.py against a fake instrument bus.

python -B runner_test.py            tests src/assets/run.py
python -B runner_test.py FOLDER     tests the exported package there

No instrument, network or extra package is used.
"""
import contextlib
import copy
import csv
import datetime
import hashlib
import importlib.util
import io
import json
import math
import os
import signal
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "src", "assets")
FOLDER = None
if len(sys.argv) > 1 and os.path.isdir(sys.argv[1]):
    FOLDER = os.path.abspath(sys.argv.pop(1))
RUN = os.path.join(FOLDER or ASSETS, "run.py")


def module():
    spec = importlib.util.spec_from_file_location("quill_run", RUN)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def audited(args):
    """One run in its own process that lists what it touches."""
    seen = []

    def hook(name, a):
        if name.startswith(("socket.", "ctypes.", "subprocess.",
                            "os.system", "winreg.", "urllib.",
                            "http.")):
            seen.append([name, repr(a)[:80]])
        if name == "open" and isinstance(a[0], str) and \
                isinstance(a[1], str) and set(a[1]) & set("wa+x"):
            seen.append(["write", os.path.abspath(a[0])])
        if name == "import" and a[0].split(".")[0] in (
                "pyvisa", "qcodes", "socket", "numpy", "serial"):
            seen.append(["import", a[0]])

    target = module()
    sys.addaudithook(hook)
    with contextlib.redirect_stdout(io.StringIO()):
        code = target.main(args)
    print(json.dumps({"code": code, "seen": seen}))


if len(sys.argv) > 1 and sys.argv[1] == "--audit":
    audited(sys.argv[2:])
    sys.exit(0)

run = module()


class Clock:
    """Stands in for the time module, so no test really waits."""

    def __init__(self):
        self.t = 0.0

    def monotonic(self):
        return self.t

    def sleep(self, s):
        self.t += s


def soon(seconds):
    t = run.now_utc() + datetime.timedelta(seconds=seconds)
    return run.stamp(t)


def make_plan():
    def channel(name, lo, hi, dbm):
        return {"id": name, "route": name, "fStart_Hz": lo,
                "fStop_Hz": hi, "points": 21, "ifbw_Hz": 100,
                "power_dBm": dbm, "averages": 2,
                "referencePlane": "chip launch"}
    return {
        "schema": 1, "runId": "bench-1", "projectHash": "0" * 64,
        "calibrationHash": None, "profileHash": None,
        "channels": [channel("witness", 6.38e9, 6.39e9, -120),
                     channel("device", 5.4e9, 5.6e9, -137)],
        "pump": {"mode": "4wm", "f_Hz": [5.49e9, 5.5e9],
                 "level_dBm": [-102, -99], "settle_s": 2},
        "probeLevels_dBm": [-142, -132, -122], "repetitions": 1,
        "deadlineUTC": soon(86400), "limitsId": None,
        "expectedTemperature_K": 0.015, "field_T": [0, 0, 0],
        "gate_V": 0,
        "model": {"witness": None, "device": None}}


def make_profile(telemetry):
    def unit(adapter, n):
        return {"adapter": adapter, "address": "FAKE::%d" % n,
                "transcriptHash": ("%d" % n) * 64}
    return {
        "modelId": "quill-lab", "adapterVersion": "quill-run-1",
        "approvalId": "bench", "validUntil": soon(7 * 86400),
        "visaBackend": "@none",
        "resources": {"vna": unit("keysight-pna", 1),
                      "pump": unit("keysight-psg", 2),
                      "switch": unit("keysight-11713", 3)},
        "idnPatterns": {"vna": "MY1$", "pump": "MY2$",
                        "switch": "MY3$"},
        "receiverKind": "reflection", "correctedData": True,
        "routeMap": {"witness": 101, "device": 102},
        "receiverMap": {"witness": "S21", "device": "S21"},
        "calibrations": [
            {"channel": "witness", "fMin_Hz": 6e9, "fMax_Hz": 7e9},
            {"channel": "device", "fMin_Hz": 5e9,
             "fMax_Hz": 6e9}],
        "pathLoss": {"probe": [[4e9, 70], [8e9, 78]],
                     "pump": [[4e9, 50], [8e9, 54]]},
        "allowedConditions": {
            "expectedTemperature_K": [0, 0.05], "gate_V": [0, 0]},
        "limits": {
            "maxProbe_dBm": -110, "maxPump_dBm": -90,
            "maxGenerator_dBm": 0, "maxOutput_dBm": -60,
            "maxTemperature_K": 0.05, "telemetryMaxAge_s": 30,
            "maxField_T": 0, "fieldTolerance_T": 0.001,
            "maxBytes": 1 << 30},
        "timeouts": {"io_ms": 10000}, "telemetryFile": telemetry,
        "interlockSource": "bench relay"}


class Bus:
    """Answers like the three instruments and logs every word."""

    IDN = {"vna": "Keysight Technologies,N5222B,MY1",
           "pump": "Agilent Technologies, E8257D,MY2",
           "switch": "Agilent Technologies, 11713C,MY3"}

    def __init__(self):
        self.log = []
        self.linked = []
        self.on = {"vna": False, "pump": False}
        self.set = {"vna": {}, "pump": {}}
        self.lane = None
        self.waits = 0
        self.count = {}
        self.trap = None    # (who, text, nth, action)
        self.closed = False
        self.moved_hot = False
        self.gain = 3.0

    def act(self, who, text):
        self.log.append((who, text))
        if not self.trap or self.trap[0] != who or \
                not text.startswith(self.trap[1]):
            return None
        self.count[text] = self.count.get(text, 0) + 1
        if sum(self.count.values()) < self.trap[2]:
            return None
        return self.trap[3](self, who, text)

    def connect(self, name, address):
        self.linked.append(name)
        self.act(name, "connect " + address)

    def write(self, who, text):
        if self.act(who, text) == "ignore":
            return
        head, _, tail = text.partition(" ")
        if head == "OUTP":
            self.on[who] = tail == "ON"
        elif head == "ROUT:CLOS":
            self.moved_hot |= any(self.on.values())
            self.lane = tail
        elif text == "*OPC":
            self.waits = 3
        elif who != "switch":
            self.set[who][head] = tail

    def data(self):
        v = self.set["vna"]
        a = float(v["SENS1:FREQ:STAR"])
        b = float(v["SENS1:FREQ:STOP"])
        n = int(v["SENS1:SWE:POIN"])
        f = [a + (b - a) * i / (n - 1) for i in range(n)]
        k = self.gain if self.on["pump"] else 1.0
        z = []
        for i in range(n):
            t = 6 * i / (n - 1)
            z += [k * math.cos(t), k * math.sin(t)]
        return f, z

    def query(self, who, text):
        r = self.act(who, text)
        if r is not None:
            return r
        if text == "*IDN?":
            return self.IDN[who]
        if text == "OUTP?":
            return "1" if self.on[who] else "0"
        if text == "SYST:ERR?":
            return '+0,"No error"'
        if text == "*ESR?":
            if self.waits:
                self.waits -= 1
                return "+0" if self.waits else "+1"
            return "+0"
        if text.startswith("ROUT:CLOS?"):
            return "1" if text.endswith(self.lane) else "0"
        if text == "SENS1:CORR?":
            return "1"
        if text == "CALC1:MEAS1:PAR?":
            return '"S21"'
        if text == "CALC1:MEAS1:X?":
            return ",".join("%.15g" % x for x in self.data()[0])
        if text == "CALC1:MEAS1:DATA:SDAT?":
            return ",".join("%.15g" % x for x in self.data()[1])
        return self.set[who][text[:-1]]

    def close(self):
        self.closed = True


class Bench(unittest.TestCase):
    def setUp(self):
        box = tempfile.TemporaryDirectory(prefix="quill runner ")
        self.addCleanup(box.cleanup)
        self.dir = box.name
        self.bus = Bus()
        self.tele = os.path.join(self.dir, "fridge.jsonl")
        self.telemetry()
        self.plan = make_plan()
        self.profile = make_profile(self.tele)
        self.flags = []
        run.time = Clock()

    def telemetry(self, **change):
        d = {"utc": soon(0), "T_K": 0.012, "field_T": [0, 0, 0],
             "gate_V": 0, "interlock": True}
        d.update(change)
        with open(self.tele, "a", encoding="ascii") as f:
            f.write(json.dumps(d) + "\n")

    def save(self, name, x):
        path = os.path.join(self.dir, name)
        with open(path, "w", encoding="ascii") as f:
            json.dump(x, f)
        return path

    def seal(self):
        self.plan["profileHash"] = run.digest(self.profile)
        self.plan["calibrationHash"] = run.digest(
            self.profile["calibrations"])

    def go(self, mode="--live", seal=True):
        if seal:
            self.seal()
        return self.main([
            mode, self.save("plan.json", self.plan), "--profile",
            self.save("profile.json", self.profile), "--out",
            os.path.join(self.dir, "out")] + self.flags)

    def main(self, args):
        self.out = io.StringIO()
        self.err = io.StringIO()
        with contextlib.redirect_stdout(self.out), \
                contextlib.redirect_stderr(self.err):
            return run.main(args, self.bus)

    def path(self, *more):
        return os.path.join(self.dir, "out", "bench-1", *more)

    def events(self, kind=None):
        with open(self.path("events.jsonl"), "rb") as f:
            rows = [json.loads(x) for x in f]
        return [r for r in rows if kind in (None, r["kind"])]

    def rows(self, name):
        with open(self.path(name), newline="") as f:
            return list(csv.reader(f))

    def kept(self):
        """Every accepted trace is whole and matches its digest."""
        path = self.path("checkpoint.json")
        done = []
        if os.path.exists(path):
            with open(path, "rb") as f:
                done = json.load(f)["done"]
        for d in done:
            with open(self.path(d["file"]), "rb") as f:
                h = hashlib.sha256(f.read()).hexdigest()
            self.assertEqual(h, d["sha256"])
            self.assertEqual(len(self.rows(d["file"])),
                             4 if "ladder" in d["id"] else 22)
        self.assertFalse([x for x in os.listdir(self.path())
                          if x.endswith(".part")])
        return [d["id"] for d in done]

    def dark(self):
        """Pump off, then probe, both read back, then closed."""
        self.assertEqual(self.bus.on, {"vna": False, "pump": False})
        log = [x for x in self.bus.log if x[1].startswith("OUTP")]
        self.assertEqual(log[-6:], [
            ("pump", "OUTP OFF"), ("pump", "OUTP?"),
            ("vna", "OUTP OFF"), ("vna", "OUTP?"),
            ("pump", "OUTP?"), ("vna", "OUTP?")])
        self.assertTrue(self.bus.closed)
        self.assertTrue(self.events("rf-off-verified"))
        self.assertFalse(self.bus.moved_hot)


class Rehearsal(Bench):
    def test_opens_nothing(self):
        if FOLDER:
            path = os.path.join(FOLDER, "plan.json")
        else:
            path = self.save("plan.json", self.plan)
        out = os.path.join(self.dir, "out")
        r = subprocess.run(
            [sys.executable, "-B", os.path.abspath(__file__)] +
            ([FOLDER] if FOLDER else []) +
            ["--audit", path, "--out", out],
            capture_output=True, text=True, timeout=300)
        self.assertEqual(r.stderr, "")
        d = json.loads(r.stdout)
        self.assertEqual(d["code"], 0)
        bad = [x for x in d["seen"] if x[0] != "write" or
               not x[1].startswith(os.path.abspath(out))]
        self.assertEqual(bad, [])
        self.assertGreater(len(d["seen"]), 10)

    def test_repeats_exactly_and_is_labeled(self):
        got = []
        for k in range(2):
            out = os.path.join(self.dir, "o%d" % k)
            path = self.save("plan.json", self.plan)
            self.assertEqual(self.main([path, "--out", out]), 0)
            files = {}
            for name in os.listdir(os.path.join(out, "bench-1")):
                if name.endswith((".csv", ".s1p")):
                    with open(os.path.join(out, "bench-1", name),
                              "rb") as f:
                        files[name] = f.read()
            got.append(files)
        self.assertEqual(got[0], got[1])
        marks = [v for k, v in got[0].items()
                 if k.endswith(".s1p")]
        self.assertTrue(marks)
        for v in marks:
            self.assertIn(b"QUILLSIM=1", v)
        self.assertEqual(self.bus.log, [])


class Refusal(Bench):
    """Everything here must fail before a port is opened."""

    def refused(self, word, seal=True):
        code = self.go(seal=seal)
        self.assertEqual(code, 1, self.err.getvalue())
        self.assertIn(word, self.err.getvalue())
        self.assertEqual(self.bus.log, [])
        self.assertFalse(os.path.exists(
            os.path.join(self.dir, "out")))

    def test_template(self):
        self.profile = run.load(
            os.path.join(FOLDER or ASSETS, "profile.json"))
        self.refused("no local approval")

    def test_profile(self):
        cal = make_profile("")["calibrations"]
        cases = [
            ("expired", ["validUntil"], soon(-1)),
            ("no valid end", ["validUntil"], "2030-01-01"),
            ("no valid end", ["validUntil"], "soon"),
            ("no local approval", ["approvalId"], ""),
            ("another runner", ["adapterVersion"], "x"),
            ("No adapter", ["resources", "vna", "adapter"], "eval"),
            ("No adapter", ["resources", "pump", "adapter"],
             "manual"),
            ("No address", ["resources", "pump", "address"], None),
            ("transcript", ["resources", "vna", "transcriptHash"],
             None),
            ("manual switch", ["resources", "switch", "adapter"],
             "manual"),
            ("interlock", ["interlockSource"], None),
            ("telemetry", ["telemetryFile"], None),
            ("not mapped", ["routeMap"], {"device": 1}),
            ("No receiver", ["receiverMap"], {}),
            ("No calibration", ["calibrations"], cal[:1]),
            ("calibrated band", ["calibrations", 1, "fMax_Hz"],
             5.55e9),
            ("calibrated band", ["pathLoss", "probe"],
             [[4e9, 70], [6e9, 72]]),
            ("calibrated band", ["pathLoss", "pump"],
             [[5.495e9, 50], [8e9, 54]]),
            ("two points", ["pathLoss", "pump"], [[5e9, 1]]),
            ("must rise", ["pathLoss", "pump"],
             [[5e9, 1], [5e9, 2], [6e9, 3]]),
            ("probe level", ["limits", "maxProbe_dBm"], -123),
            ("pump level", ["limits", "maxPump_dBm"], -100),
            ("cannot reach", ["limits", "maxGenerator_dBm"], -48),
            ("too much data", ["limits", "maxBytes"], 5000),
            ("not finite", ["limits", "maxPump_dBm"], math.nan),
            ("allowed conditions", ["allowedConditions"], {})]
        for word, where, value in cases:
            with self.subTest(word=word, where=where):
                self.profile = make_profile(self.tele)
                d = self.profile
                for k in where[:-1]:
                    d = d[k]
                d[where[-1]] = value
                if isinstance(value, float) and value != value:
                    self.refused(word, seal=False)
                else:
                    self.refused(word)

    def test_digests(self):
        self.seal()
        self.profile["limits"]["maxPump_dBm"] = -80
        self.refused("another profile", seal=False)
        self.plan["profileHash"] = run.digest(self.profile)
        self.plan["calibrationHash"] = "0" * 64
        self.refused("another calibration", seal=False)

    def test_plan(self):
        base = copy.deepcopy(self.plan)
        pump = base["pump"]
        ch = base["channels"]
        cases = [
            ("deadline", {"deadlineUTC": None}),
            ("deadline", {"deadlineUTC": soon(5)}),
            ("schema", {"schema": 2}),
            ("fields", {"shell": "rm"}),
            ("runId", {"runId": "../../x"}),
            ("no channels", {"channels": []}),
            ("twice", {"channels": [ch[0], ch[0]]}),
            ("rise", {"channels": [dict(ch[1], fStop_Hz=5e9)]}),
            ("whole", {"channels": [dict(ch[1], points=20.5)]}),
            ("levels must rise",
             {"pump": dict(pump, level_dBm=[-99, -102])}),
            ("not finite",
             {"pump": dict(pump, level_dBm=[math.nan])}),
            ("not finite", {"probeLevels_dBm": [-math.inf]}),
            ("pump-off", {"pump": dict(pump, mode="off")}),
            ("pump level",
             {"pump": dict(pump, level_dBm=[-89.9])}),
            ("probe level", {"probeLevels_dBm": [-109.9]}),
            ("field", {"field_T": [0, 0, 0.1]}),
            ("gate_V", {"gate_V": 1}),
            ("expectedTemperature_K",
             {"expectedTemperature_K": 4.2})]
        for word, change in cases:
            with self.subTest(word=word, change=change):
                self.plan = copy.deepcopy(base)
                self.plan.update(change)
                self.refused(word)

    def test_files(self):
        path = os.path.join(self.dir, "twice.json")
        with open(path, "w", encoding="ascii") as f:
            f.write('{"schema": 1, "schema": 1}')
        self.assertEqual(self.main([path]), 1)
        self.assertIn("repeats", self.err.getvalue())
        with open(path, "w", encoding="ascii") as f:
            f.write('{"schema"')
        self.assertEqual(self.main([path]), 1)
        self.assertEqual(self.main(["--live", path]), 1)
        self.assertEqual(self.bus.log, [])

    def test_a_level_at_its_limit_is_allowed(self):
        # The witness top edge needs the most from the analyzer.
        top = -120 + 70 + 8 * (6.39e9 - 4e9) / 4e9
        self.profile["limits"].update(
            maxProbe_dBm=-120, maxPump_dBm=-99,
            maxGenerator_dBm=top)
        self.assertEqual(self.go("--verify"), 0,
                         self.err.getvalue())
        self.profile["limits"]["maxGenerator_dBm"] = top - 1e-9
        self.refused("cannot reach")


class Live(Bench):
    def test_whole_run(self):
        self.assertEqual(self.go(), 0, self.err.getvalue())
        names = ["r0-start-witness", "r0-start-device"]
        for f in range(2):
            for p in range(2):
                for kind in ("off", "on", "ladder"):
                    names.append("r0-f%d-p%d-%s" % (f, p, kind))
        names += ["r0-end-witness", "r0-end-device"]
        self.assertEqual(self.kept(), names)
        self.assertEqual(
            [e["point"] for e in self.events("trace")], names)
        self.dark()
        for e in self.events("trace"):
            self.assertTrue(e["accepted"])
            self.assertFalse(e["synthetic"])
            for k in ("before", "after"):
                self.assertEqual(e[k]["T_K"], 0.012)
            self.assertIn("mono_s", e)
            self.assertTrue(e["utc"].endswith("Z"))

        # Levels reach the sources with their path loss added.
        pump = [float(t.split()[1]) for w, t in self.bus.log
                if w == "pump" and t.startswith("POW ")]
        want = []
        for f in (5.49e9, 5.5e9):
            loss = 50 + (f - 4e9) / 1e9
            want += [-102 + loss] * 2 + [-99 + loss] * 2
        self.assertEqual(len(pump), len(want))
        for a, b in zip(pump, want):
            self.assertAlmostEqual(a, b, places=9)
        probe = [float(t.split()[1]) for w, t in self.bus.log
                 if w == "vna" and t.startswith("SOUR1:POW1 ")]
        self.assertAlmostEqual(
            probe[0], -120 + 70 + 2 * 2.385, places=9)

        # The route and the pump never change while the pump is on.
        on = False
        for who, text in self.bus.log:
            if who == "pump" and text in ("OUTP ON", "OUTP OFF"):
                on = text == "OUTP ON"
            elif on:
                self.assertFalse(text.startswith(
                    ("ROUT:CLOS ", "FREQ ", "POW ")), text)

        # Stored pairs are the instrument's own numbers.
        off = self.rows("r0-f1-p1-off.a0.csv")
        hot = self.rows("r0-f1-p1-on.a0.csv")
        self.assertEqual(off[0], ["f_Hz", "re", "im"])
        self.assertEqual([r[0] for r in off], [r[0] for r in hot])
        for i, (a, b) in enumerate(zip(off[1:], hot[1:])):
            t = 6 * i / 20
            self.assertAlmostEqual(float(a[1]), math.cos(t), 13)
            self.assertAlmostEqual(float(a[2]), math.sin(t), 13)
            self.assertAlmostEqual(float(b[1]), 3 * math.cos(t), 13)
        for r in self.rows("r0-f1-p1-on.gain.csv")[1:]:
            self.assertAlmostEqual(float(r[1]), 9, 9)
            self.assertAlmostEqual(float(r[2]), 9, 9)
        with open(self.path("r0-f1-p1-on.a0.s1p")) as f:
            text = f.read()
        self.assertNotIn("QUILLSIM", text)
        self.assertIn("# Hz S RI R 50", text)

    def test_raw_receivers_are_not_called_s11(self):
        self.profile["correctedData"] = False
        self.assertEqual(self.go(), 0)
        self.assertFalse([x for x in os.listdir(self.path())
                          if x.endswith(".s1p")])
        for r in self.rows("r0-f1-p1-on.gain.csv")[1:]:
            self.assertEqual(r[1], "")
            self.assertAlmostEqual(float(r[2]), 9, 9)

    def test_manual_switch_one_attended_channel(self):
        self.plan["channels"] = self.plan["channels"][1:]
        self.profile["resources"]["switch"] = {
            "adapter": "manual", "address": None,
            "transcriptHash": None}
        self.assertEqual(self.go(), 1)
        self.assertEqual(self.bus.log, [])
        self.flags = ["--attended"]
        self.assertEqual(self.go(), 0, self.err.getvalue())
        self.assertEqual(self.bus.linked, ["pump", "vna"])
        self.assertEqual(len(self.kept()), 14)
        self.dark()


def say(s):
    return lambda *_: s


def late(*_):
    raise TimeoutError("VI_ERROR_TMO")


class Faults(Bench):
    """Each fault hits a running measurement."""

    def struck(self, word, trap, at_least=0, code=2):
        self.bus.trap = trap
        self.assertEqual(self.go(), code, self.err.getvalue())
        self.assertIn(word, self.err.getvalue())
        kept = self.kept()
        self.assertGreaterEqual(len(kept), at_least)
        self.assertLess(len(kept), 16)
        if code == 2:
            self.dark()
            e = self.events("stopped")
            self.assertEqual(len(e), 1)
            self.assertEqual(e[0]["last"],
                             kept[-1] if kept else None)
        self.assertFalse(self.events("complete"))
        return kept

    def test_wrong_identity(self):
        for who in ("vna", "pump", "switch"):
            for s in ("Acme,1,MY9", Bus.IDN[who][:-1] + "9"):
                with self.subTest(who=who, s=s):
                    self.setUp()
                    self.struck("answered as",
                                (who, "*IDN?", 1, say(s)))
                    self.assertFalse([x for x in self.bus.log
                                      if x[1] == "OUTP ON"])

    def test_answers(self):
        cases = [
            ("did not follow", "switch", "ROUT:CLOS?", 4, "0"),
            ("Instrument error", "vna", "SYST:ERR?", 30,
             '-222,"Data out of range"'),
            ("Instrument error", "pump", "SYST:ERR?", 30,
             '508,"Reference unlocked"'),
            ("event 16", "vna", "*ESR?", 12, "16"),
            ("bad number", "vna", "CALC1:MEAS1:DATA:SDAT?", 4,
             ",".join(["nan"] * 42)),
            ("another band", "vna", "CALC1:MEAS1:X?", 4,
             ",".join("%d" % (4e9 + i) for i in range(21))),
            ("measures", "vna", "CALC1:MEAS1:PAR?", 4, '"S11"'),
            ("correction is off", "vna", "SENS1:CORR?", 4, "0"),
            ("not -", "vna", "SOUR1:POW1?", 4, "-10"),
            ("not IMM", "vna", "TRIG:SOUR?", 4, "EXT"),
            ("The pump holds", "pump", "POW?", 2, "10")]
        for word, who, text, n, s in cases:
            with self.subTest(word=word, text=text):
                self.setUp()
                self.struck(word, (who, text, n, say(s)), 1)
        with self.subTest("the pump stays off"):
            self.setUp()
            self.struck("did not turn on", (
                "pump", "OUTP ON", 1, say("ignore")), 3)

    def test_telemetry(self):
        for word, change in (
                ("telemetry is", {"utc": soon(-31)}),
                ("telemetry is", {"utc": soon(60)}),
                ("0.051 K", {"T_K": 0.051}),
                ("interlock", {"interlock": False}),
                ("interlock", {"interlock": "true"}),
                ("field", {"field_T": [0, 0.002, 0]}),
                ("gate", {"gate_V": 0.5})):
            with self.subTest(word=word, change=change):
                self.setUp()
                # It changes while the third sweep is under way.
                self.struck(word, (
                    "vna", "*OPC", 3,
                    lambda *_: self.telemetry(**change)), 2)

    def test_telemetry_file_is_lost(self):
        self.struck("No such file", (
            "vna", "*OPC", 3,
            lambda *_: os.path.exists(self.tele) and
            os.remove(self.tele)), 2)

    def test_deadline_passes(self):
        real = run.now_utc
        self.addCleanup(setattr, run, "now_utc", real)

        def jump(*_):
            run.now_utc = lambda: real() + datetime.timedelta(2)
        self.struck("deadline", ("vna", "*OPC", 3, jump), 2)

    def test_overload(self):
        self.bus.gain = 1e4
        kept = self.struck("output reaches -57.0 dBm", None, 3)
        self.assertEqual(kept[-1], "r0-f0-p0-off")
        # The saturated sweep is kept, but never as accepted.
        e = self.events("trace")[-1]
        self.assertEqual(e["point"], "r0-f0-p0-on")
        self.assertFalse(e["accepted"])
        self.assertEqual(len(self.rows(e["file"])), 22)
        self.assertIsNone(e["s1p"])

    def test_partial_pairs(self):
        half = ",".join("%d" % i for i in range(25))
        self.struck("25 values for 21 points", (
            "vna", "CALC1:MEAS1:DATA:SDAT?", 3, say(half)), 2)
        e = self.events("trace")[-1]
        self.assertFalse(e["accepted"])
        self.assertEqual(len(self.rows(e["file"])), 13)

    def test_timeouts(self):
        for who, text, n in (
                ("vna", "*IDN?", 1), ("vna", "*ESR?", 9),
                ("vna", "CALC1:MEAS1:X?", 3),
                ("vna", "CALC1:MEAS1:DATA:SDAT?", 3),
                ("pump", "FREQ?", 1), ("switch", "ROUT:CLOS?", 2),
                ("vna", "connect", 1)):
            with self.subTest(text=text):
                self.setUp()
                # A link that never opened cannot prove RF off.
                self.struck("VI_ERROR_TMO", (who, text, n, late),
                            code=3 if text == "connect" else 2)

    def test_sweep_never_ends(self):
        self.struck("did not finish", (
            "vna", "*ESR?", 10, say("+0")), 2)
        # The limit is 60 s plus five nominal sweeps of 0.42 s.
        self.assertGreater(run.time.t, 62)
        self.assertLess(run.time.t, 80)

    def test_cancel(self):
        def ctrl_c(*_):
            signal.raise_signal(signal.SIGINT)
        for text, n in (("*OPC", 4), ("CALC1:MEAS1:X?", 4),
                        ("OUTP ON", 4), ("SENS1:SWE:MODE", 9)):
            with self.subTest(text=text):
                self.setUp()
                before = signal.getsignal(signal.SIGINT)
                self.struck("cancelled", ("vna", text, n, ctrl_c))
                self.assertIs(signal.getsignal(signal.SIGINT),
                              before)

    def test_interrupt(self):
        def die(*_):
            raise KeyboardInterrupt()
        self.struck("KeyboardInterrupt", (
            "vna", "CALC1:MEAS1:DATA:SDAT?", 4, die), 3)

    def test_source_that_will_not_turn_off(self):
        def stuck(bus, who, text):
            return "ignore" if text == "OUTP OFF" and \
                bus.on[who] else None
        for who, other in (("pump", "vna"), ("vna", "pump")):
            with self.subTest(who=who):
                self.setUp()
                self.struck("URGENT: RF OFF IS NOT VERIFIED",
                            (who, "OUTP", 1, stuck), code=3)
                # The other source still went off, and no further
                # sweep was started.
                self.assertTrue(self.bus.on[who])
                self.assertFalse(self.bus.on[other])
                self.assertTrue(self.events("rf-off-unverified"))
                self.assertTrue(self.bus.closed)
                log = self.bus.log
                last = max(i for i, x in enumerate(log)
                           if x[1] == "*OPC")
                self.assertFalse([x for x in log[last:]
                                  if x[1] == "OUTP ON"])


class Resume(Bench):
    def broken(self):
        self.bus.trap = ("vna", "CALC1:MEAS1:X?", 4, late)
        self.assertEqual(self.go(), 2)
        self.bus = Bus()
        return self.kept()

    def test_never_by_itself(self):
        kept = self.broken()
        self.assertEqual(self.go(), 1)
        self.assertIn("--resume", self.err.getvalue())
        self.assertEqual(self.bus.log, [])
        self.assertEqual(self.kept(), kept)

    def test_on_request(self):
        kept = self.broken()
        before = {x: os.stat(self.path(x)).st_mtime_ns
                  for x in os.listdir(self.path())
                  if x.endswith(".csv")}
        self.flags = ["--resume"]
        self.assertEqual(self.go(), 0, self.err.getvalue())
        self.assertEqual(len(self.kept()), 16)
        # The run broke between a pump-off trace and its partner, so
        # that pair is measured again and the old file stays.
        self.assertEqual(kept[-1], "r0-f0-p0-off")
        self.assertEqual(self.events("start")[-1]["resumed"],
                         sorted(kept[:-1]))
        self.assertIn("r0-f0-p0-off.a1.csv",
                      os.listdir(self.path()))
        for x, t in before.items():
            self.assertEqual(os.stat(self.path(x)).st_mtime_ns, t)
        first = self.bus.log.index(("vna", "OUTP ON"))
        self.assertIn(("pump", "OUTP OFF"), self.bus.log[:first])
        self.assertEqual(len([
            x for x in os.listdir(self.path())
            if x.endswith(".gain.csv")]), 4)
        self.dark()

    def test_only_the_same_run(self):
        self.broken()
        self.flags = ["--resume"]
        self.plan["repetitions"] = 2
        self.assertEqual(self.go(), 1)
        self.assertIn("another plan", self.err.getvalue())
        self.plan["repetitions"] = 1
        with open(self.path("r0-start-device.a0.csv"), "ab") as f:
            f.write(b"5600000001,0,0\n")
        self.assertEqual(self.go(), 1)
        self.assertIn("changed on disk", self.err.getvalue())
        self.assertEqual(self.bus.log, [])

    def test_nothing_to_resume(self):
        self.flags = ["--resume"]
        self.assertEqual(self.go(), 1)
        self.assertIn("no run", self.err.getvalue())
        self.assertEqual(self.bus.log, [])


if __name__ == "__main__":
    unittest.main(verbosity=1)
