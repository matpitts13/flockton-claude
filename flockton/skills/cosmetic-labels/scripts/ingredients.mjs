// Copied from the Canarycontents app (src/shared/ingredients.js); keep the two in step.
// Cosmetic ingredient lists and net contents, following the FDA labeling rules
// (21 CFR 701.3 and 701.13) and MoCRA's reaction-report contact (21 U.S.C. 364e).
// Pure functions: no DOM, no Electron, so the tests load this directly.

/**
 * @typedef {object} Ingredient
 * @property {string} name as it should print
 * @property {string} amount what the user typed: "40", "40 g", "2.5%", "" (unknown)
 * @property {boolean} colorant color additives may go last in any order (701.3(f)(3))
 */

/**
 * @typedef {object} Product
 * @property {string} name statement of identity, e.g. "Rosemary Mint Hair Oil"
 * @property {string} size net contents number as typed
 * @property {"oz"|"floz"|"g"|"ml"} unit
 * @property {Ingredient[]} ingredients
 * @property {string} warnings warnings or directions (optional)
 * @property {boolean} small the container has under 12 sq in for labeling (701.3(p))
 * @property {number} copies how many labels (or front-and-back pairs) to print
 */

export const UNITS = {
  oz: "oz (weight)",
  floz: "fl oz (liquid)",
  g: "g",
  ml: "mL",
};

/** Lowercase letters must be at least this tall, in inches (701.3(b)). */
export const MIN_LETTER_IN = 1 / 16;
/** …or this tall on containers with under 12 sq in for labeling (701.3(p)). */
export const MIN_LETTER_SMALL_IN = 1 / 32;

const G_PER_OZ = 28.349523125;
const ML_PER_FLOZ = 29.5735295625;

/**
 * Reads an amount: "40", "40 g", "2,5 %", "0.5%". Returns null when it isn't a number.
 * @param {string} s
 * @returns {{value: number, percent: boolean}|null}
 */
export function parseAmount(s) {
  const t = String(s ?? "").trim().toLowerCase();
  if (!t) return null;
  // "1,000" is a thousands separator; "2,5" is a decimal comma. Volumes (mL)
  // aren't weights, so they're refused rather than sorted as if they were.
  const m = /^(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?|[.,]\d+)\s*(%|g|grams?|gr|oz|lbs?|kg)?$/.exec(t);
  if (!m) return null;
  const num = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(m[1]) ? m[1].replace(/,/g, "") : m[1].replace(",", ".");
  let value = Number(num);
  if (!Number.isFinite(value) || value < 0) return null;
  const unit = m[2] ?? "";
  // Mixed weights still sort correctly once they're all in grams.
  if (unit === "oz") value *= G_PER_OZ;
  else if (unit.startsWith("lb")) value *= G_PER_OZ * 16;
  else if (unit === "kg") value *= 1000;
  return { value, percent: unit === "%" };
}

/**
 * Builds the ingredient declaration in the order the rules require:
 *  - everything above 1% in descending order of weight,
 *  - then everything at 1% or less (also descending, which is always allowed),
 *  - then color additives, in the order typed.
 * Duplicate names are merged. When any amount is missing the list can't be
 * sorted, so it stays in the order typed and `sorted` is false.
 * @param {Ingredient[]} list
 */
