#!/usr/bin/env python3
"""Generate the starter cover art and social images for Hazik Games Hub."""
from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "assets" / "img"
COVERS = OUT / "covers"
COVERS.mkdir(parents=True, exist_ok=True)
FONT_PATH = ROOT / "scripts" / "Sora.ttf"
if not FONT_PATH.exists():
    FONT_PATH = Path("/scratch/work/Sora.ttf")

W, H = 1200, 675


def font(size: int, weight: int = 800) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(str(FONT_PATH), size)
    try:
        f.set_variation_by_axes([weight])
    except Exception:
        pass
    return f


def gradient(c1: tuple[int, int, int], c2: tuple[int, int, int], c3: tuple[int, int, int] | None = None) -> Image.Image:
    img = Image.new("RGB", (W, H))
    px = img.load()
    for y in range(H):
        t = y / (H - 1)
        if c3 is None:
            a, b = c1, c2
            u = t
        elif t < 0.55:
            a, b = c1, c2
            u = t / 0.55
        else:
            a, b = c2, c3
            u = (t - 0.55) / 0.45
        for x in range(W):
            # subtle horizontal shift for depth
            uu = min(1.0, max(0.0, u + (x / W - 0.5) * 0.12))
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * uu) for i in range(3))
    return img


def glow_layer():
    return Image.new("RGBA", (W, H), (0, 0, 0, 0))


def add_glow(base: Image.Image, layer: Image.Image, radius: int = 38, strength: float = 1.0):
    blurred = layer.filter(ImageFilter.GaussianBlur(radius))
    if strength != 1.0:
        alpha = blurred.getchannel("A").point(lambda a: int(a * strength))
        blurred.putalpha(alpha)
    base.alpha_composite(blurred)
    base.alpha_composite(layer)


def grain(img: Image.Image, amount: int = 10):
    rnd = random.Random(42)
    px = img.load()
    for _ in range(amount * 3500):
        x, y = rnd.randrange(W), rnd.randrange(H)
        r, g, b = px[x, y][:3]
        d = rnd.randint(-18, 18)
        px[x, y] = (max(0, min(255, r + d)), max(0, min(255, g + d)), max(0, min(255, b + d)))


def vignette(img: Image.Image):
    mask = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse((-W * 0.18, -H * 0.25, W * 1.18, H * 1.25), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(120))
    black = Image.new("RGBA", (W, H), (0, 0, 0, 180))
    black.putalpha(mask.point(lambda a: 255 - a))
    img.alpha_composite(black)


def label(img: Image.Image, text: str, fill=(255, 255, 255, 230)):
    d = ImageDraw.Draw(img)
    f = font(22, 650)
    d.text((64, 54), text.upper(), font=f, fill=fill)


def title(img: Image.Image, lines: list[str], x: int = 64, y: int = 470, size: int = 108, accent=(255, 255, 255)):
    d = ImageDraw.Draw(img)
    f = font(size, 800)
    for i, line in enumerate(lines):
        yy = y + i * int(size * 1.02)
        d.text((x + 4, yy + 5), line, font=f, fill=(0, 0, 0, 170))
        d.text((x, yy), line, font=f, fill=accent)


def save(img: Image.Image, slug: str):
    img = img.convert("RGB")
    img.save(COVERS / f"{slug}.webp", "WEBP", quality=88, method=6)
    img.save(COVERS / f"{slug}.jpg", "JPEG", quality=86, optimize=True)


