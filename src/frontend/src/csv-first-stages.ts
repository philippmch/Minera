// Round LM-C187: the stage each case began at, in a table of moves.
//
// Applicant tracking, sales and ticket systems export a row for each move: "From stage", "To stage", "Moved at". The new
// stage is the step, and the stage a case was in before its first move was nowhere in the log: candidates rejected at once
// were a path of a single step ("55% take the most common path: Rejected"), half the cases lasted 0 seconds, and nobody
// had ever "Applied". The first row of a case says where it was, so that is put in as its first step: at the date the
// case was created, where the table has one, else at the time of that first move, as nothing says since when.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { csvCell } from "./csv-cells";
import { plannedColumnName } from "./csv-column-guess";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import type { OrderColumns } from "./csv-newest-first";
import { dayFirstColumn, parseStartTime, startNamed } from "./step-durations";

/** Moves that follow another one of their case: how many there must be, and the share that begins where the one before went. */
const FOLLOWING = 5, JOINED = 0.95;
/** The share of the cases created before their first move, for a date to be when they were. */
const BEFORE = 0.95;
export const CREATED = /creat|appl(?:ied|ication)|submi|regist|report|raised|logged|angelegt|erstellt|erfasst|gemeldet|beworben|bewerbung|eingereicht|cr[eé]{2}|d[eé]pos|soumis|creado|creada|criad|creat[oa]|aangemaakt|ingediend|skapad|oprettet|opprettet|utworz|zg[lł]osz/i;
export const NOT_CREATED = /birth|gebur|naiss|nacim|nascim|nascita|updat|modif|chang|clos|end/i;

interface FirstStages { cases: number; from: string; stage: string; created: string | null; /** Round LM-C188: the cases of one move, which last no time where nothing says when they were created. */ single: number; }
/** The part of the cases from which on that is said. */
const MANY_SINGLE = 0.1;
const noted = new WeakMap<File, FirstStages>();
export function keepFirstStages(from: File, to: File): void { const note = noted.get(from); if (note) noted.set(to, note); }

/** What is said of the log. */
export function firstStagesText(file: File | null | undefined): string | null {
  const note = file ? noted.get(file) : undefined;
  if (!note) return null;
  const { cases, from, stage, created, single } = note, one = cases === 1;
  return `${cases.toLocaleString("en-US")} case${one ? " begins" : "s begin"} with the stage ${one ? "its" : "their"} first move left (“${from}”), such as “${stage}”. ${created ? `${one ? "It came" : "They came"} to it at “${created}”.` : `The file does not say since when ${one ? "it was" : "they were"} there, so that step stands at the time of the first move.${single >= MANY_SINGLE * cases ? ` The ${single.toLocaleString("en-US")} with a single move therefore last 0 seconds: how long they really took is not known.` : ""}`}`;
}

