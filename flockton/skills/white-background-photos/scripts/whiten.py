"""Product-photo cleanup without AI, for photos shot on a light, plain
backdrop (paper, a sweep, a light box): corrects the color cast and
brightness from the backdrop, turns the backdrop that touches the edges pure
white with a soft edge, finds the product, and centers it on a
marketplace-sized canvas. Ported from the Egretwhite app (src/shared/photo.js).

Usage: python whiten.py --help

Needs Pillow and numpy. Uses scipy when it's installed (faster on big photos).
"""

import argparse
import json
import os
import sys

PRESETS = {
    "square2000": ("Square 2000 x 2000 (Etsy, Shopify, TikTok Shop)", 2000, 2000),
    "square1600": ("Square 1600 x 1600 (eBay)", 1600, 1600),
    "landscape2000": ("4:3 landscape 2000 x 1500", 2000, 1500),
    "portrait1600": ("4:5 portrait 1600 x 2000 (Instagram, Poshmark)", 1600, 2000),
    "original": ("Keep the photo's shape (longest side 2000)", 0, 0),
}
MIN_BACKDROP_LUMA = 120  # darker backdrops aren't whitened: not a light background
MAX_WORK_SIDE = 4000  # bigger photos are scaled down first (the output is at most 2000)


def fail(message):
    """Stops with a plain-words error as JSON."""
    sys.stdout.write(json.dumps({"ok": False, "error": message}, indent=2) + "\n")
    sys.exit(1)


