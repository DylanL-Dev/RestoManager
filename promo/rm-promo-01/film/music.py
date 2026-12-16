"""RM-PROMO-01 — bande-son originale du film 90 s (synthèse procédurale stéréo, aucune musique sous licence).

Usage : python3 -I promo/rm-promo-01/film/music.py [sortie.wav]
Dépendances : numpy, scipy ; ffmpeg pour le mastering (compression, limiteur, -14 LUFS).
120 BPM, mesure = 2 s, sections et effets lus dans cues.js (partagé avec l'image) :
  0–10 tension (Dm Bb Gm A) · 10–12 question, silence · 12 drop (F C Dm Bb) · 18–43 couplet A + mélodie
  43–48 montée (prévision) · 48–66 couplet B · 66–70 pause · 70–72 montée · 72–80 refrain · 80–90 fin (F Bb F)
"""
import json, pathlib, shutil, subprocess, sys, wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

SR = 48000
HERE = pathlib.Path(__file__).resolve().parent
CUES = json.loads((HERE / 'cues.js').read_text().split('=', 1)[1].rstrip().rstrip(';'))
DUR = CUES['duration']; BEAT = 60 / CUES['bpm']
N = int(SR * (DUR + 3))
rng = np.random.default_rng(90)

def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def st(): return np.zeros((N, 2))
def env_ad(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(t / max(a, 1e-4), 1) * np.exp(-t / d)
def filt(x, kind, f, order=2): return sosfilt(butter(order, f, btype=kind, fs=SR, output='sos'), x, axis=0)
def pan(x, p):  # p ∈ [-1, 1], loi à puissance constante
    a = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)], 1)
def place(bus, sig, t, g=1.0):
    i = int(round(t * SR))
    if i < 0 or i >= N: return
    if sig.ndim == 1: sig = pan(sig, 0)
    m = min(len(sig), N - i); bus[i:i + m] += sig[:m] * g
def partials(freq, n, harm=10, tilt=1.0, decay=None, ratios=None, phase=True):
    t = np.arange(n) / SR; out = np.zeros(n)
    for k in range(1, harm + 1):
        r = ratios[k - 1] if ratios else k
        if freq * r > SR / 2.3: break
        e = np.exp(-t * decay * r ** .7) if decay else 1.0
        out += e * np.sin(2 * np.pi * freq * r * t + (rng.uniform(0, 6.283) if phase else 0)) / k ** tilt
    return out
def zone(t, *rs): return any(a <= t < b for a, b in rs)

V = {'Dm': ([50, 57, 62, 65], 38), 'Bb': ([50, 53, 58, 62], 34), 'Gm': ([50, 55, 58, 62], 43), 'A': ([49, 52, 57, 64], 45),
     'F': ([53, 57, 60, 65], 41), 'C': ([52, 55, 60, 64], 36)}
