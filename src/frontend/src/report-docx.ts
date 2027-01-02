// Round LM-C65: the report as a Word document (.docx), to edit, comment on and
// paste from: real headings, lists and tables, the pictures as PNG. Round LM-C243: or in a template of the reader's
// own, with its styles, page, header and footer.

import { leadsOn, type Report, type ReportBlock, type ReportText } from "./report";
import { noteParagraphs } from "./report-html";
import { attribute, child, localName, nodesOf, openOffice, parseXml, partXml, relationKind, relationsOf, relationsPart, relationsXml, within, without, writeOffice, writeXml, XML_HEAD, type NewPart, type OfficeFile, type XmlNode } from "./office-template";
import { CHART, chartPart, chartParts, chartsHeight, type ChartLook, type PlacedChart } from "./office-chart";
import type { ReportPicture } from "./report-pictures";
import { xmlEscape, zipBlob } from "./sheet-export";
import { letterWidth } from "./slide-design";
import { documentColours, inColours, mixed } from "./template-colours";
import { withUnits } from "./unit-words";

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The width between the margins of an A4 page, in twentieths of a point, and the height a picture may take. */
const EMU = 635;
/**
 * Round LM-C243: a page to write on: its width between the margins and the height a picture may take, the names its styles
 * go by, and `own` where the look of plain text is a template's, which says nothing of tables and pictures.
 */
interface Page { width: number; tallest: number; styles: { title: string; heading1: string; heading2: string; bullet: string }; bullets?: string; between?: number; own?: boolean; letter?: number; }
const PLAIN: Page = { width: 9638, tallest: 12_200, styles: { title: "Title", heading1: "Heading1", heading2: "Heading2", bullet: "ListBullet" } };
/** A line as high as its letters or picture, from the margin on: a template's text may be indented, justified or of fixed lines. */
const reset = (page: Page, before: number, after: number, right = false) => page.own ? `<w:spacing w:before="${before}" w:after="${after}" w:line="240" w:lineRule="auto"/><w:ind w:left="0" w:right="0" w:firstLine="0"/><w:jc w:val="${right ? "right" : "left"}"/>` : `<w:spacing${before ? ` w:before="${before}"` : ""} w:after="${after}"/>${right ? `<w:jc w:val="right"/>` : ""}`;

interface RunStyle { bold?: boolean; size?: number; color?: string; }