def neon_drift():
    base = gradient((20, 4, 54), (48, 10, 96), (8, 4, 26)).convert("RGBA")
    g = glow_layer()
    d = ImageDraw.Draw(g)
    d.ellipse((760, 40, 1100, 380), fill=(255, 43, 214, 220))
    d.rectangle((0, 0, W, 6), fill=(25, 230, 255, 255))
    add_glow(base, g, 55, 0.95)
    d = ImageDraw.Draw(base)
    # sun stripes
    for i in range(7):
        d.rectangle((770, 230 + i * 20, 1090, 230 + i * 20 + 8), fill=(48, 10, 96, 255))
    # road
    d.polygon([(0, H), (0, 430), (600, 270), (W, 430), (W, H)], fill=(13, 8, 38, 255))
    for lx in (40, 390, 810, 1160):
        d.line((600 + (lx - 600) * 0.18, 300, lx, H), fill=(25, 230, 255, 190), width=5)
    for lx in (380, 820):
        for k in range(6):
            y0 = 315 + k * 70
            y1 = y0 + 34
            x0 = 600 + (lx - 600) * (0.2 + k * 0.15)
            x1 = 600 + (lx - 600) * (0.2 + (k + 0.5) * 0.15)
            d.line((x0, y0, x1, y1), fill=(255, 255, 255, 150), width=8)
    # car
    g = glow_layer()
    dg = ImageDraw.Draw(g)
    dg.rounded_rectangle((548, 520, 652, 640), 18, fill=(25, 230, 255, 255))
    add_glow(base, g, 28, 0.9)
    d = ImageDraw.Draw(base)
    d.rounded_rectangle((570, 535, 630, 575), 10, fill=(5, 8, 24, 255))
    d.rounded_rectangle((570, 595, 630, 620), 8, fill=(5, 8, 24, 255))
    d.rectangle((552, 514, 580, 522), fill=(255, 255, 255, 230))
    d.rectangle((620, 514, 648, 522), fill=(255, 255, 255, 230))
    # traffic car
    d.rounded_rectangle((170, 400, 238, 482), 14, fill=(255, 59, 107, 255))
    d.rounded_rectangle((184, 414, 224, 438), 6, fill=(5, 8, 24, 255))
    label(base, "Hazik Games Hub Original")
    title(base, ["NEON", "DRIFT"], 64, 380, 104, (255, 255, 255))
    d = ImageDraw.Draw(base)
    d.text((70, 605), "ENDLESS ARCADE RACER", font=font(26, 650), fill=(25, 230, 255, 255))
    vignette(base)
    grain(base)
    save(base, "neon-drift")


def block_cascade():
    base = gradient((8, 12, 44), (38, 18, 92), (10, 8, 28)).convert("RGBA")
    rnd = random.Random(7)
    colors = [(34, 211, 238), (250, 204, 21), (167, 139, 250), (251, 113, 133), (52, 211, 153), (249, 115, 22), (96, 165, 250)]
    d = ImageDraw.Draw(base)
    # grid
    for x in range(0, W, 60):
        d.line((x, 0, x, H), fill=(255, 255, 255, 10), width=1)
    for y in range(0, H, 60):
        d.line((0, y, W, y), fill=(255, 255, 255, 10), width=1)
    # stacked blocks right
    for col in range(7):
        for row in range(rnd.randint(3, 9)):
            x = 690 + col * 66
            y = 600 - row * 66
            c = colors[(col * 3 + row * 5) % len(colors)]
            g = glow_layer()
            ImageDraw.Draw(g).rounded_rectangle((x, y, x + 58, y + 58), 12, fill=(*c, 210))
            add_glow(base, g, 14, 0.7)
            d = ImageDraw.Draw(base)
            d.rounded_rectangle((x + 4, y + 4, x + 54, y + 54), 10, fill=(*c, 255))
            d.rounded_rectangle((x + 10, y + 10, x + 48, y + 24), 6, fill=(255, 255, 255, 55))
    # falling piece
    g = glow_layer()
    dg = ImageDraw.Draw(g)
    for dx, dy in ((0, 0), (62, 0), (124, 0), (62, -62)):
        dg.rounded_rectangle((470 + dx, 110 + dy, 528 + dx, 168 + dy), 12, fill=(250, 204, 21, 255))
    add_glow(base, g, 26, 0.85)
    label(base, "Hazik Games Hub Original")
    title(base, ["BLOCK", "CASCADE"], 64, 390, 98, (255, 255, 255))
    ImageDraw.Draw(base).text((70, 608), "FALLING BLOCK PUZZLE", font=font(26, 650), fill=(250, 204, 21, 255))
    vignette(base)
    grain(base)
    save(base, "block-cascade")


