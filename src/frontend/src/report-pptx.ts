// Round LM-C230: the report as a PowerPoint presentation (.pptx). Whoever presents what a log says copied the report's
// pictures and tables onto slides one by one. Here every section is a slide, or as many as it needs: titles, lists and
// tables that can be edited, the pictures as PNG, in the reader's own theme once a design is picked in PowerPoint.
// Round LM-C245: pictures that are charts are PowerPoint's own (office-chart.ts), with the figures behind them to edit.
// Round LM-C246: and maps are boxes and arrows (office-map.ts).
// Round LM-C243: or in a template of the reader's own, on its layouts, in its fonts and colours (slide-design.ts).

import { leadsOn, type Report, type ReportBlock, type ReportText } from "./report";
import { noteParagraphs } from "./report-html";
import { CHART, chartPart, chartParts, chartsHeight, type ChartLook, type PlacedChart } from "./office-chart";
import { mapShapes, type MapLook } from "./office-map";
import type { ReportPicture } from "./report-pictures";
import { openOffice, child, localName, nodesOf, partXml, relationKind, relationsOf, relationsPart, relationsXml, without, writeOffice, writeXml, XML_HEAD, type NewPart, type OfficeFile, type Relation } from "./office-template";
import { xmlEscape, zipBlob } from "./sheet-export";
import { slideDesign, type SlideDesign, type TitleRoom } from "./slide-design";
import { chartPaint, inColours } from "./template-colours";
import { withUnits } from "./unit-words";

export const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** Points: a wide slide, what lies between its margins, and sizes of type. */
const SLIDE = { width: 960, height: 540 }, OWN_LEFT = 44, OWN_WIDTH = SLIDE.width - 2 * OWN_LEFT, OWN_TOP = 92, OWN_BOTTOM = 494;
const BODY = 16, SMALL = 12, CELL = 12, EMU = 12_700, SOFT = "tx2", GAP = 10, /** Between the lines of a list. */ BETWEEN = 7, /** The width of the slide's number, bottom right. */ ASIDE = 70;
const sumOf = (heights: readonly number[]) => heights.reduce((sum, height) => sum + height, 0);
/** A picture's pixels as points, and how much larger than that it is drawn at most. */
const POINT = 0.75, LARGEST = 1.3;

interface RunStyle { size: number; bold?: boolean; soft?: boolean; }
const paragraph = (content: string, props = "") => `<a:p>${props || "<a:pPr/>"}${content}</a:p>`;
const plain = (text: readonly ReportText[]) => text.map((part) => typeof part === "string" ? part : part.b).join("");

/**
 * What draws on a slide of 960 by 540 points. Round LM-C243: a template's slides may be larger or smaller, and
 * everything on them is so many times (`k`) as large; `letter` is how much wider its letters are than Calibri's.
 */
function pen(k = 1, letter = 1, soft = `<a:schemeClr val="${SOFT}"/>`, rule = `<a:srgbClr val="D9D4C8"/>`, ink = "") {
  const emu = (points: number) => Math.round(points * k * EMU);
  const run = (text: string, { size, bold, soft: pale }: RunStyle) => `<a:r><a:rPr lang="en-GB" sz="${Math.round(size * k * 100)}"${bold ? ` b="1"` : ""}>${pale || ink ? `<a:solidFill>${pale ? soft : ink}</a:solidFill>` : ""}<a:latin typeface="+mn-lt"/></a:rPr><a:t>${xmlEscape(text)}</a:t></a:r>`;
  /** The lines a text takes in `width` points: a letter is half as wide as it is high, a little more to be safe. */
  const lines = (text: string, size: number, width: number) => text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length * size * 0.51 * letter / width)), 0);
  return {
    k, letter, emu, run, lines, rule, dark: ink || `<a:schemeClr val="tx1"/>`,
    runs: (text: readonly ReportText[], style: RunStyle) => text.map((part) => typeof part === "string" ? run(withUnits(part), style) : run(withUnits(part.b), { ...style, bold: true })).join(""),
    high: (text: string, size: number, width: number) => lines(text, size, width) * size * 1.2,
    /** The space between paragraphs, in hundredths of a point. */
    space: (points: number) => Math.round(points * k * 100),
    frame: (x: number, y: number, width: number, height: number, of = "a") => `<${of}:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></${of}:xfrm>`,
  };
}
type Pen = ReturnType<typeof pen>;
const OWN = pen(), { emu, frame } = OWN;
/** In a template: the text's own colour, paler. It stays readable on a dark slide, whose text is white. */
const paler = (ink: string | null, much: number) => { const open = /^<((?:\w+:)?(?:schemeClr|srgbClr) val="\w+")\/>$/.exec(ink ?? `<a:schemeClr val="tx1"/>`)?.[1]; return open ? `<${open}><a:lumMod val="${100_000 - much}"/><a:lumOff val="${much}"/></${open.split(" ")[0]}>` : ink!; };