function run(text: string, style: RunStyle = {}): string {
  const props = `${style.bold ? "<w:b/>" : ""}${style.color ? `<w:color w:val="${style.color}"/>` : ""}${style.size ? `<w:sz w:val="${style.size}"/>` : ""}`;
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${text.split("\n").map((line, i) => `${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${xmlEscape(line)}</w:t>`).join("")}</w:r>`;
}
const runs = (text: readonly ReportText[], style: RunStyle = {}) => text.map((part) => typeof part === "string" ? run(withUnits(part), style) : run(withUnits(part.b), { ...style, bold: true })).join("");
const paragraph = (content: string, props = "") => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${content}</w:p>`;
const SOFT = "6B655B";

const border = (side: string, color: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${color}"/>`;

/** Round LM-C293: words right behind a column of figures ("€20,470 Kaution erstattet") keep their distance; not those behind the numbers of the lines, which have no heading. */
const BEHIND = 140, behindFigures = (right: readonly boolean[], head: readonly string[], i: number) => i > 0 && !right[i] && right[i - 1] && Boolean(head[i - 1]);

/**
 * Columns of figures as wide as their longest cell or heading word, so no number breaks; the texts share the rest of
 * the page by their lengths (a very long one does not squeeze the others). Round LM-C243: no word of a text breaks
 * either, as "Resource" did on a narrower page. `letter`: how much wider the font's letters are than Calibri's.
 */
function columnWidths(rows: readonly (readonly string[])[], right: readonly boolean[], PAGE: number, letter: number): number[] {
  const longest = (i: number, of: (text: string) => number) => Math.max(...rows.map((row) => of(row[i] ?? "")));
  const word = (text: string) => Math.max(...text.split(" ").map((part) => part.length));
  // 9 pt Calibri: a figure is 92 twentieths of a point wide, a bold heading's letter a little more.
  const wide = (letters: number) => letters * 104 * letter + 160;
  const cells = right.map((figures, i) => wide(figures ? Math.max(3, longest(i, word), ...rows.slice(1).map((row) => row[i].length)) : Math.min(16, Math.max(3, longest(i, word)))) + (behindFigures(right, rows[0], i) ? BEHIND : 0));
  const least = right.map((figures, i) => figures ? Math.max(cells[i], wide(Math.min(12, Math.ceil(rows[0][i].length / 2) + 1))) : cells[i]), of = (widths: readonly number[], figures: boolean) => widths.reduce((sum, width, i) => sum + (right[i] === figures ? width : 0), 0);
  // The texts have a third of the page: long headings of figures take more lines for it.
  const room = PAGE - Math.max(of(cells, false), right.includes(false) ? PAGE / 3 : 0), over = of(least, true) - room, give = of(least, true) - of(cells, true);
  if (over > 0 && give > 0) right.forEach((figures, i) => { if (figures) least[i] -= (least[i] - cells[i]) * Math.min(1, over / give); });
  const more = right.map((figures, i) => figures ? 0 : Math.max(1, wide(Math.min(60, Math.max(8, longest(i, (text) => text.length)))) + (behindFigures(right, rows[0], i) ? BEHIND : 0) - least[i])), sum = more.reduce((a, b) => a + b, 0);
  const left = Math.max(0, PAGE - least.reduce((a, b) => a + b, 0)), widths = least.map((width, i) => width + (sum ? more[i] / sum * left : 0)), all = widths.reduce((a, b) => a + b, 0);
  return widths.map((width) => Math.floor((width / all) * PAGE));
}

/** Rows, the head among them, that are kept together. */
const SMALL_TABLE = 8;
function table(rows: readonly (readonly { text: ReportText[]; right?: boolean; head?: boolean }[])[], widths: readonly number[], page: Page): string {
  const PAGE = page.width;
  // Round LM-C380: a small table stays on one page, and of a longer one no single row stands alone at the foot of a page or the top of the next.
  const together = (at: number) => at < rows.length - 1 && (rows.length <= SMALL_TABLE || at < 3 || at === rows.length - 2);
  return `<w:tbl><w:tblPr><w:tblW w:w="${PAGE}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>${
    rows.map((row, at) => `<w:tr><w:trPr><w:cantSplit/>${row[0]?.head ? "<w:tblHeader/>" : ""}</w:trPr>${row.map((cell, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/><w:tcBorders>${border("bottom", cell.head ? "201D18" : "E4DFD3")}</w:tcBorders>${behindFigures(rows[0].map((own) => Boolean(own.right)), rows[0].map((own) => own.text.some(Boolean) ? "said" : ""), i) ? `<w:tcMar><w:left w:w="${BEHIND}" w:type="dxa"/></w:tcMar>` : ""}</w:tcPr>${
      paragraph(runs(cell.text, { size: 18, ...(cell.head ? { bold: true, color: SOFT } : {}) }), `${together(at) ? "<w:keepNext/>" : ""}${reset(page, 40, 40, cell.right)}`)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>${paragraph("", `<w:spacing w:after="80"/>`)}`;
}

/** A figure's letters in twentieths of a point at 15 pt bold, and the room beside it. */
const FIGURE = 160, FIGURE_ROOM = 120;
/**
 * Round LM-C258: figures share a row evenly where each has room for its number; "177,634,511" beside five others broke after its eighth
 * digit. Such a one takes what the short ones leave, and where they do not leave enough all are written smaller.
 */
export function figureColumns(values: readonly string[], page: number): { widths: number[]; size: number } {
  const even = Math.floor(page / values.length), needs = values.map((value) => value.length * FIGURE + FIGURE_ROOM), all = needs.reduce((a, b) => a + b, 0);
  if (needs.every((need) => need <= even)) return { widths: values.map(() => even), size: 30 };
  if (all <= page) return { widths: needs.map((need) => need + Math.floor((page - all) / values.length)), size: 30 };
  return { widths: needs.map((need) => Math.floor(need * page / all)), size: Math.max(16, Math.floor(30 * page / all)) };
}

function figures(items: readonly { value: string; label: string }[], page: Page): string {
  const PAGE = page.width, { widths, size } = figureColumns(items.map(({ value }) => value), PAGE);
  return `<w:tbl><w:tblPr><w:tblW w:w="${PAGE}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${
    items.map((item, at) => `<w:tc><w:tcPr><w:tcW w:w="${widths[at]}" w:type="dxa"/></w:tcPr>${paragraph(run(item.value, { bold: true, size }), `<w:keepNext/>${reset(page, 0, 0)}`)}${paragraph(run(item.label, { size: 18, color: SOFT }), reset(page, 0, 60))}</w:tc>`).join("")}</w:tr></w:tbl>${paragraph("", `<w:spacing w:after="80"/>`)}`;
}

function drawing(picture: ReportPicture, id: number, { width: PAGE, tallest: TALLEST, own }: Page): string {
  // Pixels at 96 to the inch: 15 twentieths of a point each.
  const scale = Math.min(1, PAGE / (picture.width * 15), TALLEST / (picture.height * 15));
  const cx = Math.round(picture.width * 15 * scale * EMU), cy = Math.round(picture.height * 15 * scale * EMU);
  const alt = xmlEscape(picture.alt);
  return paragraph(`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${alt}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="picture${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="picture${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, `${own ? `<w:spacing w:before="60" w:after="120" w:line="240" w:lineRule="auto"/><w:ind w:left="0" w:right="0" w:firstLine="0"/>` : ""}<w:jc w:val="center"/>`);
}

/** Round LM-C245: a picture that is a chart as Word's own, as wide as the page; charts that stand beside or below each other keep their places in it as well as a line of text can. */
function chartDrawing(picture: ReportPicture, first: number, drawn: number, { width: PAGE, tallest: TALLEST, own }: Page): { xml: string; charts: PlacedChart[] } {
  const height = Math.min(TALLEST, Math.max(picture.height * 15 * Math.min(1, PAGE / (picture.width * 15)), chartsHeight(picture.charts!, CHART_LETTER, PAGE / 20) * 20)), charts: PlacedChart[] = [];
  const xml = picture.charts!.map((chart, at) => {
    const { width: across, height: down } = chart.place ?? { width: 1, height: 1 }, cx = Math.floor(across * PAGE) * EMU, cy = Math.round(down * height) * EMU, number = first + at;
    charts.push({ chart, number, width: across * PAGE / 20, height: down * height / 20 });
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${1000 + drawn + number}" name="Chart ${number}" descr="${xmlEscape(chart.title ? `${picture.alt}: ${chart.title}` : picture.alt)}"/><wp:cNvGraphicFramePr/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="${CHART}"><c:chart xmlns:c="${CHART}" r:id="chart${number}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }).join("");
  return { charts, xml: paragraph(xml, `${own ? `<w:spacing w:before="60" w:after="120" w:line="240" w:lineRule="auto"/><w:ind w:left="0" w:right="0" w:firstLine="0"/>` : ""}<w:jc w:val="left"/>`) };
}
const CHART_LETTER = 9, coloured = (hex: string) => `<a:srgbClr val="${hex.replace("#", "").toUpperCase()}"/>`;
const PLAIN_LOOK: ChartLook = { ink: coloured("201D18"), soft: coloured(SOFT), rule: coloured("D9D4C8"), size: CHART_LETTER, colours: null, themed: false, font: "Calibri" };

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
export function reportDocument(report: Report): { xml: string; pictures: ReportPicture[]; charts: PlacedChart[] } {
  const { body, pictures, charts } = reportBody(report, PLAIN);
  return { pictures, charts, xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${WORD_SPACES}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>` };
}

/** Round LM-C292: printed or cited, a report of 10 to 20 pages needs its title and a number on each. A template has a footer of its own. */
function footer(title: string): string {
  const field = (name: string) => `<w:fldSimple w:instr=" ${name} ">${run("1", { size: 16, color: SOFT })}</w:fldSimple>`, short = title.length > 90 ? `${title.slice(0, 89)}…` : title;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr ${WORD_SPACES}>${paragraph(`${run(short, { size: 16, color: SOFT })}<w:r><w:tab/></w:r>${run("Page ", { size: 16, color: SOFT })}${field("PAGE")}${run(" of ", { size: 16, color: SOFT })}${field("NUMPAGES")}`, `<w:tabs><w:tab w:val="right" w:pos="${PLAIN.width}"/></w:tabs><w:spacing w:after="0"/>`)}</w:ftr>`;
}

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD_SPACES = `xmlns:w="${WORD}" xmlns:r="${OFFICE}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`;

function reportBody(report: Report, page: Page): { body: string; pictures: ReportPicture[]; charts: PlacedChart[] } {
  const { styles } = page, between = page.between ? `<w:spacing w:after="${page.between}"/>` : "";
  const pictures: ReportPicture[] = [], charts: PlacedChart[] = [];
  const block = (item: ReportBlock, index: number, blocks: readonly ReportBlock[]): string => {
    switch (item.kind) {
      case "text": return paragraph(runs(item.text, item.small ? { size: 19, color: SOFT } : {}), (leadsOn(blocks, index) ? "<w:keepNext/>" : "") + between);
      case "subheading": return paragraph(run(item.text), `<w:pStyle w:val="${styles.heading2}"/>`);
      case "list": return item.items.map((entry) => paragraph(runs(entry), `<w:pStyle w:val="${styles.bullet}"/>${page.bullets ?? ""}`)).join("");
      case "figures": return figures(item.items, page);
      case "table": return table([item.columns.map((column) => ({ text: [column.header], right: column.right, head: true })), ...item.rows.map((row) => row.map((cell, i) => ({ text: [cell], right: item.columns[i].right })))],
        columnWidths([item.columns.map((column) => column.header), ...item.rows], item.columns.map((column) => Boolean(column.right)), page.width, page.letter ?? 1), page);
      case "picture": if (item.charts) { const own = chartDrawing(item, charts.length + 1, pictures.length, page); charts.push(...own.charts); return own.xml; } pictures.push(item); return drawing(item, pictures.length, page);
    }
  };
  const body = [
    paragraph(run(report.title), `<w:pStyle w:val="${styles.title}"/>`),
    ...report.about.map((line) => paragraph(runs(line, { size: 20, color: SOFT }), `<w:spacing w:after="60"/>`)),
    ...noteParagraphs(report.notes).map((part) => paragraph(run(part), between)),
    ...report.sections.map((section) => paragraph(run(section.title), `<w:pStyle w:val="${styles.heading1}"/>`) + section.blocks.map(block).join("")),
  ].join("");
  return { body, pictures, charts };
}

// --- in a template (round LM-C243) ------------------------------------------------------------------

/** What of a template's relations is taken over; what only its own text, or a program in it, refers to is not. */
const TAKEN = new Set(["styles", "settings", "webSettings", "fontTable", "theme", "numbering", "footnotes", "endnotes", "customXml"]);
const value = (node: XmlNode | null, ...path: string[]) => attribute(child(node, ...path), "val");
const styleName = (style: XmlNode) => (value(style, "name") ?? "").toLowerCase();

/** The template's page: that of its last section, with the headers and footers it took from the sections before. */
function sectionOf(body: XmlNode | null): XmlNode {
  const all = [...within(body, "sectPr")], last = all.at(-1);
  if (!last) return { name: "w:sectPr", attributes: "", children: [] };
  const named = (section: XmlNode) => nodesOf(section).filter(({ name }) => /^(?:header|footer)Reference$/.test(localName(name))), key = (own: XmlNode) => `${localName(own.name)} ${attribute(own, "type") ?? "default"}`;
  const references = new Map(all.flatMap((section) => named(section).map((own) => [key(own), own] as const)));
  // A template of a letter or of a paper in columns: the report runs over the whole width, on pages of its own.
  without(last, ({ name }) => /^(?:headerReference|footerReference|sectPrChange|type|cols|printerSettings)$/.test(localName(name)));
  last.children.unshift(...references.values());
  return last;
}

async function inTemplate(template: OfficeFile, report: Report, draw: (picture: ReportPicture) => Promise<Uint8Array>): Promise<Blob> {
  const document = await partXml(template, template.main), section = sectionOf(child(document, "body")), relations = (await relationsOf(template, template.main)).filter((own) => !own.external && template.parts.has(own.target));
  const size = child(section, "pgSz"), margins = child(section, "pgMar"), number = (node: XmlNode | null, name: string, otherwise: number) => { const own = Number(attribute(node, name) ?? NaN); return Number.isFinite(own) ? Math.abs(own) : otherwise; };
  const width = number(size, "w", 11_906) - number(margins, "left", 1134) - number(margins, "right", 1134) - number(margins, "gutter", 0), height = number(size, "h", 16_838) - number(margins, "top", 1134) - number(margins, "bottom", 1134);
  if (width < 3_000 || height < 4_000) throw new Error(`the page of “${template.name}” is too small for a report`);
  const kept = relations.filter((own) => TAKEN.has(relationKind(own))), partOf = (kind: string) => kept.find((own) => relationKind(own) === kind)?.target;
  const used = new Set(nodesOf(section).filter(({ name }) => /Reference$/.test(name)).map((own) => attribute(own, "r:id")));
  kept.push(...relations.filter((own) => used.has(own.id) && /^(?:header|footer)$/.test(relationKind(own))));
  without(section, (own) => /Reference$/.test(own.name) && !kept.some(({ id }) => id === attribute(own, "r:id")));
  const fresh = new Map<string, NewPart>(), type = (kind: string) => `application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml`;
  const add = (kind: string, data: string) => { const own = partOf(kind), part = own ?? `word/${kind}.xml`; if (!own) kept.push({ id: `report${kind}`, type: `${OFFICE}/${kind}`, target: part, external: false }); fresh.set(part, { data, type: type(kind) }); };

  // Styles go by their names: "heading 1" is "Heading1" in one language of Word and "berschrift1" in another. Those a template only knows by name are added in Minera's look, on its own text.
  const styles = partOf("styles") ? await partXml(template, partOf("styles")!) : parseXml(STYLES), known = nodesOf(styles).filter(({ name }) => localName(name) === "style"), byId = new Map(known.map((style) => [attribute(style, "styleId") ?? "", style]));
  const normal = known.find((style) => attribute(style, "type") === "paragraph" && /^(?:1|true|on)$/.test(attribute(style, "default") ?? "")), ids: Record<string, string> = {};
  for (const style of nodesOf(parseXml(STYLES)).filter((own) => localName(own.name) === "style" && !attribute(own, "default"))) {
    const own = known.find((other) => attribute(other, "type") === "paragraph" && styleName(other) === styleName(style)), id = attribute(style, "styleId")!;
    if (own) { ids[id] = attribute(own, "styleId")!; continue; }
    ids[id] = byId.has(id) ? `Report${id}` : id;
    const based = normal ? attribute(normal, "styleId") : undefined;
    styles.children.push(writeXml(style).replace(`w:styleId="${id}"`, `w:styleId="${ids[id]}"`).replace(/<w:numPr>.*?<\/w:numPr>/, "").replace(/<w:(?:basedOn|next) w:val="Normal"\/>/g, (own) => based ? own.replace("Normal", based) : "").replace("<w:style ", `<w:style xmlns:w="${WORD}" `));
  }
  /** What a style says, or those it is based on. */
  const said = <T>(id: string | undefined, of: (style: XmlNode) => T | undefined): T | undefined => { for (let at = id, steps = 0; at && steps < 20; steps++) { const style = byId.get(at), own = style && of(style); if (own !== undefined) return own; at = value(style ?? null, "basedOn"); } return undefined; };
  const defaults = child(styles, "docDefaults", "pPrDefault"), after = said(normal && attribute(normal, "styleId"), (style) => attribute(child(style, "pPr", "spacing"), "after")) ?? attribute(child(defaults, "pPr", "spacing"), "after");
  const theme = partOf("theme"), look = theme ? await partXml(template, theme) : null, fonts = child(normal ?? null, "rPr", "rFonts") ?? child(styles, "docDefaults", "rPrDefault", "rPr", "rFonts"), font = attribute(fonts, "ascii") ?? attribute(child(look, "themeElements", "fontScheme", "minorFont", "latin"), "typeface") ?? "";
  add("styles", XML_HEAD + writeXml(styles));

  // A list's bullets are those of the template's "List Bullet"; where it has none, ours are added to its lists.
  let bullets: string | undefined;
  if (said(ids.ListBullet, (style) => value(style, "pPr", "numPr", "numId")) === undefined) {
    const numbering = partOf("numbering") ? await partXml(template, partOf("numbering")!) : { ...parseXml(NUMBERING), children: [] }, ours = nodesOf(parseXml(NUMBERING)), next = (kind: string, id: string) => 1 + Math.max(0, ...nodesOf(numbering).filter((own) => localName(own.name) === kind).map((own) => Number(attribute(own, id)) || 0));
    const list = next("abstractNum", "abstractNumId"), num = next("num", "numId"), place = numbering.children.findIndex((own) => typeof own !== "string" && ["num", "numIdMacAtCleanup"].includes(localName(own.name))), end = numbering.children.findIndex((own) => typeof own !== "string" && localName(own.name) === "numIdMacAtCleanup");
    const spaced = (node: XmlNode, from: string, to: string) => writeXml(node).replace(from, to).replace(/^<w:\w+/, (own) => `${own} xmlns:w="${WORD}"`);
    numbering.children.splice(end < 0 ? numbering.children.length : end, 0, spaced(ours[1], `<w:num w:numId="1"><w:abstractNumId w:val="0"/>`, `<w:num w:numId="${num}"><w:abstractNumId w:val="${list}"/>`));
    numbering.children.splice(place < 0 ? numbering.children.length - 1 : place, 0, spaced(ours[0], `w:abstractNumId="0"`, `w:abstractNumId="${list}"`));
    add("numbering", XML_HEAD + writeXml(numbering));
    bullets = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>`;
  }
  // The template's address, its protection and its letters to many people are its own.
  const settings = partOf("settings");
  if (settings) {
    const own = await partXml(template, settings);
    without(own, ({ name }) => ["attachedTemplate", "documentProtection", "writeProtection", "mailMerge", "trackRevisions", "revisionView", "rsids", "docVars"].includes(localName(name)));
    fresh.set(settings, { data: XML_HEAD + writeXml(own), type: type("settings"), relations: [] });
  }

  const { body, pictures, charts } = reportBody(report, { width, tallest: Math.max(3_000, Math.min(12_200, height - 1_800)), own: true, letter: letterWidth(font), bullets, between: Number(after ?? 0) < 60 ? 120 : undefined, styles: { title: ids.Title, heading1: ids.Heading1, heading2: ids.Heading2, bullet: ids.ListBullet } });
  const colours = documentColours(look, letterWidth(font) <= 1.1 ? font : "");
  for (const [index, picture] of pictures.entries()) { const part = `word/media/reportPicture${index + 1}.png`; fresh.set(part, { data: await draw(inColours(picture, colours)), type: "image/png", relations: [] }); kept.push({ id: `picture${index + 1}`, type: `${OFFICE}/image`, target: part, external: false }); }
  const charted: ChartLook = { ink: coloured(colours.ink), soft: coloured(mixed(colours.ink, colours.paper, 0.3)), rule: coloured(mixed(colours.ink, colours.paper, 0.8)), size: CHART_LETTER, colours, themed: Boolean(theme), ...(font ? { font } : theme ? {} : { font: "Calibri" }) };
  for (const [name, part] of await chartParts(charts, "word", charted)) fresh.set(name, part);
  kept.push(...charts.map(({ number: at }) => ({ id: `chart${at}`, type: `${OFFICE}/chart`, target: chartPart("word", at), external: false })));
  // The document's own spaces, for what its page says, and those the report is written with.
  const spaces = [...WORD_SPACES.matchAll(/(xmlns:\w+)="[^"]*"/g)].filter(([, name]) => attribute(document, name) === undefined).map(([own]) => ` ${own}`).join("");
  fresh.set(template.main, { data: `${XML_HEAD}<${document.name}${document.attributes.trimEnd()}${spaces}><w:body>${body}${writeXml(section)}</w:body></${document.name}>`, relations: kept });
  return writeOffice(template, fresh, report.title, DOCX_TYPE, (_, own) => own);
}

/** The report as a .docx file; `draw` turns a picture into PNG bytes (pictureBytes in the browser); `template`: with the styles and the page of that file. */
export async function reportDocx(report: Report, draw: (picture: ReportPicture) => Promise<Uint8Array>, template: File | null = null): Promise<Blob> {
  if (template) return inTemplate(await openOffice(template), report, draw);
  const { xml, pictures, charts } = reportDocument(report), drawings = [...await chartParts(charts, "word", PLAIN_LOOK)];
  const drawn: Uint8Array[] = [];
  for (const picture of pictures) drawn.push(await draw(picture));
  const relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  return zipBlob([
    { name: "[Content_Types].xml", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${DOCX_TYPE}.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>${drawings.map(([name, { type }]) => `<Override PartName="/${name}" ContentType="${type}"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`] },
    { name: "_rels/.rels", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relation}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`] },
    { name: "docProps/core.xml", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(report.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`] },
    { name: "word/document.xml", data: [xml] },
    { name: "word/styles.xml", data: [STYLES] },
    { name: "word/numbering.xml", data: [NUMBERING] },
    { name: "word/footer1.xml", data: [footer(report.title)] },
    { name: "word/_rels/document.xml.rels", data: [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="${relation}/styles" Target="styles.xml"/><Relationship Id="numbering" Type="${relation}/numbering" Target="numbering.xml"/><Relationship Id="footer" Type="${relation}/footer" Target="footer1.xml"/>${drawn.map((_, i) => `<Relationship Id="picture${i + 1}" Type="${relation}/image" Target="media/picture${i + 1}.png"/>`).join("")}${charts.map(({ number }) => `<Relationship Id="chart${number}" Type="${relation}/chart" Target="/${chartPart("word", number)}"/>`).join("")}</Relationships>`] },
    ...drawings.flatMap(([name, { data, relations }]) => [{ name, data: [data] }, ...(relations?.length ? [{ name: relationsPart(name), data: [relationsXml(relations)] }] : [])]),
    ...drawn.map((data, i) => ({ name: `word/media/picture${i + 1}.png`, data: [data] })),
  ], DOCX_TYPE);
}
