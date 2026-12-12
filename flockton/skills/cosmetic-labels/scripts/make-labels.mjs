// Makes print-ready cosmetic labels (ingredient lists in FDA order, net
// contents in US and metric units, the business and reaction-report contact)
// on Avery-style sheets or label printer rolls.
// Usage: node make-labels.mjs --help

import { args, fail, helpIf, readJson, report, writeOut, number } from "./cli.mjs";
import { SHEETS, placeLabels, spotPosition } from "./sheets.mjs";
import { UNITS, MIN_LETTER_IN, MIN_LETTER_SMALL_IN, checkProduct, cleanProducts, declaration, ingredientsFromPaste, labelNameFor, netContents, netContentsMinHeight } from "./ingredients.mjs";
import { Pdf, fitText, textWidth, wrap, X_HEIGHT, CAP_HEIGHT } from "./pdf.mjs";

const HELP = `
Cosmetic ingredient labels (from the Canarycontents app).

  node make-labels.mjs --products products.json --out labels.pdf [options]

products.json:
  {
    "shop": {"business": "Shop name, City, ST", "contact": "phone, website or email"},
    "products": [{
      "name": "Rosemary Mint Hair Oil", "size": "4", "unit": "floz",
      "ingredients": [{"name": "Jojoba Oil", "amount": "60"}, {"name": "Mica", "amount": "0.5", "colorant": true}],
      "warnings": "For external use only.", "small": false, "copies": 10
    }]
  }
  unit: ${Object.keys(UNITS).join(", ")}. amount: grams, ounces or % (all the same kind), or leave
  them all empty to keep the typed order. Instead of "ingredients" you may give "ingredientsText":
  "Ingredients: a, b, c" or one "name, amount" per line.

Options:
  --layout L     all (everything on one label, default), pair (front label + ingredient label),
                 front (name and size only), back (ingredients, business, contact only)
  --sheet ID     ${Object.keys(SHEETS).join(", ")} (default avery5163)
  --start N      first label spot on a partly used sheet (default 1)
  --nudge-x IN, --nudge-y IN   move everything, inches, up to 0.5
  --test-page    print only the label outlines, to check the sheet lines up
  --check        check the products and print the ingredient lists, without making a PDF
  --out FILE     where to save the PDF (default cosmetic-labels.pdf)
`;

const v = args({
  products: { type: "string" },
  layout: { type: "string" },
  sheet: { type: "string" },
  start: { type: "string" },
  "nudge-x": { type: "string" },
  "nudge-y": { type: "string" },
  "test-page": { type: "boolean" },
  check: { type: "boolean" },
  out: { type: "string" },
  help: { type: "boolean" },
});
helpIf(v, HELP);

const LAYOUTS = ["all", "pair", "front", "back"];
const layout = v.layout ?? "all";
if (!LAYOUTS.includes(layout)) fail(`--layout must be one of ${LAYOUTS.join(", ")}.`);
const sheetId = v.sheet ?? "avery5163";
const sheet = Object.hasOwn(SHEETS, sheetId) ? SHEETS[sheetId] : null;
if (!sheet) fail(`Unknown sheet "${sheetId}". Choose one of: ${Object.keys(SHEETS).join(", ")}.`);
const perPage = sheet.cols * sheet.rows;
const start = Math.round(number(v.start, 1, 1, perPage, "start"));
const nudge = { x: number(v["nudge-x"], 0, -0.5, 0.5, "nudge-x"), y: number(v["nudge-y"], 0, -0.5, 0.5, "nudge-y") };
const out = v.out ?? "cosmetic-labels.pdf";
const need = { front: layout !== "back", back: layout !== "front" };

const pdf = new Pdf({ title: v["test-page"] ? "Label alignment test" : "Cosmetic labels" });

