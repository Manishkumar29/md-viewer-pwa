"""Generate the PWA icons. Run: python tools/make_icons.py

Installed apps need real PNG icons (192px and 512px). This script draws them
locally with Pillow so you don't need any design tool.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"
OUT.mkdir(exist_ok=True)

BG = (79, 70, 229)      # indigo-600
BG_DARK = (49, 46, 129)
FG = (255, 255, 255)


def font(size: int):
    for candidate in (
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ):
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default()


def draw(size: int, maskable: bool = False) -> Image.Image:
    img = Image.new("RGB", (size, size), BG)
    d = ImageDraw.Draw(img)

    # subtle darker corner for depth
    d.polygon([(size, 0), (size, size), (0, size)], fill=BG_DARK)

    pad = size * (0.18 if maskable else 0.12)
    r = size * 0.10
    d.rounded_rectangle(
        (pad, pad, size - pad, size - pad),
        radius=r,
        fill=FG,
    )

    text = "MD"
    f = font(int(size * 0.20))
    box = d.textbbox((0, 0), text, font=f)
    tw, th = box[2] - box[0], box[3] - box[1]
    d.text(
        ((size - tw) / 2 - box[0], (size - th) / 2 - box[1] - size * 0.02),
        text,
        font=f,
        fill=BG,
    )
    return img


for size in (192, 512):
    draw(size).save(OUT / f"icon-{size}.png")
draw(512, maskable=True).save(OUT / "icon-maskable-512.png")
print("icons written to", OUT)
