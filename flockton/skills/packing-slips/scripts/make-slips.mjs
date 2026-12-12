// Makes print-ready packing slips from any marketplace order export (TikTok
// Shop, Etsy, eBay, Shopify or anything else with headings).
// Usage: node make-slips.mjs --help

import { args, fail, helpIf, parseColumns, readBytes, report, writeOut } from "./cli.mjs";
import { decodeBytes, readTable } from "./csv.mjs";
import { FIELDS, detectSource, guessMapping } from "./mapping.mjs";
import { groupOrders, unitCount } from "./orders.mjs";
import { Pdf, textWidth, wrap } from "./pdf.mjs";

/** Slip sizes, inches. letter2 = two slips on one letter sheet, cut in half. */
const LAYOUTS = {
  letter: { name: "Letter, one slip per page", pw: 8.5, ph: 11, sw: 8.5, sh: 11, per: 1, margin: 0.5, base: 10 },
  letter2: { name: "Letter, two slips per page (cut in half)", pw: 8.5, ph: 11, sw: 8.5, sh: 5.5, per: 2, margin: 0.4, base: 9 },
  a4: { name: "A4, one slip per page", pw: 210 / 25.4, ph: 297 / 25.4, sw: 210 / 25.4, sh: 297 / 25.4, per: 1, margin: 0.5, base: 10 },
  label4x6: { name: "4 × 6 in label (thermal printer)", pw: 4, ph: 6, sw: 4, sh: 6, per: 1, margin: 0.2, base: 8 },
};

const HELP = `
Packing slips (from the Wrenslip app).

  node make-slips.mjs --csv orders.csv --out slips.pdf [options]

Options:
  --columns LIST   pick columns yourself: field=Heading,... (none leaves a field out). Fields:
                   ${FIELDS.map((f) => f.id).join(", ")}
  --layout ID      ${Object.entries(LAYOUTS).map(([id, l]) => `${id} (${l.name})`).join(", ")}; default letter2
  --shop NAME      your shop name for the top of each slip
  --message TEXT   a line at the bottom, e.g. "Thank you for your order!"
  --extra LIST     more columns to show beside each item, comma-separated headings
  --orders LIST    only these order numbers, comma-separated
  --list-columns   show the file's headings and the columns picked, and exit
  --out FILE       where to save the PDF (default packing-slips.pdf)
`;

const v = args({
  csv: { type: "string" },
  columns: { type: "string" },
  layout: { type: "string" },
  shop: { type: "string" },
  message: { type: "string" },
  extra: { type: "string" },
  orders: { type: "string" },
  "list-columns": { type: "boolean" },
  out: { type: "string" },
  help: { type: "boolean" },
});
helpIf(v, HELP);

const layoutId = v.layout ?? "letter2";
const L = Object.hasOwn(LAYOUTS, layoutId) ? LAYOUTS[layoutId] : null;
if (!L) fail(`Unknown layout "${layoutId}". Choose one of: ${Object.keys(LAYOUTS).join(", ")}.`);
const shop = (v.shop ?? "").trim().slice(0, 80);
const message = (v.message ?? "").trim().slice(0, 300);

const table = readTable(decodeBytes(readBytes(v.csv, "order CSV")));
if (!table.headers.length) fail("The CSV file is empty.");
const chosen = parseColumns(v.columns);
for (const k of Object.keys(chosen)) if (!FIELDS.some((f) => f.id === k)) fail(`Unknown field "${k}" in --columns. Fields: ${FIELDS.map((f) => f.id).join(", ")}.`);
for (const [k, h] of Object.entries(chosen)) if (h !== null && !table.headers.includes(h)) fail(`The CSV has no column called "${h}" (for ${k}). Its headings are: ${table.headers.join(" | ")}`);
const mapping = { ...guessMapping(table.headers), ...chosen };
const extras = (v.extra ?? "").split(",").map((s) => s.trim()).filter(Boolean);
for (const h of extras) if (!table.headers.includes(h)) fail(`The CSV has no column called "${h}" (in --extra). Its headings are: ${table.headers.join(" | ")}`);
const source = detectSource(table.headers);

if (v["list-columns"]) {
  report({ source: source || "unknown", headings: table.headers, columns: mapping, rows: table.rows.length });
  process.exit(0);
}
if (!mapping.item && !mapping.sku) fail(`Couldn't tell which column holds the item names. Headings: ${table.headers.join(" | ")}. Pick one with --columns item=<heading>.`);