def orbit_guard():
    base = gradient((3, 10, 28), (8, 34, 82), (2, 5, 16)).convert("RGBA")
    rnd = random.Random(11)
    d = ImageDraw.Draw(base)
    for _ in range(220):
        x, y = rnd.randrange(W), rnd.randrange(H)
        r = rnd.choice([1, 1, 1, 2, 2, 3])
        d.ellipse((x, y, x + r, y + r), fill=(255, 255, 255, rnd.randint(90, 230)))
    # planet
    g = glow_layer()
    ImageDraw.Draw(g).ellipse((700, -160, 1280, 420), fill=(56, 189, 248, 190))
    add_glow(base, g, 60, 0.75)
    d = ImageDraw.Draw(base)
    d.ellipse((760, -110, 1240, 370), fill=(11, 38, 92, 255), outline=(125, 211, 252, 255), width=6)
    d.arc((700, 30, 1320, 300), 190, 350, fill=(125, 211, 252, 180), width=10)
    # meteors
    for cx, cy, rr in ((820, 220, 54), (1040, 360, 36), (700, 410, 28), (940, 510, 24)):
        g = glow_layer()
        ImageDraw.Draw(g).ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=(251, 146, 60, 230))
        add_glow(base, g, 24, 0.8)
        d = ImageDraw.Draw(base)
        pts = []
        for i in range(9):
            a = i / 9 * math.tau
            rad = rr * (0.82 + (i % 3) * 0.09)
            pts.append((cx + math.cos(a) * rad, cy + math.sin(a) * rad))
        d.polygon(pts, fill=(251, 146, 60, 255), outline=(254, 215, 170, 255))
        d.ellipse((cx - rr * 0.35, cy - rr * 0.4, cx - rr * 0.1, cy - rr * 0.15), fill=(124, 45, 18, 255))
    # ship
    g = glow_layer()
    dg = ImageDraw.Draw(g)
    dg.polygon([(560, 560), (620, 660), (560, 632), (500, 660)], fill=(125, 211, 252, 255))
    add_glow(base, g, 28, 0.9)
    d = ImageDraw.Draw(base)
    d.polygon([(560, 575), (600, 640), (560, 622), (520, 640)], fill=(224, 242, 254, 255))
    d.polygon([(560, 592), (578, 630), (560, 622), (542, 630)], fill=(14, 165, 233, 255))
    for bx in (540, 580):
        d.rectangle((bx - 3, 500, bx + 3, 540), fill=(217, 249, 157, 255))
    label(base, "Hazik Games Hub Original")
    title(base, ["ORBIT", "GUARD"], 64, 380, 106, (255, 255, 255))
    ImageDraw.Draw(base).text((70, 608), "ARCADE SPACE SHOOTER", font=font(26, 650), fill=(125, 211, 252, 255))
    vignette(base)
    grain(base)
    save(base, "orbit-guard")


