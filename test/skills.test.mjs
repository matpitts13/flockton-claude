// Runs each Node skill script the way Claude does and checks the report and
// the PDF. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { stale } from "../tools/sync-shared.mjs";
import { Pdf, encode, fitText, loadImage, textWidth, wrap } from "../shared/pdf.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fx = (f) => join(root, "test", "fixtures", f);
const outDir = join(root, "test", "output");
mkdirSync(outDir, { recursive: true });
const skill = (name, script) => join(root, "flockton", "skills", name, "scripts", script);

/** Runs a script and returns its JSON report (also for exit code 1). */
function run(script, args) {
  try {
    return JSON.parse(execFileSync(process.execPath, [script, ...args], { encoding: "utf8" }));
  } catch (err) {
    if (err.stdout) return JSON.parse(err.stdout);
    throw err;
  }
}

/** Checks the file is a PDF whose cross-reference offsets all point at their objects; returns the page count. */
function checkPdf(path) {
  const s = readFileSync(path).toString("latin1");
  assert.ok(s.startsWith("%PDF-1.4"), "starts with the PDF header");
  const start = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(start, start + 4), "xref");
  const rows = s.slice(start).split("\n").slice(3).filter((l) => / n $/.test(l));
  rows.forEach((row, i) => assert.equal(s.slice(Number(row.slice(0, 10)), Number(row.slice(0, 10)) + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
  return Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(s)[1]);
}

test("every skill has up-to-date copies of the shared files", () => {
  assert.deepEqual(stale(), []);
});

test("pdf: text encoding, widths, wrapping and fitting", () => {
  const missing = new Set();
  assert.deepEqual(encode("Café – ok", missing), [67, 97, 102, 0xe9, 32, 0x96, 32, 111, 107]);
  assert.deepEqual(encode("ő", missing), [111]);
  encode("日", missing);
  assert.ok(missing.has("日"));
  assert.equal(textWidth("Hello", 10), (722 + 556 + 222 + 222 + 556) / 100);
  assert.ok(textWidth("Hello", 10, "bold") > textWidth("Hello", 10));
  const lines = wrap("one two three four five six", 40, 10);
  assert.ok(lines.length > 1 && lines.every((l) => textWidth(l, 10) <= 40));
  assert.deepEqual(wrap("a\nb", 100, 10), ["a", "b"]);
  const long = wrap("Supercalifragilisticexpialidocious", 30, 10);
  assert.ok(long.length > 1 && long.every((l) => textWidth(l, 10) <= 30));
  const f = fitText("Thank you for your order", 100, 40, { max: 30 });
  assert.ok(f.fits && f.size > 4 && f.size <= 30);
  assert.equal(fitText("x ".repeat(500), 20, 10, { min: 6 }).fits, false);
});

test("pdf: reads PNG (with transparency, palette) and JPEG pictures", () => {
  const rgba = loadImage(readFileSync(fx("art.png")));
  assert.equal(rgba.width, 400);
  assert.ok(rgba.smask, "transparent PNG keeps its transparency");
  assert.equal(loadImage(readFileSync(fx("art-palette.png"))).height, 300);
  const jpg = loadImage(readFileSync(fx("art.jpg")));
  assert.equal(jpg.width, 600);
  assert.throws(() => loadImage(Buffer.from("GIF89a")), /JPEG or PNG/);
  const pdf = new Pdf();
  const page = pdf.addPage(4, 6);
  page.image(rgba, 0, 0, 2, 1.5);
  page.image(jpg, 1, 1, 2, 2);
  page.turned(2, 3, 1, () => page.text("turned", 2, 3, 12));
  page.clipped({ kind: "ellipse", x: 0, y: 0, w: 2, h: 2 }, () => page.rect(0, 0, 2, 2, { fill: "#ff0000" }));
  const file = join(outDir, "pdf-unit.pdf");
  writeFileSync(file, pdf.save());
  assert.equal(checkPdf(file), 1);
});

test("barcode labels: reads a Shopify export and lays labels from the start spot", () => {
  const out = join(outDir, "barcodes.pdf");
  const r = run(skill("barcode-labels", "make-labels.mjs"), ["--csv", fx("products.csv"), "--sheet", "avery5160", "--start", "2", "--out", out]);
  assert.equal(r.ok, true);
  assert.equal(r.columns.code, "Variant SKU");
  assert.equal(r.labels, 4);
  assert.equal(checkPdf(out), 1);
});

test("barcode labels: a UPC with a wrong check digit is refused, not printed", () => {
  const out = join(outDir, "barcodes-upc.pdf");
  const r = run(skill("barcode-labels", "make-labels.mjs"), ["--csv", fx("products.csv"), "--columns", "code=Variant Barcode", "--kind", "upca", "--out", out]);
  assert.equal(r.ok, true);
  assert.equal(r.products, 1);
  assert.equal(r.notPrinted.length, 1);
  assert.match(r.notPrinted[0].error, /last digit/);
  // When nothing can be printed there is no PDF (never an empty, broken one).
  const none = run(skill("barcode-labels", "make-labels.mjs"), ["--items", fx("bad-items.json"), "--kind", "upca", "--out", join(outDir, "none.pdf")]);
  assert.equal(none.pdf, null);
  assert.equal(none.notPrinted.length, 1);
  assert.throws(() => new Pdf().save(), /at least one page/);
  assert.match(run(skill("barcode-labels", "make-labels.mjs"), ["--items", fx("bad-items.json"), "--sheet", "constructor"]).error, /Unknown sheet/);
});

test("barcode labels: plain-words errors for a wrong sheet or column", () => {
  assert.match(run(skill("barcode-labels", "make-labels.mjs"), ["--csv", fx("products.csv"), "--sheet", "avery9999"]).error, /Unknown sheet/);
  assert.match(run(skill("barcode-labels", "make-labels.mjs"), ["--csv", fx("products.csv"), "--columns", "code=Nope"]).error, /no column called "Nope"/);
  assert.match(run(skill("barcode-labels", "make-labels.mjs"), ["--bogus"]).error, /Unknown option/);
  const t = run(skill("barcode-labels", "make-labels.mjs"), ["--test-page", "--sheet", "roll2x1", "--out", join(outDir, "test-page.pdf")]);
  assert.equal(t.pages, 1);
});

test("cosmetic labels: FDA ingredient order, net contents, problems reported", () => {
  const out = join(outDir, "cosmetic.pdf");
  const r = run(skill("cosmetic-labels", "make-labels.mjs"), ["--products", fx("products.json"), "--out", out]);
  assert.equal(r.ok, true);
  const [oil, butter, empty] = r.products;
  assert.equal(oil.ingredientList, "Jojoba Oil, Castor Oil, Rosemary Oil, Peppermint Oil, Vitamin E, Mica");
  assert.equal(oil.netContents, "4 fl oz (118 mL)");
  assert.equal(butter.netContents, "Net wt. 8 oz (226 g)");
  assert.ok(empty.problems.some((p) => p.level === "error"));
  assert.equal(r.labels, 3, "2 oil + 1 butter; the product with errors isn't printed");
  assert.deepEqual(r.tooMuchTextForThisLabel, []);
  assert.equal(checkPdf(out), 1);
});

test("cosmetic labels: text that can't fit at the legal size is flagged, pair layout doubles labels", () => {
  const tiny = run(skill("cosmetic-labels", "make-labels.mjs"), ["--products", fx("products.json"), "--sheet", "roll2x1", "--out", join(outDir, "cos-tiny.pdf")]);
  assert.ok(tiny.tooMuchTextForThisLabel.includes("Rosemary Mint Hair Oil"));
  const pair = run(skill("cosmetic-labels", "make-labels.mjs"), ["--products", fx("products.json"), "--layout", "pair", "--out", join(outDir, "cos-pair.pdf")]);
  assert.equal(pair.labels, 6);
  assert.match(run(skill("cosmetic-labels", "make-labels.mjs"), ["--products", fx("products.json"), "--layout", "sideways"]).error, /--layout/);
});

test("packing slips: Etsy export, two per page, buyer note and options", () => {
  const out = join(outDir, "slips-etsy.pdf");
  const r = run(skill("packing-slips", "make-slips.mjs"), ["--csv", fx("etsy-orders.csv"), "--shop", "Juniper Test Co.", "--message", "Thank you!", "--out", out]);
  assert.equal(r.source, "Etsy");
  assert.equal(r.orders, 2);
  assert.equal(r.pages, 1);
  assert.equal(checkPdf(out), 1);
});

test("packing slips: TikTok hidden addresses and the column-description row", () => {
  const r = run(skill("packing-slips", "make-slips.mjs"), ["--csv", fx("tiktok-orders.csv"), "--out", join(outDir, "slips-tiktok.pdf")]);
  assert.equal(r.source, "TikTok Shop");
  assert.deepEqual(r.ordersWithHiddenAddress, ["5770"]);
  assert.equal(r.rowsSkipped, 1);
});

test("packing slips: a 40-item order continues onto more slips", () => {
  const r = run(skill("packing-slips", "make-slips.mjs"), ["--csv", fx("long-order.csv"), "--layout", "letter2", "--message", "Thanks", "--out", join(outDir, "slips-long.pdf")]);
  assert.equal(r.orders, 1);
  assert.ok(r.slips >= 2);
  const one = run(skill("packing-slips", "make-slips.mjs"), ["--csv", fx("long-order.csv"), "--layout", "letter", "--out", join(outDir, "slips-long-letter.pdf")]);
  assert.ok(one.slips < r.slips, "a full page holds more rows than a half page");
  const only = run(skill("packing-slips", "make-slips.mjs"), ["--csv", fx("etsy-orders.csv"), "--orders", "3002", "--out", join(outDir, "slips-one.pdf")]);
  assert.equal(only.orders, 1);
  const some = run(skill("packing-slips", "make-slips.mjs"), ["--csv", fx("etsy-orders.csv"), "--orders", "3002,999", "--out", join(outDir, "slips-some.pdf")]);
  assert.deepEqual(some.ordersNotFound, ["999"]);
  assert.match(run(skill("packing-slips", "make-slips.mjs"), ["--csv", fx("etsy-orders.csv"), "--orders", "999"]).error, /None of those/);
});

test("thank-you stickers: fills a sheet, turns cards sideways, makes a template", () => {
  const r = run(skill("thank-you-stickers", "make-sheet.mjs"), ["--design", fx("design.json"), "--out", join(outDir, "stickers.pdf")]);
  assert.equal(r.ok, true);
  assert.equal(r.perSheet, 12);
  assert.equal(r.textTooSmall, false);
  assert.equal(checkPdf(join(outDir, "stickers.pdf")), 1);
  const c = run(skill("thank-you-stickers", "make-sheet.mjs"), ["--design", fx("design-card.json"), "--out", join(outDir, "cards.pdf")]);
  assert.equal(c.turnedSideways, true);
  assert.equal(c.pages, 2);
  const t = run(skill("thank-you-stickers", "make-sheet.mjs"), ["--template", "c2", "--out", join(outDir, "template.svg")]);
  assert.ok(existsSync(t.template));
  assert.match(readFileSync(t.template, "utf8"), /<svg/);
});

test("expense report: Schedule C lines, rules, incoming money skipped", () => {
  const dir = join(outDir, "expenses");
  const r = run(skill("expense-report", "sort-expenses.mjs"), ["--statement", fx("card.csv"), "--rules", fx("rules.json"), "--out-dir", dir]);
  assert.equal(r.year, "2026");
  assert.equal(r.expenses, 5);
  assert.equal(r.costOfGoodsSold, "$360.00");
  assert.equal(r.byScheduleCLine["10"], "$25.10");
  assert.equal(r.statements[0].skipped.incoming, 1);
  assert.deepEqual(r.needsCategory.map((n) => n.vendor), ["SQ *FARMERS MKT"]);
  assert.match(readFileSync(r.summaryFile, "utf8"), /Line 38/);
  // The same statement twice adds nothing the second time.
  const twice = run(skill("expense-report", "sort-expenses.mjs"), ["--statement", fx("card.csv"), "--statement", fx("card.csv"), "--out-dir", dir]);
  assert.equal(twice.expenses, 5);
  assert.match(run(skill("expense-report", "sort-expenses.mjs"), ["--statement", fx("card.csv"), "--rules", fx("bad-rules.json")]).error, /Unknown category/);
});
