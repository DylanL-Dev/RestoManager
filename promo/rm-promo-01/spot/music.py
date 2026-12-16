"""RM-PROMO-01 — bande-son originale du spot (synthèse procédurale, aucune musique sous licence).

Usage : python3 -I promo/rm-promo-01/spot/music.py [sortie.wav]
Dépendances : numpy, scipy.  Tempo 120 BPM, 30 s, F – C – Dm – Bb, 48 kHz stéréo.
Les effets (tic, pop, whoosh, tap, impact…) suivent cues.js, partagé avec l'image.
"""
import json, pathlib, sys
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

SR = 48000
HERE = pathlib.Path(__file__).resolve().parent
CUES = json.loads((HERE / 'cues.js').read_text().split('=', 1)[1].rstrip().rstrip(';'))
DUR = CUES['duration']
BEAT = 60 / CUES['bpm']
N = int(SR * (DUR + 2.5))  # queue de réverbération, coupée au fondu final
rng = np.random.default_rng(2026)

def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def bus(): return np.zeros(N)
def env_ad(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(t / max(a, 1e-4), 1) * np.exp(-t / d)
def place(dst, sig, t, gain=1.0):
    i = int(t * SR)
    if i >= len(dst): return
    sig = sig[: len(dst) - i]
    dst[i:i + len(sig)] += sig * gain
def filt(sig, kind, f, order=2):
    sos = butter(order, f, btype=kind, fs=SR, output='sos')
    return sosfilt(sos, sig)
def additive(freq, n, harm=8, tilt=1.0, decay=None, detune=0.0):
    t = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, harm + 1):
        if freq * k > SR / 2.2: break
        ph = rng.uniform(0, 2 * np.pi)
        a = 1 / k ** tilt
        e = np.exp(-t * decay * k ** 0.7) if decay else 1
        out += a * e * np.sin(2 * np.pi * freq * k * (1 + detune) * t + ph)
    return out

CHORDS = {'F': ([53, 57, 60, 65], 41), 'C': ([52, 55, 60, 64], 36), 'Dm': ([50, 57, 62, 65], 38), 'Bb': ([50, 53, 58, 62], 34)}
PROG = ['F', 'C', 'Dm', 'Bb']
def chord_at(bar):
    return 'F' if bar >= 13 else PROG[bar % 4]

drums, bass, pad, pluck, sfx = bus(), bus(), bus(), bus(), bus()
kicks = []

# --- batterie ---
def kick():
    n = int(.45 * SR); t = np.arange(n) / SR
    f = 45 + 110 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t * 7) + .15 * filt(rng.standard_normal(n), 'highpass', 3000) * np.exp(-t * 120)
def clap():
    n = int(.3 * SR); t = np.arange(n) / SR
    e = sum(np.exp(-np.maximum(t - o, 0) * 60) * (t >= o) for o in (0, .011, .022)) + .6 * np.exp(-t * 14)
    return filt(rng.standard_normal(n), 'bandpass', [900, 4500]) * e * .5
def hat(open_=False):
    n = int((.25 if open_ else .06) * SR); t = np.arange(n) / SR
    return filt(rng.standard_normal(n), 'highpass', 7000) * np.exp(-t * (14 if open_ else 70)) * .35

groove_on = lambda t: 4.0 <= t < 24.0 or 26.0 <= t < 29.0
for i in range(int(DUR / BEAT * 4)):
    t = i * BEAT / 4
    step = i % 4
    if step == 0 and groove_on(t):
        place(drums, kick(), t); kicks.append(t)
    if step == 0 and int(t / BEAT) % 2 == 1 and 4.0 <= t < 24.0:
        place(drums, clap(), t, .8)
    if step == 2 and (2.0 <= t < 24.0 or 26.0 <= t < 29.0):
        place(drums, hat(open_=(int(t / BEAT) % 4 == 3)), t, .9 if t >= 4 else .5)
    if step in (1, 3) and 8.0 <= t < 24.0:
        place(drums, hat(), t, .35)
# roulement de caisse avant le drop
for k in range(16):
    t = 3.0 + k * BEAT / 8
    place(drums, clap(), t, .12 + .5 * k / 16)

# --- basse (croches) ---
for bar in range(15):
    notes, root = CHORDS[chord_at(bar)]
    for e in range(8):
        t = bar * 2 + e * BEAT
        if not (4.0 <= t < 24.0 or 26.0 <= t < 28.0): continue
        m = root + (12 if e % 4 == 3 else 0)
        n = int(.24 * SR)
        s = additive(mtof(m), n, harm=6, tilt=1.2) * env_ad(n, .004, .12)
        place(bass, filt(s, 'lowpass', 900), t, .55)

# --- nappe (accords tenus) ---
for bar in range(15):
    notes, _ = CHORDS[chord_at(bar)]
    if 24 <= bar * 2 < 26: notes = notes  # pause rythmique : la nappe reste
    n = int(2.2 * SR); t = np.arange(n) / SR
    e = np.minimum(t / .35, 1) * np.minimum(np.maximum(2.2 - t, 0) / .3, 1)
    s = sum(additive(mtof(m), n, harm=10, tilt=1.4, detune=d) for m in notes for d in (-.003, .003))
    g = .07 if bar * 2 < 4 else .09
    if bar >= 13: g = .12
    place(pad, filt(s * e, 'lowpass', 2200 if bar * 2 >= 4 else 1200), bar * 2, g)