interface Slide { title: string; /** Round LM-C353: a whole sentence. */ headline?: boolean; shapes: string[]; pictures: number[]; charts: number[]; y: number; /** The lowest number free for the shapes of a map. */ numbers: number; /** Its charts, `to` the shapes they end with, drawn again as high as they are told. */ grown: { height: number; to: number; draw: (height: number) => void }[]; }
const CHART_LETTER = 11, CONTINUED = " (continued)";

/** The slides, without their files: one opening the presentation, then those of each section; `design`: on the layouts of a template. */
export function reportSlides(report: Report, design: SlideDesign | null = null): { slides: string[]; pictures: ReportPicture[]; used: number[][]; /** The charts, those of each slide, and how they look. */ charts: PlacedChart[]; charted: number[][]; look: ChartLook } {
  const k = design ? Math.sqrt((design.width / SLIDE.width) * (design.height / SLIDE.height)) : 1, own = design ? pen(k, design.letter, paler(design.ink, 35_000), paler(design.ink, 75_000), design.ink ?? "") : OWN, { emu, run, runs, high, frame, space } = own;
  const [LEFT, WIDTH, TOP, BOTTOM] = design ? [design.area.x / k, design.area.width / k, design.area.y / k, (design.area.y + design.area.height) / k] : [OWN_LEFT, OWN_WIDTH, OWN_TOP, OWN_BOTTOM];
  const measured = (table: Pick<Extract<ReportBlock, { kind: "table" }>, "columns" | "rows">) => measuredIn(own, WIDTH, table);
  const pictures: ReportPicture[] = [], charts: PlacedChart[] = [], slides: Slide[] = [];
  let slide!: Slide;
  /** The heading what follows stands under, and the room it takes on this slide. */
  let under = "", headed = 0;
  const start = (title: string, headline = false) => { headed = 0; slides.push(slide = { title, headline, shapes: [], pictures: [], charts: [], y: TOP, numbers: 1_000, grown: [] }); };
  /** Round LM-C354: a slide that goes on with the one before it says so; of 23 slides five were called "How long cases take". */
  const further = () => { const { title, headline } = slide, own = under || title.replace(CONTINUED, ""); start(headline ? title : own + CONTINUED, headline); };
  const room = () => BOTTOM - slide.y;
  const id = () => slide.shapes.length + 3;
  const box = (content: string, height: number, x = LEFT, width = WIDTH, y = slide.y) => slide.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id()}" name="Text ${id()}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame(x, y, width, height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${content}</p:txBody></p:sp>`);
  /** What a block needs of a slide at least, for the words that lead on to it. */
  const least = (block: ReportBlock | undefined, note = 0): number => !block ? 0 : block.kind === "picture" ? drawnFrom(block) : block.kind === "list" ? listedFrom(block.items, note) : block.kind === "table" ? ((tall) => tall > BOTTOM - TOP - 30 ? 100 : tall)(measured(block).all) : block.kind === "figures" ? 66 : block.kind === "subheading" ? 60 : 40;
  /** Round LM-C293: what `picture` asks for before it goes on a slide of its own: a heading above goes there with it. */
  const drawnFrom = (own: ReportPicture): number => own.charts ? 0.8 * charted(own.charts.length > 1 && own.charts.every(({ place }) => place?.width === 1) && chartsHeight(own.charts, CHART_LETTER, WIDTH) > BOTTOM - TOP ? { ...own, height: own.height * own.charts[0].place!.height, charts: [{ ...own.charts[0], place: undefined }] } : own)
    : own.height * POINT * Math.min(0.72 * Math.min(LARGEST, WIDTH / (own.width * POINT), (BOTTOM - TOP) / (own.height * POINT)), 1);
  /** A short list stays together with the words before it; two lines of a longer one at least stand below them. */
  const listedFrom = (items: readonly ReportText[][], note: number) => { const tall = items.map(listed); return tall.length <= 3 ? sumOf(tall) - BETWEEN + Math.max(0, note - LOWER) : sumOf(tall.slice(0, 2)); };
  const listed = (item: ReportText[]) => high(plain(item), BODY, WIDTH - 18) + BETWEEN;
  /** The room of a small note right below a block. */
  const noted = (next: ReportBlock | undefined) => next?.kind === "text" && next.small ? high(plain(next.text), SMALL, WIDTH - ASIDE) + GAP : 0;
  /** How far below the rest a small note may stand, beside the slide's number: a template may have something there. */
  const LOWER = design ? 0 : 24;
  const full = () => slide.y > TOP + headed + 1;
  const heading = (words: string) => { box(paragraph(run(words, { size: 18, bold: true })), high(words, 18, WIDTH)); const room = high(words, 18, WIDTH) + 8; headed = slide.y === TOP ? room : 0; slide.y += room; };

  const text = (content: ReportText[], small: boolean, ahead: number) => {
    const size = small ? SMALL : BODY, height = high(plain(content), size, WIDTH);
    if (full() && height + (ahead && GAP + ahead) > room()) {
      // Round LM-C293: a note is no slide of its own where it can stand a little lower.
      const less = high(plain(content), size, WIDTH - ASIDE), y = Math.min(slide.y, BOTTOM + LOWER - less);
      if (small && !ahead && LOWER && slide.y - y <= GAP) {
        box(paragraph(runs(content, { size, soft: small })), less, LEFT, WIDTH - ASIDE, y);
        slide.y = y + less + 8;
        return;
      }
      further();
    }
    box(paragraph(runs(content, { size, soft: small })), height);
    slide.y += height + (small ? 8 : GAP);
  };
  /** `note`: the room of a small note below it, which takes the last lines along where it has to go on. */
  const list = (items: readonly ReportText[][], note: number) => {
    const tall = items.map(listed);
    for (let from = 0; from < items.length;) {
      if (full() && tall[from] - BETWEEN > room()) further();
      let to = from, height = 0, back = 0;
      while (to < items.length && (to === from || height + tall[to] <= room())) height += tall[to++];
      // Round LM-C231: a last line may come a little lower; where it cannot, two more go with it, as one alone on a slide looks lost.
      if (to === items.length - 1 && height + tall[to] - BETWEEN <= room() + 8) height += tall[to++];
      else if (to === items.length - 1 && to - from > 2) back = to - from > 5 ? 2 : 1;
      if (to === items.length && to - from > 3 && note && height + note > room() + LOWER + (LOWER && GAP)) back = 2;
      for (let more = 0; more < back; more++) height -= tall[--to];
      box(items.slice(from, to).map((item) => paragraph(runs(item, { size: BODY }), `<a:pPr marL="${emu(18)}" indent="${-emu(18)}"><a:spcAft><a:spcPts val="${space(BETWEEN)}"/></a:spcAft><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>`)).join(""), height);
      slide.y += height + GAP;
      from = to;
      if (back) further();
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
    const { widths, head, top, each, all } = measured({ columns, rows }), beside = besideText(columns);
    const { rule: pale, dark } = own, cell = (words: string, i: number, own: "head" | "row") => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraph(words ? run(words, { size: CELL, bold: own === "head", soft: own === "head" }) : `<a:endParaRPr lang="en-GB" sz="${space(CELL)}"/>`, columns[i].right ? `<a:pPr algn="r"/>` : "")}</a:txBody><a:tcPr marL="0" marR="${emu(10 + beside[i])}" marT="${emu(4)}" marB="${emu(4)}" anchor="${own === "head" ? "b" : "t"}">${["L", "R", "T"].map((side) => `<a:ln${side} w="0"><a:noFill/></a:ln${side}>`).join("")}<a:lnB w="${own === "head" ? 12_700 : 6_350}"><a:solidFill>${own === "head" ? dark : pale}</a:solidFill></a:lnB><a:noFill/></a:tcPr></a:tc>`;
    const line = (row: readonly string[], height: number, own: "head" | "row") => `<a:tr h="${emu(height)}">${row.map((words, i) => cell(withUnits(words), i, own)).join("")}</a:tr>`;
    for (let from = 0; from < rows.length;) {
      // A table that fits a slide is not parted; of a longer one three rows at least stand below what is on the slide already.
      if (full() && (all + after <= BOTTOM - TOP ? all + after : top + each.slice(from, from + 3).reduce((sum, height) => sum + height, 0)) > room()) further();
      let to = from, height = top;
      while (to < rows.length && (to === from || height + each[to] <= room())) height += each[to++];
      // Round LM-C380: nor does one row or two go on alone: of ten paths nine stood on one slide and the tenth on the next.
      for (const alone = rows.length - to; alone > 0 && rows.length - to < 3 && to - from > 5;) height -= each[--to];
      slide.shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id()}" name="Table ${id()}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${frame(LEFT, slide.y, widths.reduce((sum, width) => sum + width, 0), height, "p")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${top ? ` firstRow="1"` : ""}/><a:tblGrid>${widths.map((width) => `<a:gridCol w="${emu(width)}"/>`).join("")}</a:tblGrid>${top ? line(head, top, "head") : ""}${rows.slice(from, to).map((row, at) => line(row, each[from + at], "row")).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
      slide.y += height + GAP + 4;
      from = to;
      if (from < rows.length) further();
    }
  };
  /** Round LM-C245: a chart is drawn by PowerPoint: as wide as the slide allows, and as high as its rows and legend need. */
  const charted = (own: ReportPicture) => Math.min(BOTTOM - TOP, Math.max(own.height * POINT * LARGEST, chartsHeight(own.charts!, CHART_LETTER, WIDTH)));
  const picture = (own: ReportPicture) => {
    const wide = own.width * POINT, tall = own.height * POINT, fits = (height: number) => Math.min(LARGEST, WIDTH / wide, height / tall);
    if (own.charts) {
      // Charts below each other that a slide has no room for go on slides of their own.
      if (own.charts.length > 1 && own.charts.every(({ place }) => place?.width === 1) && chartsHeight(own.charts, CHART_LETTER, WIDTH) > BOTTOM - TOP) {
        for (const chart of own.charts) picture({ ...own, height: own.height * chart.place!.height, charts: [{ ...chart, place: undefined }] });
        return;
      }
      if (full() && room() < 0.8 * charted(own)) further();
      const height = Math.min(room(), charted(own));
      const { shapes, y: top } = slide, from = shapes.length, first = charts.length;
      const draw = (height: number) => own.charts!.forEach((chart, at) => {
        const { x, y, width: across, height: down } = chart.place ?? { x: 0, y: 0, width: 1, height: 1 }, number = first + at + 1, name = from + at + 3;
        charts[first + at] = { chart, number, width: across * WIDTH * k, height: down * height * k };
        shapes[from + at] = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${name}" name="Chart ${name}" descr="${xmlEscape(chart.title ? `${own.alt}: ${chart.title}` : own.alt)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${frame(LEFT + x * WIDTH, top + y * height, across * WIDTH, down * height, "p")}<a:graphic><a:graphicData uri="${CHART}"><c:chart xmlns:c="${CHART}" r:id="chart${number}"/></a:graphicData></a:graphic></p:graphicFrame>`;
      });
      draw(height);
      slide.charts.push(...own.charts.map((_, at) => first + at + 1));
      slide.grown.push({ height, to: shapes.length, draw });
      slide.y += height + GAP;
      return;
    }
    // On a slide of its own where it would be much smaller beside what is there.
    if (full() && fits(room()) < Math.min(0.72 * fits(BOTTOM - TOP), 1)) further();
    const scale = fits(room()), width = wide * scale, height = tall * scale;
    // Round LM-C246: a map's boxes and arrows are shapes, numbered beyond all others of the slide.
    if (own.map) {
      const { xml, count } = mapShapes(own.map, mapLook, { left: (LEFT + (WIDTH - width) / 2) * k, top: slide.y * k, scale: POINT * scale * k, first: slide.numbers, alt: own.alt });
      slide.shapes.push(xml);
      slide.numbers += count;
      slide.y += height + GAP;
      return;
    }
    const number = pictures.push(own), name = id();
    slide.pictures.push(number);
    slide.shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${name}" name="Picture ${name}" descr="${xmlEscape(own.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="picture${number}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame(LEFT + (WIDTH - width) / 2, slide.y, width, height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
    slide.y += height + GAP;
  };

  const ownInk = design?.ink ?? `<a:schemeClr val="tx1"/>`, seen = design ? chartPaint(design.colours, [], true) : null;
  const mapLook: MapLook = {
    ink: ownInk, soft: design ? paler(design.ink, 35_000) : `<a:schemeClr val="${SOFT}"/>`, letter: own.letter, paint: chartPaint(design?.colours ?? null, [], true),
    paper: design && seen ? seen("#fff") : `<a:schemeClr val="bg1"/>`, box: design && seen ? seen("#fbf9f4") : `<a:schemeClr val="bg2"/>`,
    behind: design ? design.paper && `<a:srgbClr val="${design.paper.slice(1).toUpperCase()}"><a:alpha val="70000"/></a:srgbClr>` : `<a:schemeClr val="bg1"><a:alpha val="70000"/></a:schemeClr>`,
  };

  for (const section of report.sections) {
    under = "";
    start(section.title, section.headline);
    section.blocks.forEach((block, index, blocks) => {
      switch (block.kind) {
        case "text": return text(block.text, block.small === true, leadsOn(blocks, index) && blocks[index + 1].kind !== "subheading" ? least(blocks[index + 1], noted(blocks[index + 2])) : 0);
        case "subheading": {
          // Round LM-C365: a text below it may have two or three lines: counted as one, the heading stood alone at the foot of the slide before.
          // Round LM-C380: nor does it stand there with two texts, and the table they are about on the next slide.
          let to = index + 1, lines = 0;
          for (let next = blocks[to]; next?.kind === "text"; next = blocks[++to]) lines += Math.max(30, high(plain(next.text), next.small ? SMALL : BODY, WIDTH) + GAP);
          const next = blocks[index + 1], after = next?.kind === "text" ? lines + least(blocks[to]?.kind === "subheading" ? undefined : blocks[to]) : least(next, noted(blocks[index + 2]));
          under = "";
          const fresh = slide.y > TOP && 30 + after > room();
          under = block.text;
          // A slide that begins with it is named by it; the section's own first slide keeps the section's name.
          return fresh ? start(under, slide.headline) : heading(under);
        }
        case "list": return list(block.items, noted(blocks[index + 1]));
        case "figures": return figures(block.items);
        case "table": { const next = blocks[index + 1]; return table(block, next?.kind === "text" && next.small ? high(plain(next.text), SMALL, WIDTH) + GAP + 4 : 0); }
        case "picture": return picture(block);
      }
    });
  }
  // The one chart a slide ends with takes some of the room left below it.
  for (const { grown: [last, more], shapes, y, headline } of slides) if (last && !more && last.to === shapes.length) last.draw(Math.max(last.height, Math.min(last.height * (headline ? 3.4 : 2.2), WIDTH * 0.42, last.height + BOTTOM - y + GAP)));
  // Notes that do not fit under the title are a slide of their own, before all others.
  const about = report.about, notes = noteParagraphs(report.notes), long = notes.reduce((sum, part) => sum + high(part, BODY, 780) + 8, 0) > 170, sections = slides.splice(0);
  if (long) { start("Notes"); for (const part of notes) for (const piece of pieces(part)) text([piece], false, 0); }
  const placed = design ? openingIn(design, report.title, own, about, notes, long) : null;
  if (placed?.further.length) { const later = slides.splice(0); start("About this report"); for (const line of placed.further) text(line, false, 0); slides.push(...later); }
  const opening = placed?.shapes ?? `${titleShape(report.title, "ctrTitle")}${paragraphs(about.map((line) => runs(line, { size: 14, soft: true })), 4, 250, 24 + about.reduce((sum, line) => sum + high(plain(line), 14, 780), 0))}${long || !notes.length ? "" : paragraphs(notes.map((part) => run(part, { size: BODY })), 5, 330, 180)}`;
  const every = [...slides, ...sections], ends = (at: number) => design ? `${design.footer ? footer(design.footer) : ""}${design.number ? number(at, design.number) : ""}` : number(at);
  const look: ChartLook = { ink: own.dark, soft: design ? paler(design.ink, 35_000) : `<a:schemeClr val="${SOFT}"/>`, rule: own.rule, size: CHART_LETTER * k, colours: design?.colours ?? null, themed: true };
  return { pictures, charts, look, charted: [[], ...every.map((own) => own.charts)], used: [[], ...every.map((own) => own.pictures)], slides: [opening, ...every.map((own, index) => (design || !own.headline ? titleShape(own.title, "title", design ? titleSize(own.title, design.sectionRoom, design.titleLetter) : null) : titleShape(own.title, "title", titleSize(own.title, HEADLINE, 1) ?? HEADLINE.size, frame(OWN_LEFT, 20, OWN_WIDTH, HEADLINE.place.height))) + own.shapes.join("") + ends(index + 2))].map((shapes) => `${XML}<p:sld ${SPACES}><p:cSld>${TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`) };
}

/** Round LM-C243: the size a title needs in a template's room for it, in points; null where its own is right. */
function titleSize(title: string, room: TitleRoom | null, letter: number): number | null {
  if (!room) return null;
  const { place, size } = room, wide = place.width - 15, fits = (own: number) => Math.max(1, Math.ceil(title.length * own * 0.54 * letter / wide)) * own * 1.05 <= Math.max(place.height - 4, own * 1.05) && Math.max(...title.split(" ").map((word) => word.length)) * own * 0.56 * letter <= wide;
  if (fits(size)) return null;
  for (let own = Math.floor(size) - 1; own > 12; own--) if (fits(own)) return own;
  return 12;
}

/** The first slide on a template's own layout: the title, and what the report is about where it has its subtitle. What does not fit there comes on a slide of its own. */
function openingIn(design: SlideDesign, title: string, { k, letter }: Pen, about: readonly ReportText[][], notes: readonly string[], long: boolean): { shapes: string; further: ReportText[][] } {
  const heading = titleShape(title, design.openingTitle, titleSize(title, design.openingRoom, design.titleLetter)), all: ReportText[][] = [...about, ...(long ? [] : notes.map((note) => [note]))];
  if (!design.under) return { shapes: heading, further: all };
  const { holder, place } = design.under, wide = place.width - 15;
  const tall = (lines: readonly ReportText[][], size: number) => lines.reduce((sum, line) => sum + Math.ceil(plain(line).length * size * 0.51 * letter / wide) * size * 1.2 + 4 * k, 0) <= place.height - 6;
  const sizes = [18, 16, 14, 12].map((size) => size * k), fitting = [all, about, about.slice(0, 1)].flatMap((lines) => sizes.filter((size) => tall(lines, size)).slice(0, 1).map((size) => ({ lines, size })))[0] ?? { lines: about.slice(0, 1), size: sizes[3] };
  // Everything about the report in one place: its first line under the title, and all of it on the next slide where the rest has no room.
  const further = fitting.lines.length === all.length ? [] : fitting.lines.length === about.length ? all.slice(about.length) : all;
  const words = fitting.lines.map((line) => `<a:p><a:pPr marL="0" indent="0"><a:spcBef><a:spcPts val="${Math.round(400 * k)}"/></a:spcBef><a:buNone/></a:pPr>${line.map((part) => `<a:r><a:rPr lang="en-GB" sz="${Math.round(fitting.size * 100)}"${typeof part === "string" ? "" : ` b="1"`}/><a:t>${xmlEscape(withUnits(typeof part === "string" ? part : part.b))}</a:t></a:r>`).join("")}</a:p>`).join("");
  return { shapes: `${heading}<p:sp><p:nvSpPr><p:cNvPr id="3" name="Subtitle 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${holder}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${words}</p:txBody></p:sp>`, further };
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

/** Round LM-C353: a sentence as a title takes two lines, or three. */
const HEADLINE: TitleRoom = { place: { x: 0, y: 0, width: OWN_WIDTH + 15, height: 64 }, size: 24 };
const titleShape = (title: string, type: "title" | "ctrTitle", size: number | null = null, place = "") => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr>${place ? `<p:spPr>${place}</p:spPr>` : "<p:spPr/>"}<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"${size ? ` sz="${Math.round(size * 100)}"` : ""}/><a:t>${xmlEscape(title)}</a:t></a:r></a:p></p:txBody></p:sp>`;
const paragraphs = (content: readonly string[], id: number, y: number, height: number) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame(90, y, 780, height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${content.map((part) => paragraph(part, `<a:pPr><a:spcAft><a:spcPts val="500"/></a:spcAft></a:pPr>`)).join("")}</p:txBody></p:sp>`;
const footer = ({ holder, words }: { holder: string; words: string }) => `<p:sp><p:nvSpPr><p:cNvPr id="901" name="Footer"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${holder}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"/><a:t>${xmlEscape(words)}</a:t></a:r></a:p></p:txBody></p:sp>`;
const number = (at: number, holder = `type="sldNum" sz="quarter" idx="12"`) => `<p:sp><p:nvSpPr><p:cNvPr id="900" name="Slide Number"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${holder}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-GB"/><a:t>${at}</a:t></a:fld><a:endParaRPr lang="en-GB"/></a:p></p:txBody></p:sp>`;

/** Round LM-C293: the room a column of figures leaves in addition where words begin right behind it. */
const besideText = (columns: readonly { header: string; right?: boolean }[]) => columns.map(({ header, right }, i) => header && right && columns[i + 1] && !columns[i + 1].right ? 12 : 0);

/** A table's columns, and how high its head and each of its rows are. */
function measuredIn({ high, letter }: Pen, room: number, { columns, rows }: Pick<Extract<ReportBlock, { kind: "table" }>, "columns" | "rows">) {
  const head = columns.map((column) => column.header), widths = columnWidths([head, ...rows], columns.map((column) => Boolean(column.right)), room, CELL * letter, besideText(columns)), beside = besideText(columns);
  const tall = (row: readonly string[], size = CELL) => Math.max(...row.map((cell, i) => high(cell, size, widths[i] - 10 - beside[i]))) + 9;
  const top = head.some(Boolean) ? tall(head, CELL * 1.06) : 0, each = rows.map((row) => tall(row));
  return { widths, head, top, each, all: top + each.reduce((sum, height) => sum + height, 0) };
}

/** Columns of figures as wide as their longest cell or heading word; the texts share the rest by their lengths. */
function columnWidths(rows: readonly (readonly string[])[], right: readonly boolean[], WIDTH: number, CELL: number, beside: readonly number[]): number[] {
  const longest = (i: number) => Math.max(...rows.map((row) => (row[i] ?? "").length)), word = (text: string) => Math.max(...text.split(" ").map((part) => part.length));
  // A figure is never parted; its heading may be, where the columns are many.
  const figure = right.map((figures, i) => figures ? Math.max(3, ...rows.slice(1).map((row) => row[i].length)) * CELL * 0.57 + 16 + beside[i] : 0);
  const fixed = right.map((figures, i) => figures ? Math.max(figure[i], Math.max(word(rows[0][i]), Math.min(14, Math.ceil(rows[0][i].length / 2) + 1)) * CELL * 0.6 + 16 + beside[i]) : 0);
  const texts = right.map((figures, i) => figures ? 0 : Math.min(80, Math.max(8, longest(i)))), taken = fixed.reduce((a, b) => a + b, 0), sum = texts.reduce((a, b) => a + b, 0);
  // Short names leave the slide's right side free rather than standing far from their figures.
  const left = Math.min(Math.max(WIDTH / 3, WIDTH - taken), sum * CELL * 0.6 + 24 * texts.filter(Boolean).length), words = right.map((_, i) => Math.min(16, Math.max(...rows.map((row) => word(row[i] ?? "")))) * CELL * 0.57 + 16);
  const widths = right.map((figures, i) => figures ? fixed[i] : Math.max(words[i], texts[i] / sum * left)), all = widths.reduce((a, b) => a + b, 0);
  if (all <= WIDTH) return widths.map((width) => width * Math.min(1.3, WIDTH / all));
  const least = right.map((figures, i) => figures ? figure[i] : Math.min(widths[i], Math.max(words[i], 120))), bare = least.reduce((a, b) => a + b, 0);
  return bare >= WIDTH ? least.map((width) => width / bare * WIDTH) : least.map((width, i) => width + (widths[i] - width) / (all - bare) * (WIDTH - bare));
}

const PARTS = "application/vnd.openxmlformats-officedocument.presentationml";
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`, OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SPACES = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const TREE = `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;

const holder = (id: number, name: string, ph: string, place: string, body: string, words: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${place}</p:spPr><p:txBody>${body}<a:p>${words}</a:p></p:txBody></p:sp>`;
const CLICK = `<a:r><a:rPr lang="en-GB"/><a:t>Click to edit the title</a:t></a:r>`, NUMBER = `<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-GB"/><a:t>‹#›</a:t></a:fld>`;
const NUMBER_PLACE = `${frame(OWN_LEFT + OWN_WIDTH - 60, 506, 60, 20)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, NUMBER_BODY = `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle><a:lvl1pPr algn="r"><a:defRPr sz="1000"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle>`;
const level = (size: number, extra = "") => Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="0" indent="0" algn="l"${extra}><a:buNone/><a:defRPr sz="${size}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${i + 1}pPr>`).join("");
const MASTER = `${XML}<p:sldMaster ${SPACES}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${TREE}${
  holder(2, "Title", `type="title"`, `${frame(OWN_LEFT, 30, OWN_WIDTH, 48)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>`, CLICK)}${
  holder(3, "Text", `type="body" idx="1"`, `${frame(OWN_LEFT, OWN_TOP, OWN_WIDTH, OWN_BOTTOM - OWN_TOP)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>`, `<a:r><a:rPr lang="en-GB"/><a:t>Click to edit the text</a:t></a:r>`)}${
  holder(4, "Slide Number", `type="sldNum" sz="quarter" idx="4"`, NUMBER_PLACE, NUMBER_BODY, NUMBER)}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:buNone/><a:defRPr sz="2800" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${level(1600)}</p:bodyStyle><p:otherStyle>${level(1600)}</p:otherStyle></p:txStyles></p:sldMaster>`;
const layout = (name: string, type: string, title: string) => `${XML}<p:sldLayout ${SPACES} type="${type}" preserve="1"><p:cSld name="${name}">${TREE}${title}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const TITLE_LAYOUT = layout("Title", "title", `<p:sp><p:nvSpPr><p:cNvPr id="7" name="Accent"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${frame(0, 0, 14, SLIDE.height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-GB"/></a:p></p:txBody></p:sp>${
  holder(2, "Title", `type="ctrTitle"`, `${frame(90, 110, 780, 124)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, `<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="b"><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr><a:defRPr sz="4000" b="1"/></a:lvl1pPr></a:lstStyle>`, CLICK)}`);
const SECTION_LAYOUT = layout("Title Only", "titleOnly", `${holder(2, "Title", `type="title"`, "", `<a:bodyPr/><a:lstStyle/>`, CLICK)}${holder(4, "Slide Number", `type="sldNum" sz="quarter" idx="12"`, NUMBER_PLACE, NUMBER_BODY, NUMBER)}`);
const solid = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`, line = (width: number) => `<a:ln w="${width}">${solid}<a:prstDash val="solid"/></a:ln>`, font = (tag: string) => `<a:${tag}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${tag}>`;
const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Report"><a:themeElements><a:clrScheme name="Report">${([["dk1", "201D18"], ["lt1", "FFFFFF"], ["dk2", "6B655B"], ["lt2", "FBF9F4"], ["accent1", "B04A1E"], ["accent2", "0072B2"], ["accent3", "009E73"], ["accent4", "CC79A7"], ["accent5", "E69F00"], ["accent6", "56B4E9"], ["hlink", "0072B2"], ["folHlink", "6A3D9A"]] as const).map(([name, color]) => `<a:${name}><a:srgbClr val="${color}"/></a:${name}>`).join("")}</a:clrScheme><a:fontScheme name="Report">${font("majorFont")}${font("minorFont")}</a:fontScheme><a:fmtScheme name="Report"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12_700)}${line(19_050)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const relations = (items: readonly (readonly [id: string, type: string, target: string])[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.includes("/") ? type : `${OFFICE}/${type}`}" Target="${target}"/>`).join("")}</Relationships>`;

/** What of a template's relations is not taken over: its slides and what only served them or a program. */
const LEFT_OUT = new Set(["slide", "viewProps", "presProps", "commentAuthors", "authors", "vbaProject", "printerSettings", "revisionInfo", "changesInfo"]);

/** Round LM-C243: the slides on the layouts of a template; its masters, theme and pictures stay as they are. */
async function inTemplate(template: OfficeFile, report: Report, draw: (picture: ReportPicture) => Promise<Uint8Array>): Promise<Blob> {
  const design = await slideDesign(template), { slides, pictures, used, charts, charted, look } = reportSlides(report, design), at = (index: number) => `ppt/slides/slide${index + 1}.xml`, relation = (id: string, type: string, target: string): Relation => ({ id, type: `${OFFICE}/${type}`, target, external: false });
  const kept = (await relationsOf(template, template.main)).filter((own) => !own.external && !LEFT_OUT.has(relationKind(own)) && template.parts.has(own.target));
  const presentation = await partXml(template, template.main), list = { name: "p:sldIdLst", attributes: ` ${SPACES}`, children: slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="reportSlide${index + 1}"/>`) };
  // Sections and shows of one's own name slides that are no longer there; the list of slides stands after the masters'.
  without(presentation, ({ name }) => ["sldIdLst", "custShowLst", "photoAlbum", "custDataLst", "modifyVerifier"].includes(localName(name)));
  const more = child(presentation, "extLst");
  if (more) without(more, (own) => nodesOf(own).some(({ name }) => localName(name) === "sectionLst"));
  if (more && !nodesOf(more).length) without(presentation, (own) => own === more);
  const last = presentation.children.reduce((found, own, index) => typeof own !== "string" && /^(?:sldMasterIdLst|notesMasterIdLst|handoutMasterIdLst)$/.test(localName(own.name)) ? index : found, -1);
  presentation.children.splice(last + 1, 0, list);
  const fresh = new Map<string, NewPart>([[template.main, { data: XML_HEAD + writeXml(presentation), relations: [...kept, ...slides.map((_, index) => relation(`reportSlide${index + 1}`, "slide", at(index)))] }]]);
  slides.forEach((data, index) => fresh.set(at(index), { data, type: `${PARTS}.slide+xml`, relations: [relation("layout", "slideLayout", index ? design.section : design.opening), ...used[index].map((own) => relation(`picture${own}`, "image", `ppt/media/reportPicture${own}.png`)), ...charted[index].map((own) => relation(`chart${own}`, "chart", chartPart("ppt", own)))] }));
  for (const [name, part] of await chartParts(charts, "ppt", look)) fresh.set(name, part);
  for (const [index, picture] of pictures.entries()) fresh.set(`ppt/media/reportPicture${index + 1}.png`, { data: await draw(inColours(picture, design.colours)), type: "image/png", relations: [] });
  // A link on a layout to one of the template's slides leads to the first one.
  return writeOffice(template, fresh, report.title, PPTX_TYPE, (_, own) => relationKind(own) === "slide" ? { ...own, target: at(0) } : own);
}

/** The report as a .pptx file; `draw` turns a picture into PNG bytes (pictureBytes in the browser); `template`: in the design of that file. */
export async function reportPptx(report: Report, draw: (picture: ReportPicture) => Promise<Uint8Array>, template: File | null = null): Promise<Blob> {
  if (template) return inTemplate(await openOffice(template), report, draw);
  const { slides, pictures, used, charts, charted, look } = reportSlides(report), drawn: Uint8Array[] = [], drawings = [...await chartParts(charts, "ppt", look)];
  for (const picture of pictures) drawn.push(await draw(picture));
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z"), part = (name: string, xml: string) => ({ name, data: [xml] }), main = PARTS;
  const override = (name: string, type: string) => `<Override PartName="/${name}" ContentType="${type}"/>`;
  return zipBlob([
    part("[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${override("ppt/presentation.xml", `${PPTX_TYPE}.main+xml`)}${override("ppt/slideMasters/slideMaster1.xml", `${main}.slideMaster+xml`)}${[1, 2].map((at) => override(`ppt/slideLayouts/slideLayout${at}.xml`, `${main}.slideLayout+xml`)).join("")}${override("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml")}${slides.map((_, at) => override(`ppt/slides/slide${at + 1}.xml`, `${main}.slide+xml`)).join("")}${drawings.map(([name, { type }]) => override(name, type!)).join("")}${override("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml")}</Types>`),
    part("_rels/.rels", relations([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]])),
    part("docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(report.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`),
    part("ppt/presentation.xml", `${XML}<p:presentation ${SPACES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="master"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, at) => `<p:sldId id="${256 + at}" r:id="slide${at + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(SLIDE.width)}" cy="${emu(SLIDE.height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`),
    part("ppt/_rels/presentation.xml.rels", relations([["master", "slideMaster", "slideMasters/slideMaster1.xml"], ["theme", "theme", "theme/theme1.xml"], ...slides.map((_, at) => [`slide${at + 1}`, "slide", `slides/slide${at + 1}.xml`] as const)])),
    part("ppt/theme/theme1.xml", THEME), part("ppt/slideMasters/slideMaster1.xml", MASTER),
    part("ppt/slideMasters/_rels/slideMaster1.xml.rels", relations([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"], ["rId3", "theme", "../theme/theme1.xml"]])),
    ...[TITLE_LAYOUT, SECTION_LAYOUT].flatMap((xml, at) => [part(`ppt/slideLayouts/slideLayout${at + 1}.xml`, xml), part(`ppt/slideLayouts/_rels/slideLayout${at + 1}.xml.rels`, relations([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]))]),
    ...slides.flatMap((xml, at) => [part(`ppt/slides/slide${at + 1}.xml`, xml), part(`ppt/slides/_rels/slide${at + 1}.xml.rels`, relations([["layout", "slideLayout", `../slideLayouts/slideLayout${at ? 2 : 1}.xml`], ...used[at].map((own) => [`picture${own}`, "image", `../media/picture${own}.png`] as const), ...charted[at].map((own) => [`chart${own}`, "chart", `/${chartPart("ppt", own)}`] as const)]))]),
    ...drawings.flatMap(([name, { data, relations: own }]) => [{ name, data: [data] }, ...(own?.length ? [{ name: relationsPart(name), data: [relationsXml(own)] }] : [])]),
    ...drawn.map((data, at) => ({ name: `ppt/media/picture${at + 1}.png`, data: [data] })),
  ], PPTX_TYPE);
}
