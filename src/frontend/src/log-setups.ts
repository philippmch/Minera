// Round LM-C76: what was set up on a log, for the next export of the same process. A report is made anew every month:
// the columns were asked for again with each export, and the filters came along only while last month's log was still
// open (LM-C14); targets and what is compared never did. The browser now keeps, by the log's columns, which of them
// were chosen and what was set up on it. A table with the same columns opens without asking, and offers the rest.
import type { FilterOptions, MineOptions, MinerOptions } from "./api";
import { hasActiveFilters, hasActiveMinerOptions } from "./app-logic";
import { EVERY, OTHERS, type CompareChoice } from "./case-groups";
import { ruleWords, type CaseRule } from "./case-rules";
import type { Phase } from "./phases";
import type { TableSpec } from "./cross-table";
import type { Remedy } from "./remedies";
import { caseTarget, targetInLine, type TargetSetting } from "./case-target";
import { numberedColumns } from "./csv-headerless";
import type { JoinedFileChoice } from "./csv-activity-join";
import { storableOptions } from "./last-log";
import { isSharedCopy } from "./log-csv";
import type { FilePick } from "./opened-log-file";
import { keepFilteredFile } from "./filtered-files";
import { readStored, writeStored } from "./storage";

const ROLES = ["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const;
const REQUIRED = ["caseColumn", "activityColumn", "timestampColumn"] as const;
type Roles = Partial<Record<typeof ROLES[number], string>>;

/** The columns a table was opened with, as chosen by hand; `made`: how its steps were put together from them (its file is the log's own and not kept). */
export interface ChosenColumns { roles: Roles; made?: Omit<JoinedFileChoice, "file" | "roles">; }

export interface LogSetup {
  /** The log's name in the app, which its targets are kept by. */
  log: string;
  /** The names in its header, or an XES log's attributes. */
  columns: readonly string[];
  /** Its steps: two logs with the usual column names ("case_id, activity, timestamp") need not be of one process. */
  steps: readonly string[];
  chosen?: ChosenColumns;
  /** The sheet, table or list of the file opened in place of the one Minera takes. */
  pick?: FilePick;
  filters: (FilterOptions & MinerOptions) | null;
  compare: CompareChoice | null;
}

const KEY = "minera.logSetups";
/** Logs remembered, and what one may take: a filter on thousands of case ids is about that log only. */
const MOST = 20, MOST_STEPS = 200, LARGEST = 60_000;
/** Columns, and steps, two exports share to be of one process: one gains a column, a rare step is missing. */
const SHARED_COLUMNS = 0.8, SHARED_STEPS = 0.5;

const texts = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Chosen columns as stored, or undefined for what cannot be read as such. */
export const readChosen = (value: unknown): ChosenColumns | undefined =>
  plain(value) && plain(value.roles) && REQUIRED.every((role) => typeof (value.roles as Roles)[role] === "string") ? value as unknown as ChosenColumns : undefined;

function readSetup(value: unknown): LogSetup | null {
  if (!plain(value) || typeof value.log !== "string" || !texts(value.columns).length) return null;
  const chosen = readChosen(value.chosen);
  const compare = plain(value.compare) && typeof value.compare.by === "string" && typeof value.compare.b === "string" ? value.compare as unknown as CompareChoice : null;
  const pick = plain(value.pick) && (typeof value.pick.sheet === "string" || typeof value.pick.list === "string" || typeof value.pick.encoding === "string") ? value.pick as FilePick : undefined;
  return { log: value.log, columns: texts(value.columns), steps: texts(value.steps), ...(chosen ? { chosen } : {}), ...(pick ? { pick } : {}), filters: plain(value.filters) ? value.filters as FilterOptions & MinerOptions : null, compare };
}

let kept: LogSetup[] | null = null;
/** The setups kept, the latest first. */
export function logSetups(): readonly LogSetup[] {
  if (kept) return kept;
  try {
    const stored = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    kept = (Array.isArray(stored) ? stored : []).map(readSetup).filter((setup): setup is LogSetup => setup !== null);
  } catch {
    kept = [];
  }
  return kept;
}
/** Forgets what was read so far (tests start each case from storage). */
export function resetLogSetups(): void { kept = null; downloaded = null; }

function store(next: LogSetup[]): void {
  kept = next.slice(0, MOST);
  writeStored(KEY, JSON.stringify(kept));
}

/** What is compared, where the next log can be compared the same way: not two logs, nor days of this one. */
const lasting = (choice: CompareChoice | null | undefined): CompareChoice | null =>
  choice?.by && (/^(case|event):/.test(choice.by) || choice.by === "start" && choice.a === EVERY) ? { by: choice.by, a: choice.a, b: choice.b, since: null } : null;

function keptFilters(filters: (FilterOptions & MinerOptions) | null): (FilterOptions & MinerOptions) | null {
  if (!filters || !hasActiveFilters(filters) && !hasActiveMinerOptions(filters)) return null;
  const all = storableOptions(filters)!;
  if (JSON.stringify(all).length <= LARGEST) return all;
  const { keepCaseIds: _kept, removeCaseIds: _removed, ...rest } = all;
  return (hasActiveFilters(rest) || hasActiveMinerOptions(rest)) && JSON.stringify(rest).length <= LARGEST ? rest : null;
}

/**
 * Keeps how `setup.log` is set up now. `columns` null: those known of it stay (a log opened again from the browser's
 * copy, whose file may already have its steps put together).
 */
export function keepLogSetup(setup: Omit<LogSetup, "columns"> & { columns: readonly string[] | null }): void {
  if (isSharedCopy(setup.log)) return;
  const known = logSetups(), before = known.find(({ log }) => log === setup.log), columns = setup.columns ?? before?.columns;
  if (!columns?.length || numberedColumns(columns)) return;
  const { chosen, pick } = setup.columns ? setup : before ?? setup;
  const next: LogSetup = { log: setup.log, columns, steps: setup.steps.slice(0, MOST_STEPS), ...(chosen ? { chosen } : {}), ...(pick ? { pick } : {}), filters: keptFilters(setup.filters), compare: lasting(setup.compare) };
  if (before && known[0] === before && JSON.stringify(before) === JSON.stringify(next)) return;
  store([next, ...known.filter((other) => other !== before)]);
}

/** The columns chosen for `log` are no longer taken for the next: a table with the same names could not be read with them. */
export function forgetChosenColumns(log: string): void {
  storeDownloads(downloads().filter((download) => download.log !== log));
  store(logSetups().map((setup) => { if (setup.log !== log) return setup; const { chosen: _chosen, ...rest } = setup; return rest; }));
}

/** Nothing of how `log` was set up is kept: its file is forgotten too. */
export function forgetLogSetup(log: string): void { store(logSetups().filter((setup) => setup.log !== log)); }

/** The columns known of a log, and those chosen, for a file of its analysis. */
export function setupColumns(log: string): Pick<LogSetup, "columns" | "chosen"> | null {
  const setup = logSetups().find((known) => known.log === log);
  return setup ? { columns: setup.columns, ...(setup.chosen ? { chosen: setup.chosen } : {}) } : null;
}

const MONTH = /(?<!\p{L})(jan(uary|uar)?|feb(ruary|ruar)?|mar(ch)?|m[aä]rz|apr(il)?|may|mai|june?|juni|july?|juli|aug(ust)?|sept?(ember)?|o[ck]t(ober)?|nov(ember)?|de[cz](ember)?)(?!\p{L})/giu;
/** A file's name without what one export has other than the next: its dates and numbers ("report_2025-11 (2).xlsx" as "report_.xlsx"). */
const nameKind = (name: string) => name.replace(MONTH, "").replace(/\s*\(\d+\)/g, "").replace(/[\d\s_.-]+(?=\.\p{L}|$)|\d+/gu, "").toLowerCase();

/** The part of a file of this name to open: the one chosen in the latest file named like it, whose dates may be others. */
export function pickBefore(name: string): FilePick | undefined {
  const kind = nameKind(name);
  return logSetups().find((setup) => setup.pick && nameKind(setup.log) === kind)?.pick;
}

const share = (a: readonly string[], b: readonly string[]) => { const known = new Set(b); return a.filter((name) => known.has(name)).length / Math.max(1, a.length); };
const alike = (a: readonly string[], b: readonly string[]) => share(a, b) >= SHARED_COLUMNS && share(b, a) >= SHARED_COLUMNS;

/** The columns to choose from the options a log was opened with, or undefined where nobody chose any. */
export function chosenColumns(options: MineOptions | undefined, joined: JoinedFileChoice | undefined): ChosenColumns | undefined {
  if (joined) { const { file: _file, roles, ...made } = joined; return REQUIRED.every((role) => roles[role]) ? { roles: roles as Roles, made } : undefined; }
  if (!options || !REQUIRED.every((role) => options[role])) return undefined;
  return { roles: Object.fromEntries(ROLES.map((role) => [role, options[role] ?? ""])) };
}

/** Whether a role is none of the table's columns but something read from them ("the date of each step"), whose names the choice does not hold. */
const madeUp = ({ roles }: ChosenColumns) => ROLES.some((role) => roles[role]?.startsWith("\u0000"));

/** The columns of a table that a choice names anywhere: as a role, a step's date, a part of a joined time. */
function mentioned(chosen: ChosenColumns, columns: readonly string[]): string[] {
  const known = new Set(columns), found = new Set<string>();
  const walk = (value: unknown): void => { if (typeof value === "string") { if (known.has(value)) found.add(value); } else if (value && typeof value === "object") for (const own of Object.values(value)) walk(own); };
  walk(chosen);
  return [...found];
}

const DOWNLOADS = "minera.downloads";
export interface Download { log: string; columns: readonly string[]; roles: Roles; }
let downloaded: Download[] | null = null;
/** Round LM-C104: the logs downloaded as tables from here, the latest first: what their columns are is known, not to be guessed. */
function downloads(): readonly Download[] {
  if (downloaded) return downloaded;
  try {
    const stored = JSON.parse(readStored(DOWNLOADS) ?? "[]") as unknown;
    downloaded = (Array.isArray(stored) ? stored : []).filter((item): item is Download => plain(item) && typeof item.log === "string" && texts(item.columns).length > 0 && readChosen(item) !== undefined);
  } catch {
    downloaded = [];
  }
  return downloaded;
}
function storeDownloads(next: Download[]): void {
  downloaded = next.slice(0, MOST);
  writeStored(DOWNLOADS, JSON.stringify(downloaded));
}
const downloadWith = (names: readonly string[]) => downloads().find(({ columns }) => columns.length === names.length && columns.every((name, at) => name === names[at]));
/** Whether a table with these column names is a log downloaded from here, whose columns were all read once. */
export const isDownload = (names: readonly string[]): boolean => downloadWith(names) !== undefined;
/** Keeps which columns of a download are which: opened again, "Door" is not passed over for "Event", which looks more like a step. */
export function keepDownload(log: string, columns: readonly string[], roles: Roles): void {
  const key = JSON.stringify(columns);
  storeDownloads([{ log, columns, roles }, ...downloads().filter((other) => JSON.stringify(other.columns) !== key)]);
}
/** Round LM-C105: the same for a workbook that says it was downloaded from Minera, maybe in another browser; columns chosen here since then count more. */
export function keepOpenedDownload(about: string, opened?: string): void {
  if (!about) return;
  let value: unknown;
  try { value = JSON.parse(about); } catch { return; }
  if (plain(value)) keepFilteredFile(value.part, opened);
  if (!plain(value) || typeof value.log !== "string" || !readChosen(value)) return;
  const columns = texts(value.columns), key = JSON.stringify(columns);
  if (!columns.length || isDownload(columns) || logSetups().some((setup) => setup.chosen && JSON.stringify(setup.columns) === key)) return;
  keepDownload(value.log, columns, Object.fromEntries(ROLES.map((role) => [role, (value.roles as Roles)[role]]).filter(([, name]) => typeof name === "string")) as Roles);
}

/**
 * The columns chosen before for a table with these column names, the latest first; `certain` when everything they were
 * put together from is there again, so that nothing needs to be asked.
 */
export function columnsChosenBefore(names: readonly string[]): { log: string; chosen: ChosenColumns; certain: boolean } | null {
  if (numberedColumns(names)) return null;
  const has = new Set(names), own = downloadWith(names);
  if (own) return { log: own.log, chosen: { roles: own.roles }, certain: true };
  for (const { log, columns, chosen } of logSetups()) {
    if (!chosen || !alike(columns, names)) continue;
    const { roles, made } = chosen;
    // Round LM-C93: a download of a log whose cases were made of pauses has them in a column.
    if (made?.visits && names.some((name) => /^case( \d+)?$/.test(name) && !columns.includes(name))) continue;
    // Round LM-C104: a download of a log whose times or steps were put together from several columns has them in one: those are gone from it.
    if (madeUp(chosen) ? columns.some((name) => !has.has(name)) : made && mentioned(chosen, columns).some((name) => !has.has(name))) continue;
    // Two columns joined, or steps made of several, go by names the header does not have.
    if (!made && !ROLES.every((role) => !roles[role] || has.has(roles[role]!))) continue;
    return { log, chosen, certain: columns.length === names.length && columns.every((name) => has.has(name)) || !made };
  }
  return null;
}

/** Of the shorter list of steps: a month has fewer of the rare ones than a year. */
const sameProcess = (setup: LogSetup, log: { columns: readonly string[]; steps: readonly string[] }) => alike(setup.columns, log.columns)
  // Round LM-C372: those of a saved analysis that was not open here yet are not known.
  && (!setup.steps.length || Math.max(share(setup.steps, log.steps), share(log.steps, setup.steps)) >= SHARED_STEPS);

/** What was set up on a log, to offer on another. */
export interface CarriedSetup { targets: readonly TargetSetting[]; /** Round LM-C109. */ rules?: readonly CaseRule[]; /** Round LM-C230: the tables of its report. */ tables?: readonly TableSpec[]; /** Round LM-C376. */ remedies?: readonly Remedy[]; /** Round LM-C236. */ phases?: readonly Phase[]; /** Round LM-C371: how many notes on cases it has that this log has none for. */ notes?: number; /** Round LM-C373: how many of its cases are settled or given to somebody. */ reviewed?: number; compare: CompareChoice | null; }

/**
 * The setup of the latest log of the same process: about the same columns and steps. The log itself, opened again under
 * its name, counts too. `worthwhile` tells whether there is anything to offer.
 */
export function setupLike(log: { columns: readonly string[]; steps: readonly string[] }, worthwhile: (setup: LogSetup) => boolean): LogSetup | null {
  return logSetups().find((setup) => worthwhile(setup) && sameProcess(setup, log)) ?? null;
}

/** Round LM-C76: the names of the other logs of the same process, the latest first. */
export const logsLike = (log: { columns: readonly string[]; steps: readonly string[] }, name: string): string[] =>
  logSetups().filter((setup) => setup.log !== name && sameProcess(setup, log)).map((setup) => setup.log);

/** "a target of 5 days", "comparing Region “North” with “South”": what beside the filters was set up, in words. */
export function setupPhrases({ targets, rules = [], tables = [], remedies = [], phases = [], notes = 0, reviewed = 0, compare }: CarriedSetup): string[] {
  const set = targets.map((target) => caseTarget(target, null)).filter((target) => target !== null).map(targetInLine);
  const phrases = set.length ? [`${set.length === 1 ? "target" : "targets"}: ${set.join(", ")}`] : [];
  if (rules.length) phrases.push(rules.length > 2 ? `${rules.length} rules` : `${rules.length === 1 ? "rule" : "rules"}: ${rules.map(ruleWords).join("; ")}`);
  if (tables.length) phrases.push(tables.length === 1 ? "a table of your own" : `${tables.length} tables of your own`);
  if (remedies.length) phrases.push(remedies.length === 1 ? "what you would change" : `${remedies.length} things you would change`);
  if (phases.length) phrases.push(`the phases ${phases.map(({ name }) => `“${name}”`).join(", ")}`);
  if (notes) phrases.push(notes === 1 ? "the note on a case" : `the notes on ${notes.toLocaleString("en-US")} cases`);
  if (reviewed) phrases.push(`who looks into ${reviewed === 1 ? "a case" : `${reviewed.toLocaleString("en-US")} cases`} and what is settled`);
  if (compare?.by === "start") phrases.push("the months compared");
  else if (compare?.by) {
    const name = compare.by.slice(compare.by.indexOf(":") + 1), value = (text: string) => `“${text}”`;
    phrases.push(compare.a === null || compare.a === EVERY ? `compared by ${name}` : `${name} ${value(compare.a)} compared with ${compare.b === OTHERS ? "the others" : value(compare.b)}`);
  }
  return phrases;
}
