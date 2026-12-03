#!/usr/bin/env python3
"""Rebuild the PayRail title card at 1280x720 (same copy/style as the original)."""
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
BG = (11, 15, 20)
TEAL = (45, 212, 191)
WHITE = (255, 255, 255)
GRAY = (148, 163, 184)

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)
d.rectangle([0, 0, W, 4], fill=TEAL)

def centered(y, text, fnt, fill):
    w = d.textlength(text, font=fnt)
    d.text(((W - w) / 2, y), text, font=fnt, fill=fill)

centered(230, "PayRail", ImageFont.truetype(FONT_BOLD, 110), WHITE)
centered(370, "Agent-ready tUSD8 invoicing on QDay Aevum testnet",
         ImageFont.truetype(FONT_REG, 32), TEAL)
centered(430, "Aevum Builder Challenge #1  ·  QDay Aevum testnet (chain 44005)",
         ImageFont.truetype(FONT_REG, 26), GRAY)

img.save("/tmp/payrail-title-fixed.png")
print("saved /tmp/payrail-title-fixed.png", img.size)
