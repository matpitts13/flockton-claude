// Copy of shared/pdf.mjs in the flockton-claude repo: edit that one and run tools/sync-shared.mjs.
// A small PDF writer with no dependencies: pages measured in inches from the
// top-left corner, text in the built-in Helvetica fonts (every PDF reader has
// them), rectangles, lines, ellipses, clipping and JPEG/PNG pictures.
// Shared by the Flockton skills; tools/sync-shared.mjs copies it into each one.

import { deflateSync, inflateSync } from "node:zlib";

const PT = 72;

/** Font keys and the built-in PDF fonts they use. */
const FONTS = { regular: "Helvetica", bold: "Helvetica-Bold", italic: "Helvetica-Oblique", bolditalic: "Helvetica-BoldOblique" };
const FONT_RES = { regular: "F1", bold: "F2", italic: "F3", bolditalic: "F4" };

// Glyph widths (1/1000 em) for characters 32–126, from the Adobe font metrics.
// prettier-ignore
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const HELV_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

/** Helvetica's lowercase x height and capital height, as a share of the font size. */
export const X_HEIGHT = 0.523;
export const CAP_HEIGHT = 0.718;

// Windows-1252 places for the characters outside Latin-1 that it has.
const CP1252 = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
  [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91],
  [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02dc, 0x98],
  [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);
// Widths of the symbols above 126 (the same in both weights, near enough).
const SYMBOL_W = new Map([
  [0x80, 556], [0x85, 1000], [0x89, 1000], [0x8c, 1000], [0x9c, 944], [0x91, 222], [0x92, 222], [0x93, 333], [0x94, 333],
  [0x95, 350], [0x96, 556], [0x97, 1000], [0x99, 1000], [0xa0, 278], [0xa2, 556], [0xa3, 556], [0xa5, 556], [0xa7, 556],
  [0xa9, 737], [0xab, 556], [0xae, 737], [0xb0, 400], [0xb1, 584], [0xb5, 556], [0xb7, 278], [0xbb, 556], [0xbc, 834],
  [0xbd, 834], [0xbe, 834], [0xc6, 1000], [0xd7, 584], [0xd8, 778], [0xdf, 611], [0xe6, 889], [0xf7, 584], [0xf8, 611],
]);

/**
 * Turns text into the font's character codes (Windows-1252). Accented
 * letters the fonts lack lose their accent (ő → o); anything else prints as
 * "?" and is added to `missing` so the caller can say which characters.
 * @param {unknown} text
 * @param {Set<string>} [missing]
 * @returns {number[]}
 */
