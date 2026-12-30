// Round LM-C314: events of several kinds, each kind with a column of codes of its own.
//
//   eventType   eventDateTime         equipmentEventTypeCode  transportEventTypeCode  equipmentReference  documentReferenceValue
//   EQUIPMENT   2025-02-01T11:50:35Z  GTOT                                            MSKU3188131         BK700001
//   TRANSPORT   2025-02-07T04:10:00Z                          DEPA                                        BK700001
//
// Carriers' track and trace interfaces (DCSA) give their events so, and so do programs that join several logs. None of the columns
// names the step of every row, so each event was a case of its own, with the time it was sent as its second step. The code of each
// row is written into one column here, in words where they are the carriers'. An event that was only planned or estimated did not happen.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { looksLikeDate } from "./csv-column-guess";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

/** The column each row's step is written to, the last of the table. */
export const KIND_STEP = "Event step";
const ROWS = 20, STEPS = 4, MOST_STEPS = 60, ONE_EACH = 0.98;
const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim();
const CODES = /(?:^| )(?:event|status|activity|action|step|milestone)(?: (?:type|status|name))?(?: (?:code|type|name))?$/;
/** Whether an event took place, or is yet to ("ACT", "PLN", "EST"). */
const CLASSIFIER = /classifier/, TOOK_PLACE = /^(?:act|actual|pln|plan|planned|est|estimated|req|requested)$/i, NOT_YET = /^(?:pln|plan|planned|est|estimated|req|requested)$/i;
const EMPTY = /^empty indicator(?: code)?$/, GATE = /^GT(?:IN|OT)$/;

/** The carriers' codes (DCSA), of the containers, the ships, trains and lorries, and the papers. */
const WORDS: ReadonlyMap<string, string> = new Map(Object.entries({
  LOAD: "Loaded", DISC: "Discharged", GTIN: "Gate in", GTOT: "Gate out", STUF: "Stuffed", STRP: "Stripped", PICK: "Picked up", DROP: "Dropped off", INSP: "Inspected", RSEA: "Resealed", RMVD: "Seal removed",
  ARRI: "Arrived", DEPA: "Departed",
  RECE: "Received", DRFT: "Drafted", PENA: "Pending approval", PENU: "Pending update", REJE: "Rejected", APPR: "Approved", ISSU: "Issued", SURR: "Surrendered", SUBM: "Submitted", VOID: "Void", CONF: "Confirmed", REQS: "Requested", CMPL: "Completed", HOLD: "On hold", RELS: "Released",
}));

export interface KindCodes { /** The columns of codes, one of which each row has. */ codes: readonly number[]; words: boolean; empty?: number; classifier?: number }

/** The columns of codes that share the rows between them; null for a table that names its steps in one column. */
export function kindCodes(names: readonly string[], rows: readonly (readonly string[])[]): KindCodes | null {
  if (rows.length < ROWS || names.length < 5 || names.includes(KIND_STEP)) return null;
  const said = names.map(plain), value = (row: readonly string[], at: number) => (row[at] ?? "").trim();
  const codes = names.flatMap((_, at) => { const own = CODES.test(said[at]) ? rows.map((row) => value(row, at)).filter(Boolean) : []; return own.length && own.length < rows.length * ONE_EACH ? [at] : []; });
  if (rows.filter((row) => codes.filter((at) => value(row, at)).length === 1).length < rows.length * ONE_EACH) return null;
  const steps = new Set(rows.map((row) => codes.map((at) => value(row, at)).find(Boolean) ?? "").filter(Boolean));
  if (steps.size < STEPS || steps.size > MOST_STEPS || steps.size > rows.length / 3) return null;
  const empty = said.findIndex((name) => EMPTY.test(name)), classifier = names.findIndex((_, at) => CLASSIFIER.test(said[at]) && rows.every((row) => TOOK_PLACE.test(value(row, at))));
  return { codes, words: [...steps].filter((step) => WORDS.has(step)).length >= steps.size * 0.8, ...(empty < 0 ? {} : { empty }), ...(classifier < 0 ? {} : { classifier }) };
}

