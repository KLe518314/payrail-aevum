#!/usr/bin/env python3
"""Rebuild the PayRail 'How it works' slide at 1280x720 with correct text wrapping.

Original demo video's slide truncates step 2 and 4 at the right edge.
This recreates the same slide (same copy, same dark/teal style) with all text visible.
"""
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
BG = (11, 15, 20)
TEAL = (45, 212, 191)
WHITE = (255, 255, 255)
GRAY = (148, 163, 184)
BORDER = (51, 65, 85)

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

def font(path, size):
    return ImageFont.truetype(path, size)

def wrap(draw, text, fnt, max_w):
    words = text.split()
    lines, cur = [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if draw.textlength(trial, font=fnt) <= max_w:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines

img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)

# top teal accent line
d.rectangle([0, 0, W, 4], fill=TEAL)

# left: UI screenshot
ui = Image.open("/home/hatch/workspace/aevum/demo/ui-screenshot.png").convert("RGB")
ui_w = 400
ui_h = int(ui.height * ui_w / ui.width)
ui = ui.resize((ui_w, ui_h), Image.LANCZOS)
ui_x, ui_y = 60, 72
d.rectangle([ui_x - 2, ui_y - 2, ui_x + ui_w + 2, ui_y + ui_h + 2], fill=BORDER)
img.paste(ui, (ui_x, ui_y))

# right column
rx = 520
col_w = 1220 - rx

h_font = font(FONT_BOLD, 54)
d.text((rx, 88), "How it works", font=h_font, fill=WHITE)

steps = [
    "Merchant creates a tUSD8 invoice",
    "Payer sets a per-merchant spend cap",
    "One call settles the invoice",
    "Every payment leaves an on-chain receipt",
]
num_font = font(FONT_BOLD, 30)
txt_font = font(FONT_REG, 30)
y = 200
for i, s in enumerate(steps, 1):
    num = f"{i}."
    d.text((rx, y), num, font=num_font, fill=TEAL)
    num_w = d.textlength(num, font=num_font)
    lines = wrap(d, s, txt_font, col_w - num_w - 16)
    ly = y
    for ln in lines:
        d.text((rx + num_w + 16, ly), ln, font=txt_font, fill=WHITE)
        ly += 40
    y = max(ly + 18, y + 78)

foot_font = font(FONT_REG, 28)
d.text((rx, 610), "No admin  ·  No fees  ·  No custody", font=foot_font, fill=GRAY)

img.save("/tmp/payrail-slide-fixed.png")
print("saved /tmp/payrail-slide-fixed.png", img.size)