export function encode(text, missing) {
  const out = [];
  for (const ch of String(text ?? "").normalize("NFC")) {
    const c = /** @type {number} */ (ch.codePointAt(0));
    if (c === 9 || c === 10 || c === 13) out.push(32);
    else if ((c >= 32 && c <= 126) || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else if (CP1252.has(c)) out.push(/** @type {number} */ (CP1252.get(c)));
    else {
      const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const b = base.length === 1 ? base.charCodeAt(0) : 0;
      if (b >= 32 && b <= 126) out.push(b);
      else if (c < 32) continue; // other control characters: drop
      else {
        out.push(63);
        missing?.add(ch);
      }
    }
  }
  return out;
}

/** @param {number} code @param {boolean} bold */
function codeWidth(code, bold) {
  const table = bold ? HELV_BOLD : HELV;
  if (code >= 32 && code <= 126) return table[code - 32];
  if (SYMBOL_W.has(code)) return /** @type {number} */ (SYMBOL_W.get(code));
  if (code >= 0xc0) {
    // An accented Latin-1 letter is as wide as the plain letter.
    const base = String.fromCharCode(code).normalize("NFD").charCodeAt(0);
    if (base >= 32 && base <= 126) return table[base - 32];
  }
  if (code === 0x8a || code === 0x8e) return 667; // Š Ž
  if (code === 0x9a || code === 0x9e) return 500; // š ž
  if (code === 0x9f) return 667; // Ÿ
  return 556;
}

/** @param {string} font */
const isBold = (font) => font === "bold" || font === "bolditalic";

/**
 * Width of a line of text, in points.
 * @param {string} text
 * @param {number} size font size, points
 * @param {keyof typeof FONTS} [font]
 */
export function textWidth(text, size, font = "regular") {
  const bold = isBold(font);
  let w = 0;
  for (const c of encode(text)) w += codeWidth(c, bold);
  return (w / 1000) * size;
}

/**
 * Breaks text into lines no wider than maxWidth points. Existing line breaks
 * are kept; a word longer than a whole line is split.
 * @param {string} text
 * @param {number} maxWidth points
 * @param {number} size
 * @param {keyof typeof FONTS} [font]
 * @returns {string[]}
 */
export function wrap(text, maxWidth, size, font = "regular") {
  const lines = [];
  for (const para of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const words = para.split(/ +/).filter((w) => w !== "");
    let line = "";
    for (let word of words) {
      const tryLine = line ? `${line} ${word}` : word;
      if (textWidth(tryLine, size, font) <= maxWidth) {
        line = tryLine;
        continue;
      }
      if (line) lines.push(line);
      // A word wider than the whole line: cut it into pieces that fit.
      while (textWidth(word, size, font) > maxWidth && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && textWidth(word.slice(0, n), size, font) > maxWidth) n--;
        lines.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    lines.push(line);
  }
  return lines;
}

/**
 * The largest font size (in quarter points) at which text wraps into the box.
 * @param {string} text
 * @param {number} boxW points
 * @param {number} boxH points
 * @param {{font?: keyof typeof FONTS, min?: number, max?: number, leading?: number}} [opts]
 * @returns {{size: number, lines: string[], fits: boolean}} at `min` with fits=false when even that is too big
 */
export function fitText(text, boxW, boxH, opts = {}) {
  const font = opts.font ?? "regular";
  const leading = opts.leading ?? 1.2;
  const min = opts.min ?? 4;
  const max = opts.max ?? 72;
  const fitsAt = (size) => {
    const lines = wrap(text, boxW, size, font);
    return lines.length * size * leading - (leading - 1) * size <= boxH + 1e-6 ? lines : null;
  };
  let lo = Math.round(min * 4);
  let hi = Math.round(max * 4);
  if (!fitsAt(lo / 4)) return { size: min, lines: wrap(text, boxW, min, font), fits: false };
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fitsAt(mid / 4)) lo = mid;
    else hi = mid - 1;
  }
  return { size: lo / 4, lines: /** @type {string[]} */ (fitsAt(lo / 4)), fits: true };
}

/** @param {string|number[]|undefined} c "#rrggbb" or [r, g, b] from 0 to 1 */
function color(c) {
  if (Array.isArray(c)) return c.map((v) => Math.max(0, Math.min(1, Number(v) || 0)));
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c ?? ""));
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** @param {number} v */
const num = (v) => (Math.round(v * 1000) / 1000).toString();

/** A picture ready to embed. */
class PdfImage {
  /** @param {object} o */
  constructor(o) {
    Object.assign(this, o);
  }
}

/**
 * Reads a JPEG or PNG for embedding.
 * @param {Uint8Array} bytes
 * @returns {PdfImage & {width: number, height: number}}
 */
export function loadImage(bytes) {
  const b = Buffer.from(bytes);
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (b.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return png(b);
  throw new Error("Pictures must be JPEG or PNG files. Convert other kinds (HEIC, WebP, GIF) to PNG first.");
}

/** @param {Buffer} b */
function jpeg(b) {
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new Error("This JPEG file is damaged.");
    const marker = b[i + 1];
    const len = b.readUInt16BE(i + 2);
    // Start-of-frame markers hold the size and the number of color channels.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = b.readUInt16BE(i + 5);
      const width = b.readUInt16BE(i + 7);
      const comps = b[i + 9];
      const cs = comps === 1 ? "/DeviceGray" : comps === 4 ? "/DeviceCMYK" : "/DeviceRGB";
      const extra = comps === 4 ? " /Decode [1 0 1 0 1 0 1 0]" : "";
      return new PdfImage({ width, height, dict: `/ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${extra}`, data: b, smask: null });
    }
    i += 2 + len;
  }
  throw new Error("This JPEG file is damaged.");
}