export function declaration(list) {
  /** @type {Map<string, {name: string, amount: number|null, percent: boolean, colorant: boolean, order: number, bad: boolean}>} */
  const merged = new Map();
  let order = 0;
  for (const ing of list) {
    const name = cleanName(ing.name);
    if (!name) continue;
    const key = name.toLowerCase();
    const a = parseAmount(ing.amount);
    const bad = String(ing.amount ?? "").trim() !== "" && !a;
    const prev = merged.get(key);
    if (prev) {
      prev.amount = prev.amount == null || !a ? null : prev.amount + a.value;
      prev.colorant ||= !!ing.colorant;
      prev.bad ||= bad;
    } else {
      merged.set(key, { name, amount: a ? a.value : null, percent: !!a?.percent, colorant: !!ing.colorant, order: order++, bad });
    }
  }
  const rows = [...merged.values()];
  const named = rows.length;
  const missing = rows.filter((r) => r.amount == null).length;
  const percentRows = rows.filter((r) => r.amount != null && r.percent).length;
  const mixed = percentRows > 0 && percentRows < rows.length - missing;
  const total = rows.reduce((t, r) => t + (r.amount ?? 0), 0);
  const sorted = named > 0 && missing === 0 && !mixed && total > 0;

  /** @type {typeof rows} */
  let ordered;
  if (sorted) {
    const byWeight = (a, b) => b.amount - a.amount || a.order - b.order;
    const base = rows.filter((r) => !r.colorant).sort(byWeight);
    const colors = rows.filter((r) => r.colorant).sort((a, b) => a.order - b.order);
    ordered = [...base, ...colors];
  } else {
    ordered = rows;
  }
  return {
    names: ordered.map((r) => r.name),
    text: ordered.map((r) => r.name).join(", "),
    sorted,
    missing,
    mixed,
    bad: rows.filter((r) => r.bad).map((r) => r.name),
    /** Shares in percent, in printed order (null when unsorted). */
    shares: sorted ? ordered.map((r) => (r.amount / total) * 100) : null,
    percentTotal: sorted && percentRows === rows.length ? total : null,
  };
}

