"""RM-PROMO-01 — bande-son originale du film (synthèse procédurale, aucune musique sous licence).

Usage : python3 -I promo/rm-promo-01/spot/music.py [sortie.wav]
Dépendances : numpy, scipy (ffmpeg facultatif pour la normalisation à -14 LUFS).
Structure (120 BPM, mesure = 2 s), calée sur cues.js :
  0–8 s   tension (ré mineur : Dm – Bb – Gm – A), pulsation, tic-tac, notifications
  8–10 s  aspiration, montée, silence
  10 s    drop : impact, fa majeur (F – C – Dm – Bb), groove complet, mélodie
  50–52 s montée « Coup de feu »    52–55 s refrain    55–60 s carte finale, accord tenu
"""
import json, pathlib, shutil, subprocess, sys, wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

SR = 48000
HERE = pathlib.Path(__file__).resolve().parent
CUES = json.loads((HERE / 'cues.js').read_text().split('=', 1)[1].rstrip().rstrip(';'))
DUR = CUES['duration']
BEAT = 60 / CUES['bpm']
N = int(SR * (DUR + 3))
rng = np.random.default_rng(2026)

def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def bus(): return np.zeros(N)
def env_ad(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(t / max(a, 1e-4), 1) * np.exp(-t / d)
def place(dst, sig, t, gain=1.0):
    i = int(round(t * SR))
    if i >= len(dst) or i < 0: return
    sig = sig[: len(dst) - i]
    dst[i:i + len(sig)] += sig * gain
def filt(sig, kind, f, order=2):
    return sosfilt(butter(order, f, btype=kind, fs=SR, output='sos'), sig)
def additive(freq, n, harm=8, tilt=1.0, decay=None, detune=0.0, ratios=None):
    t = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, harm + 1):
        r = ratios[k - 1] if ratios else k
        if freq * r > SR / 2.2: break
        e = np.exp(-t * decay * r ** 0.7) if decay else 1
        out += (1 / k ** tilt) * e * np.sin(2 * np.pi * freq * r * (1 + detune) * t + rng.uniform(0, 2 * np.pi))
    return out

V = {'Dm': ([50, 57, 62, 65], 38), 'Bb': ([50, 53, 58, 62], 34), 'Gm': ([50, 55, 58, 62], 43), 'A': ([49, 52, 57, 64], 45),
     'F': ([53, 57, 60, 65], 41), 'C': ([52, 55, 60, 64], 36)}
