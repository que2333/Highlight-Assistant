from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets" / "app-icon-source.png"
SCALE = 4


def cubic(start, control_one, control_two, end):
    points = []
    for step in range(101):
        progress = step / 100
        remaining = 1 - progress
        points.append(tuple(
            remaining ** 3 * start[axis]
            + 3 * remaining ** 2 * progress * control_one[axis]
            + 3 * remaining * progress ** 2 * control_two[axis]
            + progress ** 3 * end[axis]
            for axis in range(2)
        ))
    return points


image = Image.open(SOURCE).convert("RGBA")
if image.size != (1024, 1536):
    raise ValueError("The supplied icon source must be 1024 × 1536 pixels.")

outline = [(319, 353), (695, 353)]
outline += cubic((695, 353), (832, 353), (927, 462), (927, 603))
outline += [(927, 986)]
outline += cubic((927, 986), (927, 1123), (824, 1229), (682, 1229))
outline += [(326, 1229)]
outline += cubic((326, 1229), (180, 1229), (76, 1132), (76, 986))
outline += [(76, 600)]
outline += cubic((76, 600), (76, 462), (179, 353), (319, 353))
mask = Image.new("L", (image.width * SCALE, image.height * SCALE))
ImageDraw.Draw(mask).polygon(
    [(round(horizontal * SCALE), round(vertical * SCALE)) for horizontal, vertical in outline],
    fill=255,
)
image.putalpha(mask.resize(image.size, Image.Resampling.LANCZOS))
icon = image.crop((48, 338, 954, 1244)).resize((1024, 1024), Image.Resampling.LANCZOS)
icon.save(ROOT / "src-tauri" / "icons" / "app-icon.png")
icon.resize((256, 256), Image.Resampling.LANCZOS).save(ROOT / "public" / "app-icon.png")
print("Prepared transparent App icons from the supplied source artwork.")