let { orders, skipped } = groupOrders(table, mapping, extras);
/** @type {string[]} */
let missing = [];
if (v.orders) {
  const want = new Set(v.orders.split(",").map((s) => s.trim()).filter(Boolean));
  missing = [...want].filter((id) => !orders.some((o) => o.id === id));
  orders = orders.filter((o) => want.has(o.id));
  if (missing.length && !orders.length) fail(`None of those order numbers are in the file: ${missing.join(", ")}.`);
}
if (!orders.length) fail("No orders were found in the file.");

// ---- Layout ----
const B = L.base;
const lh = (size) => (size * 1.25) / 72; // line height, inches
const innerW = L.sw - 2 * L.margin;
const qtyW = 0.45 * (B / 10);
const skuW = mapping.sku ? Math.min(1.6, innerW * 0.22) : 0;
const itemW = innerW - qtyW - skuW - 0.1;

/**
 * Lines for one item row: the name, then the option and extra columns in gray.
 * @param {import("./orders.mjs").Item} it
 */
function itemLines(it) {
  const name = wrap(it.name || it.sku || "(no name)", itemW * 72, B, "regular");
  const subText = [it.variation, ...Object.entries(it.extras).filter(([, val]) => val).map(([k, val]) => `${k}: ${val}`)].filter(Boolean).join(" · ");
  const sub = subText ? wrap(subText, itemW * 72, B - 1.5, "regular") : [];
  return { item: it, name, sub, height: name.length * lh(B) + sub.length * lh(B - 1.5) + 0.08 };
}

/** Height of the slip parts above the items, inches. */
function headHeight(o, first) {
  let h = lh(B + 5) + lh(B) + 0.1;
  const tableHead = lh(B - 1) + 0.06;
  if (!first) return h + lh(B) + 0.1 + tableHead;
  if (o.buyer) h += lh(B);
  h += 0.12 + lh(B - 1) + Math.max(1, o.addressHidden ? 2 : o.address.length) * lh(B);
  return h + 0.2 + tableHead;
}

/** Height of the bottom: buyer's note and the message. */
function footHeight(o) {
  let h = lh(B); // the "N items" line
  if (o.note) h += 0.15 + wrap(`Note from buyer: ${o.note}`, (innerW - 0.2) * 72, B - 0.5).length * lh(B - 0.5) + 0.15;
  if (message) h += 0.15 + wrap(message, innerW * 72, B, "italic").length * lh(B);
  return h;
}

/**
 * Splits each order's items into slips that fit; long orders continue on more slips.
 * @returns {{o: any, rows: any[], part: number, parts: number}[]}
 */
function planSlips() {
  const slips = [];
  for (const o of orders) {
    const rows = o.items.map(itemLines);
    const chunks = [];
    let cur = [];
    let used = 0;
    let first = true;
    const room = (isFirst, withFoot) => L.sh - 2 * L.margin - headHeight(o, isFirst) - (withFoot ? footHeight(o) : 0);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const isLast = i === rows.length - 1;
      // The last row must leave room for the note and message too.
      const limit = room(first, isLast);
      if (cur.length && used + r.height > limit) {
        chunks.push(cur);
        cur = [];
        used = 0;
        first = false;
      }
      cur.push(r);
      used += r.height;
    }
    // When the note and message don't fit under the last rows, they get a slip of their own.
    if (cur.length && used > room(first, true)) {
      chunks.push(cur);
      cur = [];
    }
    chunks.push(cur);
    chunks.forEach((c, k) => slips.push({ o, rows: c, part: k + 1, parts: chunks.length }));
  }
  return slips;
}

const slips = planSlips();
const pdf = new Pdf({ title: "Packing slips" });
/** @type {import("./pdf.mjs").Page|null} */
let page = null;
slips.forEach((s, i) => {
  const slot = i % L.per;
  if (slot === 0) {
    page = pdf.addPage(L.pw, L.ph);
    if (L.per === 2) page.line(0.25, L.sh, L.pw - 0.25, L.sh, { stroke: "#b0b0b0", width: 0.5, dash: [4, 3] });
  }
  drawSlip(/** @type {any} */ (page), s, 0, slot * L.sh);
});

/**
 * @param {import("./pdf.mjs").Page} pg
 * @param {{o: any, rows: any[], part: number, parts: number}} s
 * @param {number} ox
 * @param {number} oy
 */