if (v["test-page"]) {
  const page = pdf.addPage(sheet.w, sheet.h);
  for (let i = 0; i < perPage; i++) {
    const pos = spotPosition(sheet, i, nudge);
    page.rect(pos.x, pos.y, sheet.lw, sheet.lh, { stroke: "#000000", width: 0.5 });
    page.text(String(i + 1), pos.x + sheet.lw / 2, pos.y + sheet.lh / 2 + 0.04, 8, { align: "center", color: "#888888" });
  }
  report({ pdf: writeOut(out, pdf.save()), sheet: sheet.name, pages: 1, printTip: "Print at 100% on plain paper and hold it against a label sheet to the light." });
  process.exit(0);
}

// ---- Products ----
const input = readJson(v.products, "products");
const rawList = Array.isArray(input) ? input : input?.products;
if (!Array.isArray(rawList) || !rawList.length) fail('The products file needs a "products" list.');
const shop = { business: String(input?.shop?.business ?? "").slice(0, 200), contact: String(input?.shop?.contact ?? "").slice(0, 200) };
// "ingredientsText" is turned into the ingredient list before cleaning.
const withText = rawList.map((p) => (p && typeof p === "object" && !Array.isArray(p.ingredients) && typeof p.ingredientsText === "string" ? { ...p, ingredients: ingredientsFromPaste(p.ingredientsText) } : p));
for (const p of withText) if (p && typeof p === "object" && p.unit !== undefined && !Object.hasOwn(UNITS, p.unit)) fail(`Unknown unit "${p.unit}" for ${p.name ?? "a product"}. Use one of: ${Object.keys(UNITS).join(", ")}.`);
const products = cleanProducts(withText);

/** @type {{product: string, problems: {level: string, text: string}[], ingredientList: string, netContents: string, labelNameSuggestions: {typed: string, suggested: string}[]}[]} */
const checks = [];
const printable = [];
for (const p of products) {
  const problems = checkProduct(p, shop, need);
  const d = declaration(p.ingredients);
  const suggestions = p.ingredients.map((i) => ({ typed: i.name, hit: labelNameFor(i.name) })).filter((s) => s.hit).map((s) => ({ typed: s.typed, suggested: /** @type {any} */ (s.hit).name }));
  checks.push({ product: p.name || "(no name)", problems, ingredientList: d.text, netContents: netContents(p.size, p.unit), labelNameSuggestions: suggestions });
  if (!problems.some((x) => x.level === "error")) printable.push({ p, d });
}

if (v.check) {
  report({ products: checks });
  process.exit(0);
}
if (!printable.length) {
  report({ pdf: null, message: "Nothing was printed: every product has a problem to fix first.", products: checks });
  process.exit(0);
}

// ---- Labels ----
/** @type {{p: any, d: any, part: "all"|"front"|"back"}[]} */
const labels = [];
for (const { p, d } of printable) {
  for (let k = 0; k < p.copies; k++) {
    if (layout === "pair") labels.push({ p, d, part: "front" }, { p, d, part: "back" });
    else labels.push({ p, d, part: /** @type {any} */ (layout) });
  }
}
if (!labels.length) {
  report({ pdf: null, message: "Every product is set to 0 copies, so there is nothing to print.", products: checks });
  process.exit(0);
}
if (labels.length > 5000) fail("That's more than 5,000 labels in one go. Print fewer copies at a time.");

/**
 * Smallest font size, in points, whose lowercase letters meet the legal height.
 * @param {boolean} small
 */
function legalBodySize(small) {
  return ((small ? MIN_LETTER_SMALL_IN : MIN_LETTER_IN) * 72) / X_HEIGHT;
}

/** @type {Set<string>} */
const tooMuchText = new Set();
const pages = placeLabels(labels, sheet, start);
for (const spots of pages) {
  const page = pdf.addPage(sheet.w, sheet.h);
  spots.forEach((label, i) => {
    if (!label) return;
    const pos = spotPosition(sheet, i, nudge);
    drawLabel(page, label, pos.x, pos.y);
  });
}

