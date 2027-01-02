// Round LM-C222: a case told by several columns together.
//
// A charging point has two connectors, a machine several spindles, each branch numbers its tickets from 1, and an invoice's
// number is one of its company and year. No single column names the case there: "CP-001" was read as one car charging for a
// month, with the steps of both its connectors mixed. The case is what two columns or more say together ("CP-001 · 2").
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import type { JoinedFileChoice } from "./csv-activity-join";
import { csvCell, joinedCaseId } from "./csv-cells";
import { machineNamed } from "./csv-column-guess";
import { fileRewrittenInPieces, looksLikeDateOnly } from "./csv-date-time";
import { mailColumns } from "./csv-mailings";
import { otherHalfOfName } from "./csv-split-names";
import { itemBeside, kindOfItem } from "./open-items";
import { comesBack, pauseStarts, readComings, type VisitColumns } from "./csv-visits";

/** Columns beside the first that can be read with it. */
export const MOST_BESIDE = 3;

/** The name of the column made of them: "charge_point_id + connector_id". */
export function joinedCaseName(names: readonly string[], columns: readonly string[]): string {
  const taken = new Set(names.map((name) => name.trim().toLowerCase())), plain = columns.map((name) => name.trim()).join(" + ");
  let name = plain;
  for (let next = 2; taken.has(name.toLowerCase()); next++) name = `${plain} (${next})`;
  return name;
}

/** The column a log's cases are read from: the one chosen, or the one made of those chosen together. */
export const caseReadFrom = ({ roles: { caseColumn }, caseWith }: Pick<JoinedFileChoice, "roles" | "caseWith">): string | undefined => caseColumn && caseWith?.length ? [caseColumn, ...caseWith].map((name) => name.trim()).join(" + ") : caseColumn;

/** The table with a column more, what `columns` say together. */
export async function fileWithJoinedCase(file: File, delimiter: string, columns: readonly string[]): Promise<{ file: File; column: string }> {
  const names = csvHeaderNames(csvHeaderLine(await file.slice(0, 1 << 16).text()) ?? "", delimiter), column = joinedCaseName(names, columns), places = columns.map((name) => names.indexOf(name));
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const cells = csvHeaderNames(record, delimiter);
    // A row cut short keeps the new column in its place.
    return `${record}${delimiter.repeat(Math.max(1, at ? names.length - cells.length + 1 : 1))}${csvCell(at ? joinedCaseId(places.map((place) => cells[place] ?? "")) : column, delimiter)}`;
  }).join("\n") + "\n");
  return { file: written, column };
}

/** Of a table, this much is read to see whether a column parts its cases. */
const READ = 4 << 20;
/** Cases looked at must be this many and have this many events; the share of them with several parts, and of a case's kinds of steps each part does; parts of a case at most. */
const FEWEST = 5, EVENTS = 4, SEVERAL = 0.6, OWN_WAY = 0.75, MOST_PARTS = 50;
/** How unsure the next step is within the cases (bits), and how much of that may be left within the parts. */
const UNSURE = 0.4, LEFT = 0.6;
/** The share of the steps done again in a case, and how much of that may be left within the parts. */
const AGAIN = 0.3, STILL_AGAIN = 1 / 3;
/** Round LM-C330: the share of a day's numbers that two sites gave out: the higher ones only the busier one gets to. */
const SOME = 0.3;
/** What numbers its cases by itself, so that the same numbers come in each of them. Round LM-C299: and the period a company's books are closed for, every month anew. */
const NUMBERS_ITS_OWN = /(^|[^a-z])(site|standort|plant|werk|branch|filiale|company|bukrs|mandant|tenant|store|shop|depot|warehouse|lager|location|clinic|hospital|school|office|agency|agence|region|country|land|year|jahr|gjahr|sede|sucursal|sito|(?:fiscal |posting |closing |accounting |buchungs)?period[eoa]?|month|monat|monate?s?abschluss|quarter|quartal|mes|mois|maand|mese|trimestre|semester|cycle|season)([^a-z]|$)/;
/** Round OT: train 1000 runs again every day, and a kitchen's order 17 comes again tomorrow: the day such a number is of, by its name, and what runs daily, where any day beside it is that. */
export const DAY_OF = /(^|[^a-z])(?:betriebs|verkehrs|fahr|geschafts|(?:service|operating|operations?|operational|business|trading|run|flight|departure|trip|shift|route|tour|round|duty)[ _-]?)(?:tag|day|date|datum)$/;
export const RUNS_DAILY = /(^|[^a-z])(?:zug|train|flight|flug|fahrt|trip|voyage|route|tour|umlauf|lauf|kurs|tren|vuelo|vol|treno|volo|trein|vlucht|tog)[ _-]?(?:no|nr|num|number|nummer|id|code|numero)?$/;
export const plainColumnName = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();

