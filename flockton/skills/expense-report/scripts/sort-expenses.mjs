// Sorts bank and card statement exports into IRS Schedule C categories and
// writes two spreadsheets: every expense, and the year's totals by line.
// Usage: node sort-expenses.mjs --help

import { args, fail, helpIf, parseColumns, readBytes, readJson, report, writeOut } from "./cli.mjs";
import { decodeBytes, readTable } from "./csv.mjs";
import { CATEGORIES, expensesCsv, expensesFromStatement, formatMoney, guessBankMapping, summarize, summaryCsv, vendorKey } from "./expenses.mjs";
import { join } from "node:path";

const HELP = `
Expense report (from the Tallyjay app). Not tax advice.

  node sort-expenses.mjs --statement bank.csv [--statement card.csv ...] --out-dir reports [options]

Options:
  --statement FILE  a bank or credit card export (CSV); repeat for more files
  --rules FILE      JSON {"vendor as it appears": "category id", ...}; the person's own choices win
  --year YYYY       which tax year (default: the year most expenses fall in)
  --order mdy|dmy   how slashed dates are written, 03/04/2026 (default mdy, US)
  --out-is auto|negative|positive
                    with a single Amount column, whether money spent is negative (most banks)
                    or positive (most credit cards); auto works it out
  --columns LIST    pick columns yourself: date=...,vendor=...,amount=... or debit=...,credit=...
  --paid-with TEXT  label for the account, e.g. "Chase card" (one statement at a time)
  --list-categories show the category ids and Schedule C lines, and exit
  --out-dir DIR     folder for expenses-YEAR.csv and summary-YEAR.csv (default .)
`;

const v = args({
  statement: { type: "string", multiple: true },
  rules: { type: "string" },
  year: { type: "string" },
  order: { type: "string" },
  "out-is": { type: "string" },
  columns: { type: "string" },
  "paid-with": { type: "string" },
  "list-categories": { type: "boolean" },
  "out-dir": { type: "string" },
  help: { type: "boolean" },
});
helpIf(v, HELP);

if (v["list-categories"]) {
  report({ categories: Object.fromEntries(Object.entries(CATEGORIES).map(([id, c]) => [id, `${c.label}${c.line ? ` (Schedule C line ${c.line})` : " (not deductible / review)"}${c.hint ? `: ${c.hint}` : ""}`])) });
  process.exit(0);
}

const statements = v.statement ?? [];
if (!statements.length) fail("Give at least one statement with --statement.");
const order = v.order ?? "mdy";
if (order !== "mdy" && order !== "dmy") fail("--order must be mdy or dmy.");
const outIs = v["out-is"] ?? "auto";
if (!["auto", "negative", "positive"].includes(outIs)) fail("--out-is must be auto, negative or positive.");

/** @type {Record<string, string>} vendorKey → category */
const rules = {};
if (v.rules) {
  const raw = readJson(v.rules, "rules");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail('The rules file must look like {"vendor": "category id"}.');
  for (const [vendor, cat] of Object.entries(raw)) {
    if (!Object.hasOwn(CATEGORIES, cat)) fail(`Unknown category "${cat}" for "${vendor}". Run with --list-categories to see the ids.`);
    const key = vendorKey(vendor);
    if (key) rules[key] = /** @type {string} */ (cat);
  }
}

/** @type {any[]} */
const all = [];
const perFile = [];
for (const file of statements) {
  const table = readTable(decodeBytes(readBytes(file, "statement")));
  if (!table.headers.length) fail(`${file} is empty.`);
  const chosen = parseColumns(v.columns);
  for (const [k, h] of Object.entries(chosen)) {
    if (!["date", "vendor", "amount", "debit", "credit"].includes(k)) fail(`Unknown field "${k}" in --columns. Fields: date, vendor, amount, debit, credit.`);
    if (h !== null && !table.headers.includes(h)) fail(`${file} has no column called "${h}". Its headings are: ${table.headers.join(" | ")}`);
  }
  const map = { ...guessBankMapping(table.headers), ...chosen };
  if (!map.date || (!map.amount && !map.debit)) fail(`Couldn't find the date and amount columns in ${file}. Headings: ${table.headers.join(" | ")}. Pick them with --columns date=...,amount=...`);
  const r = expensesFromStatement(table, /** @type {any} */ (map), { outIs: /** @type {any} */ (outIs), order, rules, existing: all, paidWith: v["paid-with"] ?? "" });
  all.push(...r.expenses);
  perFile.push({ file, columns: map, added: r.expenses.length, skipped: r.skipped, spendingShownAs: r.outIs });
}
if (!all.length) fail("No spending was found in the statements (only deposits, or rows without a date or amount).");

// The tax year: the one most expenses fall in, unless given.
const counts = new Map();
for (const e of all) counts.set(e.date.slice(0, 4), (counts.get(e.date.slice(0, 4)) ?? 0) + 1);
const year = v.year ?? [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
if (!/^\d{4}$/.test(year)) fail("--year must be a four-digit year.");

const dir = v["out-dir"] ?? ".";
const s = summarize(all, year);

// Vendors still without a category, biggest first, for Claude to suggest.
const open = new Map();
for (const e of all) {
  if (e.category !== "uncategorized" || !e.date.startsWith(`${year}-`)) continue;
  const k = vendorKey(e.vendor) || e.vendor;
  const o = open.get(k) ?? { vendor: e.vendor, count: 0, cents: 0 };
  o.count++;
  o.cents += e.cents;
  open.set(k, o);
}

report({
  year,
  expensesFile: writeOut(join(dir, `expenses-${year}.csv`), expensesCsv(all, year)),
  summaryFile: writeOut(join(dir, `summary-${year}.csv`), summaryCsv(all, year)),
  statements: perFile,
  expenses: s.count,
  outsideThisYear: all.length - s.count,
  costOfGoodsSold: formatMoney(s.cogs),
  otherExpenses: formatMoney(s.expenses),
  total: formatMoney(s.total),
  byScheduleCLine: Object.fromEntries(Object.entries(s.byLine).map(([line, cents]) => [line, formatMoney(cents)])),
  markedPersonal: formatMoney(s.personal),
  needsCategory: [...open.values()].sort((a, b) => b.cents - a.cents).slice(0, 60).map((o) => ({ vendor: o.vendor, times: o.count, total: formatMoney(o.cents) })),
  needsCategoryCount: s.needsCategory,
  over75WithoutReceipt: s.missingReceipts,
  note: "Not tax advice. Keep receipts for expenses of $75 or more, and have a tax preparer check the totals.",
});
