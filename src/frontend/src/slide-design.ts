// Round LM-C243: what a PowerPoint template says of its slides: how large they are, which layouts open a presentation
// and hold a slide with a title, and where on them there is room (see office-template.ts and report-pptx.ts).

import { attribute, child, nodesOf, partXml, relationKind, relationOf, relationsOf, textOf, within, writeXml, type OfficeFile, type XmlNode, parseXml } from "./office-template";
import { backdropOf, colourOf, namedBy, pictureColours, themeColours, type ColourNames, type PictureColours } from "./template-colours";

/** Points. */
export interface Place { x: number; y: number; width: number; height: number; }
interface Holder { color: string | null; type: string; idx: string; place: Place | null; size: number | null; inset: number | null; words: string; }
/** A title's room and its size of type. */
export interface TitleRoom { place: Place; size: number; }

export interface SlideDesign {
  width: number; height: number;
  /** The parts of the two layouts used. */
  opening: string; section: string;
  /** Whether the opening's title is one of its own kind ("ctrTitle"). */
  openingTitle: "ctrTitle" | "title"; openingRoom: TitleRoom | null;
  /** Below the opening's title: its attributes and room; null where the layout has none. */
  under: { holder: string; place: Place } | null;
  sectionRoom: TitleRoom | null;
  /** Where the content of a slide goes. */
  area: Place;
  /** The placeholders of the slide's number and of a footer that says something. */
  number: string | null; footer: { holder: string; words: string } | null;
  /** How wide a letter of the text's font is, beside Calibri's. */
  letter: number; titleLetter: number;
  /** The colour of a slide's text, as the template writes it; null: that of all text ("tx1"). */
  ink: string | null;
  /** Behind a slide; null where that is a picture (round LM-C246). */
  paper: string | null;
  /** Those of the pictures (round LM-C244). */
  colours: PictureColours;
}

const EMU = 12_700;
const points = (node: XmlNode | null, name: string) => Number(attribute(node, name)) / EMU;

function placeOf(shape: XmlNode): Place | null {
  const frame = child(shape, "spPr", "xfrm"), off = child(frame, "off"), ext = child(frame, "ext");
  if (!off || !ext) return null;
  const place = { x: points(off, "x"), y: points(off, "y"), width: points(ext, "cx"), height: points(ext, "cy") };
  return Object.values(place).every(Number.isFinite) && place.width > 0 && place.height > 0 ? place : null;
}
const sizeOf = (list: XmlNode | null): number | null => { const size = Number(attribute(child(list, "lvl1pPr", "defRPr"), "sz")); return size > 0 ? size / 100 : null; };

/** The colour of a list of levels, the way it is written ("<a:schemeClr val=…/>"). */
const colorOf = (list: XmlNode | null): string | null => { const color = nodesOf(child(list, "lvl1pPr", "defRPr", "solidFill"))[0]; return color ? writeXml(color) : null; };

function holders(part: XmlNode): Holder[] {
  return [...within(child(part, "cSld", "spTree"), "sp")].flatMap((shape) => {
    const holder = child(shape, "nvSpPr", "nvPr", "ph");
    return holder ? [{ type: attribute(holder, "type") ?? "obj", idx: attribute(holder, "idx") ?? "", place: placeOf(shape), size: sizeOf(child(shape, "txBody", "lstStyle")), color: colorOf(child(shape, "txBody", "lstStyle")), inset: attribute(child(shape, "txBody", "bodyPr"), "lIns") === undefined ? null : points(child(shape, "txBody", "bodyPr"), "lIns"), words: textOf(child(shape, "txBody") ?? "").trim() }] : [];
  });
}
/** What a layout's placeholder takes from the master where it says nothing itself. */
const FROM_MASTER: Record<string, string> = { ctrTitle: "title", title: "title", dt: "dt", ftr: "ftr", sldNum: "sldNum" };
const bottom = (place: Place) => place.y + place.height;

/** Fonts whose letters are about as wide as Calibri's, or much wider; the others lie between. */
const NARROW = /calibri|carlito|garamond|times|narrow|condensed|gill sans|cambria|tenorite light|barlow|source sans/i, WIDE = /verdana|montserrat|poppins|century gothic|raleway|courier|consolas|mono|futura|gotham|lexend|wide|extended/i;
export const letterWidth = (font: string): number => WIDE.test(font) ? 1.22 : !font || NARROW.test(font) ? 1 : 1.1;

