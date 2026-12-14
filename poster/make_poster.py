"""Leht's Travel poster (style B). Usage:
python3 make_poster.py photo.jpg out.jpg "BATAD" "IFUGAO · RICE TERRACES" "MAY 8–9, 2027" "2D1N small-group joiner tour" "From ₱4,999"
The bottom panel colour is taken from the photo (darkened so white text stays readable).
Logo: small, lower right. Payment logos (GCash, Mastercard, Visa, JCB) lower left, no white boxes."""
import sys, colorsys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

import os
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'assets') + '/'
G = os.environ.get('POPPINS_DIR', '/usr/share/fonts/truetype/google-fonts/')
def P(n, s): return ImageFont.truetype(G + n, s)
def N(s): return ImageFont.truetype(os.environ.get('INTER_BOLD', '/usr/share/fonts/opentype/inter/Inter-Bold.otf'), s)
W, H, PH = 1080, 1350, 890

def cover(im, w, h, fy=0.5):
    r = max(w / im.width, h / im.height)
    im = im.resize((int(im.width * r) + 1, int(im.height * r) + 1), Image.LANCZOS)
    x = (im.width - w) // 2; y = int((im.height - h) * fy)
    return im.crop((x, y, x + w, y + h))

def panel_colour(photo):
    """Most common saturated hue in the photo, darkened for white text."""
    a = np.array(photo.resize((120, 100))).reshape(-1, 3) / 255
    hsv = np.array([colorsys.rgb_to_hsv(*p) for p in a])
    sat = hsv[hsv[:, 1] > 0.25]
    if len(sat) < 50:
        return (12, 70, 66), 0.47
    hist, edges = np.histogram(sat[:, 0], bins=24, range=(0, 1), weights=sat[:, 1])
    h = (edges[hist.argmax()] + edges[hist.argmax() + 1]) / 2
    # snap to a deep, brand-friendly shade so it never looks muddy
    best = min(PALETTE, key=lambda c: min(abs(c[1] - h), 1 - abs(c[1] - h)))
    return best[0], best[1]

PALETTE = [((12, 70, 66), 0.17),   # teal: foliage, rice fields (photo greens read yellow-green)
           ((12, 70, 66), 0.45),   # teal: sea-green, turquoise water
           ((16, 48, 82), 0.58),   # navy (sea, sky)
           ((48, 30, 82), 0.72),   # indigo (night, lavender)
           ((70, 22, 64), 0.85),   # plum (flowers, pink sunsets)
           ((86, 22, 38), 0.97),   # burgundy (red, autumn)
           ((104, 44, 22), 0.04),  # terracotta (desert, orange sunsets)
           ((92, 62, 20), 0.085)]   # deep amber (sand, golden hour)

def accent(hue):
    # orange price, unless the panel itself is orange/red/yellow -> pale gold
    return (255, 236, 170) if hue < 0.13 or hue > 0.94 else (255, 176, 96)

def build(photo_path, out, title, sub, dates, line, price, per='per person', fy=0.5, ty=540, panel=None):
    photo = Image.open(photo_path).convert('RGB')
    top = cover(photo, W, PH, float(fy))
    col, hue = panel_colour(top)
    if panel:
        col, hue = next((c for c in PALETTE if c[0] == tuple(panel)), (tuple(panel), 0.5))
    B = Image.new('RGBA', (W, H), col + (255,))
    B.paste(top.convert('RGBA'), (0, 0))
    ov = Image.new('RGBA', (W, PH), (0, 0, 0, 0)); od = ImageDraw.Draw(ov)
    for y in range(PH):
        od.line((0, y, W, y), fill=(0, 0, 0, int(130 * (1 - y / PH) ** 1.2)))
    # soft blend from photo into panel
    for y in range(PH - 120, PH):
        od.line((0, y, W, y), fill=col + (int(255 * ((y - (PH - 120)) / 120) ** 2),))
    B.alpha_composite(ov, (0, 0)); d = ImageDraw.Draw(B)
    size = 230
    while d.textlength(title, font=P('Poppins-Bold.ttf', size)) > W - 100: size -= 6
    from PIL import ImageFilter
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0)); sd = ImageDraw.Draw(sh)
    sd.text((W // 2, ty), title, font=P('Poppins-Bold.ttf', size), fill=(0, 0, 0, 200), anchor='mm')
    sd.text((W // 2, ty + 160), sub, font=P('Poppins-Bold.ttf', 40), fill=(0, 0, 0, 220), anchor='mm')
    B.alpha_composite(sh.filter(ImageFilter.GaussianBlur(14))); d = ImageDraw.Draw(B)
    d.text((W // 2, ty), title, font=P('Poppins-Bold.ttf', size), fill='white', anchor='mm')
    d.text((W // 2, ty + 160), sub, font=P('Poppins-Bold.ttf', 40), fill=(255, 255, 255, 235), anchor='mm')
    d.text((70, 935), dates, font=P('Poppins-Bold.ttf', 60), fill='white')
    d.text((70, 1012), line, font=P('Poppins-Medium.ttf', 36), fill=(255, 255, 255, 220))
    if price:
        d.text((70, 1058), price, font=N(80), fill=accent(hue))
        pw = d.textlength(price, font=N(80))
        d.text((70 + pw + 24, 1128), per, font=P('Poppins-Medium.ttf', 32), fill=(255, 255, 255, 215), anchor='ls')
    d.text((W - 50, 950), 'lehtstravel.com', font=P('Poppins-Medium.ttf', 30), fill=(255, 255, 255, 215), anchor='ra')
    d.text((70, 1196), 'WE ACCEPT', font=P('Poppins-Bold.ttf', 22), fill=(255, 255, 255, 170))
    x = 70
    for k, h in [('gcash', 64), ('mc', 56), ('visa', 44), ('jcb', 64)]:
        i = Image.open(HERE + f'pay-{k}.png'); i = i.resize((int(i.width * h / i.height), h), Image.LANCZOS)
        B.alpha_composite(i, (x, 1236 + (64 - h) // 2)); x += i.width + 34
    logo = Image.open(HERE + 'logo-sticker.png'); lw = 210
    lg = logo.resize((lw, int(lw * logo.height / logo.width)), Image.LANCZOS)
    B.alpha_composite(lg, (W - 50 - lw, H - lg.height - 34))
    B.convert('RGB').save(out, quality=92)

if __name__ == '__main__':
    build(*sys.argv[1:])
