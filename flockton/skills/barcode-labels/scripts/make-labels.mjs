// Makes a print-ready PDF of barcode labels on Avery-style sheets or label
// printer rolls, from a product export (any CSV) or a JSON list of items.
// Usage: node make-labels.mjs --help

import { args, fail, helpIf, parseColumns, readBytes, readJson, report, writeOut, number } from "./cli.mjs";
import { decodeBytes, readTable } from "./csv.mjs";
import { encodeBarcode, KINDS } from "./barcode.mjs";
import { SHEETS, expandCopies, placeLabels, spotPosition } from "./sheets.mjs";
import { FIELDS, cleanItems, formatPrice, guessMapping, itemsFromTable } from "./items.mjs";
import { Pdf, fitText, textWidth } from "./pdf.mjs";

const HELP = `
Barcode labels (from the Sparrowtag app).

  node make-labels.mjs --csv products.csv --out labels.pdf [options]
  node make-labels.mjs --items items.json --out labels.pdf [options]

Input (one of):
  --csv FILE         any product or inventory export; the first row is the headings
  --items FILE       JSON list: [{"code": "SKU-1", "name": "...", "variant": "...", "price": "12", "copies": 3}]
Options:
  --columns LIST     pick columns yourself: code=Heading,name=Heading,variant=...,price=...,copies=...
                     (use none to leave a field out, e.g. price=none)
  --sheet ID         ${Object.keys(SHEETS).join(", ")} (default avery5160)
  --kind KIND        ${Object.keys(KINDS).join(", ")} (default auto: UPC/EAN when the number is one, else Code 128)
  --start N          first label spot to use on a partly used sheet, counting across then down (default 1)
  --nudge-x IN       move everything right (negative = left), inches, up to 0.5
  --nudge-y IN       move everything down (negative = up), inches, up to 0.5
  --hide LIST        leave off: name, variant, price, code (the digits under the bars)
  --currency SYMBOL  put before plain-number prices (default $)
  --test-page        print only the label outlines, to check the sheet lines up
  --list-sheets      show the sheet ids and exit
  --out FILE         where to save the PDF (default barcode-labels.pdf)
`;

/** Narrowest bar, in inches, that ordinary scanners read reliably. */
const MIN_MODULE_IN = 0.0075;
/** Shortest bars worth printing, in inches. */
const MIN_BARS_IN = 0.2;

const v = args({
  csv: { type: "string" },
  items: { type: "string" },
  columns: { type: "string" },
  sheet: { type: "string" },
  kind: { type: "string" },
  start: { type: "string" },
  "nudge-x": { type: "string" },
  "nudge-y": { type: "string" },
  hide: { type: "string" },
  currency: { type: "string" },
  "test-page": { type: "boolean" },
  "list-sheets": { type: "boolean" },
  out: { type: "string" },
  help: { type: "boolean" },
});
helpIf(v, HELP);

if (v["list-sheets"]) {
  report({ sheets: Object.fromEntries(Object.entries(SHEETS).map(([id, s]) => [id, s.name])) });
  process.exit(0);
}

