// Makes sample shipping-label PDFs for the shipping-labels tests: a label on
// a full letter page (as marketplaces download them), a 4 x 6 page, and a
// letter page turned with /Rotate.
import { writeFileSync } from "node:fs";
import { Pdf } from "../../shared/pdf.mjs";

/** Draws a fake 4 x 6 label with its top-left corner at (x, y). */
function label(page, x, y, n) {
  page.rect(x, y, 4, 6, { stroke: "#000000", width: 1.5 });
  page.text(`USPS PRIORITY MAIL  #${n}`, x + 0.2, y + 0.5, 14, { font: "bold" });
  page.text("SHIP TO: JANE DOE", x + 0.2, y + 1.2, 12);
  for (let i = 0; i < 60; i++) if (i % 3) page.rect(x + 0.3 + i * 0.055, y + 3.5, 0.03, 1.2, { fill: "#000000" });
}

export function makeLabelPdfs(dir) {
  const full = new Pdf();
  const p = full.addPage(8.5, 11);
  label(p, 0.5, 0.5, 1);
  p.text("Fold here and attach the label. Instructions printed below.", 0.5, 7.5, 9, { color: "#f2f2f2" });
  writeFileSync(`${dir}/letter-label.pdf`, full.save());
  const small = new Pdf();
  label(small.addPage(4, 6), 0, 0, 2);
  label(small.addPage(4, 6), 0, 0, 3);
  writeFileSync(`${dir}/4x6-labels.pdf`, small.save());
  // Same letter page, with /Rotate 90 added to the page dictionary.
  const rot = full.save().toString("latin1").replace("/Type /Page /Parent", "/Type /Page /Rotate 90 /Parent");
  writeFileSync(`${dir}/rotated-label.pdf`, fixXref(rot));
}

/** Rebuilds the cross-reference offsets after editing the file as text. */
function fixXref(s) {
  const offsets = [];
  const re = /(\d+) 0 obj\n/g;
  let m;
  while ((m = re.exec(s))) offsets[Number(m[1])] = m.index;
  const xrefAt = s.indexOf("xref\n");
  const body = s.slice(0, xrefAt);
  const n = offsets.length;
  const table = `xref\n0 ${n}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  const trailer = s.slice(s.indexOf("trailer")).replace(/startxref\n\d+/, `startxref\n${xrefAt}`);
  return Buffer.from(body + table + trailer, "latin1");
}

if (process.argv[2]) makeLabelPdfs(process.argv[2]);
