// Round LM-C230: the report as a PowerPoint presentation (.pptx). Whoever presents what a log says copied the report's
// pictures and tables onto slides one by one. Here every section is a slide, or as many as it needs: titles, lists and
// tables that can be edited, the pictures as PNG, in the reader's own theme once a design is picked in PowerPoint.

import { leadsOn, type Report, type ReportBlock, type ReportText } from "./report";
import { noteParagraphs } from "./report-html";
import type { ReportPicture } from "./report-pictures";
import { xmlEscape, zipBlob } from "./sheet-export";
import { withUnits } from "./unit-words";

export const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** Points: a wide slide, what lies between its margins, and sizes of type. */
const SLIDE = { width: 960, height: 540 }, LEFT = 44, WIDTH = SLIDE.width - 2 * LEFT, TOP = 92, BOTTOM = 494;
const BODY = 16, SMALL = 12, CELL = 12, EMU = 12_700, SOFT = "tx2", GAP = 10;
/** A picture's pixels as points, and how much larger than that it is drawn at most. */
const POINT = 0.75, LARGEST = 1.3;

const emu = (points: number) => Math.round(points * EMU);
interface RunStyle { size: number; bold?: boolean; soft?: boolean; }
const run = (text: string, { size, bold, soft }: RunStyle) => `<a:r><a:rPr lang="en-GB" sz="${Math.round(size * 100)}"${bold ? ` b="1"` : ""}>${soft ? `<a:solidFill><a:schemeClr val="${SOFT}"/></a:solidFill>` : ""}<a:latin typeface="+mn-lt"/></a:rPr><a:t>${xmlEscape(text)}</a:t></a:r>`;
const runs = (text: readonly ReportText[], style: RunStyle) => text.map((part) => typeof part === "string" ? run(withUnits(part), style) : run(withUnits(part.b), { ...style, bold: true })).join("");
const paragraph = (content: string, props = "") => `<a:p>${props || "<a:pPr/>"}${content}</a:p>`;
const plain = (text: readonly ReportText[]) => text.map((part) => typeof part === "string" ? part : part.b).join("");

/** The lines a text takes in `width` points: a letter is half as wide as it is high, a little more to be safe. */
const lines = (text: string, size: number, width: number) => text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length * size * 0.51 / width)), 0);
const high = (text: string, size: number, width: number) => lines(text, size, width) * size * 1.2;

const frame = (x: number, y: number, width: number, height: number, of = "a") => `<${of}:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></${of}:xfrm>`;

interface Slide { title: string; shapes: string[]; pictures: number[]; y: number; }