const sheetId = v.sheet ?? "avery5160";
const sheet = Object.hasOwn(SHEETS, sheetId) ? SHEETS[sheetId] : null;
if (!sheet) fail(`Unknown sheet "${sheetId}". Choose one of: ${Object.keys(SHEETS).join(", ")}.`);
const kind = v.kind ?? "auto";
if (!Object.hasOwn(KINDS, kind)) fail(`Unknown barcode kind "${kind}". Choose one of: ${Object.keys(KINDS).join(", ")}.`);
const perPage = sheet.cols * sheet.rows;
const start = Math.round(number(v.start, 1, 1, perPage, "start"));
const nudge = { x: number(v["nudge-x"], 0, -0.5, 0.5, "nudge-x"), y: number(v["nudge-y"], 0, -0.5, 0.5, "nudge-y") };
const hide = new Set((v.hide ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
for (const h of hide) if (!["name", "variant", "price", "code"].includes(h)) fail(`--hide takes name, variant, price or code (got "${h}").`);
const currency = v.currency ?? "$";
const out = v.out ?? "barcode-labels.pdf";

// ---- Items ----
/** @type {import("./items.mjs").Item[]} */
let items = [];
let skippedRows = 0;
/** @type {Record<string, string|null>|null} */
let mapping = null;
if (v["test-page"]) {
  items = [];
} else if (v.csv) {
  const table = readTable(decodeBytes(readBytes(v.csv, "CSV")));
  if (!table.headers.length) fail("The CSV file is empty.");
  const chosen = parseColumns(v.columns);
  for (const k of Object.keys(chosen)) if (!FIELDS.some((f) => f.id === k)) fail(`Unknown field "${k}" in --columns. Fields: ${FIELDS.map((f) => f.id).join(", ")}.`);
  for (const [k, h] of Object.entries(chosen)) if (h !== null && !table.headers.includes(h)) fail(`The CSV has no column called "${h}" (for ${k}). Its headings are: ${table.headers.join(" | ")}`);
  mapping = { ...guessMapping(table.headers, table.rows), ...chosen };
  if (!mapping.code) fail(`Couldn't tell which column holds the barcode or SKU. Headings: ${table.headers.join(" | ")}. Pick one with --columns code=<heading>.`);
  const r = itemsFromTable(table, mapping);
  items = r.items;
  skippedRows = r.skipped;
} else if (v.items) {
  items = cleanItems(readJson(v.items, "items"));
} else {
  fail("Give the products with --csv or --items (or use --test-page).");
}
if (!v["test-page"] && !items.length) fail("No products with a barcode or SKU were found.");

// ---- Encode, keeping only codes that are valid ----
/** @type {{code: string, name: string, error: string}[]} */
const problems = [];
const good = [];
for (const it of items) {
  const enc = encodeBarcode(it.code, /** @type {any} */ (kind));
  if (!enc.ok) problems.push({ code: it.code, name: it.name, error: enc.error });
  else good.push({ ...it, enc });
}
const { labels, truncated } = expandCopies(good);
if (!v["test-page"] && !labels.length) {
  report({ pdf: null, message: good.length ? "Every product is set to 0 copies, so there is nothing to print." : "None of the codes can be printed as barcodes; see notPrinted.", notPrinted: problems });
  process.exit(0);
}

// ---- Draw ----
const pdf = new Pdf({ title: v["test-page"] ? "Label alignment test" : "Barcode labels" });
const pages = v["test-page"] ? [new Array(perPage).fill(null)] : placeLabels(labels, sheet, start);
/** @type {Set<string>} */
const dense = new Set();
/** @type {Set<string>} */
const cramped = new Set();
for (const spots of pages) {
  const page = pdf.addPage(sheet.w, sheet.h);
  spots.forEach((label, i) => {
    const pos = spotPosition(sheet, i, nudge);
    if (v["test-page"]) {
      page.rect(pos.x, pos.y, sheet.lw, sheet.lh, { stroke: "#000000", width: 0.5 });
      page.text(String(i + 1), pos.x + sheet.lw / 2, pos.y + sheet.lh / 2 + 0.04, 8, { align: "center", color: "#888888" });
      return;
    }
    if (label) drawLabel(page, label, pos.x, pos.y);
  });
}

/**
 * One label: name and option/price lines above the bars, digits below.
 * Lines are dropped, smallest first, when the label is too short for them.
 * @param {import("./pdf.mjs").Page} page
 * @param {any} it
 * @param {number} x
 * @param {number} y
 */
function drawLabel(page, it, x, y) {
  const pad = Math.max(0.04, Math.min(0.1, Math.min(sheet.lw, sheet.lh) * 0.08));
  const W = sheet.lw - 2 * pad;
  const H = sheet.lh - 2 * pad;
  const small = Math.max(5, Math.min(9, H * 72 * 0.13));
  const nameSize = Math.max(5.5, Math.min(11, H * 72 * 0.16));
  const sub = [hide.has("variant") ? "" : it.variant, hide.has("price") ? "" : formatPrice(it.price, currency)].filter(Boolean).join("  ·  ");
  let showName = !hide.has("name") && !!it.name;
  let showSub = !!sub;
  const showCode = !hide.has("code");
  const barsHeight = () => H - (showName ? nameSize * 1.2 / 72 : 0) - (showSub ? small * 1.2 / 72 : 0) - (showCode ? small * 1.15 / 72 : 0) - 0.02;
  if (barsHeight() < MIN_BARS_IN && showSub) showSub = false;
  if (barsHeight() < MIN_BARS_IN && showName) showName = false;
  if (barsHeight() < MIN_BARS_IN) cramped.add(it.code);
  let cy = y + pad;
  if (showName) {
    const f = fitText(it.name, W * 72, nameSize * 1.05, { font: "bold", min: 5, max: nameSize });
    page.text(clip(f.fits ? f.lines[0] : it.name, W * 72, f.size, "bold"), x + sheet.lw / 2, cy + f.size * 0.85 / 72, f.size, { font: "bold", align: "center" });
    cy += (nameSize * 1.2) / 72;
  }
  if (showSub) {
    page.text(clip(sub, W * 72, small, "regular"), x + sheet.lw / 2, cy + small * 0.85 / 72, small, { align: "center" });
    cy += (small * 1.2) / 72;
  }
  const bh = Math.max(0.1, barsHeight());
  const modules = it.enc.modules;
  const mw = Math.min(W / modules.length, 0.02);
  if (mw < MIN_MODULE_IN) dense.add(it.code);
  const bx = x + (sheet.lw - mw * modules.length) / 2;
  for (let i = 0; i < modules.length; ) {
    if (!modules[i]) {
      i++;
      continue;
    }
    let run = 0;
    while (modules[i + run]) run++;
    page.rect(bx + i * mw, cy, run * mw, bh, { fill: "#000000" });
    i += run;
  }
  if (showCode) page.text(clip(it.enc.text, W * 72, small, "regular"), x + sheet.lw / 2, cy + bh + small * 0.95 / 72, small, { align: "center" });
}

/**
 * Shortens text with an ellipsis until it fits.
 * @param {string} s @param {number} maxW points @param {number} size @param {"regular"|"bold"} font
 */
function clip(s, maxW, size, font) {
  if (textWidth(s, size, font) <= maxW) return s;
  let t = s;
  while (t.length > 1 && textWidth(`${t}…`, size, font) > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

const path = writeOut(out, pdf.save());
report({
  pdf: path,
  sheet: sheet.name,
  pages: pages.length,
  labels: v["test-page"] ? 0 : labels.length,
  products: good.length,
  firstSpot: start,
  columns: mapping,
  skippedRowsWithoutCode: skippedRows,
  notPrinted: problems,
  tooDenseToScanReliably: [...dense],
  labelTooSmallForText: [...cramped],
  stoppedAtLimit: truncated,
  charactersShownAsQuestionMarks: [...pdf.missing],
  printTip: sheet.roll ? "Print at actual size (100%) on the label printer, with the label size set to match." : "Print at actual size (100%, not Fit to page). Print the --test-page on plain paper first and hold it against a label sheet to the light.",
});
