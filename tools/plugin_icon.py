"""Render the Live Deck plugin icon (256 px and @2x).

Run with a Python that has Pillow:  .venv/bin/python tools/plugin_icon.py
Writes plugin/io.github.livedeck.sdPlugin/imgs/plugin/marketplace.png and marketplace@2x.png.
"""
import pathlib
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "plugin/io.github.livedeck.sdPlugin/imgs/plugin"
S = 1024


def render():
    img = Image.new("RGB", (S, S))
    d = ImageDraw.Draw(img)
    for y in range(S):                                   # backdrop gradient
        t = y / S
        d.line([(0, y), (S, y)], fill=(int(18 + 4 * t), int(22 - 6 * t), int(40 - 10 * t)))
    for i in range(6):                                   # six dials
        cx, cy = 150 + i * 145, 300
        d.ellipse([cx - 55, cy - 55, cx + 55, cy + 55], outline=(70, 75, 95), width=14)
        d.arc([cx - 55, cy - 55, cx + 55, cy + 55], 135, 135 + 45 * (i + 1), fill=(110, 200, 255), width=14)
    for r in range(2):                                   # key grid
        for c in range(6):
            x, y = 95 + c * 145, 470 + r * 160
            on = (r * 6 + c) % 4 == 0
            d.rounded_rectangle([x, y, x + 110, y + 110], radius=20, fill=(110, 200, 255) if on else (45, 48, 62))
    img = img.filter(ImageFilter.GaussianBlur(3))
    d = ImageDraw.Draw(img)
    d.polygon([(390, 760), (390, 960), (560, 860)], fill=(255, 255, 255))   # play glyph
    d.rounded_rectangle([600, 790, 640, 930], radius=8, fill=(255, 255, 255))
    d.rounded_rectangle([670, 790, 710, 930], radius=8, fill=(255, 255, 255))
    return img


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    img = render()
    img.resize((256, 256), Image.LANCZOS).save(OUT / "marketplace.png")
    img.resize((512, 512), Image.LANCZOS).save(OUT / "marketplace@2x.png")
    print("wrote", OUT / "marketplace.png")
