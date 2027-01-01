"""Draws the MinutesBoss icon (original artwork: a notepad page with a clock, cut-block look).
Run: python scripts/make-icon.py  ->  assets/icon.png (512) and assets/icon.ico (16-256). Needs Pillow."""
import math, random
from pathlib import Path
from PIL import Image, ImageDraw

S = 2048                      # drawn large, then reduced
GREEN, CREAM, RUST = (28, 70, 54), (244, 235, 214), (190, 84, 48)
rng = random.Random(1223)     # fixed: the same picture every run

def rough(points, wobble):
    """A hand-cut edge: extra points along each side, each nudged a little."""
    out = []
    for (x1, y1), (x2, y2) in zip(points, points[1:] + points[:1]):
        steps = max(2, int(math.hypot(x2 - x1, y2 - y1) / 90))
        for i in range(steps):
            t = i / steps
            out.append((x1 + (x2 - x1) * t + rng.uniform(-wobble, wobble), y1 + (y2 - y1) * t + rng.uniform(-wobble, wobble)))
    return out

def circle(cx, cy, r, wobble, n=72):
    return [(cx + (r + rng.uniform(-wobble, wobble)) * math.cos(2 * math.pi * i / n),
             cy + (r + rng.uniform(-wobble, wobble)) * math.sin(2 * math.pi * i / n)) for i in range(n)]

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((60, 60, S - 60, S - 60), radius=380, fill=GREEN)
# the page, tilted a touch
page = [(520, 330), (1560, 290), (1600, 1730), (480, 1760)]
d.polygon(rough(page, 9), fill=CREAM)
# binding holes along the top
for i in range(5):
    x = 640 + i * 200
    d.polygon(circle(x, 420 - i * 7, 46, 4, 24), fill=GREEN)
# the clock
cx, cy, r = 1040, 930, 330
d.polygon(circle(cx, cy, r, 8), fill=GREEN)
d.polygon(circle(cx, cy, r - 78, 7), fill=CREAM)
def hand(angle_deg, length, width, colour):
    a = math.radians(angle_deg - 90)
    ex, ey = cx + length * math.cos(a), cy + length * math.sin(a)
    px, py = width * math.cos(a + math.pi / 2), width * math.sin(a + math.pi / 2)
    d.polygon(rough([(cx - px, cy - py), (ex - px * .55, ey - py * .55), (ex + px * .55, ey + py * .55), (cx + px, cy + py)], 4), fill=colour)
hand(305, 150, 34, GREEN)     # hour
hand(60, 215, 26, RUST)       # minute
d.polygon(circle(cx, cy, 44, 3, 24), fill=GREEN)
# two written lines: the minutes
for y, x2 in ((1420, 1420), (1570, 1180)):
    d.polygon(rough([(660, y), (x2, y - 12), (x2 + 6, y + 58), (664, y + 70)], 6), fill=GREEN)

out = Path(__file__).resolve().parent.parent / "assets"
out.mkdir(exist_ok=True)
img.resize((512, 512), Image.LANCZOS).save(out / "icon.png")
img.resize((256, 256), Image.LANCZOS).save(out / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("wrote", out / "icon.png", out / "icon.ico")
