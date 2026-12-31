// Round LM-C318: what came of a case, told only on its last row.
//
//   Application ID, Stage,                  Entered On,          Exited On,           Outcome
//   78120013,       Application Review,     2025-02-03 09:00:00, 2025-02-10 11:20:00,
//   78120013,       Recruiter Phone Screen, 2025-02-10 11:20:00, 2025-02-14 15:05:00, Rejected
//
// Applicant tracking, sales and grant systems keep a row for each stage and write beside the last one how it ended. The steps
// alone said nothing of it: "55% of the cases take the most common path (Application Review)", and neither the process map nor
// a filter by the last step told the hired from those turned down. So the end is put in as a step of its own, at the time the
// last stage was left, with a way back to the rows as they are.
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { isVerdict, saysHowItEnded, saysOutcome } from "./case-columns";
import { CellRows, csvCell, eachOnce } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import type { OrderColumns } from "./csv-newest-first";
import { keepStepsTogether } from "./csv-step-marks";
import { DID_NOT_COME } from "./not-come";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import { NOT_DONE, STILL_OPEN } from "./verdict-words";

/** What stands for no value, and what a case still under way says. */
const BLANK = /^(?:n\/?a|null|none|nan|nil|-+|\?)?$/i, RUNNING = /^(?:active|current|ongoing|new|aktiv|laufend|actif|activ[oa]|actief|attiv[oa])$/iu;
/** Cases of several rows that end with a word of it, the part of the words that must stand on a last row, and different words. */
const GONE_ON = 10, AT_LAST = 0.98, WORDS = 8;
/** The part of the words that must be verdicts, or that somebody is still at it. */
const VERDICTS = 0.95;
/** The part of a word's cases with one last step, and of that step's, from which on the step says it already. */
const SAID_ALREADY = 0.9;
/** A larger table is opened as it is: all of it is read before its first row is written. */
const LARGEST = 1 << 27;

/** Round LM-C322: what a security team made of an alert once it was closed ("Classification": TruePositive, FalsePositive), as their systems call it. */
const CLASSED = /^(?:(?:alert|incident|case|final|closing) ?)?(?:classification|determination|klassifizierung|einstufung|clasificaci[oó]n|classificazione)$/iu;

const isEnd = (text: string) => isVerdict(text) || DID_NOT_COME.test(text), runs = (text: string) => STILL_OPEN.test(text) || NOT_DONE.test(text) || RUNNING.test(text);
const plain = (text: string) => text.trim().toLocaleLowerCase("en");

/** The columns that may say it: by their names, and empty on some of the first rows, with nothing but ends where they are not. */
function outcomeColumns(names: readonly string[], rows: readonly (readonly string[])[], taken: readonly string[]): number[] {
  return names.flatMap((name, at) => {
    if (taken.includes(name) || !(saysHowItEnded(name) || saysOutcome(name) || CLASSED.test(name.trim()))) return [];
    const texts = rows.map((row) => (row[at] ?? "").trim()), said = texts.filter((text) => !BLANK.test(text));
    return said.length < texts.length && said.every((text) => isEnd(text) || runs(text)) ? [at] : [];
  });
}

interface LastRow { row: number; time: number; step: string; word: string; rows: number }

