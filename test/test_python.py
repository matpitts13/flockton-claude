"""Tests for the Python skills (shipping labels, photos) and a scan of the
rendered barcode labels. Needs pypdf, pypdfium2, Pillow and numpy; the barcode
scan also needs zxing-cpp and is skipped without it.
Run: python -m unittest discover -s test -p "test_*.py"   (after npm test)
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILLS = os.path.join(ROOT, "flockton", "skills")
OUT = os.path.join(ROOT, "test", "output")
os.makedirs(OUT, exist_ok=True)


def run(script, *args):
    """Runs a skill script; returns (exit code, JSON report)."""
    p = subprocess.run([sys.executable, script, *args], capture_output=True, encoding="utf-8")
    return p.returncode, json.loads(p.stdout)


def render(path, index=0, dpi=100):
    """A page of a PDF as a Pillow image."""
    import pypdfium2 as pdfium

    return pdfium.PdfDocument(path)[index].render(scale=dpi / 72).to_pil().convert("RGB")


class ShippingLabels(unittest.TestCase):
    """two_up.py: trimming, rotation, pictures and errors."""

    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        subprocess.run(["node", os.path.join(ROOT, "test", "helpers", "make-label-pdfs.mjs"), cls.dir], check=True)
        from PIL import Image, ImageDraw

        im = Image.new("RGB", (1700, 2200), "white")
        ImageDraw.Draw(im).rectangle((900, 100, 1500, 1000), outline="black", width=6)
        im.save(os.path.join(cls.dir, "shot.png"))
        cls.script = os.path.join(SKILLS, "shipping-labels", "scripts", "two_up.py")

    def test_two_per_letter_sheet(self):
        out = os.path.join(OUT, "two-up.pdf")
        f = lambda n: os.path.join(self.dir, n)  # noqa: E731
        code, r = run(self.script, f("letter-label.pdf"), f("4x6-labels.pdf"), f("rotated-label.pdf"), f("shot.png"), "--out", out)
        self.assertEqual(code, 0, r)
        self.assertEqual(r["labels"], 5)
        self.assertEqual(r["sheets"], 3)
        self.assertEqual(r["notes"], [])
        # The trimmed full-page label fills its 6 x 4 in slot (top half of the sheet).
        import numpy as np

        a = np.asarray(render(out).convert("L")) < 128
        ys, xs = np.nonzero(a[: a.shape[0] // 2])
        self.assertGreater((xs.max() - xs.min()) / 100, 5.8)
        self.assertGreater((ys.max() - ys.min()) / 100, 3.8)

    def test_transparent_picture_prints_on_white(self):
        from PIL import Image, ImageDraw

        im = Image.new("RGBA", (600, 900), (0, 0, 0, 0))  # transparent pixels with black color bytes
        ImageDraw.Draw(im).rectangle((10, 10, 590, 890), outline=(0, 0, 0, 255), width=8)
        path = os.path.join(self.dir, "clear.png")
        im.save(path)
        code, r = run(self.script, path, "--out", os.path.join(OUT, "clear.pdf"))
        self.assertEqual(code, 0, r)
        import numpy as np

        a = np.asarray(render(r["pdf"]).convert("L"))
        self.assertGreater(a[a.shape[0] // 4, a.shape[1] // 2], 200, "inside of the label is white, not black")

    def test_thermal_roll_one_per_page(self):
        code, r = run(self.script, os.path.join(self.dir, "letter-label.pdf"), "--paper", "label4x6", "--out", os.path.join(OUT, "roll.pdf"))
        self.assertEqual(code, 0, r)
        from pypdf import PdfReader

        page = PdfReader(r["pdf"]).pages[0]
        self.assertAlmostEqual(float(page.mediabox.width), 288, places=0)
        self.assertAlmostEqual(float(page.mediabox.height), 432, places=0)

    def test_plain_errors(self):
        code, r = run(self.script, os.path.join(self.dir, "missing.pdf"))
        self.assertEqual(code, 1)
        self.assertIn("Couldn't find", r["error"])
        notes = os.path.join(self.dir, "notes.txt")
        open(notes, "w").write("hi")
        code, r = run(self.script, notes)
        self.assertIn("isn't a PDF", r["error"])


class Photos(unittest.TestCase):
    """whiten.py on a synthetic photo, as Egretwhite's smoke test does."""

    def test_white_backdrop_and_centered_product(self):
        import numpy as np
        from PIL import Image

        d = tempfile.mkdtemp()
        rng = np.random.default_rng(1)
        a = np.zeros((1500, 2000, 3), np.float32) + np.array([228, 218, 198], np.float32) + rng.normal(0, 3, (1500, 2000, 3))
        a[450:1050, 1100:1500] = [150, 30, 40]
        Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(os.path.join(d, "mug.jpg"), quality=90)
        code, r = run(os.path.join(SKILLS, "white-background-photos", "scripts", "whiten.py"), os.path.join(d, "mug.jpg"), "--out-dir", os.path.join(d, "out"))
        self.assertEqual(code, 0, r)
        out = np.asarray(Image.open(r["photos"][0]["saved"])).astype(int)
        self.assertEqual(out.shape[:2], (2000, 2000))
        for y, x in ((5, 5), (5, 1994), (1994, 5), (1994, 1994)):
            self.assertTrue((out[y, x] >= 250).all(), "corners are white")
        fg = out.sum(axis=2) < 600
        ys, xs = np.nonzero(fg)
        self.assertAlmostEqual((ys.max() - ys.min()) / 2000, 0.85, delta=0.02)
        self.assertAlmostEqual((xs.min() + xs.max()) / 2, 1000, delta=20)
        self.assertGreater(out[1000, 1000, 0], 120, "product color kept")
        # Running again never overwrites the first result.
        code, r2 = run(os.path.join(SKILLS, "white-background-photos", "scripts", "whiten.py"), os.path.join(d, "mug.jpg"), "--out-dir", os.path.join(d, "out"))
        self.assertNotEqual(r["photos"][0]["saved"], r2["photos"][0]["saved"])


class BarcodeScan(unittest.TestCase):
    """Decodes the barcodes in the PDFs the Node tests made (npm test first)."""

    def test_rendered_barcodes_scan(self):
        try:
            import zxingcpp
        except ImportError:
            self.skipTest("zxing-cpp not installed")
        d = tempfile.mkdtemp()
        items = [{"code": "RMO-4", "name": "Oil"}, {"code": "012345678905", "name": "UPC item"}, {"code": "4006381333931", "name": "EAN item"}, {"code": "SKU-0012345678", "name": "Long"}]
        path = os.path.join(d, "items.json")
        json.dump(items, open(path, "w"))
        for sheet in ("avery5160", "avery5167", "roll2x1"):
            out = os.path.join(OUT, f"scan-{sheet}.pdf")
            p = subprocess.run(["node", os.path.join(SKILLS, "barcode-labels", "scripts", "make-labels.mjs"), "--items", path, "--sheet", sheet, "--out", out], capture_output=True, encoding="utf-8")
            r = json.loads(p.stdout)
            self.assertTrue(r["ok"], r)
            import pypdfium2 as pdfium

            found = set()
            for i in range(len(pdfium.PdfDocument(out))):
                for b in zxingcpp.read_barcodes(render(out, i, dpi=300)):
                    # A UPC-A is an EAN-13 starting with 0; some readers report it that way.
                    found.add(b.text[1:] if len(b.text) == 13 and b.text.startswith("0") else b.text)
            self.assertEqual(found, {"RMO-4", "012345678905", "4006381333931", "SKU-0012345678"}, sheet)


if __name__ == "__main__":
    unittest.main()