/** How unsure the next step is where one is known (conditional entropy, in bits), and which share of the steps was done before. */
function readingOf(runs: Iterable<readonly string[]>): { unsure: number; again: number } {
  const next = new Map<string, Map<string, number>>();
  let pairs = 0, steps = 0, again = 0, unsure = 0;
  for (const run of runs) {
    steps += run.length; again += run.length - new Set(run).size;
    for (let at = 1; at < run.length; at++) { const to = next.get(run[at - 1]) ?? new Map<string, number>(); to.set(run[at], (to.get(run[at]) ?? 0) + 1); next.set(run[at - 1], to); pairs++; }
  }
  for (const to of next.values()) { const all = [...to.values()].reduce((sum, count) => sum + count, 0); for (const count of to.values()) unsure -= count * Math.log2(count / all); }
  return { unsure: unsure / Math.max(1, pairs), again: again / Math.max(1, steps) };
}

/** What a scanner found, by its id or its name, and what it found it on. */
const FINDING = /^(?:plugin|qid|cve|vuln|vulnerability|weakness|signature|finding|check|control|rule|policy|advisory|misconfiguration)s?[ _.-]?(?:id|no|nr|number|name|title|key|code)?$/, FOUND_ON = /^(?:asset|host|machine|server|computer|device|instance|endpoint|resource|target|dns|netbios|fqdn|system|image|container|repository|repo)(?:[ _.-]?(?:name|id|uuid|arn|identifier|fqdn))?$|^hostname$/, ADDRESS = /^(?:host[ _.-]?|asset[ _.-]?)?ip(?:[ _.-]?(?:v4)?[ _.-]?address)?$/;
/** Rows of one moment that name another machine each, at least, and those that share it with a row of the same finding. */
const ONE_EACH = 0.9, AT_ONCE = 0.3;
/**
 * Round LM-C324: a scanner's weekly list has a row for each finding on each machine ("Plugin ID", "Asset Name", "Vulnerability State"): the plugin was the
 * case, six of them with the states of all machines mixed. One finding is a plugin on a machine: at each moment there is one row of the two.
 */
function findingOn(names: readonly string[], rows: readonly (readonly string[])[], caseColumn: string, time: string | undefined): string | null {
  const words = (name: string) => plainColumnName(name).trim(), at = names.indexOf(time ?? ""), id = names.indexOf(caseColumn), cell = (row: readonly string[], place: number) => (row[place] ?? "").trim();
  if (at < 0 || rows.length < 20 || !names.some((name) => FINDING.test(words(name)))) return null;
  const ways = FINDING.test(words(caseColumn)) ? [FOUND_ON, ADDRESS] : FOUND_ON.test(words(caseColumn)) || ADDRESS.test(words(caseColumn)) ? [FINDING] : [];
  const held = rows.filter((row) => cell(row, at) && cell(row, id)), moments = (place?: number) => new Set(held.map((row) => [cell(row, at), cell(row, id), place === undefined ? "" : cell(row, place)].join("\0"))).size;
  if (held.length < rows.length * 0.95 || moments() > (1 - AT_ONCE) * held.length) return null;
  for (const way of ways) {
    const found = names.find((name, place) => place !== id && way.test(words(name)) && held.filter((row) => cell(row, place)).length >= held.length * 0.95 && moments(place) >= ONE_EACH * held.length);
    if (found !== undefined) return found;
  }
  return null;
}

/**
 * The column that parts the cases guessed into those meant: a machine's connectors or spindles, where the steps follow each
 * other far more surely within each, or a site, company or year that numbers its cases by itself. Each part must go
 * (nearly) the whole way: an order's items, a case's people and rooms do not. Orders whose items do are asked about once
 * the log is open (case-parts.ts), as an order is a case too.
 */