/** The table with what came of each case as its last step, `apart` the file as picked; null where no column says it so. */
export async function fileWithLastOutcomes(file: File, delimiter: string, columns: OrderColumns & { who?: string; start?: string }, sample: readonly string[][], apart: File): Promise<File | null> {
  if (file.size > LARGEST) return null;
  const names = csvHeaderNames(csvRecords(await file.slice(0, 1 << 16).text(), false, 1)[0] ?? "", delimiter), [id, step, time] = [columns.id, columns.step, columns.time].map((name) => names.indexOf(name));
  if (id < 0 || step < 0 || time < 0) return null;
  const dayFirst = dayFirstColumn(sample.map((row) => row[time] ?? "")), timeOf = eachOnce((text) => parseStartTime(text, dayFirst));
  for (const at of outcomeColumns(names, sample, [columns.id, columns.step, columns.time, columns.who ?? "", columns.start ?? ""])) {
    const asked = [...new Set([id, step, time, at])].sort((a, b) => a - b), places = [id, step, time, at].map((place) => asked.indexOf(place)), cases = new Map<string, LastRow>(), words = new Map<string, number>(), steps = new Set<string>();
    let place = 0, said = 0, down = 0, up = 0;
    await forEachPieceOf(file, (text) => {
      const rows = new CellRows(text, delimiter, asked);
      rows.next();
      while (rows.next()) {
        const [own, name, written, word] = places.map((cell) => (rows.cell(cell) ?? "").trim()), row = place++, when = timeOf(written);
        if (name) steps.add(plain(name));
        if (!own || !Number.isFinite(when)) continue;
        const end = BLANK.test(word) ? "" : word, last = cases.get(own);
        if (end) { said++; if (words.size <= WORDS) words.set(end, (words.get(end) ?? 0) + 1); }
        if (!last) { cases.set(own, { row, time: when, step: name, word: end, rows: 1 }); continue; }
        last.rows++;
        if (when < last.time) { down++; continue; }
        if (when > last.time) up++;
        // Of two rows at one time the lower one, but for the one that says how it ended.
        if (when > last.time || end || !last.word) { last.row = row; last.time = when; last.step = name; last.word = end; }
      }
      return words.size <= WORDS;
    });
    if (words.size > WORDS) continue;
    const ended = [...cases].filter(([, { word }]) => word), told = ended.filter(([, { word }]) => isEnd(word));
    if (ended.length < AT_LAST * said || told.filter(([, { rows }]) => rows > 1).length < GONE_ON) continue;
    if (ended.filter(([, { word }]) => !isEnd(word) && !runs(word)).length > (1 - VERDICTS) * ended.length) continue;
    // "Rejected" beside the step "Reject application", or a log that has had these ends put in before.
    if (told.some(([, { word }]) => steps.has(plain(word)))) continue;
    const ends = new Map<string, number>(), pairs = new Map<string, number>(), all = new Map<string, number>(), add = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
    for (const { step: name } of cases.values()) add(ends, name);
    for (const [, { step: name, word }] of told) { add(all, word); add(pairs, `${word}\n${name}`); }
    const says = (word: string, name: string) => pairs.get(`${word}\n${name}`)! >= SAID_ALREADY * Math.max(all.get(word)!, ends.get(name)!);
    if (told.every(([, { word, step: name }]) => says(word, name))) continue;

    const last = new Map(told.map(([own, { row, word }]) => [row, { own, word }])), seen = new Map<string, string[]>(), varies = names.map(() => false), start = names.indexOf(columns.start ?? "");
    await forEachPieceOf(file, (text) => {
      for (const record of csvRecords(text, false, Infinity).slice(1)) {
        const row = csvHeaderNames(record, delimiter), own = (row[id] ?? "").trim(), first = seen.get(own);
        if (!first) seen.set(own, row); else for (let column = 0; column < names.length; column++) if (!varies[column] && (row[column] ?? "") !== (first[column] ?? "")) varies[column] = true;
      }
    });
    seen.clear();
    let row = 0;
    const written = await fileRewrittenInPieces(file, (text) => {
      const [header, ...records] = csvRecords(text, false, Infinity), out = [header ?? csvHeaderLine(text)];
      for (const record of records) {
        const end = last.get(row++);
        if (!end) { out.push(record); continue; }
        const cells = csvHeaderNames(record, delimiter), when = cells[time] ?? "";
        // What is the case's own stays; who did the last step, and what else was said of it, is of that step.
        const added = names.map((name, column) => column === step ? end.word : column === time || column === start ? when : column === at || varies[column] || name === columns.who ? "" : cells[column] ?? "").map((value) => csvCell(value, delimiter)).join(delimiter);
        out.push(...(down > up ? [added, record] : [record, added]));
      }
      return `${out.join("\n")}\n`;
    });
    const often = [...all].sort((a, b) => b[1] - a[1]).map(([word, count]) => `“${word}” (${count.toLocaleString("en-US")})`), more = often.length - 3;
    keepStepsTogether(written, { apart, text: `“${names[at].trim()}” says on the last row of a case how it ended: ${more > 0 ? `${often.slice(0, 3).join(", ")} and ${more} more` : often.length > 1 ? `${often.slice(0, -1).join(", ")} and ${often.at(-1)}` : often[0]}. That is read as the last step of ${told.length.toLocaleString("en-US")} cases, at the time of the row it stands on.`, back: "Read the rows as they are" });
    return written;
  }
  return null;
}
