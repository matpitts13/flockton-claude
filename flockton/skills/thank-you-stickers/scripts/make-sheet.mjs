// Makes a print-ready sheet of thank-you stickers or package insert cards:
// words, colors and optional artwork, laid out on plain paper (with crop
// marks) or on a pre-cut sticker sheet.
// Usage: node make-sheet.mjs --help

import { args, fail, helpIf, readBytes, readJson, report, writeOut } from "./cli.mjs";
import { SIZES, PAPERS, BLEED, PLAIN_MARGIN, cutShape, cornerRadius } from "./catalog.mjs";
import { packPlan, gridPlan, cleanGrid, defaultGrid, cropMarks } from "./layout.mjs";
import { templateSvg, artPixels } from "./template.mjs";
import { Pdf, loadImage, textWidth } from "./pdf.mjs";
import { dirname, resolve } from "node:path";

const HELP = `
Thank-you stickers and insert cards (from the Thankfinch app).

  node make-sheet.mjs --design design.json --out stickers.pdf
  node make-sheet.mjs --template SIZE --out template.svg     (blank template for Canva and the like)
  node make-sheet.mjs --list-sizes

design.json:
  {
    "size": "c2",                     sticker or card size id (--list-sizes)
    "corners": "round",               round or sharp (squares and rectangles)
    "paper": "letter",                letter or a4
    "grid": null,                     null = plain paper or full sticker sheet (as many as fit, with crop
                                      marks); or a pre-cut sheet: {"cols":4,"rows":5,"left":0.5,"top":0.5,"hgap":0.125,"vgap":0.125}
    "count": 0,                       how many (0 = fill one sheet)
    "background": "#fdf3e7",          background color, or "" for none (white)
    "textColor": "#3b2a1a",
    "lines": [{"text": "Thank you!", "bold": true, "scale": 1}, {"text": "for supporting my small shop", "scale": 0.55}],
    "art": "logo.png",                optional JPEG or PNG (paths are relative to design.json)
    "artPlacement": "above",          above (art over the words) or fill (art covers the sticker; no words needed)
    "cutLines": true                  thin gray line on the cut edge (plain paper only), handy for scissors
  }
`;

const v = args({
  design: { type: "string" },
  template: { type: "string" },
  "list-sizes": { type: "boolean" },
  out: { type: "string" },
  help: { type: "boolean" },
});
helpIf(v, HELP);

if (v["list-sizes"]) {
  report({ sizes: Object.fromEntries(SIZES.map((s) => [s.id, `${s.name} (${s.group})`])) });
  process.exit(0);
}

if (v.template) {
  const size = SIZES.find((s) => s.id === v.template);
  if (!size) fail(`Unknown size "${v.template}". Sizes: ${SIZES.map((s) => s.id).join(", ")}.`);
  const shape = cutShape(size, "round");
  report({
    template: writeOut(v.out ?? `template-${size.id}.svg`, templateSvg(size, shape, BLEED)),
    exportArtAt: artPixels(size, BLEED),
    howTo: "Open the SVG in Canva, Inkscape or similar, design inside the blue dashed line, extend the background to the red edge, hide the guides layer, and export a PNG at the pixel size given. Then use it as \"art\" with artPlacement \"fill\".",
  });
  process.exit(0);
}

const d = readJson(v.design, "design");
if (!d || typeof d !== "object") fail("The design file must be a JSON object.");
const size = SIZES.find((s) => s.id === d.size) ?? fail(`Unknown size "${d.size}". Sizes: ${SIZES.map((s) => s.id).join(", ")}.`);
const paper = (Object.hasOwn(PAPERS, d.paper ?? "letter") ? PAPERS[d.paper ?? "letter"] : null) ?? fail('paper must be "letter" or "a4".');
const corners = d.corners === "sharp" ? "sharp" : "round";
const shape = cutShape(size, corners);
const lines = (Array.isArray(d.lines) ? d.lines : [])
  .slice(0, 8)
  .map((l) => (typeof l === "string" ? { text: l } : l))
  .filter((l) => l && typeof l.text === "string" && l.text.trim())
  .map((l, i) => ({ text: l.text.trim().slice(0, 120), bold: l.bold ?? i === 0, scale: Math.max(0.2, Math.min(1, Number(l.scale) || (i === 0 ? 1 : 0.55))) }));
const placement = d.artPlacement === "fill" ? "fill" : "above";
/** @type {any} */
let art = null;
if (d.art) {
  const artPath = resolve(dirname(resolve(v.design ?? ".")), String(d.art));
  try {
    art = loadImage(readBytes(artPath, "art"));
  } catch (err) {
    fail(/** @type {Error} */ (err).message);
  }
}
if (!lines.length && !art) fail('Add some words ("lines") or a picture ("art").');

const isGrid = d.grid && typeof d.grid === "object";
const plan = isGrid ? gridPlan(paper, size, cleanGrid(d.grid, defaultGrid(paper, size))) : packPlan(paper, size, { margin: PLAIN_MARGIN, gap: 0.2 });
if (!plan.perSheet) fail(`A ${size.name} doesn't fit on ${paper.name}.`);
const count = Number.isInteger(d.count) && d.count > 0 ? Math.min(d.count, 2000) : plan.perSheet;
// Bleed can't reach into the next sticker on a tight pre-cut sheet.
const bleed = isGrid ? Math.min(BLEED, Math.max(0, Math.min(Number(d.grid.hgap) || 0, Number(d.grid.vgap) || 0) / 2)) : BLEED;
const bg = typeof d.background === "string" && /^#?[0-9a-f]{6}$/i.test(d.background) ? d.background : "";
const ink = typeof d.textColor === "string" && /^#?[0-9a-f]{6}$/i.test(d.textColor) ? d.textColor : "#222222";
const cutLines = !isGrid && d.cutLines !== false;