export async function guessedCaseBeside(file: File, delimiter: string, names: readonly string[], rows: readonly (readonly string[])[], roles: { caseColumn?: string; activityColumn?: string; resourceColumn?: string; lifecycleColumn?: string }, columns: Omit<VisitColumns, "of">, /** Round LM-C330: the pause after which a number that starts over is another case's. */ pause?: number): Promise<string | null> {
  const { caseColumn, activityColumn } = roles, id = names.indexOf(caseColumn ?? ""), step = names.indexOf(activityColumn ?? "");
  if (id < 0 || step < 0 || caseColumn === activityColumn) return null;
  if (pause === undefined) {
    // What became of one newsletter at one reader.
    const mails = mailColumns(names, rows);
    if (mails && mails.recipient === caseColumn) return mails.mailing;
    const other = otherHalfOfName(names, rows, caseColumn!) ?? findingOn(names, rows, caseColumn!, [columns.time].flat()[0]) ?? (kindOfItem(activityColumn!) ? itemBeside(names, rows, caseColumn!) : null);
    if (other) return other;
  }
  const thing = machineNamed(caseColumn!) || comesBack(caseColumn!) || /(^|[^a-z])(charge ?point|charger|evse|station|line|linie|unit|terminal|pump|press|oven|tank)([^a-z]|$)/.test(plainColumnName(caseColumn!).replace(/[_-]/g, " "));
  const cell = (row: readonly string[], at: number) => (row[at] ?? "").trim(), times = new Set([columns.time, columns.start ?? []].flat());
  const daily = RUNS_DAILY.test(plainColumnName(caseColumn!)), dayOf = (name: string, at: number) => (daily || DAY_OF.test(plainColumnName(name))) && rows.every((row) => !cell(row, at) || looksLikeDateOnly(cell(row, at)));
  const candidates = names.flatMap((name, at) => {
    // The first rows are all of one day. Round LM-C307: and a quarter's file has the train's hundred days, more than a thing has parts.
    if (at !== id && at !== step && !times.has(name) && rows.filter((row) => cell(row, at)).length >= rows.length * 0.95 && dayOf(name, at)) return [{ name, at, numbers: true, most: Infinity }];
    if (at === id || at === step || times.has(name) || name === roles.lifecycleColumn || !(thing || NUMBERS_ITS_OWN.test(plainColumnName(name).replace(/_/g, " ")))) return [];
    const held = rows.map((row) => cell(row, at)).filter(Boolean), kinds = new Set(held).size;
    // Filled in nearly everywhere, by few values that come with several cases each.
    return held.length >= rows.length * 0.95 && kinds > 1 && kinds <= Math.max(3, held.length * 0.25) ? [{ name, at, numbers: NUMBERS_ITS_OWN.test(plainColumnName(name).replace(/_/g, " ")), most: MOST_PARTS }] : [];
  });
  if (!candidates.length) return null;
  const text = await (file.size <= READ ? file : file.slice(0, READ)).text(), ahead = new File([file.size <= READ ? text : text.slice(0, text.lastIndexOf("\n") + 1)], file.name);
  const { groups: found } = await readComings(ahead, delimiter, { ...columns, of: caseColumn! }, activityColumn);
  // Round LM-C330: a town hall's two branches both call "A001" each morning: each number of a day is looked at, not of all days.
  const groups = pause === undefined ? found : found.flatMap((group) => pauseStarts(group, pause).map((from, at, starts) => ({ steps: group.steps.slice(from, starts[at + 1]), rows: group.rows.slice(from, starts[at + 1]) })));
  const long = groups.filter((group) => group.steps.length >= EVENTS);
  if (long.length < FEWEST) return null;
  const records = csvRecords(await ahead.text(), false, Number.POSITIVE_INFINITY).slice(1).map((record) => csvHeaderNames(record, delimiter));
  const whole = readingOf(long.map((group) => group.steps));
  let best: { name: string; unsure: number } | null = null;
  for (const { name, at, numbers, most } of candidates) {
    let several = 0, ways = 0, parts = 0;
    const runs: string[][] = [], owners = new Map<string, number>();
    for (const group of long) {
      const own = new Map<string, string[]>();
      group.steps.forEach((what, place) => { const value = cell(records[group.rows[place]] ?? [], at), run = own.get(value); if (run) run.push(what); else own.set(value, [what]); });
      for (const value of own.keys()) owners.set(value, (owners.get(value) ?? 0) + 1);
      if (own.size > 1 && own.size <= most) { const kinds = new Set(group.steps).size; several++; for (const run of own.values()) { parts++; ways += new Set(run).size / kinds; } }
      runs.push(...own.values());
    }
    if (several < (pause === undefined ? SEVERAL : SOME) * long.length || ways < OWN_WAY * parts || owners.size > long.length * 2 && [...owners.values()].every((count) => count === 1)) continue;
    const { unsure, again } = readingOf(runs);
    const mixed = thing && whole.unsure >= UNSURE && unsure <= LEFT * whole.unsure, numbered = numbers && whole.again >= AGAIN && again <= STILL_AGAIN * whole.again;
    if ((mixed || numbered) && (!best || unsure < best.unsure)) best = { name, unsure };
  }
  return best?.name ?? null;
}

/** What the picker says of a second column found. */
export const caseBesideText = (column: string, beside: string): string => DAY_OF.test(plainColumnName(beside)) || RUNS_DAILY.test(plainColumnName(column)) && /(^|[^a-z])(?:date|day|datum|tag|fecha|data)([^a-z]|$)/.test(plainColumnName(beside))
  ? `The same “${column}” comes again on other days, so each day of it is a case of its own: “${column}” and “${beside}” together.`
  : `Each “${column}” has the steps of several “${beside}” mixed, so each of them is a case of its own: “${column}” and “${beside}” together.`;
