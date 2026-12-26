// Round LM-C65: the report as a Word document (.docx), to edit, comment on and
// paste from: real headings, lists and tables, the pictures as PNG.

import { leadsOn, type Report, type ReportBlock, type ReportText } from "./report";
import { noteParagraphs } from "./report-html";
import type { ReportPicture } from "./report-pictures";
import { xmlEscape, zipBlob } from "./sheet-export";
import { withUnits } from "./unit-words";

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The width between the margins of an A4 page, in twentieths of a point, and the height a picture may take. */
const PAGE = 9638, EMU = 635, TALLEST = 12_200;

interface RunStyle { bold?: boolean; size?: number; color?: string; }

function run(text: string, style: RunStyle = {}): string {
  const props = `${style.bold ? "<w:b/>" : ""}${style.color ? `<w:color w:val="${style.color}"/>` : ""}${style.size ? `<w:sz w:val="${style.size}"/>` : ""}`;
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${text.split("\n").map((line, i) => `${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${xmlEscape(line)}</w:t>`).join("")}</w:r>`;
}
const runs = (text: readonly ReportText[], style: RunStyle = {}) => text.map((part) => typeof part === "string" ? run(withUnits(part), style) : run(withUnits(part.b), { ...style, bold: true })).join("");
const paragraph = (content: string, props = "") => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${content}</w:p>`;
const SOFT = "6B655B";

const border = (side: string, color: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${color}"/>`;

/**
 * Columns of figures as wide as their longest cell or heading word, so no number breaks; the texts share the rest of
 * the page by their lengths (a very long one does not squeeze the others).
 */
function columnWidths(rows: readonly (readonly string[])[], right: readonly boolean[]): number[] {
  const size = right.length, longest = (i: number, of: (text: string) => number) => Math.max(...rows.map((row) => of(row[i] ?? "")));
  const word = (text: string) => Math.max(...text.split(" ").map((part) => part.length));
  // 9 pt Calibri: a figure is 92 twentieths of a point wide, a bold heading's letter a little more.
  const fixed = right.map((figures, i) => figures ? Math.max(3, longest(i, word), Math.min(12, Math.ceil(rows[0][i].length / 2) + 1), Math.max(0, ...rows.slice(1).map((row) => row[i].length))) * 104 + 160 : 0);
  const texts = Array.from({ length: size }, (_, i) => right[i] ? 0 : Math.min(60, Math.max(8, longest(i, (text) => text.length))));
  const left = Math.max(PAGE / 3, PAGE - fixed.reduce((a, b) => a + b, 0)), sum = texts.reduce((a, b) => a + b, 0);
  const widths = right.map((figures, i) => figures ? fixed[i] : (texts[i] / sum) * left), all = widths.reduce((a, b) => a + b, 0);
  return widths.map((width) => Math.floor((width / all) * PAGE));
}

function table(rows: readonly (readonly { text: ReportText[]; right?: boolean; head?: boolean }[])[], widths: readonly number[]): string {
  return `<w:tbl><w:tblPr><w:tblW w:w="${PAGE}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>${
    rows.map((row) => `<w:tr><w:trPr><w:cantSplit/>${row[0]?.head ? "<w:tblHeader/>" : ""}</w:trPr>${row.map((cell, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/><w:tcBorders>${border("bottom", cell.head ? "201D18" : "E4DFD3")}</w:tcBorders></w:tcPr>${
      paragraph(runs(cell.text, { size: 18, ...(cell.head ? { bold: true, color: SOFT } : {}) }), `<w:spacing w:before="40" w:after="40"/>${cell.right ? `<w:jc w:val="right"/>` : ""}`)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>${paragraph("", `<w:spacing w:after="80"/>`)}`;
}

function figures(items: readonly { value: string; label: string }[]): string {
  const width = Math.floor(PAGE / items.length);
  return `<w:tbl><w:tblPr><w:tblW w:w="${PAGE}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${items.map(() => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${
    items.map((item) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paragraph(run(item.value, { bold: true, size: 30 }), `<w:keepNext/><w:spacing w:after="0"/>`)}${paragraph(run(item.label, { size: 18, color: SOFT }), `<w:spacing w:after="60"/>`)}</w:tc>`).join("")}</w:tr></w:tbl>${paragraph("", `<w:spacing w:after="80"/>`)}`;
}

function drawing(picture: ReportPicture, id: number): string {
  // Pixels at 96 to the inch: 15 twentieths of a point each.
  const scale = Math.min(1, PAGE / (picture.width * 15), TALLEST / (picture.height * 15));
  const cx = Math.round(picture.width * 15 * scale * EMU), cy = Math.round(picture.height * 15 * scale * EMU);
  const alt = xmlEscape(picture.alt);
  return paragraph(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${alt}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="picture${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="picture${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, `<w:jc w:val="center"/>`);
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:spacing w:after="80"/></w:pPr></w:style></w:styles>`;
const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="260"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

/** The document's body and the pictures it refers to, in order ("picture1", ...). */
export function reportDocument(report: Report): { xml: string; pictures: ReportPicture[] } {
  const pictures: ReportPicture[] = [];
  const block = (item: ReportBlock, index: number, blocks: readonly ReportBlock[]): string => {
    switch (item.kind) {
      case "text": return paragraph(runs(item.text, item.small ? { size: 19, color: SOFT } : {}), leadsOn(blocks, index) ? "<w:keepNext/>" : "");
      case "subheading": return paragraph(run(item.text), `<w:pStyle w:val="Heading2"/>`);
      case "list": return item.items.map((entry) => paragraph(runs(entry), `<w:pStyle w:val="ListBullet"/>`)).join("");
      case "figures": return figures(item.items);
      case "table": return table([item.columns.map((column) => ({ text: [column.header], right: column.right, head: true })), ...item.rows.map((row) => row.map((cell, i) => ({ text: [cell], right: item.columns[i].right })))],
        columnWidths([item.columns.map((column) => column.header), ...item.rows], item.columns.map((column) => Boolean(column.right))));
      case "picture": pictures.push(item); return drawing(item, pictures.length);
    }
  };
  const body = [
    paragraph(run(report.title), `<w:pStyle w:val="Title"/>`),
    ...report.about.map((line) => paragraph(runs(line, { size: 20, color: SOFT }), `<w:spacing w:after="60"/>`)),
    ...noteParagraphs(report.notes).map((part) => paragraph(run(part))),
    ...report.sections.map((section) => paragraph(run(section.title), `<w:pStyle w:val="Heading1"/>`) + section.blocks.map(block).join("")),
  ].join("");
  return { pictures, xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>` };
}

/** The report as a .docx file; `draw` turns a picture into PNG bytes (pictureBytes in the browser). */
export async function reportDocx(report: Report, draw: (picture: ReportPicture) => Promise<Uint8Array>): Promise<Blob> {
  const { xml, pictures } = reportDocument(report);
  const drawn: Uint8Array[] = [];
  for (const picture of pictures) drawn.push(await draw(picture));
  const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  return zipBlob([
    { name: "[Content_Types].xml", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${DOCX_TYPE}.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`] },
    { name: "_rels/.rels", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relation}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`] },
    { name: "docProps/core.xml", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(report.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`] },
    { name: "word/document.xml", data: [xml] },
    { name: "word/styles.xml", data: [STYLES] },
    { name: "word/numbering.xml", data: [NUMBERING] },
    { name: "word/_rels/document.xml.rels", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="${relation}/styles" Target="styles.xml"/><Relationship Id="numbering" Type="${relation}/numbering" Target="numbering.xml"/>${drawn.map((_, i) => `<Relationship Id="picture${i + 1}" Type="${relation}/image" Target="media/picture${i + 1}.png"/>`).join("")}</Relationships>`] },
    ...drawn.map((data, i) => ({ name: `word/media/picture${i + 1}.png`, data: [data] })),
  ], DOCX_TYPE);
}