/** @param {Buffer} b */
function png(b) {
  let i = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  let interlace = 0;
  /** @type {Buffer|null} */
  let palette = null;
  /** @type {Buffer|null} */
  let trns = null;
  const idat = [];
  while (i < b.length) {
    const len = b.readUInt32BE(i);
    const kind = b.toString("latin1", i + 4, i + 8);
    const data = b.subarray(i + 8, i + 8 + len);
    if (kind === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
    } else if (kind === "PLTE") palette = data;
    else if (kind === "tRNS") trns = data;
    else if (kind === "IDAT") idat.push(data);
    else if (kind === "IEND") break;
    i += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels || depth !== 8 || interlace) {
    throw new Error("This PNG uses a format the PDF maker can't read (16-bit, interlaced or low-color). Re-save it as an ordinary 8-bit PNG or a JPEG.");
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = Buffer.alloc(height * stride);
  // Undo the PNG row filters.
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[dst + x - channels] : 0;
      const up = y > 0 ? px[dst + x - stride] : 0;
      const ul = y > 0 && x >= channels ? px[dst + x - stride - channels] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) {
        const p = a + up - ul;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - ul);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : ul;
      }
      px[dst + x] = v & 255;
    }
  }
  const n = width * height;
  const gray = type === 0 || type === 4;
  const rgb = Buffer.alloc(n * (gray ? 1 : 3));
  /** @type {Buffer|null} */
  let alpha = null;
  if (type === 4 || type === 6 || (type === 3 && trns)) alpha = Buffer.alloc(n);
  for (let p = 0; p < n; p++) {
    if (type === 3) {
      const k = px[p];
      if (!palette || k * 3 + 2 >= palette.length) throw new Error("This PNG file is damaged.");
      rgb[p * 3] = palette[k * 3];
      rgb[p * 3 + 1] = palette[k * 3 + 1];
      rgb[p * 3 + 2] = palette[k * 3 + 2];
      if (alpha) alpha[p] = trns && k < trns.length ? trns[k] : 255;
    } else if (gray) {
      rgb[p] = px[p * channels];
      if (alpha) alpha[p] = px[p * channels + 1];
    } else {
      rgb[p * 3] = px[p * channels];
      rgb[p * 3 + 1] = px[p * channels + 1];
      rgb[p * 3 + 2] = px[p * channels + 2];
      if (alpha) alpha[p] = px[p * channels + 3];
    }
  }
  const smask = alpha && alpha.some((v) => v !== 255) ? new PdfImage({ width, height, dict: "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode", data: deflateSync(alpha), smask: null }) : null;
  return new PdfImage({ width, height, dict: `/ColorSpace ${gray ? "/DeviceGray" : "/DeviceRGB"} /BitsPerComponent 8 /Filter /FlateDecode`, data: deflateSync(rgb), smask });
}

/**
 * @typedef {object} Style
 * @property {string|number[]} [fill]
 * @property {string|number[]} [stroke]
 * @property {number} [width] line width, points
 * @property {number[]} [dash] dash pattern, points
 */

/** One page. Every measurement is in inches from the top-left corner. */
export class Page {
  /** @param {number} w @param {number} h @param {Pdf} doc */
  constructor(w, h, doc) {
    this.w = w;
    this.h = h;
    this.doc = doc;
    /** @type {string[]} */
    this.ops = [];
    /** @type {Set<PdfImage>} */
    this.images = new Set();
  }

  /** @param {number} x */
  X(x) {
    return num(x * PT);
  }

  /** @param {number} y */
  Y(y) {
    return num((this.h - y) * PT);
  }

  /** @param {Style} s */
  paint(s) {
    const ops = this.ops;
    if (s.fill) ops.push(`${color(s.fill).map(num).join(" ")} rg`);
    if (s.stroke) ops.push(`${color(s.stroke).map(num).join(" ")} RG ${num(s.width ?? 0.5)} w [${(s.dash ?? []).map(num).join(" ")}] 0 d`);
    ops.push(s.fill && s.stroke ? "B" : s.fill ? "f" : s.stroke ? "S" : "n");
  }