/** The columns that may hold the stage a move left: most of their values are steps as well. */
export function leftStageColumns(names: readonly string[], rows: readonly string[][], columns: OrderColumns): string[] {
  const step = names.indexOf(columns.step), values = (at: number) => new Set(rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
  const steps = values(step);
  return steps.size < 2 ? [] : names.filter((name, at) => {
    if (at === step || name === columns.id || name === columns.time) return false;
    const own = values(at);
    return own.size > 1 && 2 * [...own].filter((value) => steps.has(value)).length >= own.size;
  });
}

interface Move { place: number; time: number; left: string; to: string; }
/** The moves of a case in the order they were made: those at one time so that each begins where another one ended. */
function inOrder(moves: Move[]): Move[] {
  moves.sort((a, b) => a.time - b.time || a.place - b.place);
  const tied = moves.filter(({ time }) => time === moves[0].time), first = tied.findIndex(({ left }) => !tied.some(({ to }) => to === left));
  if (first > 0) moves.unshift(...moves.splice(first, 1));
  return moves;
}

const shape = (text: string) => text.replace(/\d+/g, "9").replace(/\p{L}+/gu, "a");
/** A date of another column as the times of the log are written; null where that cannot be told. */
export function writtenLike(date: string, time: string, dayFirst: boolean): string | null {
  if (shape(date) === shape(time)) return date;
  const [, day, clock] = /^(\S*\d{4}\S*?|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})([ T,]+\d.*)?$/.exec(time) ?? [];
  if (day && clock && shape(day) === shape(date)) return date + (/[ap]\.?m/i.test(clock) ? clock.replace(/\d+(?=:)/, "12").replace(/(?<=:)\d+/g, "00").replace(/p(?=\.?m)/, "a").replace(/P(?=\.?M)/, "A") : clock.replace(/[1-9]/g, "0"));
  const zoneless = /^\d{4}-\d\d-\d\d(?:([ T])\d\d:\d\d(:\d\d)?)?$/.exec(time), at = zoneless ? parseStartTime(date, dayFirst) : NaN;
  if (!zoneless || !Number.isFinite(at)) return null;
  const text = new Date(at).toISOString();
  return zoneless[1] ? `${text.slice(0, 10)}${zoneless[1]}${text.slice(11, zoneless[2] ? 19 : 16)}` : text.slice(0, 10);
}

/** The table with the stage each case was in before its first move as a step of its own; null for any other table. */
export async function fileWithFirstStages(file: File, delimiter: string, columns: OrderColumns & { who?: string }, sample: readonly string[][]): Promise<File | null> {
  const names = csvHeaderNames(csvRecords(await file.slice(0, 1 << 16).text(), false, 1)[0] ?? "", delimiter), [id, step, time] = [columns.id, columns.step, columns.time].map((name) => names.indexOf(name));
  if (id < 0 || step < 0 || time < 0 || noted.has(file)) return null;
  const candidates = leftStageColumns(names, sample, columns);
  if (!candidates.length) return null;
  const dayFirst = dayFirstColumn(sample.map((row) => row[time] ?? "")), dated = names.map((name, at) => ({ name, at, dayFirst: dayFirstColumn(sample.map((row) => row[at] ?? "")) }))
    .filter(({ name, at }) => at !== id && at !== step && at !== time && (startNamed(name) || CREATED.test(name)) && !NOT_CREATED.test(name) && !plannedColumnName(name));
  for (const name of candidates) {
    const from = names.indexOf(name), cases = new Map<string, Move[]>(), seen = new Map<string, string[]>(), varies = names.map(() => false);
    let place = 0;
    await forEachPieceOf(file, (text) => {
      for (const record of csvRecords(text, false, Infinity).slice(1)) {
        const row = csvHeaderNames(record, delimiter), own = (row[id] ?? "").trim(), at = parseStartTime(row[time] ?? "", dayFirst), number = place++;
        if (!own) continue;
        const first = seen.get(own);
        if (!first) seen.set(own, row); else for (let column = 0; column < names.length; column++) if (!varies[column] && (row[column] ?? "") !== (first[column] ?? "")) varies[column] = true;
        if (!Number.isFinite(at)) continue;
        const move = { place: number, time: at, left: (row[from] ?? "").trim(), to: (row[step] ?? "").trim() }, moves = cases.get(own);
        if (moves) moves.push(move); else cases.set(own, [move]);
      }
    });
    let following = 0, joined = 0, down = 0, up = 0;
    const firsts = new Map<number, string>(), stages = new Map<string, number>();
    for (const [own, moves] of cases) {
      for (let at = 1; at < moves.length; at++) if (moves[at].time < moves[at - 1].time) down++; else if (moves[at].time > moves[at - 1].time) up++;
      inOrder(moves);
      for (let at = 1; at < moves.length; at++) { following++; if (moves[at].left === moves[at - 1].to) joined++; }
      const { place: number, left } = moves[0];
      if (left) { firsts.set(number, own); stages.set(left, (stages.get(left) ?? 0) + 1); }
    }
    if (!firsts.size || following < FOLLOWING || joined < JOINED * following) continue;
    // When a case was created: a date all its rows share, no later than its first move.
    const created = dated.find(({ at, dayFirst: first }) => {
      if (varies[at]) return false;
      let known = 0, before = 0;
      for (const own of firsts.values()) { const when = parseStartTime(seen.get(own)![at] ?? "", first); if (Number.isFinite(when)) { known++; if (when <= cases.get(own)![0].time) before++; } }
      return known >= firsts.size / 2 && before >= BEFORE * known;
    });
    let row = 0, dates = 0;
    const written = await fileRewrittenInPieces(file, (text) => {
      const [header, ...records] = csvRecords(text, false, Infinity), out = [header ?? ""];
      for (const record of records) {
        const own = firsts.get(row++);
        if (own === undefined) { out.push(record); continue; }
        const move = csvHeaderNames(record, delimiter), when = (move[time] ?? "").trim();
        // What is the case's own stays; who moved it, and why, is of the move.
        const cells = names.map((_, at) => at === id || !varies[at] && at !== from && names[at] !== columns.who ? move[at] ?? "" : "");
        cells[step] = cases.get(own)![0].left;
        const date = created && (move[created.at] ?? "").trim(), at = date && parseStartTime(date, created.dayFirst) <= cases.get(own)![0].time ? writtenLike(date, when, created.dayFirst) : null;
        if (at) dates++;
        cells[time] = at ?? when;
        const added = cells.map((value) => csvCell(value, delimiter)).join(delimiter);
        out.push(...(down > up ? [record, added] : [added, record]));
      }
      return `${out.join("\n")}\n`;
    });
    noted.set(written, { cases: firsts.size, from: name, stage: [...stages].sort((a, b) => b[1] - a[1])[0][0], created: created && dates >= firsts.size / 2 ? created.name : null, single: [...cases.values()].reduce((sum, moves) => sum + Number(moves.length === 1), 0) });
    return written;
  }
  return null;
}

