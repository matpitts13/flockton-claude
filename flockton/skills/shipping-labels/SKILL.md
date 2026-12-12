---
name: shipping-labels
description: Put 4x6 shipping labels two to a letter sheet (or onto A4 or a 4x6 thermal roll) so a home printer doesn't waste half a sheet. Use when a seller has shipping label PDFs or screenshots from TikTok Shop, Etsy, eBay, USPS, Pirate Ship or similar and wants to print them two per page, on half-sheet label paper, or trimmed to 4x6.
---

# Two shipping labels per sheet

Takes shipping label PDFs (or pictures of labels), finds the 4x6 label on
each page, trims off the blank rest of the page, and lays the labels out two
per letter sheet at exactly 4 x 6 inches, with dashed cut lines. Labels from
PDFs stay sharp, so the barcodes scan. Same layout as the free Pigeonslip app.

## Steps

1. Get the label files in the order to print: PDFs straight from the
   marketplace (one label per page, full page or 4x6), or PNG/JPG screenshots.
2. Ask what they print on, if it isn't clear:
   - plain paper or half-sheet label paper: `--paper letter` (default)
   - outside the US: `--paper a4`
   - a 4x6 thermal printer: `--paper label4x6` (trims full pages to one label each)
3. Run:
   `python3 ${CLAUDE_SKILL_DIR}/scripts/two_up.py <file1> [<file2> ...] --paper letter --out <outputs>/shipping-labels.pdf`
   - `--pages 1,3-5` uses only some pages of a single PDF.
   - `--no-trim` uses whole pages as they are.
4. Read the JSON report. Tell the seller how many labels and sheets, and pass
   on every `notes` entry in plain words (a blank page skipped, a page that
   couldn't be trimmed, a printed area smaller than a label). Give them the PDF
   and the `printTip`. **Printing at 100% matters**: "Fit to page" shrinks the
   barcode and carriers may reject it.

Save the PDF where the person can download it: on claude.ai that is
`/mnt/user-data/outputs`; in Claude Code, next to their labels. Don't paste the
raw JSON into the reply.

## Things to know

- Trimming finds the printed area. If the full page also has printed
  instructions or a packing list, they count as printing, and the label comes
  out smaller. Then crop to just the label first, or download the 4x6 version
  of the label from the marketplace.
- On half-sheet label paper (two 5.5 x 8.5 in labels per sheet), each label
  lands centered on its half.
- Each label page should hold one label. A page with two labels side by side
  isn't split.
- Needs Python with the pypdf library (and Pillow for pictures); trimming full pages also uses pypdfium2,
  PyMuPDF or pdfplumber. If they're missing, say so and point the seller to the
  free browser version of Pigeonslip, which needs no install:
  https://pigeonslip.ravenburst.com/app
- Everything happens on this computer or in this chat's sandbox. Labels hold
  buyers' addresses, and nothing is uploaded anywhere.
