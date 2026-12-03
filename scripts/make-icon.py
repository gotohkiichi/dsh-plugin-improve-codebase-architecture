"""Render assets/icon-180.png from the same geometry as icon.svg."""
from PIL import Image, ImageDraw

S = 4          # supersample factor
N = 180 * S    # canvas
GREEN = (87, 135, 111, 255)
WHITE = (255, 255, 255, 255)

img = Image.new("RGBA", (N, N), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded-square plate
d.rounded_rectangle([0, 0, N - 1, N - 1], radius=int(N * 0.22), fill=GREEN)

# glyph: 3 bars + 1 tall box, mapped from the 36x36 viewBox
u = N / 36.0
lw = int(2.4 * u)
cap = lw // 2


def bar(x1, y1, x2, y2):
    d.line([x1 * u, y1 * u, x2 * u, y2 * u], fill=WHITE, width=lw)
    for x, y in ((x1, y1), (x2, y2)):
        d.ellipse([x * u - cap, y * u - cap, x * u + cap, y * u + cap], fill=WHITE)


for y in (9.5, 16, 22.5):
    bar(4.5, y, 16.5, y)

# the tall box is solid, so "deep" reads at 96px against the thin bars
d.rounded_rectangle([22 * u, 7.5 * u, 31.5 * u, 28.5 * u], radius=2.6 * u, fill=WHITE)

img.resize((180, 180), Image.LANCZOS).save("icon-180.png", optimize=True)
print("wrote icon-180.png")
