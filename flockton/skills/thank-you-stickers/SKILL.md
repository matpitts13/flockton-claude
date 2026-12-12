---
name: thank-you-stickers
description: Design and print thank-you stickers, packaging stickers and package insert cards for a small shop, laid out on sticker paper, pre-cut sticker sheets or cardstock with crop marks. Use when a seller wants thank-you stickers, "thanks for your order" cards, logo stickers, insert cards for packages, or a Canva or Cricut template for sticker art.
---

# Thank-you stickers and insert cards

Makes a print-ready sheet of stickers or insert cards with the seller's words,
colors and optional logo or artwork: circles, squares and rectangles from 1.5 in
up to 5 x 7 in cards. On plain paper or full-sheet sticker paper it fits as
many as it can and adds crop marks for a paper trimmer. On pre-cut sheets it
follows the seller's grid. Same sizes and layout as the free Thankfinch app.

## Steps

1. Ask what they want on it, in their own words: the main line ("Thank you!"),
   a smaller line ("for supporting my small shop"), their shop name or handle,
   and colors. Offer a logo or picture if they have one (PNG with a transparent
   background works best).
2. Pick a size: `node ${CLAUDE_SKILL_DIR}/scripts/make-sheet.mjs --list-sizes`.
   Common: `c2` (2 in circle), `s2` (2 in square), `r3x2`; cards `r35x2`
   (business card), `r4x6`, `r425x55`.
3. Ask what they print on:
   - plain paper, cardstock or full-sheet sticker paper: leave `grid` null
     (as many as fit, with crop marks and faint cut lines)
   - pre-cut sticker sheets: measure one sheet (columns, rows, distance from
     the left and top edges of the paper to the first sticker, and the gaps
     between stickers, in inches) and put them in `grid`. Brands differ, so
     always measure.
4. Write the design JSON (format: run the script with `--help`). Put the art
   file path relative to the JSON file. Make the sheet:
   `node ${CLAUDE_SKILL_DIR}/scripts/make-sheet.mjs --design <design.json> --out <outputs>/thank-you-stickers.pdf`
5. Read the report. If `textTooSmall` is true (under 6 pt), suggest fewer
   words or a bigger size. If `gridRunsOffPaper` is true, the measurements
   don't fit the paper, so check them. Give them the PDF and the `printTip`.
   Suggest one test print on plain paper first.

To make their own art in Canva, Inkscape or similar, give them a template:
`node ${CLAUDE_SKILL_DIR}/scripts/make-sheet.mjs --template c2 --out <outputs>/template-c2.svg`
Then use the exported PNG as `"art"` with `"artPlacement": "fill"`.

Save files where the person can download them: on claude.ai that is
`/mnt/user-data/outputs`; in Claude Code, next to their files. Don't paste the
raw JSON into the reply.

## Things to know

- Words use Helvetica, which every printer has. For a fancy font, design the
  art in Canva with the template and use `"artPlacement": "fill"`.
- Backgrounds and fill art extend 1/16 in past the cut line (bleed), so a
  slightly-off cut shows no white edge.
- Cricut Print Then Cut: the free Thankfinch app exports the 300 dpi PNG that
  Design Space wants. This skill makes PDFs only.
- If `node` isn't available, point them to Thankfinch: https://thankfinch.ravenburst.com