def pixel_quest():
    base = gradient((38, 14, 84), (124, 58, 237), (251, 146, 60)).convert("RGBA")
    d = ImageDraw.Draw(base)
    # pixel sun
    for y in range(100, 300, 20):
        for x in range(900, 1100, 20):
            if (x - 1000) ** 2 + (y - 200) ** 2 < 92 ** 2:
                d.rectangle((x, y, x + 19, y + 19), fill=(253, 230, 138, 255))
    # pixel mountains
    for i, (mx, mh, col) in enumerate(((60, 150, (59, 31, 110)), (300, 210, (42, 21, 82)), (560, 160, (59, 31, 110)), (760, 120, (42, 21, 82)))):
        step = 30
        for k in range(0, mh, step):
            half = (k + step) * 2.2
            d.rectangle((mx - half, 560 - k, mx + half, 560 - k + step - 1), fill=col)
    # ground
    for x in range(0, W, 30):
        d.rectangle((x, 560, x + 29, 590), fill=(76, 29, 149, 255))
        d.rectangle((x, 560, x + 29, 568), fill=(167, 139, 250, 255))
        d.rectangle((x, 590, x + 29, H), fill=(34, 17, 70, 255))
    # coins
    for i, (cx, cy) in enumerate(((820, 420), (860, 380), (900, 420), (940, 380))):
        d.rectangle((cx - 10, cy - 10, cx + 10, cy + 10), fill=(253, 224, 71, 255))
        d.rectangle((cx - 5, cy - 5, cx + 5, cy + 5), fill=(245, 158, 11, 255))
    # flag
    d.rectangle((1010, 420, 1020, 560), fill=(229, 231, 235, 255))
    d.polygon([(1020, 424), (1080, 448), (1020, 472)], fill=(251, 191, 36, 255))
    # hero
    d.rectangle((720, 500, 760, 528), fill=(34, 211, 238, 255))
    d.rectangle((728, 472, 752, 500), fill=(253, 230, 138, 255))
    d.rectangle((742, 482, 748, 488), fill=(15, 23, 42, 255))
    d.rectangle((720, 528, 734, 560), fill=(17, 24, 39, 255))
    d.rectangle((746, 528, 760, 560), fill=(17, 24, 39, 255))
    label(base, "Hazik Games Hub Original")
    title(base, ["PIXEL", "QUEST"], 64, 350, 108, (255, 255, 255))
    ImageDraw.Draw(base).text((70, 602), "RETRO PLATFORM ADVENTURE", font=font(26, 650), fill=(253, 230, 138, 255))
    vignette(base)
    grain(base)
    save(base, "pixel-quest")


def memory_match():
    base = gradient((7, 11, 28), (23, 37, 84), (7, 11, 28)).convert("RGBA")
    d = ImageDraw.Draw(base)
    symbols = ["★", "●", "▲", "◆", "✦", "♥", "✚", "◈"]
    colors = [(56, 189, 248), (167, 139, 250), (251, 113, 133), (52, 211, 153), (250, 204, 21), (251, 146, 60), (34, 211, 238), (244, 114, 182)]
    f = font(86, 800)
    for i in range(8):
        col, row = i % 4, i // 4
        x, y = 660 + col * 126, 110 + row * 150
        c = colors[i]
        g = glow_layer()
        ImageDraw.Draw(g).rounded_rectangle((x, y, x + 108, y + 132), 18, fill=(*c, 170))
        add_glow(base, g, 16, 0.65)
        d = ImageDraw.Draw(base)
        d.rounded_rectangle((x, y, x + 108, y + 132), 18, fill=(12, 22, 54, 255), outline=(*c, 255), width=3)
        d.text((x + 54, y + 66), symbols[i], font=f, fill=(*c, 255), anchor="mm")
    # extra floating cards
    for (x, y, c) in ((690, 430, (56, 189, 248)), (830, 450, (244, 114, 182)), (970, 420, (250, 204, 21))):
        d.rounded_rectangle((x, y, x + 100, y + 124), 16, fill=(10, 18, 46, 255), outline=(*c, 255), width=3)
        d.text((x + 50, y + 62), "?", font=font(64, 800), fill=(*c, 255), anchor="mm")
    label(base, "Hazik Games Hub Original")
    title(base, ["MEMORY", "MATCH"], 64, 350, 104, (255, 255, 255))
    ImageDraw.Draw(base).text((70, 602), "CASUAL BRAIN PUZZLE", font=font(26, 650), fill=(147, 197, 253, 255))
    vignette(base)
    grain(base)
    save(base, "memory-match")


