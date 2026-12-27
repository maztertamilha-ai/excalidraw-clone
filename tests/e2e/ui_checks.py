#!/usr/bin/env python3
"""Small screenshot / artifact validators used by tests/e2e/live-ui.sh.

All commands are read-only: they inspect screenshots and output files only.
Usage:
  ui_checks.py ui-visible <png> <client_x> <client_y>
  ui_checks.py color-count <png> <blue|red> [tol]
  ui_checks.py diff <png_a> <png_b> <x0> <y0> <x1> <y1> [thresh]
  ui_checks.py dim <png> <x> <y>            # exit 0 when the pixel is dimmed by a modal
  ui_checks.py scene <file.excalidraw>      # validates the JSON scene
  ui_checks.py svg <file.svg>
  ui_checks.py png <file.png>
"""
import json
import os
import sys
import xml.etree.ElementTree as ET

import numpy as np
from PIL import Image

COLORS = {
    # fixture fill colours (Excalidraw palette)
    "blue": ((165, 216, 255), 25),
    "red": ((255, 135, 135), 25),
}


def load_rgb(path):
    with Image.open(path) as im:
        return np.asarray(im.convert("RGB")).astype(int)


def check_box(im, x0, y0, x1, y1):
    h, w = im.shape[0], im.shape[1]
    x0 = max(0, min(w, x0))
    x1 = max(0, min(w, x1))
    y0 = max(0, min(h, y0))
    y1 = max(0, min(h, y1))
    if x1 <= x0 or y1 <= y0:
        raise SystemExit("empty crop box")
    return im[y0:y1, x0:x1]


def nonwhite(crop, thresh=20):
    return int((np.abs(crop - 255).max(axis=2) > thresh).sum())


def cmd_ui_visible(args):
    path, cx, cy = args[0], int(args[1]), int(args[2])
    im = load_rgb(path)
    toolbar = nonwhite(check_box(im, cx + 368, cy + 2, cx + 1068, cy + 59))
    menu = nonwhite(check_box(im, cx - 2, cy - 28, cx + 278, cy))
    print(f"toolbar_nonwhite={toolbar} menu_nonwhite={menu}")
    return 0 if (toolbar > 800 and menu > 200) else 1


def cmd_color_count(args):
    path = args[0]
    name = args[1] if len(args) > 1 else "blue"
    tol = int(args[2]) if len(args) > 2 else COLORS[name][1]
    r, g, b = COLORS[name][0]
    im = load_rgb(path)
    mask = (abs(im[:, :, 0] - r) <= tol) & (abs(im[:, :, 1] - g) <= tol) & (abs(im[:, :, 2] - b) <= tol)
    ys, xs = np.where(mask)
    box = f"{(int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))}" if len(xs) else "none"
    print(f"count={int(mask.sum())} bbox={box}")
    return 0


def cmd_diff(args):
    a, b = args[0], args[1]
    x0, y0, x1, y1 = map(int, args[2:6])
    thresh = int(args[6]) if len(args) > 6 else 20
    ia, ib = load_rgb(a), load_rgb(b)
    ca, cb = check_box(ia, x0, y0, x1, y1), check_box(ib, x0, y0, x1, y1)
    d = np.abs(ca - cb).max(axis=2) > thresh
    ys, xs = np.where(d)
    box = f"{(int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))}" if len(xs) else "none"
    print(f"changed={int(d.sum())} bbox_in_crop={box}")
    return 0


def cmd_dim(args):
    path, x, y = args[0], int(args[1]), int(args[2])
    im = load_rgb(path)
    h, w = im.shape[0], im.shape[1]
    if not (0 <= x < w and 0 <= y < h):
        raise SystemExit(f"pixel out of bounds: {x},{y} in {w}x{h}")
    px = im[y, x]
    mean = float(px.mean())
    print(f"pixel=({px[0]},{px[1]},{px[2]}) mean={mean:.1f} dim={'yes' if mean < 220 else 'no'}")
    return 0 if mean < 220 else 1


def cmd_scene(args):
    path = args[0]
    size = os.path.getsize(path)
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    if data.get("type") != "excalidraw" or not isinstance(data.get("elements"), list):
        print(f"invalid scene: type={data.get('type')!r} elements={type(data.get('elements')).__name__}")
        return 1
    elements = data["elements"]
    blue = sum(1 for e in elements if str(e.get("backgroundColor", "")).lower() == "#a5d8ff")
    types = ",".join(f"{e.get('type')}:{e.get('backgroundColor')}" for e in elements)
    print(f"ok elements={len(elements)} blue_bg={blue} size={size} [{types}]")
    return 0


def cmd_svg(args):
    path = args[0]
    tree = ET.parse(path)
    root = tree.getroot()
    if not root.tag.endswith("svg"):
        print(f"not svg: root={root.tag}")
        return 1
    print(f"ok root={root.tag} width={root.get('width')} height={root.get('height')} viewBox={root.get('viewBox')}")
    return 0


def cmd_png(args):
    path = args[0]
    with Image.open(path) as im:
        im.verify()
    with Image.open(path) as im:
        print(f"ok format={im.format} size={im.size[0]}x{im.size[1]} mode={im.mode}")
        return 0 if im.format == "PNG" and im.size[0] > 100 and im.size[1] > 100 else 1


COMMANDS = {
    "ui-visible": cmd_ui_visible,
    "color-count": cmd_color_count,
    "diff": cmd_diff,
    "dim": cmd_dim,
    "scene": cmd_scene,
    "svg": cmd_svg,
    "png": cmd_png,
}


def main(argv):
    if len(argv) < 2 or argv[1] not in COMMANDS:
        print(__doc__)
        return 2
    try:
        return COMMANDS[argv[1]](argv[2:])
    except SystemExit:
        raise
    except Exception as exc:  # pragma: no cover - helper failure path
        print(f"error: {type(exc).__name__}: {exc}")
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
