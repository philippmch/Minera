// Round LM-C235: the history SAP keeps of an order's statuses (JCDS, "OBJNR, STAT, UDATE, UTIME, INACT").
//
// A status is written down when it is set and again, with an X under INACT, when another takes its place. Read as they are,
// an order was "Released" a second time when it was completed. Only the rows that set a status are steps.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { fileRewrittenInPieces } from "./csv-date-time";

const INACTIVE = /^(?:inact|inactive|status is inactive|inaktiv)$/i, OBJECT = /^(?:objnr|object[ _]number|objektnummer|order|auftrag)$/i, STATUS = /^(?:stat|status)$/i, DAY = /^(?:udate|date|changed on|datum)$/i;
/** SAP's codes for the statuses it sets itself, and those a company made. */
const CODE = /^[IE]\d{4}$/;

const read = new WeakMap<File, string>();
export function keepStatusRows(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const statusRowsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

/** The history without the rows that take a status off again; null for any other table. */
export async function fileWithStatusesSet(file: File, sample: string): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header || !/inact|inaktiv/i.test(header)) return null;
  const first = csvDataRows(sample, false, 40), delimiter = delimiterForHeader(file.name, header, first) ?? ",", names = csvHeaderNames(header, delimiter);
  const at = (pattern: RegExp) => names.findIndex((name) => pattern.test(name.trim())), off = at(INACTIVE), status = at(STATUS);
  if (off < 0 || status < 0 || at(OBJECT) < 0 || at(DAY) < 0) return null;
  const codes = first.map((record) => (csvHeaderNames(record, delimiter)[status] ?? "").trim()).filter(Boolean);
  if (!codes.length || !codes.every((code) => CODE.test(code))) return null;
  let left = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [names, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY), kept = records.filter((record) => !/^x$/i.test((csvHeaderNames(record, delimiter)[off] ?? "").trim()));
    left += records.length - kept.length;
    return [names, ...kept].join("\n") + "\n";
  });
  if (!left) return null;
  read.set(written, `This is SAP's history of statuses. The ${left.toLocaleString("en-US")} ${left === 1 ? "row" : "rows"} with an X under “${names[off].trim()}” say that a status ended because another took its place, so they are left out: each step is a status that was set.`);
  return written;
}