  /**
   * Draws a line of text. y is the baseline.
   * @param {string} text
   * @param {number} x
   * @param {number} y
   * @param {number} size points
   * @param {{font?: keyof typeof FONTS, color?: string|number[], align?: "left"|"center"|"right"}} [o]
   */
  text(text, x, y, size, o = {}) {
    const font = o.font ?? "regular";
    const codes = encode(text, this.doc.missing);
    if (!codes.length) return;
    const w = textWidth(text, size, font) / PT;
    const left = o.align === "center" ? x - w / 2 : o.align === "right" ? x - w : x;
    const hex = codes.map((c) => c.toString(16).padStart(2, "0")).join("");
    this.ops.push(`BT ${color(o.color).map(num).join(" ")} rg /${FONT_RES[font]} ${num(size)} Tf ${this.X(left)} ${this.Y(y)} Td <${hex}> Tj ET`);
  }

  /**
   * @param {number} x @param {number} y @param {number} w @param {number} h
   * @param {Style & {radius?: number}} s radius in inches for rounded corners
   */
  rect(x, y, w, h, s = {}) {
    this.rectPath(x, y, w, h, s.radius ?? 0);
    this.paint(s);
  }

  /** @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
  rectPath(x, y, w, h, r) {
    if (r <= 0) {
      this.ops.push(`${this.X(x)} ${this.Y(y + h)} ${num(w * PT)} ${num(h * PT)} re`);
      return;
    }
    const k = 0.5523 * r;
    const P = (px, py) => `${this.X(px)} ${this.Y(py)}`;
    const c = (x1, y1, x2, y2, x3, y3) => `${P(x1, y1)} ${P(x2, y2)} ${P(x3, y3)} c`;
    this.ops.push(
      `${P(x + r, y)} m`,
      `${P(x + w - r, y)} l`,
      c(x + w - r + k, y, x + w, y + r - k, x + w, y + r),
      `${P(x + w, y + h - r)} l`,
      c(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h),
      `${P(x + r, y + h)} l`,
      c(x + r - k, y + h, x, y + h - r + k, x, y + h - r),
      `${P(x, y + r)} l`,
      c(x, y + r - k, x + r - k, y, x + r, y),
      "h",
    );
  }

  /** @param {number} cx @param {number} cy @param {number} rx @param {number} ry @param {Style} [s] */
  ellipse(cx, cy, rx, ry, s = {}) {
    this.ellipsePath(cx, cy, rx, ry);
    this.paint(s);
  }

  /** @param {number} cx @param {number} cy @param {number} rx @param {number} ry */
  ellipsePath(cx, cy, rx, ry) {
    const kx = 0.5523 * rx;
    const ky = 0.5523 * ry;
    const P = (px, py) => `${this.X(px)} ${this.Y(py)}`;
    this.ops.push(
      `${P(cx + rx, cy)} m`,
      `${P(cx + rx, cy + ky)} ${P(cx + kx, cy + ry)} ${P(cx, cy + ry)} c`,
      `${P(cx - kx, cy + ry)} ${P(cx - rx, cy + ky)} ${P(cx - rx, cy)} c`,
      `${P(cx - rx, cy - ky)} ${P(cx - kx, cy - ry)} ${P(cx, cy - ry)} c`,
      `${P(cx + kx, cy - ry)} ${P(cx + rx, cy - ky)} ${P(cx + rx, cy)} c`,
      "h",
    );
  }

  /** @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {Style} [s] */
  line(x1, y1, x2, y2, s = {}) {
    this.ops.push(`${this.X(x1)} ${this.Y(y1)} m ${this.X(x2)} ${this.Y(y2)} l`);
    this.paint({ stroke: s.stroke ?? "#000000", width: s.width, dash: s.dash });
  }

  /**
   * Runs draw() with only the inside of a shape visible.
   * @param {{kind: "rect"|"ellipse", x: number, y: number, w: number, h: number, radius?: number}} shape
   * @param {() => void} draw
   */
  clipped(shape, draw) {
    this.ops.push("q");
    if (shape.kind === "ellipse") this.ellipsePath(shape.x + shape.w / 2, shape.y + shape.h / 2, shape.w / 2, shape.h / 2);
    else this.rectPath(shape.x, shape.y, shape.w, shape.h, shape.radius ?? 0);
    this.ops.push("W n");
    draw();
    this.ops.push("Q");
  }