/** What a row's code says: "Gate out (empty)" for the container somebody fetches to fill it, which leaves the same gate full later on. */
export function kindStep(code: string, words: boolean, empty = ""): string {
  if (!words) return code;
  return `${WORDS.get(code) ?? code}${GATE.test(code) && /^empty$/i.test(empty) ? " (empty)" : ""}`;
}

/** When an event was entered or sent, not when it was. */
const SENT = /(?:^| )(?:created|updated|sent|received|recorded|entered|published)(?: |$)/;
/** What the rows are read by once their steps stand in one column: without the columns these came from, those only some kinds have (a ship's events name no container, only the booking), and the times they were sent at. */
export function withoutKindCodes(names: readonly string[], rows: readonly (readonly string[])[]): { names: string[]; rows: string[][] } | null {
  if (names.at(-1) !== KIND_STEP) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)), whole = (at: number) => cells[at].length >= rows.length * ONE_EACH, dated = (at: number) => whole(at) && cells[at].every(looksLikeDate);
  const happened = names.some((name, at) => dated(at) && !SENT.test(plain(name)));
  const kept = names.flatMap((name, at) => {
    const own = cells[at];
    if (!whole(at) || happened && dated(at) && SENT.test(plain(name))) return [];
    // Nor by what is another on every row: the event's own number.
    return at === names.length - 1 || CODES.test(plain(name)) || own.length === rows.length && new Set(own).size === own.length && !dated(at) ? [] : [at];
  });
  return { names: kept.map((at) => names[at]), rows: rows.map((row) => kept.map((at) => row[at] ?? "")) };
}

const read = new WeakMap<File, string>();
export function keepKindCodes(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const kindCodesText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const kindCodeJob = tableJob("each kind's codes", ({ delimiter, found, width }: { delimiter: string; found: KindCodes; width: number }) => (text) => {
  const { codes, words, empty, classifier } = found, order = [...new Set([...codes, ...(empty === undefined ? [] : [empty]), ...(classifier === undefined ? [] : [classifier]), width - 1])].sort((a, b) => a - b);
  const places = codes.map((at) => order.indexOf(at)), emptyAt = empty === undefined ? -1 : order.indexOf(empty), classifierAt = classifier === undefined ? -1 : order.indexOf(classifier), rows = new CellRows(text, delimiter, order);
  while (rows.next()) {
    if (rows.index === 0) rows.insert([KIND_STEP]);
    else if (rows.single) rows.keep();
    else if (classifierAt < 0 || !NOT_YET.test((rows.cell(classifierAt) ?? "").trim())) rows.insert([kindStep(places.map((place) => (rows.cell(place) ?? "").trim()).find(Boolean) ?? "", words, emptyAt < 0 ? "" : (rows.cell(emptyAt) ?? "").trim())]);
  }
  return rows.written();
});

/** The table with the step of each row in one column; null for a table that has it so already. */
export async function fileWithKindCodes(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), rows = lines.map((line) => csvHeaderNames(line, delimiter)), found = kindCodes(names, rows);
  if (!found) return null;
  const written = await fileRewrittenBy(file, kindCodeJob, { delimiter, found, width: names.length }), planned = found.classifier !== undefined && rows.some((row) => NOT_YET.test((row[found.classifier!] ?? "").trim()));
  read.set(written, `Each kind of event has its step in a column of its own (${found.codes.map((at) => `“${names[at].trim()}”`).join(", ")}). They are read as one, “${KIND_STEP}”${found.words ? ", with the carriers' codes in words" : ""}.${planned ? ` Events that are only planned or estimated by their “${names[found.classifier!].trim()}” are left out.` : ""}`);
  return written;
}
