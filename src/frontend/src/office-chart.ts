// Round LM-C245: a chart of the report (report-charts.ts) as PowerPoint's and Word's own (DrawingML), with its figures in
// an Excel sheet inside the file: whoever clicks it can change its colours, fonts, names and kind, and "Edit Data"
// opens the sheet.

import type { NewPart, Relation } from "./office-template";
import type { ChartSeries, ReportChart } from "./report-charts";
import { columnLetters, xlsxBlob, xmlEscape, XLSX_TYPE } from "./sheet-export";
import { chartPaint, type Paint, type PictureColours } from "./template-colours";

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const CHART_TYPE = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

/** How the charts of a file look: its colours as they are written there ("<a:schemeClr .../>"), how large words are, in points, and in which font. */
export interface ChartLook { ink: string; soft: string; rule: string; size: number; colours: PictureColours | null; themed: boolean; font?: string; }
const THEME_FONT = "+mn-lt";

const SHEET = "Figures";
const val = (name: string, value: string | number) => `<c:${name} val="${value}"/>`;
const PALE = 0.4, AREA = 0.55;

/** The points a letter is wide at a size, and the letters of a figure at a bar. */
const LETTER = 0.52;
const figureLetters = ({ kind, label, series }: ReportChart) => { const most = Math.max(0, ...series.flatMap(({ values }) => values.map((value) => Math.abs(value ?? 0)))); return kind === "share" ? 4 : String(Math.round(most)).length + Math.floor(Math.log10(Math.max(1, most)) / 3) + (label.includes(".") ? 2 : 0) + (kind === "time" ? (/"( [^"]*)"$/.exec(label)?.[1].length ?? 0) : kind === "hours" ? 2 : 0); };
const barsBeside = ({ piled, series }: ReportChart) => piled ? 1 : Math.max(1, series.filter((own) => own.as === "bar").length);

/** How high a picture's charts have to be together for their rows, axes and legends, in points: PowerPoint and Word fit in what they are given, however little. */
export function chartsHeight(charts: readonly ReportChart[], size: number, width: number): number {
  return Math.max(...charts.map((chart) => {
    const { names, series, lying, labels, title, place } = chart, wide = (place?.width ?? 1) * width;
    const legend = series.length < 2 ? 0 : 1 + Math.ceil(series.reduce((sum, { name }) => sum + name.length * size * LETTER + 3 * size, 0) / (wide * 0.8)), rows = (title === undefined ? 0 : 2) + legend * 1.5;
    return size * (rows + (lying ? names.length * barsBeside(chart) * (barsBeside(chart) > 1 ? 1.35 : 1.9) + (labels ? 0.5 : 2.2) : labels ? 11 : title === undefined ? 15 : 10)) / (place?.height ?? 1);
  }));
}

/** A chart as large as `width` by `height` points on the slide or page. */
export function chartXml(chart: ReportChart, drawn: ChartLook, width: number, height: number): string {
  const look = chart.letters ? { ...drawn, size: drawn.size * chart.letters } : drawn;
  const { names, series, lying = false, piled, labels = false } = chart, rows = names.length, font = look.font ?? THEME_FONT;
  const paint: Paint = chartPaint(look.colours, series.flatMap((own) => [own.color, ...(own.colors ?? []).filter((color): color is string => color !== null)]), look.themed);
  const words = (color: string, size = look.size, bold = false, turned = "") => `<c:txPr><a:bodyPr${turned}/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${Math.round(size * 100)}" b="${bold ? 1 : 0}"><a:solidFill>${color}</a:solidFill><a:latin typeface="${xmlEscape(font)}"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  const filled = (hex: string, alpha: number) => `<c:spPr><a:solidFill>${paint(hex, alpha)}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>`;
  const stroke = (color: string, points: number) => `<a:ln w="${Math.round(points * 12_700)}" cap="rnd"><a:solidFill>${color}</a:solidFill><a:round/></a:ln>`;
  const dot = (hex: string, alpha: number) => `<c:marker>${val("symbol", "circle")}${val("size", rows > 60 ? 3 : 6)}<c:spPr><a:solidFill>${paint(hex, alpha)}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:marker>`;

  const DASHED = `<a:ln w="15875"><a:solidFill>${look.ink}</a:solidFill><a:prstDash val="dash"/></a:ln>`;

  /** Figures at the bars, as many as have room beside each other. */
  const labelled = ({ said, values }: ChartSeries) => {
    const room = Math.max(1, Math.ceil((lying ? look.size * 1.1 : (figureLetters(chart) + 1) * LETTER * look.size) * rows * barsBeside(chart) / Math.max(1, (lying ? height : width) * 0.9)));
    const own = said?.map((words, at) => values[at] === null ? "" : `<c:dLbl>${val("idx", at)}<c:tx><c:rich><a:bodyPr wrap="none"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${Math.round(look.size * 100)}" b="0"><a:solidFill>${look.ink}</a:solidFill><a:latin typeface="${xmlEscape(font)}"/></a:rPr><a:t>${xmlEscape(words)}</a:t></a:r></a:p></c:rich></c:tx>${val("dLblPos", "outEnd")}${shown(1)}</c:dLbl>`).join("");
    return `<c:dLbls>${own ?? (room > 1 && !lying ? names.flatMap((_, at) => at % room ? [`<c:dLbl>${val("idx", at)}${val("delete", 1)}</c:dLbl>`] : []).join("") : "")}<c:numFmt formatCode="${xmlEscape(chart.label)}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${words(look.ink, look.size, false, ` wrap="none"`)}${val("dLblPos", "outEnd")}${shown(1)}</c:dLbls>`;
  };
  const shown = (value: 0 | 1) => `${val("showLegendKey", 0)}${val("showVal", value)}${val("showCatName", 0)}${val("showSerName", 0)}${val("showPercent", 0)}${val("showBubbleSize", 0)}`;

  const cells = (column: number) => `${SHEET}!$${columnLetters(column)}$2:$${columnLetters(column)}$${rows + 1}`;
  const categories = `<c:cat><c:strRef><c:f>${cells(0)}</c:f><c:strCache>${val("ptCount", rows)}${names.map((name, at) => `<c:pt idx="${at}"><c:v>${xmlEscape(name)}</c:v></c:pt>`).join("")}</c:strCache></c:strRef></c:cat>`;
  const written = (own: ChartSeries, at: number) => {
    const { as, color, values } = own, line = as === "line";
    const points = line || as === "area" ? "" : names.flatMap((_, place) => {
      const ownColor = own.colors?.[place] ?? color, pale = own.pale?.[place] === true;
      return ownColor === color && !pale || values[place] === null ? [] : [`<c:dPt>${val("idx", place)}${val("invertIfNegative", 0)}${val("bubble3D", 0)}${filled(ownColor, pale ? PALE : 1)}</c:dPt>`];
    }).join(""), dots = !line ? "" : names.flatMap((_, place) => own.pale?.[place] && values[place] !== null ? [`<c:dPt>${val("idx", place)}${dot(color, PALE)}${val("bubble3D", 0)}</c:dPt>`] : []).join("");
    return `<c:ser>${val("idx", at)}${val("order", at)}<c:tx><c:strRef><c:f>${SHEET}!$${columnLetters(at + 1)}$1</c:f><c:strCache>${val("ptCount", 1)}<c:pt idx="0"><c:v>${xmlEscape(own.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>${
      own.upright ? `<c:spPr>${DASHED}</c:spPr><c:marker>${val("symbol", "none")}</c:marker><c:errBars>${val("errDir", "y")}${val("errBarType", "minus")}${val("errValType", "percentage")}${val("noEndCap", 1)}${val("val", 100)}<c:spPr>${DASHED}</c:spPr></c:errBars>`
      : line ? `<c:spPr>${stroke(paint(color), 2)}</c:spPr>${dot(color, 1)}${dots}` : as === "area" ? filled(color, AREA) : `${filled(color, 1)}${val("invertIfNegative", 0)}${points}`}${as === "bar" && labels ? labelled(own) : ""}${categories}<c:val><c:numRef><c:f>${cells(at + 1)}</c:f><c:numCache><c:formatCode>General</c:formatCode>${val("ptCount", rows)}${values.map((value, place) => value === null ? "" : `<c:pt idx="${place}"><c:v>${value}</c:v></c:pt>`).join("")}</c:numCache></c:numRef></c:val>${line ? val("smooth", 0) : ""}</c:ser>`;
  };
  const of = (as: ChartSeries["as"]) => series.map((own, at) => ({ own, at })).filter(({ own }) => own.as === as).map(({ own, at }) => written(own, at)).join("");
  const bars = of("bar"), lines = of("line"), areas = of("area"), axes = val("axId", 1001) + val("axId", 1002);
  const plots = `${areas && `<c:areaChart>${val("grouping", "standard")}${val("varyColors", 0)}${areas}${axes}</c:areaChart>`}${
    bars && `<c:barChart>${val("barDir", lying ? "bar" : "col")}${val("grouping", piled === "share" ? "percentStacked" : piled ? "stacked" : "clustered")}${val("varyColors", 0)}${bars}${val("gapWidth", lying ? 45 : rows > 40 ? 12 : 35)}${piled ? val("overlap", 100) : ""}${axes}</c:barChart>`}${
    lines && `<c:lineChart>${val("grouping", "standard")}${val("varyColors", 0)}${lines}${val("marker", 1)}${axes}</c:lineChart>`}`;

  // Of many periods as many are named as fit beside each other; names of lying bars all are.
  const wide = Math.min(Math.max(...names.map((name) => name.length)), 16) * look.size * LETTER + 12, skip = lying ? 1 : Math.max(1, Math.ceil(rows * wide / (width * 0.88))), below = series.some(({ values }) => values.some((value) => value !== null && value < 0));
  const namesHidden = chart.forNames === 0, noAxis = labels && !lines;
  const bounds = `<c:scaling>${val("orientation", "minMax")}${chart.most === undefined ? "" : val("max", chart.most)}${below ? "" : val("min", 0)}</c:scaling>`;
  const across = `<c:catAx>${val("axId", 1001)}<c:scaling>${val("orientation", lying ? "maxMin" : "minMax")}</c:scaling>${val("delete", 0)}${val("axPos", lying ? "l" : "b")}<c:numFmt formatCode="General" sourceLinked="0"/>${val("majorTickMark", "none")}${val("minorTickMark", "none")}${val("tickLblPos", namesHidden ? "none" : "low")}<c:spPr><a:ln w="9525"><a:solidFill>${look.ink}</a:solidFill></a:ln></c:spPr>${words(look.soft, look.size, false, skip > 1 ? "" : ` rot="0" vert="horz"`)}${val("crossAx", 1002)}${val("crosses", "autoZero")}${val("auto", 0)}${val("lblAlgn", "ctr")}${val("lblOffset", 100)}${val("tickLblSkip", skip)}${val("tickMarkSkip", skip)}${val("noMultiLvlLbl", 1)}</c:catAx>`;
  const up = `<c:valAx>${val("axId", 1002)}${bounds}${val("delete", noAxis ? 1 : 0)}${val("axPos", lying ? "b" : "l")}${noAxis ? "" : `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill>${look.rule}</a:solidFill></a:ln></c:spPr></c:majorGridlines>`}<c:numFmt formatCode="${xmlEscape(chart.axis)}" sourceLinked="0"/>${val("majorTickMark", "none")}${val("minorTickMark", "none")}${val("tickLblPos", "nextTo")}<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${words(look.soft)}${val("crossAx", 1001)}${val("crosses", lying ? "max" : "autoZero")}${val("crossBetween", areas ? "midCat" : "between")}</c:valAx>`;
  const heading = chart.title === undefined ? "" : `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="l"><a:defRPr sz="${Math.round(look.size * 100)}" b="1"/></a:pPr><a:r><a:rPr lang="en-GB" sz="${Math.round(look.size * 100)}" b="1"><a:solidFill>${look.ink}</a:solidFill><a:latin typeface="${xmlEscape(font)}"/></a:rPr><a:t>${xmlEscape(chart.title)}</a:t></a:r></a:p></c:rich></c:tx>${placed("outer", (chart.forNames ?? 0) + 0.005, 0.01)}${val("overlay", 0)}</c:title>`;
  // Charts beside each other have their rows at one height only where each is told where to draw them.
  const head = look.size * 1.9 / height, plot = chart.forNames === undefined ? "<c:layout/>" : placed("inner", chart.forNames + 0.01, head, (1 - chart.forNames) * 0.98 - Math.min(0.4 * (1 - chart.forNames), (figureLetters(chart) + 1) * LETTER * look.size / width), 0.98 - head);
  const legend = series.length < 2 ? "" : `<c:legend>${val("legendPos", "b")}${val("overlay", 0)}${words(look.ink)}</c:legend>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${CHART}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}">${val("date1904", 0)}${val("roundedCorners", 0)}<c:chart>${heading}${val("autoTitleDeleted", heading ? 0 : 1)}<c:plotArea>${plot}${plots}${across}${up}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>${legend}${val("plotVisOnly", 1)}${val("dispBlanksAs", "gap")}</c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${words(look.ink)}<c:externalData r:id="figures">${val("autoUpdate", 0)}</c:externalData></c:chartSpace>`;
}

