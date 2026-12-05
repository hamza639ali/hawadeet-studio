# Sound design for an episode: sound effects, ambience per place, and a soft music bed,
# all synthesized here (no downloaded files, nothing to license), mixed under the voice.
#   python scripts/sound_mix.py episode.json voice.mp3 out.wav [--no-music] [--no-sfx] [--no-amb]
import json, os, subprocess, sys
FF = os.environ.get("FFMPEG") or "ffmpeg"
import numpy as np

SR = 44100
rng = np.random.default_rng(7)


def decode(path):
    raw = subprocess.run([FF, "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).copy()


def db(x): return 10 ** (x / 20)


def env(n, a=0.005, r=0.2, shape=1.0):
    t = np.arange(n) / SR
    e = np.minimum(1, t / max(a, 1e-4)) * np.exp(-np.maximum(0, t - a) / max(r, 1e-4)) ** shape
    return e


def noise(n, color="white"):
    w = rng.standard_normal(n)
    if color == "white": return w
    f = np.fft.rfft(w); k = np.arange(len(f)); k[0] = 1
    f /= (np.sqrt(k) if color == "pink" else k)
    x = np.fft.irfft(f, n); return x / (np.abs(x).max() + 1e-9)


def bandpass(x, lo, hi):
    f = np.fft.rfft(x); fr = np.fft.rfftfreq(len(x), 1 / SR)
    f[(fr < lo) | (fr > hi)] = 0
    return np.fft.irfft(f, len(x))


def sweep_bp(x, f0, f1, q=3.0):
    # time-varying resonant bandpass (state-variable filter)
    n = len(x); fc = np.geomspace(f0, f1, n); y = np.zeros(n); lp = bp = 0.0
    for i in range(n):
        F = 2 * np.sin(np.pi * fc[i] / SR); hp = x[i] - lp - bp / q
        bp += F * hp; lp += F * bp; y[i] = bp
    return y


def add(*xs):
    n = max(len(x) for x in xs); return sum(np.pad(x, (0, n - len(x))) for x in xs)


def norm(x, peak=0.9): return x / (np.abs(x).max() + 1e-9) * peak


def tone(freq, dur, harm=(1,), decay=0.4, a=0.004):
    n = int(dur * SR); t = np.arange(n) / SR; f = np.broadcast_to(np.asarray(freq, float), (n,)) if np.ndim(freq) else np.full(n, freq)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = sum(np.sin(ph * h) / (k + 1) for k, h in enumerate(harm))
    return y * env(n, a, decay)


def pluck(freq, dur=1.6, damp=0.996):
    n = int(dur * SR); p = int(SR / freq); buf = rng.uniform(-1, 1, p); y = np.zeros(n)
    for i in range(n):
        y[i] = buf[i % p]; buf[i % p] = damp * 0.5 * (buf[i % p] + buf[(i + 1) % p])
    return y * env(n, 0.002, dur * 0.5)


# ---------------- one-shot effects ----------------
def make_sfx():
    S = {}
    n = int(0.55 * SR); w = noise(n, "pink"); S["whoosh"] = norm(sweep_bp(w, 300, 3500, 2.5) * np.sin(np.linspace(0, np.pi, n)) ** 2, 0.8)
    n = int(0.3 * SR); S["swish"] = norm(sweep_bp(noise(n, "pink"), 2500, 700, 2) * np.sin(np.linspace(0, np.pi, n)) ** 1.5, 0.5)
    S["pop"] = norm(tone(np.geomspace(900, 300, int(0.09 * SR)), 0.09, (1,), 0.03) + 0.3 * bandpass(noise(int(0.09 * SR)), 1500, 6000) * env(int(0.09 * SR), 0.001, 0.01), 0.7)
    S["ding"] = norm(add(tone(1318.5, 1.4, (1, 2.76, 5.4), 0.5), 0.6 * tone(1975.5, 1.0, (1, 2.76), 0.35)), 0.6)
    S["sparkle"] = norm(add(*[np.pad(tone(f, 0.5, (1, 3), 0.15), (int(i * 0.06 * SR), 0)) for i, f in enumerate([1568, 2093, 2637, 3136])]), 0.45)
    n = int(0.6 * SR); fb = 220 + 120 * np.sin(2 * np.pi * 9 * np.arange(n) / SR) * np.exp(-np.arange(n) / SR / 0.25)
    S["boing"] = norm(tone(fb * np.geomspace(1.6, 0.8, n), 0.6, (1, 2), 0.25), 0.65)
    n = int(0.12 * SR); S["step"] = norm(bandpass(noise(n, "pink"), 60, 900) * env(n, 0.002, 0.03) + tone(np.geomspace(140, 70, n), 0.12, (1,), 0.03), 0.5)
    # phone: two short vibrating rings
    ring = tone(1400, 0.35, (1, 1.5), 2) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 20 * np.arange(int(0.35 * SR)) / SR)))
    S["phone"] = norm(np.concatenate([ring, np.zeros(int(0.15 * SR)), ring]), 0.35)
    # dramatic hit for shock
    n = int(1.4 * SR); S["hit"] = norm(tone(np.geomspace(110, 45, n), 1.4, (1, 2, 3), 0.5) + 0.5 * bandpass(noise(n), 3000, 12000) * env(n, 0.002, 0.25), 0.8)
    # sad wah-wah: three falling notes
    seq = [tone(np.geomspace(f, f * 0.94, int(0.38 * SR)), 0.38, (1, 2, 3, 4), 0.6, 0.03) for f in (392, 370, 349)]
    seq.append(tone(np.geomspace(330, 300, int(0.9 * SR)), 0.9, (1, 2, 3, 4), 0.7, 0.03) * (1 + 0.3 * np.sin(2 * np.pi * 6 * np.arange(int(0.9 * SR)) / SR)))
    S["sad"] = norm(bandpass(np.concatenate(seq), 150, 2500), 0.45)
    # happy: rising arpeggio
    S["happy"] = norm(np.concatenate([tone(f, 0.12, (1, 2), 0.08) for f in (523, 659, 784, 1047)] + [tone(1319, 0.5, (1, 2), 0.25)]), 0.45)
    n = int(1.2 * SR); S["rumble"] = norm(bandpass(noise(n, "brown"), 30, 200) * env(n, 0.15, 0.6), 0.5)
    n = int(0.5 * SR); S["popper"] = norm(bandpass(noise(n), 800, 9000) * env(n, 0.001, 0.05) + 0.4 * (rng.random(n) < 0.004) * rng.uniform(-1, 1, n) * env(n, 0.05, 0.3), 0.7)
    n = int(0.06 * SR); S["tick"] = norm(bandpass(noise(n), 2000, 8000) * env(n, 0.0005, 0.006), 0.35)
    n = int(0.8 * SR); S["clink"] = norm(tone(2800, 0.8, (1, 2.4, 3.9), 0.12) * 0.6, 0.35)
    n = int(1.6 * SR); S["car"] = norm(bandpass(noise(n, "brown"), 40, 400) * np.sin(np.linspace(0, np.pi, n)) ** 2 + 0.2 * tone(np.geomspace(95, 70, n), 1.6, (1, 2), 3) * np.sin(np.linspace(0, np.pi, n)) ** 2, 0.5)
    S["horn"] = norm((tone(415, 0.35, (1, 2, 3), 2) + tone(523, 0.35, (1, 2, 3), 2)) * env(int(0.35 * SR), 0.01, 0.3), 0.25)
    S["question"] = norm(tone(np.geomspace(500, 900, int(0.3 * SR)), 0.3, (1, 2), 0.25, 0.01), 0.4)
    return S


