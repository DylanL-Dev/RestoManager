"""RM-PROMO-01 film — prépare les images du film à partir des captures (aucune retouche du contenu) :
découpes nettes (crops), écrans d'appareils redimensionnés pour la 4K, images de l'accéléré de prévision.
Usage : python3 -I promo/rm-promo-01/film/assets.py
"""
import json, pathlib
from PIL import Image
HERE = pathlib.Path(__file__).resolve().parent
SRC = [HERE / 'captures', HERE.parent / 'spot' / 'captures-hd']
OUT = HERE / 'assets'; OUT.mkdir(exist_ok=True)
CFG = json.loads((HERE / 'crops.js').read_text().split('=', 1)[1].rstrip().rstrip(';'))

def base(name):
    if name.startswith(('pc-', 'rec-')): return 1440
    if name.startswith(('ph-', 'pub-', 'book-')): return 390
    return 1280
def load(name):
    for d in SRC:
        p = d / (name + '.png')
        if p.exists(): return Image.open(p).convert('RGB')
    raise FileNotFoundError(name)
def cut(img, name, box):
    k = img.width / base(name)
    x0, y0, x1, y1 = [round(v * k) for v in box]
    return img.crop((x0, y0, x1, y1))

made = []
for key, (name, box) in CFG['crops'].items():
    cut(load(name), name, box).save(OUT / f'{key}.png', optimize=True); made.append(key)
for key, (name, trim, width) in CFG['screens'].items():
    img = load(name); B = base(name)
    ratio = {1280: 800 / 1280, 1440: 900 / 1440, 390: 844 / 390}[B]
    if trim:
        x0, y0, x1 = trim; k = img.width / B
        w = (x1 - x0) * k; h = w * ratio
        img = img.crop((round(x0 * k), round(y0 * k), round(x1 * k), round(y0 * k + h)))
    h = round(width * img.height / img.width)
    img.resize((width, h), Image.LANCZOS).save(OUT / f'screen-{key}.png', optimize=True); made.append('screen-' + key)
fc = CFG['forecast']
for t in range(fc['from'], fc['to'] + 1, fc['step']):
    name = f'fc-{t // 60:02d}{t % 60:02d}'
    img = load(name)
    for part in ('plan', 'bar', 'kpi'):
        cut(img, name, fc[part]).save(OUT / f'{name}-{part}.png', optimize=True)
    made.append(name)
print(len(made), 'images →', OUT)