// ---- Text fitting: one scale for all lines, so they keep their proportions ----
const SAFE = 0.125;
// The words sit in the largest box inside the safe zone (a circle's is a smaller centered box).
const safeW = (size.kind === "circle" ? size.w * 0.68 : size.w - 2 * SAFE) * 72;
const safeH0 = (size.kind === "circle" ? size.h * 0.68 : size.h - 2 * SAFE) * 72;
const artShare = art && placement === "above" ? (lines.length ? 0.45 : 1) : 0;
const textH = safeH0 * (1 - artShare) - (artShare ? 4 : 0);
let base = 72;
const heightAt = (b) => lines.reduce((h, l) => h + b * l.scale * 1.2, 0);
const widest = (b) => Math.max(0, ...lines.map((l) => textWidth(l.text, b * l.scale, l.bold ? "bold" : "regular")));
while (base > 2 && (heightAt(base) > textH || widest(base) > safeW)) base -= 0.25;
const smallest = lines.length ? Math.min(...lines.map((l) => base * l.scale)) : 0;

const pdf = new Pdf({ title: "Thank-you stickers" });
const sheets = Math.ceil(count / plan.perSheet);
let left = count;
for (let s = 0; s < sheets; s++) {
  const page = pdf.addPage(paper.w, paper.h);
  const slots = plan.slots.slice(0, Math.min(plan.perSheet, left));
  left -= slots.length;
  for (const slot of slots) {
    const cx = slot.x + slot.w / 2;
    const cy = slot.y + slot.h / 2;
    page.turned(cx, cy, slot.turned ? 1 : 0, () => drawSticker(page, cx - size.w / 2, cy - size.h / 2));
  }
  if (!isGrid) for (const m of cropMarks(slots, paper)) page.line(m.x1, m.y1, m.x2, m.y2, { stroke: "#000000", width: 0.4 });
}

/**
 * One sticker with its top-left cut corner at (x, y).
 * @param {import("./pdf.mjs").Page} page
 * @param {number} x
 * @param {number} y
 */
function drawSticker(page, x, y) {
  const r = shape === "rounded" ? cornerRadius(size) : 0;
  const bleedShape = { kind: shape === "circle" ? "ellipse" : "rect", x: x - bleed, y: y - bleed, w: size.w + 2 * bleed, h: size.h + 2 * bleed, radius: r ? r + bleed : 0 };
  page.clipped(/** @type {any} */ (bleedShape), () => {
    if (bg) page.rect(bleedShape.x, bleedShape.y, bleedShape.w, bleedShape.h, { fill: bg });
    if (art && placement === "fill") {
      // Cover the whole bleed area, cropping the picture's overflow.
      const k = Math.max(bleedShape.w / art.width, bleedShape.h / art.height);
      const w = art.width * k;
      const h = art.height * k;
      page.image(art, x + size.w / 2 - w / 2, y + size.h / 2 - h / 2, w, h);
    }
  });
  const sw = safeW / 72;
  const sh = safeH0 / 72;
  const top = y + (size.h - sh) / 2;
  if (art && placement === "above") {
    const boxH = sh * artShare;
    const k = Math.min(sw / art.width, boxH / art.height);
    const w = art.width * k;
    const h = art.height * k;
    const blockH = h + (lines.length ? 4 / 72 + heightAt(base) / 72 : 0);
    const ay = top + (sh - blockH) / 2;
    page.image(art, x + size.w / 2 - w / 2, ay, w, h);
    drawLines(page, x + size.w / 2, ay + h + 4 / 72);
  } else if (lines.length) {
    drawLines(page, x + size.w / 2, top + (sh - heightAt(base) / 72) / 2);
  }
  if (cutLines) {
    if (shape === "circle") page.ellipse(x + size.w / 2, y + size.h / 2, size.w / 2, size.h / 2, { stroke: "#9a9a9a", width: 0.3 });
    else page.rect(x, y, size.w, size.h, { stroke: "#9a9a9a", width: 0.3, radius: r });
  }
}

/**
 * The words, centered, starting at the top of their block.
 * @param {import("./pdf.mjs").Page} page @param {number} cx @param {number} y
 */
function drawLines(page, cx, y) {
  let ly = y;
  for (const l of lines) {
    const sz = base * l.scale;
    page.text(l.text, cx, ly + (sz * 0.95) / 72, sz, { font: l.bold ? "bold" : "regular", align: "center", color: ink });
    ly += (sz * 1.2) / 72;
  }
}

report({
  pdf: writeOut(v.out ?? "thank-you-stickers.pdf", pdf.save()),
  size: size.name,
  paper: paper.name,
  sheet: isGrid ? "pre-cut sheet (your grid)" : "plain paper or full sticker sheet, with crop marks",
  perSheet: plan.perSheet,
  turnedSideways: plan.turned,
  stickers: count,
  pages: sheets,
  smallestTextPoints: Math.round(smallest * 10) / 10,
  textTooSmall: lines.length > 0 && smallest < 6,
  gridRunsOffPaper: !!plan.overflow,
  charactersShownAsQuestionMarks: [...pdf.missing],
  printTip: "Print at actual size (100%, not Fit to page). Print one copy on plain paper first and hold it against your sticker sheet.",
});