def chord_at(t):
    if t < 8: return ['Dm', 'Bb', 'Gm', 'A'][int(t // 2) % 4]
    if t < 10: return 'A'
    if t < 50: return ['F', 'C', 'Dm', 'Bb'][int((t - 10) // 2) % 4]
    if t < 52: return 'C'
    if t < 54: return 'F'
    if t < 55: return 'C'
    return 'F'
def zone(t, *ranges): return any(a <= t < b for a, b in ranges)

drums, bass, pad, arp, lead, sfx = bus(), bus(), bus(), bus(), bus(), bus()
kicks = []

# ---------- batterie ----------
def kick(soft=False):
    n = int(.5 * SR); t = np.arange(n) / SR
    f = 44 + 120 * np.exp(-t * 26)
    s = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * (9 if soft else 6.5))
    return s + .12 * filt(rng.standard_normal(n), 'highpass', 3000) * np.exp(-t * 130)
def clap():
    n = int(.32 * SR); t = np.arange(n) / SR
    e = sum(np.exp(-np.maximum(t - o, 0) * 70) * (t >= o) for o in (0, .012, .024)) + .55 * np.exp(-t * 13)
    return filt(rng.standard_normal(n), 'bandpass', [900, 5000]) * e * .5
def snare():
    n = int(.25 * SR); t = np.arange(n) / SR
    return (filt(rng.standard_normal(n), 'bandpass', [1500, 7000]) * np.exp(-t * 22) * .45 + np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30) * .4)
def hat(open_=False):
    n = int((.25 if open_ else .05) * SR); t = np.arange(n) / SR
    return filt(rng.standard_normal(n), 'highpass', 7500) * np.exp(-t * (13 if open_ else 80)) * .32
def crash():
    n = int(2.4 * SR); t = np.arange(n) / SR
    return filt(rng.standard_normal(n), 'highpass', 4000) * np.exp(-t * 2.2) * .35

GROOVE = ((10, 50.9), (52, 55))
for i in range(int(DUR / BEAT * 4)):
    t = i * BEAT / 4; step = i % 4; beat = int(round(t / BEAT))
    # tension : battement de cœur (temps 1 et « et » du 2)
    if t < 8 and (abs(t % 2) < 1e-6 or abs(t % 2 - 0.75) < 1e-6):
        place(drums, kick(soft=True), t, .75); kicks.append(t)
    if step == 0 and zone(t, *GROOVE):
        place(drums, kick(), t); kicks.append(t)
    if step == 0 and beat % 2 == 1 and zone(t, (14, 50), (52, 55)):
        place(drums, clap(), t, .8)
    if step == 2 and zone(t, (2, 8), (10, 50), (52, 55)):
        place(drums, hat(open_=(beat % 4 == 3 and t >= 10)), t, .8 if t >= 10 else .35)
    if step in (1, 3) and zone(t, (4, 8), (18, 30), (38, 50), (52, 55)):
        place(drums, hat(), t, .3 if t >= 10 else .18)
# roulements
for k in range(32):
    t = 50.0 + k * BEAT / 8
    place(drums, snare(), t, .12 + .6 * (k / 32) ** 1.5)
for k in range(8):
    place(drums, snare(), 7.0 + k * BEAT / 4, .1 + .3 * k / 8)
for t in (10.0, 22.0, 38.0, 52.0):
    place(drums, crash(), t, 1.0)

# ---------- basse ----------
for e in range(int(DUR / (BEAT / 2))):
    t = e * BEAT / 2
    if not zone(t, (0, 8), (10, 51), (52, 55), (55, 57)): continue
    notes, root = V[chord_at(t)]
    m = root + (12 if (e % 8 == 7 and t >= 10) else 0)
    n = int(.24 * SR)
    s = additive(mtof(m), n, harm=7, tilt=1.15) * env_ad(n, .004, .11 if t >= 10 else .16)
    cut = 500 + 900 * min(t / 8, 1) if t < 8 else 1100
    place(bass, filt(s, 'lowpass', cut), t, .55 if t >= 10 else .42)
# sous-basse tenue au drop et à la fin
for t0, d in ((10.0, 2.0), (52.0, 2.0), (55.0, 4.5)):
    n = int(d * SR); tt = np.arange(n) / SR
    place(bass, np.sin(2 * np.pi * mtof(V[chord_at(t0)][1] - 12) * tt) * np.exp(-tt * 1.2), t0, .5)

# ---------- nappe ----------
for bar in range(int(DUR // 2)):
    t0 = bar * 2.0
    notes, _ = V[chord_at(t0 + .01)]
    n = int(2.25 * SR); t = np.arange(n) / SR
    e = np.minimum(t / .4, 1) * np.minimum(np.maximum(2.25 - t, 0) / .3, 1)
    s = sum(additive(mtof(m), n, harm=10, tilt=1.4, detune=d) for m in notes for d in (-.0035, .0035))
    if t0 < 8: g, cut = .06 + .012 * bar, 900 + 250 * bar
    elif t0 < 10: g, cut = .09, 2600
    elif t0 >= 55: g, cut = .13, 2800
    else: g, cut = .08, 2300
    if 54 <= t0 < 55: g = .1
    place(pad, filt(s * e, 'lowpass', cut), t0, g)
# accord final tenu (55 → 60)
n = int(5.5 * SR); t = np.arange(n) / SR
s = sum(additive(mtof(m), n, harm=10, tilt=1.4, detune=d) for m in V['F'][0] + [69, 72] for d in (-.003, .003))
place(pad, filt(s * np.minimum(t / .05, 1) * np.exp(-t * .35), 'lowpass', 3200), 55.0, .1)

# ---------- arpège ----------
pattern = [0, 1, 2, 3, 2, 1, 3, 2]
for i in range(int(DUR / (BEAT / 2))):
    t = i * BEAT / 2
    if not zone(t, (2, 8), (10, 51), (52, 55), (55, 58)): continue
    notes, _ = V[chord_at(t)]
    m = notes[pattern[i % 8]] + 12 + (12 if zone(t, (30, 38), (52, 55)) and i % 2 else 0)
    n = int(.5 * SR)
    s = additive(mtof(m), n, harm=7, tilt=1.1, decay=9) * env_ad(n, .002, .22)
    g = .09 if t < 8 else (.07 if t >= 55 else .14)
    place(arp, filt(s, 'lowpass', 1800 if t < 8 else 4200), t, g)

# ---------- mélodie (motif sur les accords) ----------
MOTIF = {'F': [(0, 69, .5), (.5, 72, .5), (1, 74, 1), (2, 72, .5), (2.5, 69, .5), (3, 67, 1)],
         'C': [(0, 67, .5), (.5, 69, .5), (1, 72, 1.5), (3, 64, 1)],
         'Dm': [(0, 69, .5), (.5, 72, .5), (1, 74, 1), (2, 77, 1), (3, 76, 1)],
         'Bb': [(0, 74, 1.5), (1.5, 72, .5), (2, 70, 1), (3, 69, 1)]}
def bell(m, dur):
    n = int((dur * BEAT + .9) * SR)
    s = additive(mtof(m), n, harm=6, tilt=1.3, decay=2.2, ratios=[1, 2, 3, 4.01, 5.02, 6])
    t = np.arange(n) / SR
    s *= (1 + .004 * np.sin(2 * np.pi * 5.5 * t))
    return s * env_ad(n, .004, .45 + dur * .25)
for bar in range(int(DUR // 2)):
    t0 = bar * 2.0
    if not zone(t0, (14, 30), (38, 50), (52, 55)): continue
    c = chord_at(t0 + .01)
    if c not in MOTIF: continue
    up = 12 if t0 >= 52 else 0
    for off, m, d in MOTIF[c]:
        place(lead, bell(m + up, d), t0 + off * BEAT, .2 if t0 < 52 else .26)
d = int(.1875 * SR)
lead_d = lead.copy(); lead_d[d:] += .32 * lead[:-d]; lead_d[2 * d:] += .12 * lead[:-2 * d]
lead = lead_d

# ---------- effets synchronisés ----------
def tick():
    n = int(.05 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 2600 * t) * .6 + filt(rng.standard_normal(n), 'highpass', 5000) * .5) * np.exp(-t * 90)
def pop():
    n = int(.12 * SR); t = np.arange(n) / SR
    return np.sin(2 * np.pi * np.cumsum(520 + 900 * np.exp(-t * 40)) / SR) * np.exp(-t * 35) * .45
def tap():
    n = int(.08 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 1800 * t) * np.exp(-t * 70) + filt(rng.standard_normal(n), 'bandpass', [2000, 6000]) * np.exp(-t * 200) * .4) * .6
def chime():
    n = int(1.2 * SR)
    return (additive(mtof(84), n, harm=4, tilt=2, decay=3) + .6 * additive(mtof(91), n, harm=3, tilt=2, decay=3.5)) * env_ad(n, .003, .5) * .25
def alert():
    out = np.zeros(int(.6 * SR))
    for k, m in enumerate((83, 79)):
        n = int(.25 * SR); s = additive(mtof(m), n, harm=3, tilt=2, decay=6) * env_ad(n, .002, .12)
        out[int(k * .14 * SR):int(k * .14 * SR) + n] += s
    return out * .35
def ring():
    n = int(.45 * SR); t = np.arange(n) / SR
    s = (np.sin(2 * np.pi * 440 * t) + np.sin(2 * np.pi * 480 * t)) * (np.sin(2 * np.pi * 20 * t) > 0)
    return filt(s, 'bandpass', [300, 3000]) * np.minimum(t / .01, 1) * np.minimum((t[-1] - t) / .02, 1) * .16
def whoosh():
    n = int(.55 * SR); t = np.arange(n) / SR; x = t / t[-1]
    bell_ = np.sin(np.pi * x) ** 2
    lo = filt(rng.standard_normal(n), 'bandpass', [300, 1600]); hi = filt(rng.standard_normal(n), 'bandpass', [1600, 6000])
    return (lo * (1 - x) + hi * x) * bell_ * .3
def merge():
    n = int(.35 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 90 * t) * np.exp(-t * 14) + .4 * filt(rng.standard_normal(n), 'lowpass', 1200) * np.exp(-t * 30)) * .6
def riser(dd):
    n = int(dd * SR); t = np.arange(n) / SR; x = t / dd
    noise = rng.standard_normal(n); out = np.zeros(n); seg = 14
    for k in range(seg):
        a, b = k * n // seg, (k + 1) * n // seg
        f = 400 + 7000 * (k / seg) ** 2
        out[a:b] = filt(noise, 'bandpass', [f, min(f * 2.2, 20000)])[a:b]
    sweep = np.sin(2 * np.pi * np.cumsum(200 + 900 * x ** 2) / SR) * .14
    return (out * .35 + sweep) * x ** 2.2
def suck():
    n = int(1.2 * SR); t = np.arange(n) / SR; x = t / t[-1]
    s = filt(rng.standard_normal(n), 'lowpass', 2500) * x ** 3 * .5
    s[-int(.03 * SR):] *= np.linspace(1, 0, int(.03 * SR))
    return s
def impact():
    n = int(2.8 * SR); t = np.arange(n) / SR
    boom = np.sin(2 * np.pi * np.cumsum(36 + 64 * np.exp(-t * 9)) / SR) * np.exp(-t * 2.0)
    return (boom + filt(rng.standard_normal(n), 'highpass', 4500) * np.exp(-t * 2.6) * .25 + filt(rng.standard_normal(n), 'lowpass', 600) * np.exp(-t * 6) * .4) * .9
def hit():
    n = int(1.2 * SR); t = np.arange(n) / SR
    stab = sum(additive(mtof(m), n, harm=8, tilt=1.1, detune=dd) for m in (53, 60, 65, 69, 72) for dd in (-.004, .004)) * np.exp(-t * 3.2) * .07
    k = kick(); return stab + np.pad(k, (0, max(0, n - len(k))))[:n] * .9
def shimmer():
    n = int(2.2 * SR)
    return sum(additive(mtof(m), n, harm=3, tilt=2, decay=1.1) for m in (77, 81, 84, 89)) * env_ad(n, .01, .9) * .09

GEN = {'tick': tick, 'pop': pop, 'tap': tap, 'chime': chime, 'alert': alert, 'ring': ring, 'whoosh': whoosh, 'merge': merge,
       'suck': suck, 'impact': impact, 'hit': hit, 'shimmer': shimmer}
for c in CUES['sfx']:
    sig = riser(c['d']) if c['type'] == 'riser' else GEN[c['type']]()
    start = c['t'] - len(sig) / SR if c['type'] == 'suck' else c['t']  # l'aspiration se termine sur la coupe
    place(sfx, sig, start, .75 if c['type'] in ('tick', 'pop') else 1.0)

# ---------- pompage, silence avant le drop ----------
duck = np.ones(N)
for k in kicks:
    i = int(k * SR); n = int(.35 * SR); t = np.arange(n) / SR
    seg = 1 - .6 * np.exp(-t * 11)
    m = max(0, min(n, N - i)); duck[i:i + m] = np.minimum(duck[i:i + m], seg[:m])
gap = np.ones(N); a, b = int(9.82 * SR), int(10.0 * SR); gap[a:b] = 0.02

ir_n = int(2.0 * SR); ti = np.arange(ir_n) / SR
ir = filt(rng.standard_normal(ir_n) * np.exp(-ti * 3.0), 'lowpass', 6000); ir /= np.sqrt(np.sum(ir ** 2))
def reverb(x, wet): return fftconvolve(x, ir)[: len(x)] * wet

music = drums + bass * duck + pad * duck + arp * (0.55 + 0.45 * duck) + lead
send = pad * .8 + arp * .6 + lead * .6 + sfx * .45 + drums * .06
L = (music + sfx) * gap + reverb(send, .5)
R = (music + sfx) * gap + reverb(np.roll(send, 331), .5)
L += arp * .08 + lead * .05; R -= arp * .08 + lead * .05
mix = np.stack([L, R], 1)[: int(DUR * SR)]
fade = np.ones(len(mix)); fo = int(.8 * SR); fade[-fo:] = np.linspace(1, 0, fo) ** 1.5
mix *= fade[:, None]
mix /= np.max(np.abs(mix)) + 1e-9
mix = np.tanh(mix * 1.5) / np.tanh(1.5) * .9

out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else HERE / 'out' / 'spot-music.wav')
out.parent.mkdir(parents=True, exist_ok=True)
raw = out.with_name(out.stem + '-raw.wav')
with wave.open(str(raw), 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype('<i2').tobytes())
if shutil.which('ffmpeg'):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(raw), '-af', 'loudnorm=I=-14:TP=-1.0:LRA=11', '-ar', str(SR), str(out)], check=True)
    raw.unlink()
else:
    raw.rename(out)
print(out, f'{len(mix) / SR:.2f} s')