/**
 * One label. The net contents go at the bottom (the bottom 30% of the front,
 * 21 CFR 701.13(e)) in bold, at least as tall as the label's area requires.
 * @param {import("./pdf.mjs").Page} page
 * @param {{p: any, d: any, part: string}} label
 * @param {number} x
 * @param {number} y
 */
function drawLabel(page, { p, d, part }, x, y) {
  const pad = Math.max(0.05, Math.min(0.12, Math.min(sheet.lw, sheet.lh) * 0.07));
  const W = (sheet.lw - 2 * pad) * 72;
  const H = (sheet.lh - 2 * pad) * 72;
  const cx = x + sheet.lw / 2;
  let top = y + pad;
  let bottom = y + sheet.lh - pad;
  let ok = true;

  if (part !== "back") {
    // Net contents: digits (capital height) at least the legal height for this panel's area.
    const net = netContents(p.size, p.unit);
    const minNet = (netContentsMinHeight(sheet.lw * sheet.lh) * 72) / CAP_HEIGHT;
    let netSize = Math.max(minNet, Math.min(16, H * 0.11));
    while (netSize > minNet && textWidth(net, netSize, "bold") > W) netSize -= 0.25;
    if (textWidth(net, netSize, "bold") > W) ok = false;
    page.text(net, cx, bottom - netSize * 0.2 / 72, netSize, { font: "bold", align: "center" });
    bottom -= (netSize * 1.35) / 72;
  }
  if (part === "front") {
    const f = fitText(p.name, W, (bottom - top) * 72 * 0.8, { font: "bold", min: 6, max: 24 });
    if (!f.fits) ok = false;
    const blockH = (f.lines.length * f.size * 1.2) / 72;
    let ly = top + ((bottom - top) - blockH) / 2;
    for (const line of f.lines) {
      page.text(line, cx, ly + (f.size * 0.95) / 72, f.size, { font: "bold", align: "center" });
      ly += (f.size * 1.2) / 72;
    }
  }
  if (part === "all") {
    const f = fitText(p.name, W, H * 0.22, { font: "bold", min: legalBodySize(p.small), max: 18 });
    if (!f.fits) ok = false;
    for (const line of f.lines) {
      page.text(line, cx, top + (f.size * 0.95) / 72, f.size, { font: "bold", align: "center" });
      top += (f.size * 1.2) / 72;
    }
    top += 0.03;
  }
  if (part !== "front") {
    const body = [`Ingredients: ${d.text}`, p.warnings.trim(), shop.business.trim(), `Questions or reactions? ${shop.contact.trim()}`].filter(Boolean).join("\n");
    const min = legalBodySize(p.small);
    const f = fitText(body, W, (bottom - top) * 72, { min, max: 11, leading: 1.15 });
    if (!f.fits) ok = false;
    let ly = top;
    for (const line of f.fits ? f.lines : wrap(body, W, min)) {
      if (ly + (f.size * 1.15) / 72 > bottom + 0.01) break;
      page.text(line, x + pad, ly + (f.size * 0.95) / 72, f.size);
      ly += (f.size * 1.15) / 72;
    }
  }
  if (!ok) {
    tooMuchText.add(p.name || "(no name)");
    page.rect(x + 0.02, y + 0.02, sheet.lw - 0.04, sheet.lh - 0.04, { stroke: "#e5484d", width: 2 });
  }
}

report({
  pdf: writeOut(out, pdf.save()),
  sheet: sheet.name,
  layout,
  pages: pages.length,
  labels: labels.length,
  products: checks,
  tooMuchTextForThisLabel: [...tooMuchText],
  charactersShownAsQuestionMarks: [...pdf.missing],
  printTip: tooMuchText.size
    ? "Some labels can't fit their text at the legal letter size and are outlined in red. Use a bigger label, the pair layout, or shorter warnings, then make the PDF again."
    : "Print at actual size (100%, not Fit to page).",
});