def luma(c):
    """Brightness of an (r, g, b) color."""
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def backdrop_color(arr, np):
    """The backdrop's color: the median of a thin band around the photo's edges."""
    h, w, _ = arr.shape
    band = max(1, round(min(w, h) * 0.02))
    step = max(1, (w + h) // 1500)
    parts = [
        arr[::step, :band:step].reshape(-1, 3),
        arr[::step, w - band :: step].reshape(-1, 3),
        arr[:band:step, band : w - band : step].reshape(-1, 3),
        arr[h - band :: step, band : w - band : step].reshape(-1, 3),
    ]
    edge = np.concatenate([p for p in parts if p.size])
    return tuple(float(v) for v in np.median(edge, axis=0))


def edge_connected(candidate, np):
    """Pixels in `candidate` that connect to the photo's edge (4-neighbour)."""
    try:
        from scipy import ndimage

        labels, _ = ndimage.label(candidate)
        border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
        border = border[border != 0]
        return np.isin(labels, border)
    except ImportError:
        pass
    # Without scipy: grow from the edges on a smaller copy, then scale the result back up.
    h, w = candidate.shape
    k = max(1, int(np.ceil(max(h, w) / 600)))
    small = candidate[::k, ::k]
    mask = np.zeros_like(small)
    mask[0], mask[-1], mask[:, 0], mask[:, -1] = small[0], small[-1], small[:, 0], small[:, -1]
    while True:
        grown = mask.copy()
        grown[1:] |= mask[:-1]
        grown[:-1] |= mask[1:]
        grown[:, 1:] |= mask[:, :-1]
        grown[:, :-1] |= mask[:, 1:]
        grown &= small
        if (grown == mask).all():
            break
        mask = grown
    big = np.repeat(np.repeat(mask, k, axis=0), k, axis=1)[:h, :w]
    return big & candidate


def clean_photo(arr, np, tolerance=30, whiten=True, balance=True):
    """Cleans the photo array (float, RGB) in place; returns what was found."""
    h, w, _ = arr.shape
    tol = max(8, min(80, tolerance))
    backdrop = backdrop_color(arr, np)
    dark = luma(backdrop) < MIN_BACKDROP_LUMA
    # 1. Scale each channel so the backdrop comes out near-white and neutral.
    if balance and not dark:
        gains = [max(1.0, min(2.2, 248.0 / max(1.0, c))) for c in backdrop]
        arr *= np.array(gains, dtype=arr.dtype)
        np.clip(arr, 0, 255, out=arr)
    bg = np.array(backdrop_color(arr, np), dtype=arr.dtype)
    dist = np.sqrt(((arr - bg) ** 2).sum(axis=2))
    is_bg = np.zeros((h, w), dtype=bool)
    whitened = 0.0
    if whiten and not dark:
        # 2. The backdrop: pixels close to its color that connect to an edge.
        is_bg = edge_connected(dist <= tol, np)
        whitened = float(is_bg.mean())
        # 3. Pure white backdrop, with a soft edge: pixels next to it that are nearly backdrop-colored blend toward white.
        touches = np.zeros_like(is_bg)
        touches[1:] |= is_bg[:-1]
        touches[:-1] |= is_bg[1:]
        touches[:, 1:] |= is_bg[:, :-1]
        touches[:, :-1] |= is_bg[:, 1:]
        edge = touches & ~is_bg & (dist < tol * 2)
        t = np.clip((tol * 2 - dist) / tol, 0, 1)[..., None]
        arr[edge] += ((255 - arr) * t)[edge]
        arr[is_bg] = 255
    fg = ~is_bg if whitened > 0 else dist > tol
    return {"backdrop": backdrop, "dark": dark, "whitened": whitened, "bounds": product_bounds(fg, np)}


def product_bounds(fg, np):
    """Box around the product: rows and columns with enough product pixels."""
    h, w = fg.shape
    rows, cols = fg.sum(axis=1), fg.sum(axis=0)
    min_row, min_col = max(2, round(w * 0.004)), max(2, round(h * 0.004))
    ys, xs = np.nonzero(rows >= min_row)[0], np.nonzero(cols >= min_col)[0]
    if not len(ys) or not len(xs):
        return None
    return (int(xs[0]), int(ys[0]), int(xs[-1] - xs[0] + 1), int(ys[-1] - ys[0] + 1))


def layout(bounds, src_w, src_h, preset, fill=0.85, crop=True):
    """Where the product goes on the output canvas."""
    f = max(0.5, min(1.0, fill))
    box = bounds if crop and bounds else (0, 0, src_w, src_h)
    _, out_w, out_h = PRESETS[preset]
    if not out_w:
        bw, bh = (box[2] / f, box[3] / f) if crop else (box[2], box[3])
        k = 2000 / max(bw, bh)
        out_w, out_h = max(1, round(bw * k)), max(1, round(bh * k))
    scale = min(out_w * f / box[2], out_h * f / box[3]) if crop else min(out_w / box[2], out_h / box[3])
    dw, dh = box[2] * scale, box[3] * scale
    return {"out": (out_w, out_h), "box": box, "at": (round((out_w - dw) / 2), round((out_h - dh) / 2)), "size": (max(1, round(dw)), max(1, round(dh))), "upscale": scale > 1.0001}


def output_path(out_dir, original, ext):
    """<name>-white.<ext> in out_dir, never overwriting a file that's there."""
    base = os.path.splitext(os.path.basename(original))[0]
    base = "".join(ch if ch.isalnum() or ch in " ._()-" else "-" for ch in base).strip(" .-")[:80] or "photo"
    path = os.path.join(out_dir, f"{base}-white.{ext}")
    n = 2
    while os.path.exists(path):
        path = os.path.join(out_dir, f"{base}-white ({n}).{ext}")
        n += 1
    return path


def main():
    """Cleans each photo and reports what happened."""
    ap = argparse.ArgumentParser(description="White-background product photos, without AI.")
    ap.add_argument("photos", nargs="+", help="JPEG or PNG photos")
    ap.add_argument("--out-dir", default="cleaned", help="folder for the cleaned photos (default: cleaned)")
    ap.add_argument("--preset", default="square2000", choices=sorted(PRESETS), help="output shape (default square2000)")
    ap.add_argument("--fill", type=float, default=0.85, help="how much of the canvas the product fills, 0.5-1 (default 0.85)")
    ap.add_argument("--tolerance", type=float, default=30, help="how different from the backdrop still counts as backdrop, 8-80 (default 30)")
    ap.add_argument("--no-crop", action="store_true", help="keep the whole photo, just fitted onto the canvas")
    ap.add_argument("--no-whiten", action="store_true", help="don't turn the backdrop white")
    ap.add_argument("--no-balance", action="store_true", help="don't correct color and brightness")
    ap.add_argument("--format", default="jpg", choices=["jpg", "png"], help="jpg (default) or png")
    a = ap.parse_args()
    try:
        import numpy as np
        from PIL import Image, ImageOps
    except ImportError:
        fail("Pillow and numpy aren't available here. The free Egretwhite app (egretwhite.ravenburst.com) does the same job on Windows.")

    os.makedirs(a.out_dir, exist_ok=True)
    results = []
    for path in a.photos:
        name = os.path.basename(path)
        r = {"photo": name}
        try:
            img = Image.open(path)
            img = ImageOps.exif_transpose(img)  # phones store photos sideways with a turn flag
        except Exception as err:  # noqa: BLE001 - every unreadable photo gets the same advice
            hint = " iPhone HEIC photos need to be shared as JPG (Settings > Camera > Formats > Most Compatible)." if name.lower().endswith((".heic", ".heif")) else ""
            r["error"] = f"Couldn't open it: {err}.{hint}"
            results.append(r)
            continue
        try:
            if img.mode in ("RGBA", "LA", "P"):
                rgba = img.convert("RGBA")
                white = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                img = Image.alpha_composite(white, rgba)
            img = img.convert("RGB")
            if max(img.size) > MAX_WORK_SIDE:
                k = MAX_WORK_SIDE / max(img.size)
                img = img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
            arr = np.asarray(img, dtype=np.float32).copy()
            found = clean_photo(arr, np, a.tolerance, not a.no_whiten, not a.no_balance)
            cleaned = Image.fromarray(np.clip(arr + 0.5, 0, 255).astype(np.uint8))
            spot = layout(found["bounds"], img.width, img.height, a.preset, a.fill, not a.no_crop)
            x, y, w, h = spot["box"]
            canvas = Image.new("RGB", spot["out"], (255, 255, 255))
            canvas.paste(cleaned.crop((x, y, x + w, y + h)).resize(spot["size"], Image.LANCZOS), spot["at"])
            out = output_path(a.out_dir, name, a.format)
            if a.format == "jpg":
                canvas.save(out, quality=92, optimize=True)
            else:
                canvas.save(out, optimize=True)
        except Exception as err:  # noqa: BLE001 - a damaged photo shouldn't stop the batch
            r["error"] = f"Couldn't clean it: {err}. The file may be damaged; try exporting it again."
            results.append(r)
            continue
        notes = []
        if found["dark"]:
            notes.append("The backdrop is dark, so it wasn't turned white. Shoot on white or light gray paper for this.")
        elif not a.no_whiten and found["whitened"] < 0.05:
            notes.append("Hardly any backdrop was found. Is the photo on a plain, light backdrop that reaches the edges?")
        elif found["whitened"] > 0.97:
            notes.append("Almost everything turned white: the product may be close to the backdrop color. Try a lower --tolerance, like 15.")
        if found["bounds"] is None and not a.no_crop:
            notes.append("Couldn't find the product, so the whole photo was used.")
        if spot["upscale"]:
            notes.append("The product was enlarged to fill the canvas, so it may look soft. A closer photo gives a sharper result.")
        r.update({"saved": os.path.abspath(out), "size": f"{spot['out'][0]} x {spot['out'][1]}", "backdropTurnedWhite": f"{round(found['whitened'] * 100)}%", "notes": notes})
        results.append(r)
    ok = [r for r in results if "saved" in r]
    sys.stdout.write(json.dumps({"ok": bool(ok), "preset": PRESETS[a.preset][0], "photos": results}, indent=2) + "\n")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