/** @param {unknown} s */
function cleanName(s) {
  return String(s ?? "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;.]+|[\s,;.]+$/g, "")
    .slice(0, 120);
}

/**
 * The net contents line, in US units first with metric after (both, as the
 * Fair Packaging and Labeling Act asks). Conversions round down so the label
 * never claims more than the container holds.
 * @param {string} size
 * @param {Product["unit"]} unit
 * @returns {string} "" when the size isn't a number
 */
export function netContents(size, unit) {
  const raw = String(size ?? "").trim().replace(",", ".");
  if (!/^(\d+(\.\d+)?|\.\d+)$/.test(raw)) return "";
  const n = Number(raw);
  if (!(n > 0)) return "";
  // Whole numbers from 10, one decimal from 1, two below that; always rounded down.
  const show = (v) => {
    const d = v >= 10 ? 1 : v >= 1 ? 10 : 100;
    return String(Math.floor(v * d + 1e-9) / d);
  };
  const typed = Math.floor(n * 100 + 1e-9) > 0 ? String(Math.floor(n * 100 + 1e-9) / 100) : String(n);
  // A conversion that rounds down to nothing is left off rather than printed as 0.
  const both = (main, other, otherUnit) => (other === "0" ? main : `${main} (${other} ${otherUnit})`);
  switch (unit) {
    case "oz":
      return both(`Net wt. ${typed} oz`, show(n * G_PER_OZ), "g");
    case "g": {
      const oz = show(n / G_PER_OZ);
      return oz === "0" ? `Net wt. ${typed} g` : `Net wt. ${oz} oz (${typed} g)`;
    }
    case "floz":
      return both(`${typed} fl oz`, show(n * ML_PER_FLOZ), "mL");
    case "ml": {
      const fl = show(n / ML_PER_FLOZ);
      return fl === "0" ? `${typed} mL` : `${fl} fl oz (${typed} mL)`;
    }
    default:
      return "";
  }
}

/**
 * Smallest height for the net contents numbers, by the area of the front of
 * the package in square inches (21 CFR 701.13(i)).
 * @param {number} area
 */
export function netContentsMinHeight(area) {
  if (area <= 5) return 1 / 16;
  if (area <= 25) return 1 / 8;
  if (area <= 100) return 3 / 16;
  if (area <= 400) return 1 / 4;
  return 1 / 2;
}

/**
 * Problems a seller should fix before printing. `need` says which parts print.
 * @param {Product} p
 * @param {{business: string, contact: string}} shop
 * @param {{front: boolean, back: boolean}} need
 * @returns {{level: "error"|"note", text: string}[]}
 */
export function checkProduct(p, shop, need) {
  /** @type {{level: "error"|"note", text: string}[]} */
  const out = [];
  if (need.front) {
    if (!p.name.trim()) out.push({ level: "error", text: "Add the product name (what it is, like “Lavender Body Butter”)." });
    if (!netContents(p.size, p.unit)) out.push({ level: "error", text: "Add the net contents (the size), like 4 oz." });
  }
  if (need.back) {
    const d = declaration(p.ingredients);
    if (!d.names.length) out.push({ level: "error", text: "Add the ingredients." });
    if (d.bad.length) out.push({ level: "error", text: `Amount isn't a number for: ${d.bad.join(", ")}.` });
    if (d.mixed) out.push({ level: "error", text: "Some amounts are percentages and some are weights. Use one or the other so the list can be sorted." });
    else if (d.names.length && !d.sorted) out.push({ level: "note", text: "Printed in the order you typed. Add an amount (grams or %) to every ingredient and they're sorted for you." });
    if (d.percentTotal != null && Math.abs(d.percentTotal - 100) > 0.5) out.push({ level: "note", text: `The percentages add up to ${Math.round(d.percentTotal * 10) / 10}%, not 100%. The order is still right.` });
    if (!shop.business.trim()) out.push({ level: "error", text: "Add your business name and city under Your business (it must be on the label)." });
    if (!shop.contact.trim()) out.push({ level: "error", text: "Add a phone number, website or email under Your business, for customers to report reactions (required since December 2024)." });
  }
  return out;
}

// Common handmade-cosmetic ingredients and the names that go on a label
// (INCI names, which FDA accepts under 701.3(c)). Only suggestions: the
// seller chooses. Keys are lowercase, without words like "organic".
/** @type {Record<string, {name: string, colorant?: boolean}>} */
const LABEL_NAMES = {
  "shea butter": { name: "Butyrospermum Parkii (Shea) Butter" },
  "cocoa butter": { name: "Theobroma Cacao (Cocoa) Seed Butter" },
  "mango butter": { name: "Mangifera Indica (Mango) Seed Butter" },
  "coconut oil": { name: "Cocos Nucifera (Coconut) Oil" },
  "olive oil": { name: "Olea Europaea (Olive) Fruit Oil" },
  "sweet almond oil": { name: "Prunus Amygdalus Dulcis (Sweet Almond) Oil" },
  "almond oil": { name: "Prunus Amygdalus Dulcis (Sweet Almond) Oil" },
  "jojoba oil": { name: "Simmondsia Chinensis (Jojoba) Seed Oil" },
  "argan oil": { name: "Argania Spinosa Kernel Oil" },
  "castor oil": { name: "Ricinus Communis (Castor) Seed Oil" },
  "avocado oil": { name: "Persea Gratissima (Avocado) Oil" },
  "sunflower oil": { name: "Helianthus Annuus (Sunflower) Seed Oil" },
  "grapeseed oil": { name: "Vitis Vinifera (Grape) Seed Oil" },
  "rosehip oil": { name: "Rosa Canina Fruit Oil" },
  "hemp seed oil": { name: "Cannabis Sativa Seed Oil" },
  "hempseed oil": { name: "Cannabis Sativa Seed Oil" },
  beeswax: { name: "Beeswax" },
  "candelilla wax": { name: "Euphorbia Cerifera (Candelilla) Wax" },
  "aloe vera": { name: "Aloe Barbadensis Leaf Juice" },
  "aloe vera juice": { name: "Aloe Barbadensis Leaf Juice" },
  "vitamin e": { name: "Tocopherol" },
  "vitamin e oil": { name: "Tocopherol" },
  "lavender oil": { name: "Lavandula Angustifolia (Lavender) Oil" },
  "peppermint oil": { name: "Mentha Piperita (Peppermint) Oil" },
  "rosemary oil": { name: "Rosmarinus Officinalis (Rosemary) Leaf Oil" },
  "tea tree oil": { name: "Melaleuca Alternifolia (Tea Tree) Leaf Oil" },
  "eucalyptus oil": { name: "Eucalyptus Globulus Leaf Oil" },
  "fragrance oil": { name: "Fragrance" },
  "baking soda": { name: "Sodium Bicarbonate" },
  "kaolin clay": { name: "Kaolin" },
  "bentonite clay": { name: "Bentonite" },
  "colloidal oatmeal": { name: "Avena Sativa (Oat) Kernel Flour" },
  "arrowroot powder": { name: "Maranta Arundinacea Root Powder" },
  cornstarch: { name: "Zea Mays (Corn) Starch" },
  "corn starch": { name: "Zea Mays (Corn) Starch" },
  "distilled water": { name: "Water" },
  mica: { name: "Mica", colorant: true },
  "iron oxide": { name: "Iron Oxides", colorant: true },
  "iron oxides": { name: "Iron Oxides", colorant: true },
  "titanium dioxide": { name: "Titanium Dioxide", colorant: true },
  ultramarines: { name: "Ultramarines", colorant: true },
  "ultramarine blue": { name: "Ultramarines", colorant: true },
};

const FILLER = /\b(organic|certified|pure|natural|unrefined|refined|virgin|extra|cold[- ]pressed|essential|fractionated|raw)\b/g;

/**
 * A suggested label name for a common ingredient, or null.
 * @param {string} typed
 * @returns {{name: string, colorant: boolean}|null}
 */
export function labelNameFor(typed) {
  const key = String(typed ?? "").toLowerCase().replace(FILLER, " ").replace(/\s+/g, " ").trim();
  const hit = LABEL_NAMES[key];
  if (!hit || hit.name.toLowerCase() === String(typed).trim().toLowerCase()) return null;
  return { name: hit.name, colorant: !!hit.colorant };
}

/**
 * Turns pasted text into ingredients: rows of "name, amount" (tabs or commas)
 * from a spreadsheet, or one line "Ingredients: a, b, c" copied from a label.
 * @param {string} text
 * @returns {Ingredient[]}
 */
export function ingredientsFromPaste(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  /** @type {Ingredient[]} */
  const out = [];
  if (lines.length === 1 && !lines[0].includes("\t")) {
    const body = lines[0].replace(/^ingredients\s*:\s*/i, "");
    for (const part of body.split(/,(?![^()]*\))/)) {
      const name = cleanName(part);
      if (name) out.push({ name, amount: "", colorant: false });
    }
    return out.slice(0, 200);
  }
  for (const line of lines) {
    let name;
    let amount = "";
    if (line.includes("\t")) {
      const cells = line.split("\t");
      name = cleanName(cells[0]);
      amount = (cells.slice(1).find((c) => parseAmount(c)) ?? "").trim();
    } else {
      // "Shea butter, 1,000": the name is before the first comma outside brackets.
      const cut = line.search(/,(?![^()]*\))/);
      name = cleanName(cut < 0 ? line : line.slice(0, cut));
      const rest = cut < 0 ? "" : line.slice(cut + 1).trim();
      amount = parseAmount(rest) ? rest : "";
    }
    if (!name || /^(ingredient|name)s?$/i.test(name)) continue; // a heading row
    out.push({ name, amount, colorant: false });
  }
  return out.slice(0, 200);
}

/**
 * Makes a saved product list safe to use.
 * @param {unknown} v
 * @returns {Product[]}
 */
export function cleanProducts(v) {
  if (!Array.isArray(v)) return [];
  const str = (x, n) => (typeof x === "string" ? x.slice(0, n) : "");
  return v.slice(0, 500).filter((p) => p && typeof p === "object").map((p) => ({
    name: str(p.name, 120),
    size: str(p.size, 12),
    unit: Object.hasOwn(UNITS, p.unit) ? p.unit : "oz",
    ingredients: (Array.isArray(p.ingredients) ? p.ingredients : []).slice(0, 200).filter((i) => i && typeof i === "object").map((i) => ({ name: str(i.name, 120), amount: str(i.amount, 20), colorant: !!i.colorant })),
    warnings: str(p.warnings, 600),
    small: !!p.small,
    copies: Number.isInteger(p.copies) && p.copies >= 0 ? Math.min(1000, p.copies) : 1,
  }));
}