/** What "Title Only" is called where a layout does not say its kind, in the languages PowerPoint is sold most in. */
const TITLE_ONLY = /title only|nur titel|titre seul|(?:solo|só|somente|sólo) t[ií]t|alleen titel|solo titolo|kun (?:titel|tittel)|endast rubrik|tylko tytuł|только заголовок|vain otsikko|csak cím|pouze nadpis|タイトルのみ|仅标题|제목만/i;

/** What stands in a footer that nobody has written. */
const NO_FOOTER = /^<.*>$|^[‹«]|footer|fu(?:ß|ss)zeile|pied de page|pie de p[aá]gina|pi[eè] di pagina|voettekst|rodap[eé]/i;

interface Layout { part: string; type: string; name: string; holders: Holder[]; master: { holders: Holder[]; titleSize: number; color: string | null }; fonts: { title: string; text: string }; theme: Map<string, string>; names: ColourNames; /** Behind its slides; null: a picture. */ paper: string | null; }

/** Reads the layouts, or says why slides cannot be made from the file. */
export async function slideDesign(file: OfficeFile): Promise<SlideDesign> {
  const presentation = await partXml(file, file.main), size = child(presentation, "sldSz"), width = points(size, "cx") || 960, height = points(size, "cy") || 540;
  const relations = await relationsOf(file, file.main), layouts: Layout[] = [];
  for (const id of nodesOf(child(presentation, "sldMasterIdLst")).map(relationOf)) {
    const at = relations.find((relation) => relation.id === id)?.target;
    if (!at || !file.parts.has(at)) continue;
    const master = await partXml(file, at), own = await relationsOf(file, at), theme = own.find((relation) => relationKind(relation) === "theme")?.target;
    const look = theme && file.parts.has(theme) ? await partXml(file, theme) : null, colours = themeColours(look), fonts = child(look, "themeElements", "fontScheme"), font = (kind: string) => attribute(child(fonts, kind, "latin"), "typeface") ?? "";
    const known = { holders: holders(master), titleSize: sizeOf(child(master, "txStyles", "titleStyle")) ?? 44, color: colorOf(child(master, "txStyles", "bodyStyle")) };
    for (const listed of nodesOf(child(master, "sldLayoutIdLst")).map(relationOf)) {
      const part = own.find((relation) => relation.id === listed)?.target;
      if (!part || !file.parts.has(part)) continue;
      const layout = await partXml(file, part), names = namedBy(child(layout, "clrMapOvr", "overrideClrMapping") ?? child(master, "clrMap")), paper = backdropOf(layout, colours, names);
      layouts.push({ part, type: attribute(layout, "type") ?? "", name: attribute(child(layout, "cSld"), "name") ?? "", holders: holders(layout), master: known, fonts: { title: font("majorFont"), text: font("minorFont") }, theme: colours, names, paper: paper === undefined ? backdropOf(master, colours, names) ?? null : paper });
    }
  }
  const inherited = ({ master }: Layout, { type }: Holder) => master.holders.find((own) => own.type === (FROM_MASTER[type] ?? "body"));
  const placed = (layout: Layout, holder: Holder): Place | null => holder.place ?? inherited(layout, holder)?.place ?? null;
  const titleOf = (layout: Layout) => layout.holders.find(({ type }) => type === "title" || type === "ctrTitle");
  const room = (layout: Layout): TitleRoom | null => { const title = titleOf(layout), place = title && placed(layout, title); return title && place ? { place, size: title.size ?? inherited(layout, title)?.size ?? layout.master.titleSize } : null; };
  const k = Math.sqrt((width / 960) * (height / 540));

  /** Where the content goes on slides of a layout: the master's text, below the title and above the footer. */
  const areaOf = (layout: Layout): Place | null => {
    const title = room(layout)?.place;
    if (!title) return null;
    const texts = [...layout.holders, ...layout.master.holders.filter(({ type }) => type === "body")].filter(({ type }) => type === "body" || type === "obj" || type === "tbl" || type === "chart").flatMap((own) => placed(layout, own) ?? []);
    const beside = (place: Place) => bottom(title) <= place.y + 0.25 * title.height || place.x >= title.x + title.width - 4 || title.x >= place.x + place.width - 4;
    const text = texts.filter((place) => beside(place) && place.height > 0.3 * height).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const low = layout.holders.filter(({ type }) => type === "sldNum" || type === "ftr" || type === "dt").flatMap((own) => placed(layout, own) ?? []).filter((place) => place.y > 0.7 * height).reduce((least, place) => Math.min(least, place.y), height * 0.955);
    // A title far from the slide's top, as on a divider between parts, leaves no room below it.
    const top = text && (text.x >= title.x + title.width - 4 || title.x >= text.x + text.width - 4) ? text.y : Math.max(text?.y ?? 0, bottom(title) + 6 * k);
    const x = text?.x ?? title.x, wide = text?.width ?? Math.min(title.width, width - 2 * Math.min(title.x, width / 4)), end = Math.min(low - 4 * k, text ? Math.max(bottom(text), height * 0.88) : height);
    return end > top && wide > 0 ? { x, y: top, width: Math.min(wide, width - x), height: end - top } : null;
  };
  const enough = (area: Place) => area.height >= 0.5 * height && area.width >= 0.55 * width;
  const kindOf = (layout: Layout) => layout.type === "titleOnly" ? 0 : TITLE_ONLY.test(layout.name) ? 1 : layout.type === "obj" || layout.type === "tx" ? 2 : layout.type === "title" || titleOf(layout)?.type === "ctrTitle" ? 4 : 3;
  const candidates = layouts.flatMap((layout, at) => { const area = areaOf(layout); return area ? [{ layout, area, at }] : []; });
  const section = candidates.filter(({ area }) => enough(area)).sort((a, b) => kindOf(a.layout) - kindOf(b.layout) || a.at - b.at)[0] ?? candidates.sort((a, b) => b.area.width * b.area.height - a.area.width * a.area.height)[0];
  // The words of a slide begin where those of its title do, a little within its frame.
  if (section) {
    const { area, layout } = section, title = titleOf(layout)!, inset = Math.min(30, title.inset ?? inherited(layout, title)?.inset ?? 7.2);
    if (area.width < 0.55 * width) { area.x = Math.min(area.x, 0.06 * width); area.width = width - 2 * area.x; }
    area.x += inset; area.width -= 2 * inset;
  }
  if (!section) throw new Error(`“${file.name}” has no layout for a slide with a title. Add one in PowerPoint (View > Slide Master), and choose the file again.`);

  // The opening of the same master where it has one, as a file may hold a light and a dark design.
  const openings = layouts.filter((layout) => titleOf(layout) && (layout.type === "title" || titleOf(layout)!.type === "ctrTitle")), opening = openings.find((layout) => layout.master === section.layout.master) ?? openings[0] ?? section.layout;
  const holderOf = (holder: Holder) => `type="${holder.type}"${holder.idx ? ` idx="${holder.idx}"` : ""}`;
  const firstTitle = room(opening)?.place, under = opening.holders.filter(({ type }) => type === "subTitle" || type === "body").flatMap((holder) => { const place = placed(opening, holder); return place ? [{ holder, place }] : []; })
    .filter(({ holder, place }) => holder.place && place.width >= 0.25 * width && (!firstTitle || holder.type === "subTitle" || place.y >= firstTitle.y))
    .sort((a, b) => Number(b.holder.type === "subTitle") - Number(a.holder.type === "subTitle") || b.place.width * b.place.height - a.place.width * a.place.height)[0];
  const number = section.layout.holders.find(({ type }) => type === "sldNum"), footer = section.layout.holders.find(({ type, words }) => type === "ftr" && words && !NO_FOOTER.test(words));
  const { fonts, theme, names, paper } = section.layout, written = section.layout.holders.find(({ type, color }) => (type === "body" || type === "obj") && color)?.color ?? section.layout.master.holders.find(({ type, color }) => type === "body" && color)?.color ?? section.layout.master.color;
  return {
    width, height, opening: opening.part, section: section.layout.part, openingTitle: titleOf(opening)!.type as "title" | "ctrTitle", openingRoom: room(opening), under: under ? { holder: holderOf(under.holder), place: under.place } : null,
    sectionRoom: room(section.layout), area: section.area, number: number ? holderOf(number) : null, footer: footer ? { holder: holderOf(footer), words: footer.words } : null,
    letter: letterWidth(fonts.text), titleLetter: letterWidth(fonts.title),
    ink: written, paper,
    colours: pictureColours(theme, { paper, ink: colourOf(written ? parseXml(written) : parseXml(`<a:schemeClr val="tx1"/>`), theme, names), font: letterWidth(fonts.text) <= 1.1 ? fonts.text : "" }),
  };
}
