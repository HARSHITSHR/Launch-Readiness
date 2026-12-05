// Spec Agent: turns the PRD into a Word file (.docx) or the HTML used for the PDF.
// No outside libraries: a .docx is a zip of XML files, built here by hand.

const zlib = require("zlib");

/* ---------- shared helpers ---------- */
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);

/* ---------- PDF: a clean print page that Electron turns into a PDF ---------- */
function toHtml(blocks) {
  const body = blocks.map(b => {
    switch (b.t) {
      case "title": return `<h1>${esc(b.text)}</h1>`;
      case "sub": return `<p class="sub">${esc(b.text)}</p>`;
      case "meta": return `<p class="meta">${esc(b.text)}</p>`;
      case "h": return `<h2>${esc(b.text)}</h2>`;
      case "h3": return `<h3>${esc(b.text)}</h3>`;
      case "p": return `<p>${b.lead ? `<b>${esc(b.lead)}</b> ` : ""}${esc(b.text)}</p>`;
      case "note": return `<p class="note">${esc(b.text)}</p>`;
      case "bullets": return `<ul>${(b.items || []).map(i => `<li>${esc(i)}</li>`).join("")}</ul>`;
      case "table": return `<table><thead><tr>${b.head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${b.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      default: return "";
    }
  }).join("\n");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>PRD</title><style>
  @page{size:A4;margin:18mm 18mm 20mm}
  body{font:10.5pt/1.5 "Segoe UI",Arial,sans-serif;color:#16181a;margin:0}
  h1{font-size:20pt;line-height:1.2;margin:0 0 4pt;font-weight:600}
  .sub{font-size:12pt;color:#444;margin:0 0 6pt}
  .meta{font-size:9pt;color:#666;margin:0 0 14pt;padding-bottom:10pt;border-bottom:1.5pt solid #0f766e}
  h2{font-size:13pt;font-weight:600;margin:16pt 0 6pt;color:#0f766e;page-break-after:avoid}
  h3{font-size:11pt;font-weight:600;margin:12pt 0 4pt;page-break-after:avoid}
  p{margin:0 0 6pt}
  .note{font-size:9pt;color:#9a5b00}
  ul{margin:0 0 8pt;padding-left:16pt}li{margin-bottom:3pt}
  table{width:100%;border-collapse:collapse;margin:4pt 0 10pt;font-size:9.5pt;page-break-inside:auto}
  tr{page-break-inside:avoid}
  th{background:#eef5f4;text-align:left;font-weight:600;padding:5pt 6pt;border:0.6pt solid #cfd6d5}
  td{padding:5pt 6pt;border:0.6pt solid #cfd6d5;vertical-align:top}
  </style></head><body>${body}</body></html>`;
}

/* ---------- Word ---------- */
const run = (text, { bold = false, color = null, size = null } = {}) => {
  const parts = String(text ?? "").split("\n");
  const rpr = (bold || color || size) ? `<w:rPr>${bold ? "<w:b/>" : ""}${color ? `<w:color w:val="${color}"/>` : ""}${size ? `<w:sz w:val="${size}"/>` : ""}</w:rPr>` : "";
  return parts.map((p, i) => `<w:r>${rpr}${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${esc(p)}</w:t></w:r>`).join("");
};
const para = (runs, { style = null, spacingAfter = null, indent = null, keepNext = false } = {}) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${keepNext ? "<w:keepNext/>" : ""}${spacingAfter !== null ? `<w:spacing w:after="${spacingAfter}"/>` : ""}${indent ? `<w:ind w:left="${indent}" w:hanging="240"/>` : ""}</w:pPr>${runs}</w:p>`;

function table(head, rows, given) {
  const W = 9000, cols = head.length;
  const widths = Array.isArray(given) && given.length === cols ? given : cols === 2 ? [3600, 5400] : Array(cols).fill(Math.floor(W / cols));
  const cell = (text, w, isHead) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF5F4"/>' : ""}</w:tcPr>${para(run(text, { bold: isHead, size: 19 }), { spacingAfter: 0 })}</w:tc>`;
  const border = s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="CFD6D5"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${W}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>
<w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>
<w:tr><w:trPr><w:tblHeader/></w:trPr>${head.map((h, i) => cell(h, widths[i], true)).join("")}</w:tr>
${rows.map(r => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((c, i) => cell(c, widths[i], false)).join("")}</w:tr>`).join("")}</w:tbl>${para("", { spacingAfter: 60 })}`;
}

function documentXml(blocks) {
  const body = blocks.map(b => {
    switch (b.t) {
      case "title": return para(run(b.text), { style: "Title" });
      case "sub": return para(run(b.text, { color: "444444", size: 24 }));
      case "meta": return para(run(b.text, { color: "666666", size: 18 }), { spacingAfter: 240 });
      case "h": return para(run(b.text), { style: "Heading1", keepNext: true });
      case "h3": return para(run(b.text), { style: "Heading2", keepNext: true });
      case "p": return para((b.lead ? run(b.lead + " ", { bold: true }) : "") + run(b.text));
      case "note": return para(run(b.text, { color: "9A5B00", size: 18 }));
      case "bullets": return (b.items || []).map(i => para(run("•\t" + i), { indent: 360, spacingAfter: 60 })).join("");
      case "table": return table(b.head, b.rows, b.widths);
      default: return "";
    }
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI" w:eastAsia="Segoe UI"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="16181A"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="100"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="0F766E"/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
</w:styles>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
const core = title => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Spec Agent</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;

/* ---------- minimal zip writer (deflate) ---------- */
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const locals = [], centrals = []; let offset = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name, "utf8"), data = Buffer.from(content, "utf8"), comp = zlib.deflateRawSync(data), crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function toDocx(blocks) {
  const title = (blocks.find(b => b.t === "title") || {}).text || "PRD";
  return zip([
    ["[Content_Types].xml", CONTENT_TYPES],
    ["_rels/.rels", RELS],
    ["docProps/core.xml", core(title)],
    ["word/_rels/document.xml.rels", DOC_RELS],
    ["word/styles.xml", STYLES],
    ["word/document.xml", documentXml(blocks)]
  ]);
}

module.exports = { toHtml, toDocx };
