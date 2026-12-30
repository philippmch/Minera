// Round LM-C319: a hospital's list of bed moves.
//
//   hadm_id,  eventtype, careunit,             intime,              outtime
//   20000113, ED,        Emergency Department, 2025-02-01 01:37:00, 2025-02-01 06:42:47
//   20000113, admit,     Medicine,             2025-02-01 06:42:47, 2025-02-03 18:01:39
//   20000113, discharge, UNKNOWN,              2025-02-03 18:01:39,
//
// What kind of move a row is ("admit", "transfer", "discharge") hides where the patient went: every stay read "ED → admit →
// transfer → discharge", and no wait or way back could be told by its ward. The step is the ward, and the discharge itself.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

/** The column the steps stand in. */
export const BED_STEP = "Moved to";
const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[^\p{L}\d]+/gu, " ").trim().toLowerCase();
/** The kinds of moves: into the hospital, within it, and out of it. */
const INTO = /^(?:ed|er|a&e|emergency|emergency department|admit|admission|admitted|admit(?:ted)? patient|registration|register|arrival|a0?1|a0?4|aufnahme|notaufnahme|entrée|admisión|ingreso|ricovero|opname)$/iu;
const WITHIN = /^(?:transfer|transferred|transfer (?:in|patient)|ward transfer|bed (?:move|change|transfer)|move|moved|a0?2|verlegung|umverlegung|transfert|mutation|traslado|trasferimento|overplaatsing)$/iu;
const OUT = /^(?:discharge|discharged|discharge patient|death|died|deceased|expired|a0?3|entlassung|entlassen|sortie|alta|dimissione|ontslag)$/iu;
/** The column of the ward; not the one a patient came from, nor one the hospital's own number stands in. */
const PLACE = /(?:^| )(?:care ?unit|nursing unit|hospital unit|unit|ward|department|dept|location|station|bed ?area|service area|abteilung|fachabteilung|unité|unidad|servicio|reparto|afdeling)(?: name)?$/, LEFT = /(?:^| )(?:from|prev|previous|prior|last|old|origin|source|von|discharge|admitting|admission)(?: |$)/;
const NOWHERE = /^(?:unknown|n\/?a|null|none|nan|-+|\?|unbekannt|other)?$/i;
/** Rows looked at, the part of the moves that must name a ward, and wards. */
const ROWS = 20, NAMED = 0.9, WARDS = 3;

export interface BedMoves { kind: number; place: number }
/** The columns of the kind of move and of the ward; null for any other table. */
export function bedMoves(names: readonly string[], rows: readonly (readonly string[])[]): BedMoves | null {
  if (rows.length < ROWS || names.includes(BED_STEP)) return null;
  const cell = (row: readonly string[], at: number) => (row[at] ?? "").trim();
  const kind = names.findIndex((_, at) => {
    const all = new Set(rows.map((row) => cell(row, at)));
    return all.size > 1 && all.size <= 8 && [...all].every((value) => !value || INTO.test(value) || WITHIN.test(value) || OUT.test(value)) && [...all].some((value) => WITHIN.test(value)) && [...all].some((value) => OUT.test(value));
  });
  if (kind < 0) return null;
  const stays = rows.filter((row) => cell(row, kind) && !OUT.test(cell(row, kind)));
  const place = names.findIndex((name, at) => {
    if (at === kind || !PLACE.test(plain(name)) || LEFT.test(plain(name))) return false;
    const wards = stays.map((row) => cell(row, at)).filter((ward) => !NOWHERE.test(ward)), all = new Set(wards);
    return wards.length >= NAMED * stays.length && all.size >= WARDS && all.size <= stays.length / 2;
  });
  return place < 0 ? null : { kind, place };
}

const capital = (text: string) => /^[a-z]/.test(text) ? text[0].toUpperCase() + text.slice(1) : text;
/** Where a move went; the discharge itself, whatever ward its row names. */
export const movedTo = (kind: string, place: string): string => OUT.test(kind) || NOWHERE.test(place) ? capital(kind) : place;

const read = new WeakMap<File, string>();
export function keepBedMoves(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const bedMovesText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const bedJob = tableJob("bed moves", ({ delimiter, kind, place, width }: BedMoves & { delimiter: string; width: number }) => (text) => {
  const order = [...new Set([kind, place, width - 1])].sort((a, b) => a - b), rows = new CellRows(text, delimiter, order), [of, to] = [kind, place].map((at) => order.indexOf(at));
  while (rows.next()) {
    if (rows.index === 0) rows.insert([BED_STEP]);
    else if (rows.single) rows.keep();
    else rows.insert([movedTo((rows.cell(of) ?? "").trim(), (rows.cell(to) ?? "").trim())]);
  }
  return rows.written();
});

/** The table with where each move went as its step; null for a table of anything else. */
export async function fileWithBedMoves(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), found = bedMoves(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!found) return null;
  const written = await fileRewrittenBy(file, bedJob, { delimiter, ...found, width: names.length }), kind = names[found.kind].trim();
  read.set(written, `“${kind}” only says that a patient was admitted, moved or discharged. The steps are where they went (“${names[found.place].trim()}”), and the discharge.`);
  return written;
}