# ---------------- looping ambience beds (30 s, seamless enough with crossfades) ----------------
def make_amb():
    L = 30 * SR; A = {}
    t = np.arange(L) / SR
    room = bandpass(noise(L, "pink"), 40, 400) * 0.25
    A["room"] = room
    hum = room + 0.05 * np.sin(2 * np.pi * 100 * t) + 0.08 * bandpass(noise(L, "pink"), 200, 1200)
    A["office"] = hum.copy()
    for k in rng.uniform(0, 29, 55):  # keyboard bursts
        i = int(k * SR)
        for j in range(rng.integers(3, 9)):
            n = int(0.03 * SR); s = i + int(j * rng.uniform(0.08, 0.16) * SR)
            if s + n < L: A["office"][s:s + n] += 0.18 * bandpass(noise(n), 2000, 7000) * env(n, 0.0005, 0.005)
    traffic = bandpass(noise(L, "brown"), 30, 500) * (0.6 + 0.4 * np.sin(2 * np.pi * t / 11) ** 2)
    A["street"] = traffic * 0.7
    for k in rng.uniform(0, 28, 7):  # passing cars
        i = int(k * SR); n = int(2.2 * SR); c = bandpass(noise(n, "pink"), 80, 1500) * np.sin(np.linspace(0, np.pi, n)) ** 3
        A["street"][i:i + n] += 0.5 * c[:L - i]
    birds = np.zeros(L)
    for k in rng.uniform(0, 29, 40):
        i = int(k * SR); f0 = rng.uniform(2500, 4500)
        for j in range(rng.integers(2, 5)):
            n = int(rng.uniform(0.05, 0.12) * SR); s = i + int(j * 0.13 * SR)
            ch = np.sin(2 * np.pi * np.cumsum(f0 * (1 + 0.25 * np.sin(np.linspace(0, 3 * np.pi, n)))) / SR) * env(n, 0.005, 0.04)
            if s + n < L: birds[s:s + n] += 0.12 * ch
    A["birds"] = birds
    A["park"] = birds + 0.25 * bandpass(noise(L, "pink"), 200, 3000) * (0.5 + 0.5 * np.sin(2 * np.pi * t / 7) ** 2)
    crickets = np.zeros(L)
    for f, rate, ph in [(4200, 3.1, 0), (4700, 2.6, 1.3), (3900, 3.6, 2.1)]:
        gate = (np.sin(2 * np.pi * rate * t + ph) > 0.6) * (np.sin(2 * np.pi * 45 * t) > 0)
        crickets += 0.05 * np.sin(2 * np.pi * f * t) * gate
    A["night"] = crickets + 0.15 * bandpass(noise(L, "pink"), 60, 600)
    murmur = sum(bandpass(noise(L, "pink"), 250, 1800) * (0.5 + 0.5 * np.sin(2 * np.pi * rng.uniform(1.5, 4) * t + rng.uniform(0, 6))) for _ in range(5)) / 5
    A["cafe"] = murmur * 1.6 + room
    for k in rng.uniform(0, 29, 10):
        i = int(k * SR); n = int(0.6 * SR); A["cafe"][i:i + n] += 0.15 * tone(rng.uniform(2500, 3400), 0.6, (1, 2.4), 0.1)[:L - i]
    A["rain"] = bandpass(noise(L), 400, 9000) * 0.35 + bandpass(noise(L, "pink"), 60, 500) * 0.2
    drip = room * 0.6
    for k in rng.uniform(0, 29, 14):
        i = int(k * SR); n = int(0.4 * SR); d = tone(np.geomspace(1800, 1200, n), 0.4, (1,), 0.06)
        for e in range(4):  # echo
            s = i + int(e * 0.11 * SR)
            if s + n < L: drip[s:s + n] += 0.12 * d * 0.45 ** e
    A["prison"] = drip
    A["kitchen"] = room + 0.04 * np.sin(2 * np.pi * 120 * t) + 0.04 * bandpass(noise(L, "pink"), 100, 300)
    A["wind"] = bandpass(noise(L, "pink"), 150, 1200) * (0.4 + 0.6 * np.sin(2 * np.pi * t / 6) ** 2)
    A["engine"] = bandpass(noise(L, "brown"), 30, 250) * 0.8 + 0.1 * np.sin(2 * np.pi * 55 * t)
    A["ticking"] = np.zeros(L)
    tk = make_sfx_cache["tick"]
    for k in np.arange(0, 30, 1.0):
        i = int(k * SR); A["ticking"][i:i + len(tk)] += tk[:L - i]
    for k in A: A[k] = norm(A[k], 0.5)
    return A