def snake_run():
    base = gradient((3, 18, 12), (6, 58, 38), (3, 12, 9)).convert("RGBA")
    d = ImageDraw.Draw(base)
    for x in range(0, W, 45):
        d.line((x, 0, x, H), fill=(74, 222, 128, 20), width=1)
    for y in range(0, H, 45):
        d.line((0, y, W, y), fill=(74, 222, 128, 20), width=1)
    # snake path
    pts = [(560, 250), (650, 250), (740, 250), (740, 340), (830, 340), (920, 340), (1010, 340), (1010, 250), (1100, 250)]
    g = glow_layer()
    dg = ImageDraw.Draw(g)
    for (x, y) in pts:
        dg.rounded_rectangle((x - 36, y - 36, x + 36, y + 36), 16, fill=(74, 222, 128, 235))
    add_glow(base, g, 22, 0.8)
    d = ImageDraw.Draw(base)
    for i, (x, y) in enumerate(pts):
        f = i / len(pts)
        c = (187, 247, 208) if i == len(pts) - 1 else (int(34 + 80 * f), int(197 - 40 * f), int(94 + 30 * f))
        d.rounded_rectangle((x - 32, y - 32, x + 32, y + 32), 14, fill=c)
        if i == len(pts) - 1:
            d.ellipse((x - 14, y - 14, x - 4, y - 4), fill=(5, 46, 22))
            d.ellipse((x + 6, y - 14, x + 16, y - 4), fill=(5, 46, 22))
    # fruit
    g = glow_layer()
    ImageDraw.Draw(g).ellipse((930, 140, 1010, 220), fill=(251, 113, 133, 240))
    add_glow(base, g, 30, 0.9)
    d = ImageDraw.Draw(base)
    d.ellipse((940, 150, 1000, 210), fill=(251, 113, 133, 255))
    d.ellipse((952, 162, 970, 180), fill=(254, 205, 211, 255))
    label(base, "Hazik Games Hub Original")
    title(base, ["SNAKE", "RUN"], 64, 380, 110, (255, 255, 255))
    ImageDraw.Draw(base).text((70, 606), "CLASSIC ARCADE REFLEX", font=font(26, 650), fill=(134, 239, 172, 255))
    vignette(base)
    grain(base)
    save(base, "snake-run")


def og_image():
    base = gradient((10, 7, 30), (34, 16, 74), (8, 6, 24)).convert("RGBA")
    g = glow_layer()
    dg = ImageDraw.Draw(g)
    dg.ellipse((760, 40, 1100, 380), fill=(124, 58, 237, 210))
    dg.ellipse((900, 240, 1180, 520), fill=(6, 182, 212, 160))
    add_glow(base, g, 70, 0.9)
    d = ImageDraw.Draw(base)
    d.text((70, 90), "HAZIK GAMES HUB", font=font(30, 700), fill=(34, 211, 238, 255))
    d.text((70, 180), "FREE GAME", font=font(112, 800), fill=(255, 255, 255, 255))
    d.text((70, 300), "DOWNLOADS", font=font(112, 800), fill=(255, 255, 255, 255))
    d.text((74, 450), "Android · PC · Web · Original indie drops", font=font(34, 550), fill=(203, 213, 225, 255))
    d.text((74, 530), "Created by Hazik Altaf", font=font(28, 650), fill=(167, 139, 250, 255))
    # card stack right
    for i, (slug, dx, dy, rot) in enumerate((("orbit-guard", 0, 0, 0), ("neon-drift", 80, 70, 0), ("pixel-quest", 160, 140, 0))):
        p = COVERS / f"{slug}.webp"
        if not p.exists():
            continue
        im = Image.open(p).convert("RGBA").resize((420, 236), Image.LANCZOS)
        mask = Image.new("L", im.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, 419, 235), 22, fill=255)
        im.putalpha(mask)
        base.alpha_composite(im, (700 + dx, 90 + dy))
    base.convert("RGB").save(OUT / "og-image.jpg", "JPEG", quality=88, optimize=True)
    base.convert("RGB").save(OUT / "og-image.webp", "WEBP", quality=88, method=6)


if __name__ == "__main__":
    neon_drift()
    block_cascade()
    orbit_guard()
    pixel_quest()
    memory_match()
    snake_run()
    og_image()
    print("covers written to", COVERS)