# --- arpège pincé (doubles croches) ---
pattern = [0, 1, 2, 3, 2, 1, 3, 2]
for i in range(int(DUR / (BEAT / 2))):
    t = i * BEAT / 2
    bar = int(t // 2)
    if not (2.0 <= t < 24.0 or 26.0 <= t < 29.5): continue
    notes, _ = CHORDS[chord_at(bar)]
    m = notes[pattern[i % 8]] + 12 + (12 if 16 <= t < 24 and i % 2 else 0)
    n = int(.5 * SR)
    s = additive(mtof(m), n, harm=7, tilt=1.1, decay=9)
    cutoff = 900 + 3200 * min(max((t - 2) / 2, 0), 1) if t < 4 else 4200
    g = .16 if t >= 4 else .1
    place(pluck, filt(s * env_ad(n, .002, .25), 'lowpass', cutoff), t, g)

# --- effets synchronisés à l'image ---
def tick():
    n = int(.05 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 2600 * t) * .6 + filt(rng.standard_normal(n), 'highpass', 5000) * .5) * np.exp(-t * 90)
def pop():
    n = int(.12 * SR); t = np.arange(n) / SR
    f = 500 + 900 * np.exp(-t * 40)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 35) * .5
def tap():
    n = int(.08 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 1800 * t) * np.exp(-t * 70) + filt(rng.standard_normal(n), 'bandpass', [2000, 6000]) * np.exp(-t * 200) * .4) * .6
def chime():
    n = int(1.2 * SR)
    return (additive(mtof(84), n, harm=4, tilt=2, decay=3) + .6 * additive(mtof(91), n, harm=3, tilt=2, decay=3.5)) * env_ad(n, .003, .5) * .25
def whoosh():
    n = int(.55 * SR); t = np.arange(n) / SR
    bell = np.sin(np.pi * t / t[-1]) ** 2
    lo = filt(rng.standard_normal(n), 'bandpass', [300, 1600]); hi = filt(rng.standard_normal(n), 'bandpass', [1600, 6000])
    x = t / t[-1]
    return (lo * (1 - x) + hi * x) * bell * .32
def merge():
    n = int(.35 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 90 * t) * np.exp(-t * 14) + .4 * filt(rng.standard_normal(n), 'lowpass', 1200) * np.exp(-t * 30)) * .6
def riser(d):
    n = int(d * SR); t = np.arange(n) / SR
    x = t / d
    noise = rng.standard_normal(n)
    out = np.zeros(n); seg = 12
    for k in range(seg):
        a, b = k * n // seg, (k + 1) * n // seg
        f = 400 + 7000 * (k / seg) ** 2
        out[a:b] = filt(noise, 'bandpass', [f, min(f * 2.2, 20000)])[a:b]
    sweep = np.sin(2 * np.pi * np.cumsum(200 + 800 * x ** 2) / SR) * .15
    return (out * .35 + sweep) * x ** 2.2
def impact():
    n = int(2.5 * SR); t = np.arange(n) / SR
    boom = np.sin(2 * np.pi * np.cumsum(38 + 60 * np.exp(-t * 9)) / SR) * np.exp(-t * 2.2)
    crash = filt(rng.standard_normal(n), 'highpass', 4500) * np.exp(-t * 2.8) * .25
    body = filt(rng.standard_normal(n), 'lowpass', 600) * np.exp(-t * 6) * .4
    return (boom + crash + body) * .9
def shimmer():
    n = int(2.0 * SR)
    return sum(additive(mtof(m), n, harm=3, tilt=2, decay=1.2) for m in (77, 81, 84, 89)) * env_ad(n, .01, .9) * .09

GEN = {'tick': tick, 'pop': pop, 'tap': tap, 'chime': chime, 'whoosh': whoosh, 'merge': merge, 'impact': impact, 'shimmer': shimmer}
for c in CUES['sfx']:
    sig = riser(c['d']) if c['type'] == 'riser' else GEN[c['type']]()
    place(sfx, sig, c['t'], .8 if c['type'] in ('tick', 'pop') else 1.0)

# --- compression latérale (pompage sur la grosse caisse) ---
duck = np.ones(N)
for k in kicks:
    i = int(k * SR); n = int(.35 * SR); t = np.arange(n) / SR
    seg = 1 - .65 * np.exp(-t * 11)
    duck[i:i + n] = np.minimum(duck[i:i + n], seg[: max(0, min(n, N - i))])

# --- réverbération (réponse impulsionnelle synthétique) ---
ir_n = int(1.9 * SR); ti = np.arange(ir_n) / SR
ir = rng.standard_normal(ir_n) * np.exp(-ti * 3.2)
ir = filt(ir, 'lowpass', 6000); ir /= np.sqrt(np.sum(ir ** 2))
def reverb(x, wet): return fftconvolve(x, ir)[: len(x)] * wet

music = drums + bass * duck + pad * duck + pluck * (0.6 + 0.4 * duck)
send = pad * .8 + pluck * .7 + sfx * .5 + drums * .08
L = music + sfx + reverb(send, .55)
R = music + sfx + reverb(np.roll(send, 331), .55)
# légère largeur stéréo pour l'arpège
L += pluck * .08; R -= pluck * .08
mix = np.stack([L, R], 1)[: int(DUR * SR)]
fade = np.ones(len(mix)); fo = int(1.2 * SR); fade[-fo:] = np.linspace(1, 0, fo) ** 1.5
mix *= fade[:, None]
mix /= np.max(np.abs(mix)) + 1e-9
mix = np.tanh(mix * 1.6) / np.tanh(1.6) * .92

out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else HERE / 'out' / 'spot-music.wav')
out.parent.mkdir(parents=True, exist_ok=True)
pcm = (mix * 32767).astype('<i2')
import wave
with wave.open(str(out), 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print(out, f'{len(mix) / SR:.2f} s')