# ---------------- music bed: gentle plucked progression ----------------
def make_music(seconds):
    bpm = 92; beat = 60 / bpm; bar = 4 * beat
    prog = [[261.6, 329.6, 392.0], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [196.0, 246.9, 293.7]]  # C Am F G
    L = int((seconds + 2) * SR); y = np.zeros(L); cache = {}
    def pl(f, d=1.8):
        k = (round(f, 1), d)
        if k not in cache: cache[k] = pluck(f, d)
        return cache[k]
    bars = int(seconds / bar) + 1
    for b in range(bars):
        ch = prog[b % 4]; t0 = b * bar
        bass = pl(ch[0] / 2, 2.6) * 0.9; i = int(t0 * SR); y[i:i + len(bass)] += bass[:max(0, L - i)]
        for s, step in enumerate([0, 1, 2, 1, 0, 2, 1, 2]):
            i = int((t0 + s * beat / 2) * SR); note = pl(ch[step] * (2 if s in (2, 5) else 1), 1.2) * 0.45
            if i < L: y[i:i + len(note)] += note[:L - i]
    pad = sum(np.sin(2 * np.pi * f * np.arange(L) / SR) for f in (130.8, 196.0)) * 0.03
    return norm(y + pad, 0.5)


make_sfx_cache = {}