const placed = (target: "inner" | "outer", x: number, y: number, w?: number, h?: number) => `<c:layout><c:manualLayout>${target === "inner" ? val("layoutTarget", "inner") : ""}${val("xMode", "edge")}${val("yMode", "edge")}${val("x", x.toFixed(4))}${val("y", y.toFixed(4))}${w === undefined ? "" : val("w", w.toFixed(4))}${h === undefined ? "" : val("h", h.toFixed(4))}</c:manualLayout></c:layout>`;

/** The sheet behind a chart: its names, and a column a series. */
export async function chartSheet({ head, names, series, kind }: ReportChart): Promise<Uint8Array> {
  const figures = kind === "share" ? "percent" as const : kind === "count" ? "count" as const : "number" as const;
  return new Uint8Array(await (await xlsxBlob([{ name: SHEET, columns: [{ header: head }, ...series.map(({ name }) => ({ header: name, kind: figures }))], rows: names.map((name, at) => [name, ...series.map(({ values }) => values[at])]) }])).arrayBuffer());
}

/** A chart where it stands, with its number among the file's. */
export interface PlacedChart { chart: ReportChart; number: number; width: number; height: number; }
export const chartPart = (folder: string, number: number): string => `${folder}/charts/reportChart${number}.xml`;

/** The parts of a file's charts ("ppt" or "word"), by name. */
export async function chartParts(charts: readonly PlacedChart[], folder: string, look: ChartLook): Promise<Map<string, NewPart>> {
  const parts = new Map<string, NewPart>();
  for (const { chart, number, width, height } of charts) {
    const sheet = `${folder}/embeddings/reportFigures${number}.xlsx`, relation: Relation = { id: "figures", type: `${OFFICE}/package`, target: sheet, external: false };
    parts.set(chartPart(folder, number), { data: chartXml(chart, look, width, height), type: CHART_TYPE, relations: [relation] });
    parts.set(sheet, { data: await chartSheet(chart), type: XLSX_TYPE, relations: [] });
  }
  return parts;
}
