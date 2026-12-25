"""
Cuts each single-food picture out of its blue background and saves it as a
see-through WebP in public/plate-foods/, where the app builds the roulette's
plates from them (src/components/plateFoods.ts).

  %USERPROFILE%\\fastsdcpu\\env\\Scripts\\python scripts/cut-plate-foods.py IN_DIR

IN_DIR holds what draw-combo-photos-local.py drew: one JPEG per food, named by
comboShareKey, with index.json. File names come from src/db/plate-foods.json.

The cut goes by how far blue stands above RED, as a share of the brightness.
The background and its shadows have next to no red (the shadows are teal, so
their blue barely stands above their green, which is how a cut by "blue above
red and green" left a teal rim on the food), while no food is short of red
but not of blue, dark broccoli and purple beetroot included.
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SIDE = 480
# Pale foods of one colour, whose rim is matched to their middle (see cut).
PALE = {"white-rice", "rice-noodles", "couscous", "ptitim", "mash"}


def cut(path: Path, food: str) -> Image.Image:
    rgb = np.array(Image.open(path).convert("RGB"), np.float32)
    r, b = rgb[..., 0], rgb[..., 2]
    blueness = (b - r) / np.maximum(rgb.max(2), 24)
    ring = np.concatenate([blueness[:4].ravel(), blueness[-4:].ravel(), blueness[:, :4].ravel(), blueness[:, -4:].ravel()])
    share = blueness / np.median(ring)
    # 1 on food, 0 on background, a short ramp between.
    alpha = np.clip((0.55 - share) / 0.25, 0, 1)
    # Loose specks go; gaps inside the food (between fries, noodles) stay open.
    solid, count = ndimage.label(alpha > 0.5)
    sizes = ndimage.sum(alpha > 0.5, solid, range(1, count + 1))
    keep = np.isin(solid, 1 + np.flatnonzero(sizes >= max(60, sizes.max() * 0.002)))
    alpha *= ndimage.binary_dilation(keep, iterations=2)
    if food == "couscous":
        # Fine grains scattered round the rim turn into a ragged fringe on
        # the 3D plate; the heap ends where it's whole.
        disc = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
        heap = cv2.morphologyEx((alpha > 0.5).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        alpha = cv2.erode(cv2.morphologyEx(heap, cv2.MORPH_OPEN, disc), np.ones((7, 7), np.uint8)).astype(np.float32)
    # In by about a pixel, and softened.
    alpha = cv2.GaussianBlur(cv2.erode(alpha.astype(np.float32), np.ones((3, 3))), (0, 0), 0.8)
    # The rim's own colour is mixed with the background's: each point there
    # takes the colour of the nearest point well inside the food instead.
    inside = ndimage.binary_erosion(alpha > 0.97, iterations=2) & (share < 0.2)
    near = ndimage.distance_transform_edt(~inside, return_distances=False, return_indices=True)
    filled = rgb[near[0], near[1]]
    colour = np.where((share > 0.12)[..., None] | (alpha < 0.97)[..., None], filled, rgb)
    colour = np.where((alpha > 0.97)[..., None] & (share <= 0.2)[..., None], rgb, colour)
    # Pale food picks up blue light near its rim. There, each point keeps its
    # brightness but takes the hue of the food's middle, so white rice stays
    # white and its grains stay visible.
    depth = ndimage.distance_transform_edt(alpha > 0.5)
    middle = colour[depth > 40]
    if food in PALE and len(middle) > 500:
        light = colour @ np.float32([0.3, 0.59, 0.11])
        hue = np.median(middle, axis=0)
        hue = hue / (hue @ np.float32([0.3, 0.59, 0.11]))
        fix = np.minimum(light[..., None] * hue, 255)
        weight = np.clip((40 - depth) / 15, 0, 1)[..., None] * 0.85
        colour = colour * (1 - weight) + fix * weight
    out = Image.fromarray(np.dstack([colour, alpha * 255]).round().astype(np.uint8), "RGBA")
    ys, xs = np.where(alpha > 0.1)
    out = out.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))
    out.thumbnail((SIDE, SIDE), Image.LANCZOS)
    return out


source = Path(sys.argv[1])
files = json.loads((ROOT / "src/db/plate-foods.json").read_text("utf-8"))
target = ROOT / "public/plate-foods"
target.mkdir(exist_ok=True)
for key, name in json.loads((source / "index.json").read_text("utf-8")).items():
    picture = cut(source / f"{key}.jpg", files[name])
    out = target / f"{files[name]}.webp"
    picture.save(out, "WEBP", quality=86, method=6)
    print(f"{files[name]}: {picture.size}, {out.stat().st_size // 1024} KB")