/** The slides, without their files: one opening the presentation, then those of each section. */
export function reportSlides(report: Report): { slides: string[]; pictures: ReportPicture[]; used: number[][] } {
  const pictures: ReportPicture[] = [], slides: Slide[] = [];
  let slide!: Slide;
  /** The heading what follows stands under: said again on the next slide where it goes on there. */
  let under = "";
  const start = (title: string) => { slides.push(slide = { title, shapes: [], pictures: [], y: TOP }); };
  const further = () => { start(slide.title); if (under) heading(under, true); };
  const room = () => BOTTOM - slide.y;
  const id = () => slide.shapes.length + 3;
  const box = (content: string, height: number, x = LEFT, width = WIDTH, y = slide.y) => slide.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id()}" name="Text ${id()}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame(x, y, width, height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${content}</p:txBody></p:sp>`);
  /** What a block needs of a slide at least, for the words that lead on to it. */
  const least = (block: ReportBlock | undefined): number => !block ? 0 : block.kind === "picture" ? Math.min(220, block.height * POINT) : block.kind === "table" ? ((tall) => tall > BOTTOM - TOP - 30 ? 100 : tall)(measured(block).all) : block.kind === "figures" ? 66 : block.kind === "subheading" ? 60 : 40;
  const full = () => slide.y > TOP + (under ? 8 + high(under, 18, WIDTH) : 0) + 1;
  const heading = (words: string, again = false) => { box(paragraph(run(words, { size: 18, bold: true, soft: again })), high(words, 18, WIDTH)); slide.y += high(words, 18, WIDTH) + 8; };

  const text = (content: ReportText[], small: boolean, ahead: number) => {
    const size = small ? SMALL : BODY, height = high(plain(content), size, WIDTH);
    if (full() && height + ahead > room()) further();
    box(paragraph(runs(content, { size, soft: small })), height);
    slide.y += height + (small ? 8 : GAP);
  };
  const list = (items: readonly ReportText[][]) => {
    const between = 7, tall = items.map((item) => high(plain(item), BODY, WIDTH - 18) + between);
    for (let from = 0; from < items.length;) {
      if (full() && tall[from] > room()) further();
      let to = from, height = 0;
      while (to < items.length && (to === from || height + tall[to] <= room())) height += tall[to++];
      // Round LM-C231: a last line may come a little lower; where it cannot, two more go with it, as one alone on a slide looks lost.
      if (to === items.length - 1 && height + tall[to] - between <= room() + 8) height += tall[to++];
      else if (to === items.length - 1 && to - from > 5) for (let more = 0; more < 2; more++) height -= tall[--to];
      box(items.slice(from, to).map((item) => paragraph(runs(item, { size: BODY }), `<a:pPr marL="${emu(18)}" indent="${-emu(18)}"><a:spcAft><a:spcPts val="${between * 100}"/></a:spcAft><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>`)).join(""), height);
      slide.y += height + GAP;
      from = to;
    }
  };
  const figures = (items: readonly { value: string; label: string }[]) => {
    for (let from = 0; from < items.length; from += 6) {
      const row = items.slice(from, from + 6), width = WIDTH / Math.max(4, row.length), tall = 32 + Math.max(...row.map(({ label }) => high(label, SMALL, width - 14)));
      if (full() && tall > room()) further();
      row.forEach(({ value, label }, at) => box(paragraph(run(value, { size: value.length * 12 > width ? 18 : 24, bold: true })) + paragraph(run(label, { size: SMALL, soft: true })), tall, LEFT + at * width, width - 14));
      slide.y += tall + GAP + 4;
    }
  };
  /** `after`: the room for what is noted below it. */
  const table = ({ columns, rows }: Extract<ReportBlock, { kind: "table" }>, after: number) => {
    const { widths, head, top, each, all } = measured({ columns, rows });
    const cell = (words: string, i: number, own: "head" | "row") => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraph(words ? run(words, { size: CELL, bold: own === "head", soft: own === "head" }) : `<a:endParaRPr lang="en-GB" sz="${CELL * 100}"/>`, columns[i].right ? `<a:pPr algn="r"/>` : "")}</a:txBody><a:tcPr marL="0" marR="${emu(10)}" marT="${emu(4)}" marB="${emu(4)}" anchor="${own === "head" ? "b" : "t"}">${["L", "R", "T"].map((side) => `<a:ln${side} w="0"><a:noFill/></a:ln${side}>`).join("")}<a:lnB w="${own === "head" ? 12_700 : 6_350}"><a:solidFill>${own === "head" ? `<a:schemeClr val="tx1"/>` : `<a:srgbClr val="D9D4C8"/>`}</a:solidFill></a:lnB><a:noFill/></a:tcPr></a:tc>`;
    const line = (row: readonly string[], height: number, own: "head" | "row") => `<a:tr h="${emu(height)}">${row.map((words, i) => cell(withUnits(words), i, own)).join("")}</a:tr>`;
    for (let from = 0; from < rows.length;) {
      // A table that fits a slide is not parted; of a longer one three rows at least stand below what is on the slide already.
      if (full() && (all + after <= BOTTOM - TOP - (under ? 30 : 0) ? all + after : top + each.slice(from, from + 3).reduce((sum, height) => sum + height, 0)) > room()) further();
      let to = from, height = top;
      while (to < rows.length && (to === from || height + each[to] <= room())) height += each[to++];
      slide.shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id()}" name="Table ${id()}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${frame(LEFT, slide.y, widths.reduce((sum, width) => sum + width, 0), height, "p")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${top ? ` firstRow="1"` : ""}/><a:tblGrid>${widths.map((width) => `<a:gridCol w="${emu(width)}"/>`).join("")}</a:tblGrid>${top ? line(head, top, "head") : ""}${rows.slice(from, to).map((row, at) => line(row, each[from + at], "row")).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
      slide.y += height + GAP + 4;
      from = to;
      if (from < rows.length) further();
    }
  };
  const picture = (own: ReportPicture) => {
    const wide = own.width * POINT, tall = own.height * POINT, fits = (height: number) => Math.min(LARGEST, WIDTH / wide, height / tall);
    // On a slide of its own where it would be much smaller beside what is there.
    if (full() && fits(room()) < Math.min(0.72 * fits(BOTTOM - TOP), 1)) further();
    const scale = fits(room()), width = wide * scale, height = tall * scale, number = pictures.push(own), name = id();
    slide.pictures.push(number);
    slide.shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${name}" name="Picture ${name}" descr="${xmlEscape(own.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="picture${number}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame(LEFT + (WIDTH - width) / 2, slide.y, width, height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
    slide.y += height + GAP;
  };

  for (const section of report.sections) {
    under = "";
    start(section.title);
    section.blocks.forEach((block, index, blocks) => {
      switch (block.kind) {
        case "text": return text(block.text, block.small === true, leadsOn(blocks, index) && blocks[index + 1].kind !== "subheading" ? least(blocks[index + 1]) : 0);
        case "subheading": {
          const next = blocks[index + 1], after = next?.kind === "text" ? 30 + least(blocks[index + 2]) : least(next);
          under = "";
          if (slide.y > TOP && 30 + after > room()) start(slide.title);
          under = block.text;
          return heading(under);
        }
        case "list": return list(block.items);
        case "figures": return figures(block.items);
        case "table": { const next = blocks[index + 1]; return table(block, next?.kind === "text" && next.small ? high(plain(next.text), SMALL, WIDTH) + GAP + 4 : 0); }
        case "picture": return picture(block);
      }
    });
  }
  // Notes that do not fit under the title are a slide of their own, before all others.
  const about = report.about, notes = noteParagraphs(report.notes), long = notes.reduce((sum, part) => sum + high(part, BODY, 780) + 8, 0) > 170, sections = slides.splice(0);
  if (long) { start("Notes"); for (const part of notes) for (const piece of pieces(part)) text([piece], false, 0); }
  const opening = `${titleShape(report.title, "ctrTitle")}${paragraphs(about.map((line) => runs(line, { size: 14, soft: true })), 4, 250, 24 + about.reduce((sum, line) => sum + high(plain(line), 14, 780), 0))}${long || !notes.length ? "" : paragraphs(notes.map((part) => run(part, { size: BODY })), 5, 330, 180)}`;
  const every = [...slides, ...sections];
  return { pictures, used: [[], ...every.map((own) => own.pictures)], slides: [opening, ...every.map((own, index) => titleShape(own.title, "title") + own.shapes.join("") + number(index + 2))].map((shapes) => `${XML}<p:sld ${SPACES}><p:cSld>${TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`) };
}

/** A note longer than a slide, in parts that fit one. */
function pieces(text: string): string[] {
  const parts: string[] = [];
  for (let rest = text; rest;) {
    const cut = rest.length <= 1_800 ? rest.length : rest.lastIndexOf(" ", 1_800) + 1 || 1_800;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut);
  }
  return parts;
}

const titleShape = (title: string, type: "title" | "ctrTitle") => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"/><a:t>${xmlEscape(title)}</a:t></a:r></a:p></p:txBody></p:sp>`;
const paragraphs = (content: readonly string[], id: number, y: number, height: number) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame(90, y, 780, height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${content.map((part) => paragraph(part, `<a:pPr><a:spcAft><a:spcPts val="500"/></a:spcAft></a:pPr>`)).join("")}</p:txBody></p:sp>`;
const number = (at: number) => `<p:sp><p:nvSpPr><p:cNvPr id="900" name="Slide Number"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="12"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-GB"/><a:t>${at}</a:t></a:fld><a:endParaRPr lang="en-GB"/></a:p></p:txBody></p:sp>`;

/** A table's columns, and how high its head and each of its rows are. */
function measured({ columns, rows }: Pick<Extract<ReportBlock, { kind: "table" }>, "columns" | "rows">) {
  const head = columns.map((column) => column.header), widths = columnWidths([head, ...rows], columns.map((column) => Boolean(column.right)));
  const tall = (row: readonly string[], size = CELL) => Math.max(...row.map((cell, i) => high(cell, size, widths[i] - 10))) + 9;
  const top = head.some(Boolean) ? tall(head, CELL * 1.06) : 0, each = rows.map((row) => tall(row));
  return { widths, head, top, each, all: top + each.reduce((sum, height) => sum + height, 0) };
}

/** Columns of figures as wide as their longest cell or heading word; the texts share the rest by their lengths. */
function columnWidths(rows: readonly (readonly string[])[], right: readonly boolean[]): number[] {
  const longest = (i: number) => Math.max(...rows.map((row) => (row[i] ?? "").length)), word = (text: string) => Math.max(...text.split(" ").map((part) => part.length));
  // A figure is never parted; its heading may be, where the columns are many.
  const figure = right.map((figures, i) => figures ? Math.max(3, ...rows.slice(1).map((row) => row[i].length)) * CELL * 0.57 + 16 : 0);
  const fixed = right.map((figures, i) => figures ? Math.max(figure[i], Math.max(word(rows[0][i]), Math.min(14, Math.ceil(rows[0][i].length / 2) + 1)) * CELL * 0.6 + 16) : 0);
  const texts = right.map((figures, i) => figures ? 0 : Math.min(80, Math.max(8, longest(i)))), taken = fixed.reduce((a, b) => a + b, 0), sum = texts.reduce((a, b) => a + b, 0);
  // Short names leave the slide's right side free rather than standing far from their figures.
  const left = Math.min(Math.max(WIDTH / 3, WIDTH - taken), sum * CELL * 0.6 + 24 * texts.filter(Boolean).length), words = right.map((_, i) => Math.min(16, Math.max(...rows.map((row) => word(row[i] ?? "")))) * CELL * 0.57 + 16);
  const widths = right.map((figures, i) => figures ? fixed[i] : Math.max(words[i], texts[i] / sum * left)), all = widths.reduce((a, b) => a + b, 0);
  if (all <= WIDTH) return widths.map((width) => width * Math.min(1.3, WIDTH / all));
  const least = right.map((figures, i) => figures ? figure[i] : Math.min(widths[i], Math.max(words[i], 120))), bare = least.reduce((a, b) => a + b, 0);
  return bare >= WIDTH ? least.map((width) => width / bare * WIDTH) : least.map((width, i) => width + (widths[i] - width) / (all - bare) * (WIDTH - bare));
}

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`, OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SPACES = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const TREE = `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;

const holder = (id: number, name: string, ph: string, place: string, body: string, words: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${place}</p:spPr><p:txBody>${body}<a:p>${words}</a:p></p:txBody></p:sp>`;
const CLICK = `<a:r><a:rPr lang="en-GB"/><a:t>Click to edit the title</a:t></a:r>`, NUMBER = `<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-GB"/><a:t>‹#›</a:t></a:fld>`;
const NUMBER_PLACE = `${frame(LEFT + WIDTH - 60, 506, 60, 20)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, NUMBER_BODY = `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle><a:lvl1pPr algn="r"><a:defRPr sz="1000"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle>`;
const level = (size: number, extra = "") => Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="0" indent="0" algn="l"${extra}><a:buNone/><a:defRPr sz="${size}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${i + 1}pPr>`).join("");
const MASTER = `${XML}<p:sldMaster ${SPACES}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${TREE}${
  holder(2, "Title", `type="title"`, `${frame(LEFT, 30, WIDTH, 48)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>`, CLICK)}${
  holder(3, "Text", `type="body" idx="1"`, `${frame(LEFT, TOP, WIDTH, BOTTOM - TOP)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>`, `<a:r><a:rPr lang="en-GB"/><a:t>Click to edit the text</a:t></a:r>`)}${
  holder(4, "Slide Number", `type="sldNum" sz="quarter" idx="4"`, NUMBER_PLACE, NUMBER_BODY, NUMBER)}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:buNone/><a:defRPr sz="2800" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${level(1600)}</p:bodyStyle><p:otherStyle>${level(1600)}</p:otherStyle></p:txStyles></p:sldMaster>`;
const layout = (name: string, type: string, title: string) => `${XML}<p:sldLayout ${SPACES} type="${type}" preserve="1"><p:cSld name="${name}">${TREE}${title}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const TITLE_LAYOUT = layout("Title", "title", `<p:sp><p:nvSpPr><p:cNvPr id="7" name="Accent"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${frame(0, 0, 14, SLIDE.height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-GB"/></a:p></p:txBody></p:sp>${
  holder(2, "Title", `type="ctrTitle"`, `${frame(90, 110, 780, 124)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="b"><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr><a:defRPr sz="4000" b="1"/></a:lvl1pPr></a:lstStyle>`, CLICK)}`);
const SECTION_LAYOUT = layout("Title Only", "titleOnly", `${holder(2, "Title", `type="title"`, "", `<a:bodyPr/><a:lstStyle/>`, CLICK)}${holder(4, "Slide Number", `type="sldNum" sz="quarter" idx="12"`, NUMBER_PLACE, NUMBER_BODY, NUMBER)}`);
const solid = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`, line = (width: number) => `<a:ln w="${width}">${solid}<a:prstDash val="solid"/></a:ln>`, font = (tag: string) => `<a:${tag}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${tag}>`;
const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Report"><a:themeElements><a:clrScheme name="Report">${([["dk1", "201D18"], ["lt1", "FFFFFF"], ["dk2", "6B655B"], ["lt2", "FBF9F4"], ["accent1", "B04A1E"], ["accent2", "0072B2"], ["accent3", "009E73"], ["accent4", "CC79A7"], ["accent5", "E69F00"], ["accent6", "56B4E9"], ["hlink", "0072B2"], ["folHlink", "6A3D9A"]] as const).map(([name, color]) => `<a:${name}><a:srgbClr val="${color}"/></a:${name}>`).join("")}</a:clrScheme><a:fontScheme name="Report">${font("majorFont")}${font("minorFont")}</a:fontScheme><a:fmtScheme name="Report"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12_700)}${line(19_050)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const relations = (items: readonly (readonly [id: string, type: string, target: string])[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.includes("/") ? type : `${OFFICE}/${type}`}" Target="${target}"/>`).join("")}</Relationships>`;

/** The report as a .pptx file; `draw` turns a picture into PNG bytes (pictureBytes in the browser). */
export async function reportPptx(report: Report, draw: (picture: ReportPicture) => Promise<Uint8Array>): Promise<Blob> {
  const { slides, pictures, used } = reportSlides(report), drawn: Uint8Array[] = [];
  for (const picture of pictures) drawn.push(await draw(picture));
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z"), part = (name: string, xml: string) => ({ name, data: [xml] }), main = "application/vnd.openxmlformats-officedocument.presentationml";
  const override = (name: string, type: string) => `<Override PartName="/${name}" ContentType="${type}"/>`;
  return zipBlob([
    part("[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${override("ppt/presentation.xml", `${PPTX_TYPE}.main+xml`)}${override("ppt/slideMasters/slideMaster1.xml", `${main}.slideMaster+xml`)}${[1, 2].map((at) => override(`ppt/slideLayouts/slideLayout${at}.xml`, `${main}.slideLayout+xml`)).join("")}${override("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml")}${slides.map((_, at) => override(`ppt/slides/slide${at + 1}.xml`, `${main}.slide+xml`)).join("")}${override("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml")}</Types>`),
    part("_rels/.rels", relations([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]])),
    part("docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(report.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`),
    part("ppt/presentation.xml", `${XML}<p:presentation ${SPACES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="master"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, at) => `<p:sldId id="${256 + at}" r:id="slide${at + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(SLIDE.width)}" cy="${emu(SLIDE.height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`),
    part("ppt/_rels/presentation.xml.rels", relations([["master", "slideMaster", "slideMasters/slideMaster1.xml"], ["theme", "theme", "theme/theme1.xml"], ...slides.map((_, at) => [`slide${at + 1}`, "slide", `slides/slide${at + 1}.xml`] as const)])),
    part("ppt/theme/theme1.xml", THEME), part("ppt/slideMasters/slideMaster1.xml", MASTER),
    part("ppt/slideMasters/_rels/slideMaster1.xml.rels", relations([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"], ["rId3", "theme", "../theme/theme1.xml"]])),
    ...[TITLE_LAYOUT, SECTION_LAYOUT].flatMap((xml, at) => [part(`ppt/slideLayouts/slideLayout${at + 1}.xml`, xml), part(`ppt/slideLayouts/_rels/slideLayout${at + 1}.xml.rels`, relations([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]))]),
    ...slides.flatMap((xml, at) => [part(`ppt/slides/slide${at + 1}.xml`, xml), part(`ppt/slides/_rels/slide${at + 1}.xml.rels`, relations([["layout", "slideLayout", `../slideLayouts/slideLayout${at ? 2 : 1}.xml`], ...used[at].map((own) => [`picture${own}`, "image", `../media/picture${own}.png`] as const)]))]),
    ...drawn.map((data, at) => ({ name: `ppt/media/picture${at + 1}.png`, data: [data] })),
  ], PPTX_TYPE);
}