def chord_at(t):
    if t < 8: return ['Dm', 'Bb', 'Gm', 'A'][int(t // 2) % 4]
    if t < 12: return 'A'
    if t < 66: return ['F', 'C', 'Dm', 'Bb'][int((t - 12) // 2) % 4]
    if t < 68: return 'Dm'
    if t < 70: return 'Bb'
    if t < 72: return 'C'
    if t < 80: return ['F', 'C', 'Dm', 'Bb'][int((t - 72) // 2) % 4]
    if 84 <= t < 86: return 'Bb'
    return 'F'

drums, bass, pad, arp, lead, fx = st(), st(), st(), st(), st(), st()
kicks = []

# ---------------- batterie ----------------
def kick(soft=False):
    n = int(.55 * SR); t = np.arange(n) / SR
    f = 46 + 150 * np.exp(-t * 32) + 25 * np.exp(-t * 6)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * (8 if soft else 5.2))
    click = filt(rng.standard_normal(n), 'highpass', 4000) * np.exp(-t * 190) * .3
    s = np.tanh(1.9 * (body + click)) / np.tanh(1.9)
    return s * (.75 if soft else 1)
def clap():
    n = int(.35 * SR); t = np.arange(n) / SR
    e = sum(np.exp(-np.maximum(t - o, 0) * 75) * (t >= o) for o in (0, .011, .022, .031)) + .5 * np.exp(-t * 12)
    return filt(rng.standard_normal(n), 'bandpass', [1000, 6000]) * e * .42
def snare():
    n = int(.3 * SR); t = np.arange(n) / SR
    tone = (np.sin(2 * np.pi * 186 * t) + .5 * np.sin(2 * np.pi * 332 * t)) * np.exp(-t * 26)
    return tone * .35 + filt(rng.standard_normal(n), 'bandpass', [1500, 9000]) * np.exp(-t * 17) * .45
HAT_F = np.array([205.3, 304.4, 369.6, 522.7, 540.0, 800.0]) * 2.1
def hat(open_=False):
    n = int((.32 if open_ else .06) * SR); t = np.arange(n) / SR
    metal = sum(np.sign(np.sin(2 * np.pi * f * t + rng.uniform(0, 6.283))) for f in HAT_F)
    s = filt(metal + .6 * rng.standard_normal(n), 'highpass', 7200)
    return s * np.exp(-t * (11 if open_ else 75)) * .07
def shaker():
    n = int(.09 * SR); t = np.arange(n) / SR
    return filt(rng.standard_normal(n), 'bandpass', [4000, 11000]) * np.minimum(t / .012, 1) * np.exp(-t * 40) * .12
def crash():
    n = int(2.6 * SR); t = np.arange(n) / SR
    metal = sum(np.sign(np.sin(2 * np.pi * f * 1.7 * t)) for f in HAT_F)
    return filt(rng.standard_normal(n) * .7 + metal * .08, 'highpass', 3500) * np.exp(-t * 1.9) * .32

GROOVE = ((12, 66), (70, 71.5), (72, 80))
for i in range(int(DUR / BEAT * 4)):
    t = i * BEAT / 4; step = i % 4; beat = int(round(t / BEAT))
    if t < 8 and (abs(t % 2) < 1e-6 or abs(t % 2 - .75) < 1e-6):   # battement de cœur
        place(drums, kick(soft=True), t, .8); kicks.append(t)
    if 8 <= t < 10 and step == 0:                                   # le rush s'emballe
        place(drums, kick(soft=True), t, .85); kicks.append(t)
    if step == 0 and zone(t, *GROOVE):
        place(drums, kick(), t); kicks.append(t)
    if step == 0 and beat % 2 == 1 and zone(t, (14, 66), (72, 80)):
        place(drums, pan(clap(), -.05), t, .8)
        if t >= 72: place(drums, pan(clap(), .3), t + .012, .35)
    if step == 2 and zone(t, (2, 10), (12, 66), (72, 80)):
        place(drums, pan(hat(open_=(beat % 4 == 3 and t >= 12)), .25), t, 1.0 if t >= 12 else .45)
    if step in (1, 3) and zone(t, (4, 10), (22, 66), (72, 80)):
        place(drums, pan(hat(), -.3), t, .55 if t >= 12 else .3)
    if zone(t, (48, 66), (72, 80)):
        place(drums, pan(shaker(), .45 if step % 2 else -.45), t + .01, 1.0)
for a, b in ((9.0, 10.0), (47.0, 48.0), (70.0, 71.85)):           # roulements de caisse
    k_n = int((b - a) / (BEAT / 8))
    for k in range(k_n):
        place(drums, snare(), a + k * BEAT / 8, .08 + .55 * (k / k_n) ** 1.6)
for t in (12.0, 18.0, 48.0, 56.0, 72.0, 76.0, 80.0):
    place(drums, pan(crash(), .2), t, 1.0)

# ---------------- basse ----------------
def pluck_bass(m, n):
    s = partials(mtof(m), n, harm=12, tilt=1.0, decay=7) * env_ad(n, .004, .2)
    return s + .55 * np.sin(2 * np.pi * mtof(m - 12) * np.arange(n) / SR) * env_ad(n, .006, .22)
for e in range(int(DUR / (BEAT / 2))):
    t = e * BEAT / 2
    if not zone(t, (0, 10), (12, 66), (66, 70), (70, 71.5), (72, 80)): continue
    _, root = V[chord_at(t)]
    if zone(t, (66, 70)) and e % 4: continue                         # pause : une note par temps
    m = root + (12 if (e % 8 == 7 and t >= 12) else 0)
    s = filt(pluck_bass(m, int(.26 * SR)), 'lowpass', 700 + 500 * min(t / 10, 1) if t < 12 else 1400)
    place(bass, s, t, .5 if t >= 12 else .38)
for t0, d in ((12.0, 2.0), (72.0, 2.0), (80.0, 5.0)):                  # sous-basse tenue aux impacts
    n = int(d * SR); tt = np.arange(n) / SR
    place(bass, np.sin(2 * np.pi * mtof(V[chord_at(t0 + .01)][1] - 12) * tt) * np.exp(-tt * 1.1), t0, .55)

# ---------------- nappe large (supersaw additive, voix réparties en stéréo) ----------------
DET = [-14, -7, 0, 7, 14]
def supersaw(notes, n, bright):
    out = np.zeros((n, 2))
    for m in notes:
        for vi, c in enumerate(DET):
            v = partials(mtof(m) * 2 ** (c / 1200), n, harm=bright, tilt=1.15)
            out += pan(v, (vi - 2) / 2 * .8)
    return out / (len(notes) * len(DET)) * 4
for bar in range(int(DUR // 2)):
    t0 = bar * 2.0; c = chord_at(t0 + .01); notes, _ = V[c]
    n = int(2.3 * SR); tt = np.arange(n) / SR
    e = (np.minimum(tt / .35, 1) * np.minimum(np.maximum(2.3 - tt, 0) / .3, 1))[:, None]
    if t0 < 10: g, br, cut = .05 + .01 * bar, 8, 900 + 220 * bar
    elif t0 < 12: g, br, cut = .085, 10, 2400
    elif zone(t0, (66, 70)): g, br, cut = .11, 12, 1800 + (t0 - 66) * 500
    elif t0 >= 80: g, br, cut = .0, 12, 3000
    else: g, br, cut = .075, 12, 2600
    if g: place(pad, filt(supersaw(notes, n, br) * e, 'lowpass', cut), t0, g)
n = int(10.5 * SR); tt = np.arange(n) / SR                              # accord final tenu
s = supersaw(V['F'][0] + [69, 72], n, 12) * (np.minimum(tt / .04, 1) * np.exp(-tt * .22))[:, None]
place(pad, filt(s, 'lowpass', 3400), 80.0, .13)
n = int(2.2 * SR); tt = np.arange(n) / SR
place(pad, filt(supersaw(V['Bb'][0], n, 12) * (np.minimum(tt / .3, 1) * np.minimum((2.2 - tt) / .4, 1))[:, None], 'lowpass', 2600), 84.0, .05)

# ---------------- arpège pincé ----------------
pattern = [0, 1, 2, 3, 2, 1, 3, 2]
for i in range(int(DUR / (BEAT / 2))):
    t = i * BEAT / 2
    if not zone(t, (2, 10), (12, 66), (66, 70), (72, 80), (80, 86)): continue
    notes, _ = V[chord_at(t)]
    up = 12 + (12 if zone(t, (43, 48), (72, 80)) and i % 2 else 0)
    m = notes[pattern[i % 8]] + up
    n = int(.5 * SR)
    s = partials(mtof(m), n, harm=8, tilt=1.05, decay=8) * env_ad(n, .002, .2)
    g = .07 if t < 10 else .05 if t >= 80 else .11 if zone(t, (66, 70)) else .12
    place(arp, pan(filt(s, 'lowpass', 1600 if t < 10 else 5000), .35 if i % 2 else -.35), t, g)

# ---------------- mélodie (cloche + souffle) ----------------
MA = {'F': [(0, 69, .5), (.5, 72, .5), (1, 74, 1), (2, 72, .5), (2.5, 69, .5), (3, 67, 1)],
      'C': [(0, 67, .5), (.5, 69, .5), (1, 72, 1.5), (3, 64, 1)],
      'Dm': [(0, 69, .5), (.5, 72, .5), (1, 74, 1), (2, 77, 1), (3, 76, 1)],
      'Bb': [(0, 74, 1.5), (1.5, 72, .5), (2, 70, 1), (3, 69, 1)]}
MB = {'F': [(0, 72, .5), (.5, 74, .5), (1, 77, 1), (2, 76, .5), (2.5, 74, .5), (3, 72, 1)],
      'C': [(0, 76, 1), (1, 74, .5), (1.5, 72, .5), (2, 67, 2)],
      'Dm': [(0, 74, .5), (.5, 77, .5), (1, 81, 1), (2, 79, 1), (3, 77, 1)],
      'Bb': [(0, 77, 1.5), (1.5, 74, .5), (2, 72, 1), (3, 70, 1)]}
def voice(m, dur):
    n = int((dur * BEAT + 1.0) * SR); t = np.arange(n) / SR
    bell = partials(mtof(m), n, harm=6, tilt=1.3, decay=2.0, ratios=[1, 2, 3, 4.01, 5.02, 6.0])
    body = partials(mtof(m), n, harm=6, tilt=1.6) * np.minimum(t / .02, 1) * np.exp(-t * 2.4)
    vib = 1 + .003 * np.sin(2 * np.pi * 5.4 * t) * np.minimum(t / .3, 1)
    return (bell * env_ad(n, .003, .5 + dur * .3) + .35 * body) * vib
for bar in range(int(DUR // 2)):
    t0 = bar * 2.0; c = chord_at(t0 + .01)
    if zone(t0, (18, 40)): motif, up, g = MA, 0, .18
    elif zone(t0, (48, 66)): motif, up, g = MB, 0, .18
    elif zone(t0, (72, 80)): motif, up, g = MA, 12, .2
    elif t0 == 82.0 or t0 == 86.0: motif, up, g = MA, 0, .1
    else: continue
    for off, m, d in motif.get(c, []):
        place(lead, voice(m + up, d), t0 + off * BEAT, g)
        if t0 >= 72 and t0 < 80: place(lead, voice(m + up - 3 if c in ('Dm', 'A') else m + up - 4, d), t0 + off * BEAT, g * .35)
d = int(.1875 * SR)                                                    # écho ping-pong
dl = np.zeros_like(lead); dl[d:, 0] += .32 * lead[:-d, 0] + .32 * lead[:-d, 1] * .5
dl[2 * d:, 1] += .26 * lead[:-2 * d, 0] + .26 * lead[:-2 * d, 1] * .5
lead = lead + dl

# ---------------- effets synchronisés ----------------
def tick():
    n = int(.05 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 2600 * t) * .6 + filt(rng.standard_normal(n), 'highpass', 5000) * .5) * np.exp(-t * 90) * .8
def step():
    n = int(.06 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 1500 * t) * np.exp(-t * 80) + filt(rng.standard_normal(n), 'bandpass', [2500, 6000]) * np.exp(-t * 160) * .3) * .28
def pop():
    n = int(.12 * SR); t = np.arange(n) / SR
    return np.sin(2 * np.pi * np.cumsum(520 + 900 * np.exp(-t * 40)) / SR) * np.exp(-t * 35) * .4
def tap():
    n = int(.08 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 1800 * t) * np.exp(-t * 70) + filt(rng.standard_normal(n), 'bandpass', [2000, 6000]) * np.exp(-t * 200) * .4) * .55
def chime():
    n = int(1.3 * SR)
    s = partials(mtof(84), n, harm=4, tilt=2, decay=3) + .6 * partials(mtof(91), n, harm=3, tilt=2, decay=3.5)
    return np.stack([s * env_ad(n, .003, .5) * .22, np.roll(s, 240) * env_ad(n, .003, .5) * .22], 1)
def alert():
    out = np.zeros(int(.6 * SR))
    for k, m in enumerate((83, 79)):
        n = int(.25 * SR); s = partials(mtof(m), n, harm=3, tilt=2, decay=6) * env_ad(n, .002, .12)
        out[int(k * .14 * SR):int(k * .14 * SR) + n] += s
    return out * .3
def ring():
    n = int(.45 * SR); t = np.arange(n) / SR
    s = (np.sin(2 * np.pi * 440 * t) + np.sin(2 * np.pi * 480 * t)) * (np.sin(2 * np.pi * 20 * t) > 0)
    return filt(s, 'bandpass', [300, 3000]) * np.minimum(t / .01, 1) * np.minimum((t[-1] - t) / .02, 1) * .14
def whoosh(dur=.55, gain=.28):
    n = int(dur * SR); t = np.arange(n) / SR; x = t / t[-1]
    bell = np.sin(np.pi * x) ** 2
    lo = filt(rng.standard_normal(n), 'bandpass', [300, 1600]); hi = filt(rng.standard_normal(n), 'bandpass', [1600, 7000])
    s = (lo * (1 - x) + hi * x) * bell * gain
    a = (x * 1.6 - .8 + 1) * np.pi / 4
    return np.stack([s * np.cos(a), s * np.sin(a)], 1)
def sweep(): return whoosh(1.4, .3)
def merge():
    n = int(.35 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 90 * t) * np.exp(-t * 14) + .4 * filt(rng.standard_normal(n), 'lowpass', 1200) * np.exp(-t * 30)) * .55
def riser(dd):
    n = int(dd * SR); t = np.arange(n) / SR; x = t / dd
    noise = rng.standard_normal(n); out = np.zeros(n); seg = 16
    for k in range(seg):
        a, b = k * n // seg, (k + 1) * n // seg
        f = 400 + 7500 * (k / seg) ** 2
        out[a:b] = filt(noise, 'bandpass', [f, min(f * 2.2, 20000)])[a:b]
    sweep_ = np.sin(2 * np.pi * np.cumsum(180 + 900 * x ** 2) / SR) * .12
    s = (out * .32 + sweep_) * x ** 2.3
    return np.stack([s, np.roll(s, 400)], 1)
def suck():
    n = int(1.2 * SR); t = np.arange(n) / SR; x = t / t[-1]
    s = filt(rng.standard_normal(n), 'lowpass', 2600) * x ** 3 * .45
    s[-int(.03 * SR):] *= np.linspace(1, 0, int(.03 * SR))
    return s
def impact():
    n = int(3.0 * SR); t = np.arange(n) / SR
    boom = np.sin(2 * np.pi * np.cumsum(34 + 70 * np.exp(-t * 9)) / SR) * np.exp(-t * 1.9)
    s = boom + filt(rng.standard_normal(n), 'lowpass', 600) * np.exp(-t * 6) * .35
    air = filt(rng.standard_normal((n, 2)), 'highpass', 4500) * np.exp(-t * 2.4)[:, None] * .22
    return pan(s * .9, 0) + air
def hit():
    n = int(1.3 * SR); t = np.arange(n) / SR
    stab = sum(partials(mtof(m) * 2 ** (c / 1200), n, harm=9, tilt=1.1) for m in (53, 60, 65, 69, 72) for c in (-8, 8)) * np.exp(-t * 3.0) * .06
    k = kick(); return stab + np.pad(k, (0, max(0, n - len(k))))[:n] * .9
def shimmer():
    n = int(2.4 * SR)
    s = sum(partials(mtof(m), n, harm=3, tilt=2, decay=1.0) for m in (77, 81, 84, 89)) * env_ad(n, .01, .9) * .08
    return np.stack([s, np.roll(s, 600)], 1)

GEN = {'tick': tick, 'step': step, 'pop': pop, 'tap': tap, 'chime': chime, 'alert': alert, 'ring': ring, 'whoosh': whoosh,
       'sweep': sweep, 'merge': merge, 'suck': suck, 'impact': impact, 'hit': hit, 'shimmer': shimmer}
for c in CUES['sfx']:
    sig = riser(c['d']) if c['type'] == 'riser' else GEN[c['type']]()
    start = c['t'] - len(sig) / SR if c['type'] == 'suck' else c['t']   # l'aspiration se termine sur la coupe
    place(fx, sig, start, .75 if c['type'] in ('tick', 'pop') else 1.0)

# ---------------- pompage, silences, réverbération, mixage ----------------
duck = np.ones(N)
for k in kicks:
    i = int(k * SR); n = int(.36 * SR); t = np.arange(n) / SR
    seg = 1 - .58 * np.exp(-t * 11); m = max(0, min(n, N - i)); duck[i:i + m] = np.minimum(duck[i:i + m], seg[:m])
duck = duck[:, None]
gate = np.ones((N, 1))
for a, b in ((11.85, 12.0), (71.85, 72.0)): gate[int(a * SR):int(b * SR)] = .02

ir_n = int(2.2 * SR); ti = np.arange(ir_n) / SR
irL = filt(rng.standard_normal(ir_n) * np.exp(-ti * 2.9), 'lowpass', 6500); irR = filt(rng.standard_normal(ir_n) * np.exp(-ti * 2.9), 'lowpass', 6500)
irL /= np.sqrt(np.sum(irL ** 2)); irR /= np.sqrt(np.sum(irR ** 2))
send = pad * .7 + arp * .55 + lead * .55 + fx * .4 + drums * .05
rev = np.stack([fftconvolve(send[:, 0], irL)[:N], fftconvolve(send[:, 1], irR)[:N]], 1) * .42
music = drums + bass * duck + pad * duck + arp * (.55 + .45 * duck) + lead
mix = (music + fx) * gate + rev
mix = mix[: int(DUR * SR)]
fo = int(1.0 * SR); mix[-fo:] *= (np.linspace(1, 0, fo) ** 1.6)[:, None]
mix /= np.max(np.abs(mix)) + 1e-9
mix = np.tanh(mix * 1.4) / np.tanh(1.4) * .9

out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else HERE / 'out' / 'film-music.wav')
out.parent.mkdir(parents=True, exist_ok=True)
raw = out.with_name(out.stem + '-raw.wav')
with wave.open(str(raw), 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype('<i2').tobytes())
if shutil.which('ffmpeg'):
    chain = 'highpass=f=28,acompressor=threshold=0.18:ratio=2.5:attack=12:release=160:makeup=1.4,alimiter=limit=0.93:level=disabled,loudnorm=I=-14:TP=-1.0:LRA=9'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(raw), '-af', chain, '-ar', str(SR), str(out)], check=True)
    raw.unlink()
else:
    raw.rename(out)
print(out, f'{len(mix) / SR:.2f} s')