function drawSlip(pg, { o, rows, part, parts }, ox, oy) {
  const x = ox + L.margin;
  const right = ox + L.sw - L.margin;
  let y = oy + L.margin;
  const gray = "#555555";
  // Header
  y += lh(B + 5) * 0.8;
  if (shop) pg.text(clip(shop, innerW * 0.6, B + 5, "bold"), x, y, B + 5, { font: "bold" });
  pg.text(parts > 1 ? `Packing slip ${part} of ${parts}` : "Packing slip", right, y, B, { color: gray, align: "right" });
  y += lh(B + 5) * 0.2 + lh(B);
  const head = [`Order ${o.id}`, o.date].filter(Boolean).join("   ·   ");
  pg.text(clip(head, innerW, B, "bold"), x, y, B, { font: "bold" });
  y += 0.1;
  if (part === 1) {
    if (o.buyer) {
      y += lh(B);
      pg.text(clip(`Buyer: ${o.buyer}`, innerW, B), x, y, B);
    }
    y += 0.12 + lh(B - 1);
    pg.text("SHIP TO", x, y, B - 1, { font: "bold", color: gray });
    const addr = o.addressHidden ? ["Address hidden by the marketplace.", "It's printed on the shipping label."] : o.address.length ? o.address : ["(no address in the file)"];
    for (const line of addr) {
      y += lh(B);
      pg.text(clip(line, innerW, B), x, y, B, { color: o.addressHidden ? gray : "#000000" });
    }
    y += 0.2;
  } else {
    y += lh(B);
    pg.text("(continued)", x, y, B, { color: gray });
    y += 0.1;
  }
  // Items
  y += lh(B - 1);
  pg.text("QTY", x, y, B - 1, { font: "bold", color: gray });
  pg.text("ITEM", x + qtyW, y, B - 1, { font: "bold", color: gray });
  if (skuW) pg.text("SKU", right, y, B - 1, { font: "bold", color: gray, align: "right" });
  y += 0.06;
  pg.line(x, y, right, y, { stroke: "#000000", width: 0.75 });
  rows.forEach((r, k) => {
    let ry = y + lh(B) * 0.85 + 0.04;
    const item = r.item;
    pg.text(String(item.quantity), x, ry, B, { font: item.quantity > 1 ? "bold" : "regular" });
    if (skuW && item.sku) pg.text(clip(item.sku, skuW, B - 1), right, ry, B - 1, { align: "right", color: gray });
    for (const line of r.name) {
      pg.text(line, x + qtyW, ry, B);
      ry += lh(B);
    }
    for (const line of r.sub) {
      pg.text(line, x + qtyW, ry, B - 1.5, { color: gray });
      ry += lh(B - 1.5);
    }
    y += r.height;
    if (k < rows.length - 1) pg.line(x, y, right, y, { stroke: "#d0d0d0", width: 0.5 });
  });
  if (part === parts) {
    pg.line(x, y, right, y, { stroke: "#000000", width: 0.75 });
    const units = unitCount(o);
    y += lh(B);
    pg.text(`${units} item${units === 1 ? "" : "s"}`, x, y, B, { font: "bold" });
    // Bottom: buyer's note, then the message pinned to the bottom edge.
    if (o.note) {
      y += 0.15;
      const lines = wrap(`Note from buyer: ${o.note}`, (innerW - 0.2) * 72, B - 0.5);
      const h = lines.length * lh(B - 0.5) + 0.1;
      pg.rect(x, y, innerW, h, { fill: "#f2f2f2" });
      let ny = y + lh(B - 0.5) * 0.85 + 0.03;
      for (const line of lines) {
        pg.text(line, x + 0.1, ny, B - 0.5);
        ny += lh(B - 0.5);
      }
      y += h;
    }
    if (message) {
      const lines = wrap(message, innerW * 72, B, "italic");
      let my = oy + L.sh - L.margin - lines.length * lh(B) + lh(B) * 0.8;
      for (const line of lines) {
        pg.text(line, ox + L.sw / 2, my, B, { font: "italic", align: "center" });
        my += lh(B);
      }
    }
  }
}

/**
 * Shortens text with an ellipsis until it fits.
 * @param {string} s @param {number} maxIn inches @param {number} size @param {"regular"|"bold"} [font]
 */
function clip(s, maxIn, size, font = "regular") {
  const maxW = maxIn * 72;
  if (textWidth(s, size, font) <= maxW) return s;
  let t = s;
  while (t.length > 1 && textWidth(`${t}…`, size, font) > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

report({
  pdf: writeOut(v.out ?? "packing-slips.pdf", pdf.save()),
  layout: L.name,
  source: source || "unknown",
  columns: mapping,
  orders: orders.length,
  slips: slips.length,
  pages: pdf.pages.length,
  ordersNotFound: missing,
  ordersWithHiddenAddress: orders.filter((o) => o.addressHidden).map((o) => o.id),
  ordersWithoutAddress: orders.filter((o) => !o.addressHidden && !o.address.length).map((o) => o.id),
  rowsSkipped: skipped,
  charactersShownAsQuestionMarks: [...pdf.missing],
  printTip: L.per === 2 ? "Print at 100% and cut each sheet in half along the dashed line." : "Print at actual size (100%).",
});