  /**
   * Runs draw() turned clockwise by quarter turns about the point (cx, cy).
   * @param {number} cx @param {number} cy @param {number} turns
   * @param {() => void} draw
   */
  turned(cx, cy, turns, draw) {
    const t = ((turns % 4) + 4) % 4;
    if (!t) return draw();
    // Clockwise on the page is negative in PDF's upward y.
    const a = (-t * Math.PI) / 2;
    const cos = Math.round(Math.cos(a));
    const sin = Math.round(Math.sin(a));
    const px = cx * PT;
    const py = (this.h - cy) * PT;
    this.ops.push("q", `1 0 0 1 ${num(px)} ${num(py)} cm`, `${cos} ${sin} ${-sin} ${cos} 0 0 cm`, `1 0 0 1 ${num(-px)} ${num(-py)} cm`);
    draw();
    this.ops.push("Q");
  }

  /**
   * Draws a picture stretched to the box (callers keep the aspect ratio).
   * @param {PdfImage} img @param {number} x @param {number} y @param {number} w @param {number} h
   */
  image(img, x, y, w, h) {
    this.images.add(img);
    const name = this.doc.imageName(img);
    this.ops.push(`q ${num(w * PT)} 0 0 ${num(h * PT)} ${this.X(x)} ${this.Y(y + h)} cm /${name} Do Q`);
  }
}

/** A PDF document. */
export class Pdf {
  /** @param {{title?: string}} [o] */
  constructor(o = {}) {
    this.title = o.title ?? "";
    /** @type {Page[]} */
    this.pages = [];
    /** @type {Map<PdfImage, string>} */
    this.imageNames = new Map();
    /** Characters that couldn't be printed, for the summary. @type {Set<string>} */
    this.missing = new Set();
  }

  /** @param {number} w inches @param {number} h inches */
  addPage(w, h) {
    const p = new Page(w, h, this);
    this.pages.push(p);
    return p;
  }

  /** @param {PdfImage} img */
  imageName(img) {
    if (!this.imageNames.has(img)) this.imageNames.set(img, `Im${this.imageNames.size + 1}`);
    return /** @type {string} */ (this.imageNames.get(img));
  }

  /** @returns {Buffer} */
  save() {
    if (!this.pages.length) throw new Error("A PDF needs at least one page.");
    /** @type {(string|Buffer)[]} */
    const objects = [];
    const add = (body) => objects.push(body) && objects.length;
    /** @param {string} dict @param {Buffer} data */
    const stream = (dict, data) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]);

    const catalog = add("");
    const pagesObj = add("");
    const fontRefs = Object.entries(FONTS).map(([key, base]) => [FONT_RES[key], add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`)]);
    const fontDict = fontRefs.map(([res, n]) => `/${res} ${n} 0 R`).join(" ");
    /** @type {Map<PdfImage, number>} */
    const imageRefs = new Map();
    for (const img of this.imageNames.keys()) {
      const i = /** @type {any} */ (img);
      const sm = i.smask ? add(stream(`/Type /XObject /Subtype /Image /Width ${i.smask.width} /Height ${i.smask.height} ${i.smask.dict}`, i.smask.data)) : 0;
      imageRefs.set(img, add(stream(`/Type /XObject /Subtype /Image /Width ${i.width} /Height ${i.height} ${i.dict}${sm ? ` /SMask ${sm} 0 R` : ""}`, i.data)));
    }
    const kids = [];
    for (const page of this.pages) {
      const content = add(stream("/Filter /FlateDecode", deflateSync(Buffer.from(page.ops.join("\n"), "latin1"))));
      const xobj = [...page.images].map((img) => `/${this.imageName(img)} ${imageRefs.get(img)} 0 R`).join(" ");
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${num(page.w * PT)} ${num(page.h * PT)}] /Resources << /Font << ${fontDict} >>${xobj ? ` /XObject << ${xobj} >>` : ""} >> /Contents ${content} 0 R >>`));
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const titleHex = encode(this.title).map((c) => c.toString(16).padStart(2, "0")).join("");
    const info = add(`<< /Producer (Flockton) /Title <${titleHex}> >>`);

    const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    let offset = parts[0].length;
    const offsets = [];
    objects.forEach((body, k) => {
      const chunk = Buffer.concat([Buffer.from(`${k + 1} 0 obj\n`, "latin1"), Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1"), Buffer.from("\nendobj\n", "latin1")]);
      offsets.push(offset);
      offset += chunk.length;
      parts.push(chunk);
    });
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
    return Buffer.concat(parts);
  }
}

/** Inches in a millimetre. */
export const MM = 1 / 25.4;
