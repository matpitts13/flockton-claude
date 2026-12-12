"""Puts 4 x 6 in shipping labels two to a letter sheet (or onto A4 or a
4 x 6 label roll), trimming away the blank part of full-page label PDFs.
Labels from PDFs stay sharp (vector); pictures are placed as they are.

Usage: python two_up.py --help

Needs the pypdf library. Finding the label on a full page also uses one of
pypdfium2, PyMuPDF or pdfplumber when one is installed; without them, full
pages are shrunk to fit instead of trimmed.
"""

import argparse
import io
import json
import os
import sys

PT = 72.0
# Paper sizes in inches. margin keeps labels inside what home printers reach.
PAPERS = {
    "letter": {"name": "Letter (8.5 x 11 in)", "w": 8.5, "h": 11.0, "margin": 0.25, "gap": 0.25},
    "a4": {"name": "A4 (210 x 297 mm)", "w": 210 / 25.4, "h": 297 / 25.4, "margin": 0.25, "gap": 0.25},
    "label4x6": {"name": "4 x 6 in label roll (thermal)", "w": 4.0, "h": 6.0, "margin": 0.0, "gap": 0.0},
}
LABEL_W, LABEL_H = 4.0, 6.0
EPS = 1e-6
INK = 235  # a pixel darker than this in any channel counts as printed
IMAGE_TYPES = (".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".webp")


def out(result, code=0):
    """Prints the JSON report Claude reads, and exits."""
    sys.stdout.write(json.dumps(result, indent=2) + "\n")
    sys.exit(code)


def fail(message):
    """Stops with a plain-words error."""
    out({"ok": False, "error": message}, 1)


def fit_count(space, size, gap):
    """How many items of `size` fit along `space` with `gap` between them."""
    if size <= 0 or space + EPS < size:
        return 0
    return int((space + gap + EPS) // (size + gap))


def plan_sheet(paper):
    """Slots for 4 x 6 labels: upright or sideways, whichever fits more, centred."""
    uw = paper["w"] - 2 * paper["margin"]
    uh = paper["h"] - 2 * paper["margin"]
    best = None
    for landscape in (False, True):
        sw, sh = (LABEL_H, LABEL_W) if landscape else (LABEL_W, LABEL_H)
        cols, rows = fit_count(uw, sw, paper["gap"]), fit_count(uh, sh, paper["gap"])
        if best is None or cols * rows > best["n"]:
            best = {"cols": cols, "rows": rows, "sw": sw, "sh": sh, "n": cols * rows}
    gw = best["cols"] * best["sw"] + max(0, best["cols"] - 1) * paper["gap"]
    gh = best["rows"] * best["sh"] + max(0, best["rows"] - 1) * paper["gap"]
    left, top = (paper["w"] - gw) / 2, (paper["h"] - gh) / 2
    return [
        {"x": left + c * (best["sw"] + paper["gap"]), "y": top + r * (best["sh"] + paper["gap"]), "w": best["sw"], "h": best["sh"]}
        for r in range(best["rows"])
        for c in range(best["cols"])
    ]


def place_in_slot(cw, ch, slot):
    """Turns the label upright, then sideways if the slot is, scales it to fit and centres it."""
    turns = (1 if cw > ch else 0) + (1 if slot["w"] > slot["h"] else 0)
    fw, fh = (ch, cw) if turns % 2 else (cw, ch)
    s = min(slot["w"] / fw, slot["h"] / fh)
    w, h = fw * s, fh * s
    return {"turns": turns, "x": slot["x"] + (slot["w"] - w) / 2, "y": slot["y"] + (slot["h"] - h) / 2, "w": w, "h": h, "scale_in": s}


def ink_box(img):
    """The printed part of a picture as fractions (left, top, right, bottom), or None if blank."""
    from PIL import Image

    im = img.convert("RGBA")
    white = Image.new("RGBA", im.size, (255, 255, 255, 255))
    gray = Image.alpha_composite(white, im).convert("L")
    mask = gray.point(lambda v: 255 if v < INK else 0)
    box = mask.getbbox()
    if not box:
        return None
    w, h = im.size
    return (box[0] / w, box[1] / h, box[2] / w, box[3] / h)


_OPEN = {}


def _doc(kind, path, opener):
    """Opens each PDF once per run for rendering."""
    key = (kind, path)
    if key not in _OPEN:
        _OPEN[key] = opener(path)
    return _OPEN[key]


def find_label(path, index, page, has_rotation):
    """Where the label sits on a full page, as fractions of the visible page; and how it was found."""
    try:
        import pypdfium2 as pdfium

        doc = _doc("pdfium", path, pdfium.PdfDocument)
        return ink_box(doc[index].render(scale=100 / 72).to_pil()), "pypdfium2"
    except ImportError:
        pass
    except Exception:  # noqa: BLE001 - a page pdfium can't draw: try the next tool
        pass
    try:
        import fitz  # PyMuPDF
        from PIL import Image

        pix = _doc("fitz", path, fitz.open)[index].get_pixmap(dpi=100)
        return ink_box(Image.frombytes("RGB", (pix.width, pix.height), pix.samples)), "PyMuPDF"
    except ImportError:
        pass
    except Exception:  # noqa: BLE001
        pass
    if not has_rotation:
        try:
            import pdfplumber

            with pdfplumber.open(path) as pdf:
                p = pdf.pages[index]
                objs = p.chars + p.rects + p.lines + p.curves + p.images
                if not objs:
                    return None, "pdfplumber"
                x0 = max(min(o["x0"] for o in objs), 0)
                x1 = min(max(o["x1"] for o in objs), p.width)
                t0 = max(min(o["top"] for o in objs), 0)
                t1 = min(max(o["bottom"] for o in objs), p.height)
                return (x0 / p.width, t0 / p.height, x1 / p.width, t1 / p.height), "pdfplumber"
        except ImportError:
            pass
    return "unknown", None


def visible_to_user(frac, box, rot, pad):
    """Maps a box given as fractions of the page as shown (turned by /Rotate)
    back to the page's own coordinates, with `pad` points around it."""
    l, b, r, t = box
    w, h = r - l, t - b
    fx0, fy0, fx1, fy1 = frac
    if rot == 90:  # shown turned clockwise: across = up the page, down = rightwards
        x0, x1, y0, y1 = l + fy0 * w, l + fy1 * w, b + fx0 * h, b + fx1 * h
    elif rot == 180:
        x0, x1, y0, y1 = r - fx1 * w, r - fx0 * w, b + fy0 * h, b + fy1 * h
    elif rot == 270:
        x0, x1, y0, y1 = r - fy1 * w, r - fy0 * w, t - fx1 * h, t - fx0 * h
    else:
        x0, x1, y0, y1 = l + fx0 * w, l + fx1 * w, t - fy1 * h, t - fy0 * h
    return max(l, x0 - pad), max(b, y0 - pad), min(r, x1 + pad), min(t, y1 + pad)


def turn_matrix(turns, s, box, x0, y0):
    """PDF matrix that turns the box clockwise by quarter turns, scales it by s
    and puts its bottom-left corner at (x0, y0) on the sheet."""
    l, b, r, t = box
    if turns == 1:
        return (0, -s, s, 0, x0 - s * b, y0 + s * r)
    if turns == 2:
        return (-s, 0, 0, -s, x0 + s * r, y0 + s * t)
    if turns == 3:
        return (0, s, -s, 0, x0 + s * t, y0 - s * l)
    return (s, 0, 0, s, x0 - s * l, y0 - s * b)


def is_label_size(w_in, h_in):
    """True for a page that is already a 4 x 6 label (either way round)."""
    a, b = sorted((w_in, h_in))
    return abs(a - LABEL_W) <= 0.2 and abs(b - LABEL_H) <= 0.3


def main():
    """Reads the labels, lays them out and writes the PDF."""
    ap = argparse.ArgumentParser(description="Put 4 x 6 in shipping labels two to a letter sheet.")
    ap.add_argument("files", nargs="+", help="label PDFs and/or pictures (PNG, JPG), in print order")
    ap.add_argument("--paper", default="letter", choices=sorted(PAPERS), help="letter (default), a4 or label4x6")
    ap.add_argument("--no-trim", action="store_true", help="use whole pages as they are (don't look for the label on a full page)")
    ap.add_argument("--no-guides", action="store_true", help="leave out the dashed cut guides")
    ap.add_argument("--pages", help="only these pages of a single PDF, e.g. 1,3-5")
    ap.add_argument("--out", default="shipping-labels.pdf", help="where to save the PDF")
    a = ap.parse_args()

    try:
        from pypdf import PdfReader, PdfWriter
        from pypdf.generic import ArrayObject, DictionaryObject, FloatObject, NameObject, StreamObject
    except ImportError:
        fail("The pypdf library isn't available here. The free Pigeonslip app (pigeonslip.ravenburst.com/app) does the same job in a browser.")

    paper = PAPERS[a.paper]
    slots = plan_sheet(paper)
    labels = []  # (reader page, crop box in user space points, source name)
    notes = []
    methods = set()
    want_pages = None
    if a.pages:
        if len(a.files) != 1:
            fail("--pages works with one PDF at a time.")
        want_pages = set()
        for part in a.pages.split(","):
            part = part.strip()
            try:
                if "-" in part:
                    lo, hi = part.split("-", 1)
                    want_pages.update(range(int(lo), int(hi) + 1))
                elif part:
                    want_pages.add(int(part))
            except ValueError:
                fail(f'Couldn\'t read the page list "{a.pages}". Write it like 1,3-5.')

    for path in a.files:
        name = os.path.basename(path)
        if not os.path.isfile(path):
            fail(f"Couldn't find the file {path}.")
        lower = path.lower()
        if lower.endswith(IMAGE_TYPES):
            try:
                from PIL import Image

                from PIL import ImageOps

                img = ImageOps.exif_transpose(Image.open(path))  # phone photos carry a turn flag
                img.load()
                if img.mode in ("RGBA", "LA", "P", "PA"):
                    rgba = img.convert("RGBA")
                    img = Image.alpha_composite(Image.new("RGBA", rgba.size, (255, 255, 255, 255)), rgba)
                img = img.convert("RGB")
            except Exception as err:  # noqa: BLE001 - any unreadable picture gets the same message
                fail(f"Couldn't open the picture {name}: {err}" + ("" if "PIL" not in str(err) else " (the Pillow library is needed for pictures)"))
            box = None if a.no_trim else ink_box(img)
            if box is None and not a.no_trim:
                notes.append(f"{name} looks blank; skipped.")
                continue
            if box:
                w, h = img.size
                img = img.crop((int(box[0] * w), int(box[1] * h), int(round(box[2] * w)), int(round(box[3] * h))))
            buf = io.BytesIO()
            img.convert("RGB").save(buf, format="PDF", resolution=300)
            buf.seek(0)
            page = PdfReader(buf).pages[0]
            mb = page.mediabox
            labels.append((page, (float(mb.left), float(mb.bottom), float(mb.right), float(mb.top)), name, 0))
            continue
        if not lower.endswith(".pdf"):
            fail(f"{name} isn't a PDF or a picture. Download the label as a PDF from the marketplace.")
        try:
            reader = PdfReader(path)
            if reader.is_encrypted:
                reader.decrypt("")
            pages = reader.pages
            count = len(pages)
        except Exception as err:  # noqa: BLE001
            fail(f"Couldn't read {name}: {err}. If it's password-protected, download it again without a password.")
        for i in range(count):
            if want_pages is not None and (i + 1) not in want_pages:
                continue
            try:
                page = pages[i]
                page.cropbox  # noqa: B018 - reading it now surfaces a damaged page here
            except Exception as err:  # noqa: BLE001
                notes.append(f"{name} page {i + 1} is damaged and was skipped ({err}).")
                continue
            rot = int(page.get("/Rotate", 0) or 0) % 360
            if rot not in (0, 90, 180, 270):
                rot = 0
            cb = page.cropbox
            l, b, r, t = float(cb.left), float(cb.bottom), float(cb.right), float(cb.top)
            w_in, h_in = (r - l) / PT, (t - b) / PT
            if not a.no_trim and not is_label_size(w_in, h_in):
                frac, how = find_label(path, i, page, rot != 0)
                if frac == "unknown":
                    notes.append(f"{name} page {i + 1} is a full page; no tool to find the label on it was available, so the whole page was shrunk to fit. Check that the barcode still scans, or crop the label first.")
                elif frac is None:
                    notes.append(f"{name} page {i + 1} looks blank; skipped.")
                    continue
                else:
                    methods.add(how)
                    l, b, r, t = visible_to_user(frac, (l, b, r, t), rot, pad=2.0)
                    cw, ch = (r - l) / PT, (t - b) / PT
                    if max(cw, ch) < 3 or min(cw, ch) < 2:
                        notes.append(f"{name} page {i + 1}: the printed part is only {cw:.1f} x {ch:.1f} in, smaller than a label. Check it's the right page.")
            labels.append((page, (l, b, r, t), f"{name} page {i + 1}", rot))
            continue

    if not labels:
        fail("No labels were found in those files.")

    writer = PdfWriter()
    per = len(slots)
    sheets = 0
    for start in range(0, len(labels), per):
        group = labels[start : start + per]
        dest = writer.add_blank_page(width=paper["w"] * PT, height=paper["h"] * PT)
        xobjects = DictionaryObject()
        ops = []
        for k, (page, (l, b, r, t), _name, rot) in enumerate(group):
            slot = slots[k]
            cw, ch = r - l, t - b
            # Place by the label's visible shape; the page's own /Rotate adds to the turns.
            spot = place_in_slot(ch, cw, slot) if rot in (90, 270) else place_in_slot(cw, ch, slot)
            turns = (spot["turns"] + rot // 90) % 4
            s = spot["scale_in"] * PT  # points on the sheet per point of the label
            x0 = spot["x"] * PT
            y0 = (paper["h"] - spot["y"] - spot["h"]) * PT
            m = turn_matrix(turns, s, (l, b, r, t), x0, y0)
            # The label page becomes a form whose bounding box clips away the rest of the page.
            contents = page.get_contents()
            form = StreamObject()
            form.set_data(contents.get_data() if contents is not None else b"")
            form.update(
                {
                    NameObject("/Type"): NameObject("/XObject"),
                    NameObject("/Subtype"): NameObject("/Form"),
                    NameObject("/BBox"): ArrayObject([FloatObject(l), FloatObject(b), FloatObject(r), FloatObject(t)]),
                    NameObject("/Resources"): page["/Resources"].clone(writer) if "/Resources" in page else DictionaryObject(),
                }
            )
            name = f"/Lbl{k}"
            xobjects[NameObject(name)] = writer._add_object(form)
            ops.append("q " + " ".join(f"{v:.4f}" for v in m) + f" cm {name} Do Q")
            if not a.no_guides and paper["margin"] > 0:
                g = 3.0
                gx, gy = slot["x"] * PT - g, (paper["h"] - slot["y"] - slot["h"]) * PT - g
                ops.append(f"q 0.6 0.6 0.6 RG 0.5 w [4 3] 0 d {gx:.2f} {gy:.2f} {slot['w'] * PT + 2 * g:.2f} {slot['h'] * PT + 2 * g:.2f} re S Q")
        dest[NameObject("/Resources")] = DictionaryObject({NameObject("/XObject"): xobjects})
        stream = StreamObject()
        stream.set_data("\n".join(ops).encode("latin-1"))
        dest[NameObject("/Contents")] = writer._add_object(stream)
        sheets += 1

    full = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(full) or ".", exist_ok=True)
    try:
        with open(full, "wb") as f:
            writer.write(f)
    except OSError as err:
        fail(f"Couldn't save {full}: {err}")
    out(
        {
            "ok": True,
            "pdf": full,
            "paper": paper["name"],
            "labels": len(labels),
            "perSheet": per,
            "sheets": sheets,
            "labelFoundWith": sorted(methods),
            "notes": notes,
            "printTip": "Print at actual size (100%, not Fit to page) so barcodes scan. Cut along the dashed lines."
            if paper["margin"] > 0
            else "Print at actual size on the 4 x 6 label printer.",
        }
    )


if __name__ == "__main__":
    main()