AMB_BY_SET = {"street": "street", "busstop": "street", "company": "street", "neighborhood": "street", "park": "park",
              "office": "office", "lobby": "office", "postoffice": "office", "police": "office", "cafe": "cafe",
              "kitchen": "kitchen", "prison": "prison", "bedroom": "room", "living": "room", "corridor": "room",
              "studio": None, "stage": None, "custom": "room"}


def plan(ep, opt):
    ev, amb = [], []
    scenes = ep.get("scenes", []); prev = None; last_whoosh = -9
    for i, s in enumerate(scenes):
        t0, t1 = float(s.get("start", 0)), float(s.get("end", 0)); dur = t1 - t0
        if dur <= 0: continue
        if opt["sfx"]:
            if prev is not None and s.get("set") != prev.get("set") and t0 - last_whoosh > 1.5:
                ev.append(("whoosh", t0 - 0.25, -16)); last_whoosh = t0
            elif prev is not None and i % 3 == 0 and s.get("move") in ("orbit", "pan", "push"):
                ev.append(("swish", t0 - 0.12, -24))
            for c in s.get("chars", []):
                a = c.get("action"); ic = c.get("icon")
                if a in ("walk", "run") or c.get("to"):
                    step = 0.28 if a == "run" else 0.46; t = t0 + 0.1
                    while t < t1 - 0.1: ev.append(("step", t, -22 if a == "run" else -25)); t += step
                if a == "jump": ev.append(("boing", t0 + 0.15, -18))
                if a == "idea" or ic == "idea": ev.append(("ding", t0 + 0.2, -17))
                if a == "phone": ev.append(("phone", t0 + 0.2, -22))
                if a == "shocked": ev.append(("hit", t0, -15))
                if a in ("sad", "cry") and dur > 1.6 and rng.random() < 0.5: ev.append(("sad", t0 + 0.2, -22))
                if a == "happy" and rng.random() < 0.5: ev.append(("happy", t0 + 0.1, -22))
                if a == "angry": ev.append(("rumble", t0, -18))
                if ic in ("heart", "exclaim", "sweat"): ev.append(("pop", t0 + 0.25, -16))
                if ic == "question": ev.append(("question", t0 + 0.25, -18))
            props = s.get("props") or ([s["prop"]] if s.get("prop") else [])
            if "confetti" in props: ev.append(("popper", t0 + 0.1, -16)); ev.append(("happy", t0 + 0.3, -20))
            if s.get("label"): ev.append(("sparkle", t0 + 0.1, -22))
            if "bus" in props: ev.append(("horn", t0 + 0.3, -22))
            if s.get("set") in ("street", "busstop", "company") and dur > 2 and rng.random() < 0.35: ev.append(("car", t0 + rng.uniform(0, dur - 1.5), -20))
        if opt["amb"]:
            k = AMB_BY_SET.get(s.get("set"), "room"); tm = s.get("time", "day"); props = s.get("props") or ([s["prop"]] if s.get("prop") else [])
            layers = []
            if k: layers.append((k, -30 if k in ("street", "cafe", "office", "park") else -34))
            if tm in ("night", "dark") and k not in ("prison",): layers.append(("night", -30))
            if "rain" in props: layers.append(("rain", -26))
            if "clocks" in props: layers.append(("ticking", -24))
            if "tumbleweed" in props: layers.append(("wind", -26))
            if "bus" in props: layers.append(("engine", -28))
            for name, g in layers: amb.append((name, t0, t1, g))
        prev = s
    return ev, amb