/**
 * The column with the stage each move went to, where `activity` holds the one it left: a row begins where the one before it
 * in its case went. "Estado anterior" was the step of a file sorted by case, as few of its names were known for what they are.
 */
export function wentOnTo(names: readonly string[], rows: readonly string[][], activity: string, caseColumn: string, timestamp: string | undefined): string | undefined {
  const [left, id, time] = [activity, caseColumn, timestamp ?? ""].map((name) => names.indexOf(name));
  if (left < 0 || id < 0 || time < 0) return undefined;
  const candidates = names.flatMap((name, at) => at === left || at === id || at === time ? [] : [{ name, at, joined: 0 }]);
  const dayFirst = dayFirstColumn(rows.map((row) => row[time] ?? "")), cases = new Map<string, { when: number; row: readonly string[] }[]>();
  for (const row of rows) {
    const own = (row[id] ?? "").trim(), when = parseStartTime(row[time] ?? "", dayFirst);
    if (!own || !Number.isFinite(when)) continue;
    const moves = cases.get(own);
    if (moves) moves.push({ when, row }); else cases.set(own, [{ when, row }]);
  }
  let following = 0, stayed = 0;
  for (const moves of cases.values()) {
    moves.sort((a, b) => a.when - b.when);
    for (let at = 1; at < moves.length; at++) {
      if (moves[at].when === moves[at - 1].when) continue;
      const from = (moves[at].row[left] ?? "").trim();
      following++;
      if (from === (moves[at - 1].row[left] ?? "").trim()) stayed++;
      for (const candidate of candidates) if (from && (moves[at - 1].row[candidate.at] ?? "").trim() === from) candidate.joined++;
    }
  }
  // A step that is mostly the same as the one before it would follow on from any column that says the same.
  return following < FOLLOWING || stayed > following / 2 ? undefined : candidates.find(({ joined }) => joined >= JOINED * following)?.name;
}
