"""Render the ext_aze toolbar icons (crate glyph + Azerbaijan flag band) with Pillow."""
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
S = 1024  # draw large, downsample for smooth edges

INK = (25, 24, 22, 255)
PAPER = (244, 243, 239, 255)
BLUE = (0, 181, 226, 255)
RED = (239, 51, 64, 255)
GREEN = (80, 158, 47, 255)
WHITE = (255, 255, 255, 255)


def star(cx, cy, r_out, r_in, n=8):
    pts = []
    for i in range(n * 2):
        r = r_out if i % 2 == 0 else r_in
        a = math.pi / n * i - math.pi / 2
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def draw(size_hint):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = 40
    radius = 210
    # Dark tile.
    d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=radius, fill=INK)

    # Flag band along the bottom, clipped to the tile's rounded corners.
    band_top = S - pad - 230
    band = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(band)
    h = (S - pad - band_top) / 3
    bd.rectangle([0, band_top, S, band_top + h], fill=BLUE)
    bd.rectangle([0, band_top + h, S, band_top + 2 * h], fill=RED)
    bd.rectangle([0, band_top + 2 * h, S, S], fill=GREEN)
    if size_hint >= 48:
        cx, cy = S / 2 - 18, band_top + 1.5 * h
        bd.ellipse([cx - h * 0.36, cy - h * 0.36, cx + h * 0.36, cy + h * 0.36], fill=WHITE)
        bd.ellipse([cx - h * 0.36 + h * 0.09, cy - h * 0.30, cx + h * 0.30 + h * 0.09, cy + h * 0.30], fill=RED)
        bd.polygon(star(cx + h * 0.45, cy, h * 0.2, h * 0.085), fill=WHITE)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, S - pad, S - pad], radius=radius, fill=255)
    img.paste(band, (0, 0), Image.composite(band, Image.new("RGBA", (S, S)), mask).split()[3])

    # ext_aze glyph: lid + box + handle slot.
    w = 46 if size_hint >= 48 else 64
    left, right = 250, S - 250
    lid_top, lid_bot = 200, 345
    box_bot = band_top - 70
    d.rounded_rectangle([left - 22, lid_top, right + 22, lid_bot], radius=34, outline=PAPER, width=w)
    d.rounded_rectangle([left, lid_bot, right, box_bot], radius=34, outline=PAPER, width=w)
    d.rectangle([left + w, lid_bot - w // 2, right - w, lid_bot + w // 2], fill=INK)
    d.line([left, lid_bot, right, lid_bot], fill=PAPER, width=w)
    slot_y = (lid_bot + box_bot) / 2
    d.rounded_rectangle([S / 2 - 95, slot_y - w / 2, S / 2 + 95, slot_y + w / 2], radius=w / 2, fill=PAPER)
    return img


def main():
    OUT.mkdir(exist_ok=True)
    for size in (16, 32, 48, 128):
        draw(size).resize((size, size), Image.LANCZOS).save(OUT / f"icon{size}.png")
    draw(512).resize((512, 512), Image.LANCZOS).save(OUT / "icon512.png")
    print("icons written to", OUT, file=sys.stderr)


if __name__ == "__main__":
    main()