def main():
    a = sys.argv[1:]; ep = json.load(open(a[0], encoding="utf-8")); voice = decode(a[1]); out = a[2]
    opt = {"music": "--no-music" not in a, "sfx": "--no-sfx" not in a, "amb": "--no-amb" not in a}
    N = len(voice); bed = np.zeros(N); fx = np.zeros(N)
    S = make_sfx(); make_sfx_cache.update(S)
    ev, amb = plan(ep, opt)
    for name, t, g in ev:
        i = max(0, int(t * SR)); x = S[name] * db(g + 6)
        if i < N: fx[i:i + len(x)] += x[:N - i]
    if amb:
        A = make_amb(); fade = int(0.25 * SR)
        for name, t0, t1, g in amb:
            i0, i1 = int(t0 * SR), min(N, int(t1 * SR) + fade)
            if i1 <= i0: continue
            src = A[name]; n = i1 - i0; off = i0 % len(src)
            seg = np.resize(np.roll(src, -off), n) * db(g + 6)
            e = np.ones(n); f = min(fade, n // 2); e[:f] = np.linspace(0, 1, f); e[n - f:] = np.linspace(1, 0, f)
            bed[i0:i1] += seg * e
    if opt["music"]:
        m = make_music(N / SR + 1)[:N]; m = np.pad(m, (0, max(0, N - len(m))))
        fi = int(1.5 * SR); m[:fi] *= np.linspace(0, 1, fi); fo = int(3 * SR); m[-fo:] *= np.linspace(1, 0, fo)
        bed += m * db(-24 + 6)
    # duck bed under the voice
    v = np.abs(voice).mean(1); w = int(0.08 * SR)
    venv = np.convolve(v, np.ones(w) / w, mode="same"); venv = venv / (np.percentile(venv, 95) + 1e-9)
    duck = 1 - 0.55 * np.clip(venv, 0, 1)
    sm = int(0.25 * SR); duck = np.convolve(duck, np.ones(sm) / sm, mode="same")
    side = (bed * duck + fx * (1 - 0.25 * np.clip(venv, 0, 1)))
    mix = voice / (np.abs(voice).max() + 1e-9) * 0.85 + side[:, None]
    pk = np.abs(mix).max()
    if pk > 0.98: mix *= 0.98 / pk
    subprocess.run([FF, "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-af", "loudnorm=I=-15:TP=-1.5:LRA=11", "-ar", str(SR), out],
                   input=mix.astype(np.float32).tobytes(), check=True)
    print(f"sound: {len(ev)} effects, {len(amb)} ambience layers, music={'on' if opt['music'] else 'off'}")


if __name__ == "__main__":
    main()
