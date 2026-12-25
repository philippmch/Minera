// Round NH: findings of a big log worked out by helper threads beside the page.
//
// What stands out in a log ("In short", Cases by attribute, the report) takes about 20 s of one thread on 940,000 events,
// and all of it was the page's. Two helpers (Web Workers, finding-worker.ts) now read the same cases from the server
// once the page has them, and work out the findings that are plain data: which cases take longer, wait longer, come
// to another end, and at which hours. The page does the rest meanwhile and takes the answers when it comes to them.
// A finding keeps its one function (log-findings.ts and others): `helped` only says who runs it. Without helpers (a
// small log, few cores, little memory, a file opened with its cases in it, a thread that breaks) the page does it all.
import { amountPicks, type AmountPick } from "./case-amounts";
import { logClock, sameClock, type LogClock } from "./log-clock";
import { shownEndMarks } from "./end-marks";
import type { ColumnCount } from "./event-codes";
import { calendarSeconds } from "./calendar-seconds";
import { neededNow, type Slices } from "./slices";
import type { HelperThread } from "./table-work";
import type { LogCases } from "./over-time";
import type { Measure } from "./timing-overview";
import type { Trace } from "./types";
import { measuredBy, workingHours, workingSchedule, type WorkingNow } from "./working-hours";

/** What the notices above the Event log look for (each notice's own function): it depends on the cases alone. */
export type CasesJob = "snapshots" | "repeats" | "looks" | "unordered" | "bursts" | "rounds";
/** Findings a helper can work out (`cases`: nothing yet, but what the others begin with); each with what it says in log-findings.ts, week-times.ts, late-outcomes.ts, resource-work.ts and resource-waits.ts. */
export type FindingJob = "cases" | "columns" | "longer" | "through" | "waits" | "outcomes" | "combined" | "steps" | "week" | "late" | "queues" | "growing" | "people" | "hands" | "pairs" | CasesJob;

/** What a finding depends on besides the cases, as it can be sent. */
export interface FindingSettings {
  names: readonly string[];
  logSpan: readonly [number, number] | null;
  /** The working hours durations count, on the log's clock; null for the calendar. */
  hours: WorkingNow | null;
  clock: LogClock;
  endMarks: readonly string[];
  /** What was picked to add up for each value of a column. */
  picks: readonly AmountPick[];
}
/** The log a helper reads: what GET /api/traces is asked with and checked against. */
export interface HelpedLog { source_id: string; run_id: string; trace_count: number; event_count: number; names: readonly string[]; /** Round NL: what the server counted of its columns. */ counts?: readonly ColumnCount[]; }

export type HelpAsked =
  /** `follows`: the server's answer with its cases comes piece by piece, else the helper asks for it. */
  | { log: HelpedLog; follows?: true }
  /** The next bytes of that answer, null after the last. */
  | { piece: ArrayBuffer | null }
  | { settings: number; are: FindingSettings }
  | { ask: number; job: FindingJob; settings: number }
  /** The columns another thread counted for these settings. */
  | { settings: number; columns: unknown }
  /** What a finding is worked out from besides the case table, for a helper that is given no log. */
  | { settings: number; job: FindingJob; given: unknown }
  /** The cases as numbers in a row, for a helper that is given no log. */
  | { settings: number; table: SentCases };
/** Round NQ: a log's cases as typed arrays, without the names of the cases and the dates they are due by, which no finding by them looks at. */
export interface SentCases extends Omit<LogCases, "table"> { count: number; table: Omit<LogCases["table"], "ids" | "dates">; }
const casesToSend = ({ table: { ids, dates: _, ...table }, ...cases }: LogCases): SentCases => ({ ...cases, count: ids.length, table });
/** `ask` -1: the cases could not be read. No answer: the page does it. */
export interface HelpAnswered { ask: number; answer?: { value: unknown } }

/** A smaller log is done before the helpers have read it; of a larger one they would hold too much. */
const FEWEST_EVENTS = 150_000, MOST_EVENTS = 2_000_000;
/**
 * Each holds the cases once more, and with its work 700 MB for a million events: one for a larger log, and none on a machine of less memory (GB, where the browser says).
 * Round NJ: a second one for 940,000 events cost 500 to 700 MB and brought "In short" 0 to 3 s sooner, as the page's own work is what it waits for.
 */
const HELPERS = 2, EVENTS_FOR_TWO = 700_000, FEWEST_CORES = 4, LEAST_MEMORY = 8;
/**
 * Round NQ: a larger log has one helper, which is given its case table and nothing else: typed arrays of 25 bytes an event, outside
 * the 4 GB that all threads of a tab share for their objects. It does what is found in the table alone: with it "In short"
 * on 3.1 million events is there after 72 to 82 s instead of 89 to 95.
 * Round NR: two of them, and the first thing one does is count the columns, from the numbers the page has of their values.
 */
const BY_TABLE: readonly FindingJob[] = ["columns", "pairs", "week", "queues", "growing", "late", "hands"];
/** Round NR: of these the page has read the log's own part, and hands it on: what the columns are counted from, and by what the cases are told apart where two things come together. */
const FROM_PAGE: readonly FindingJob[] = ["columns", "pairs"];
/** Helpers with nothing to do let go of their cases after this (ms). */
const IDLE_MS = 8_000;
/** And are done, as far as anyone can tell, after this. */
const SOON_MS = 1_000;
/** Round NR: helpers of a very large log, which start once the page has its table, are waited for this long. */
const COMING_MS = 10_000;

let start: (() => HelperThread) | null = null, fewest = FEWEST_EVENTS;
/** Set once by the page (main.tsx): how a helper is started, and whether this machine has room for them. */
export function useFindingHelpers(starter: (() => HelperThread) | null, { cores, memory = LEAST_MEMORY, fewestEvents = FEWEST_EVENTS }: { cores: number; memory?: number; fewestEvents?: number }): void {
  crew?.letGo();
  start = cores >= FEWEST_CORES && memory >= LEAST_MEMORY ? starter : null;
  fewest = fewestEvents;
}

/** One finding asked for: `over` settles once it is answered or given up. */
interface Ask { job: FindingJob; settings: number; answer: { value: unknown } | null; settled: boolean; over: Promise<void>; settle: (answer: { value: unknown } | null) => void; }
interface Helper { thread: HelperThread; /** The settings it has the case table for. */ tables: Set<number>; doing: { number: number; ask: Ask } | null; told: Set<number>; columns: Set<number>; }

const BY_CASES: readonly FindingJob[] = ["snapshots", "repeats", "looks", "unordered", "bursts", "rounds"];
/** What each helper does first; one without work takes the other's. Round NL: how long the steps take comes after what needs no columns: with their values numbered (event-codes.ts) it takes half as long. */
const FIRST: readonly (readonly FindingJob[])[] = [["cases", ...BY_CASES, "columns", "week", "people", "hands", "through", "late", "queues", "steps", "longer", "outcomes", "combined"], ["columns", "waits", "outcomes", "combined", "longer", ...BY_CASES, "people", "hands", "through", "late", "queues"]];
/** Round NP: and one alone: the columns first, which the Event log shows as a table and most of the others go by. */
const ALONE: readonly FindingJob[] = ["columns", ...FIRST[0].filter((job) => job !== "columns")];
const countedAlike = ({ hours, picks }: Pick<FindingSettings, "hours" | "picks">) => JSON.stringify([hours, picks]);
/** What begins at once, and what goes by the columns and begins once they are counted. */
const AHEAD: readonly FindingJob[] = ["through", "week", "steps", "late", "queues", "people", "hands"], AFTER_COLUMNS: readonly FindingJob[] = ["outcomes", "combined", "longer", "waits"];
/** Those that go by the columns, or are found sooner with them. */
const WITH_COLUMNS: readonly FindingJob[] = [...AFTER_COLUMNS, "steps"];

/** The helpers of one log. */
class Crew {
  private helpers: Helper[] = [];
  private waiting: Ask[] = [];
  private asks = new Map<string, Ask>();
  private known: { key: string; are: FindingSettings; columns: unknown }[] = [];
  private idle: ReturnType<typeof setTimeout> | undefined;
  private count = 0;
  private broken = false;
  /** Whether no helper has read the cases yet. */
  private reading = false;
  /** Round NP: whether the page is handing on what it reads. */
  private handing = false;
  /** Whether they were given the cases as the page read them, and have them when it does. */
  along = false;
  /** The settings by which the page counts the columns, or did. */
  private byPage = new Set<number>();
  private ends: (() => void)[] = [];
  /** The case tables to hand on, by the settings they are asked about with. */
  private tables = new Map<number, LogCases>();
  /** What is handed on of the log for a finding, until a helper has it. */
  private given = new Map<Ask, unknown>();

  constructor(public log: HelpedLog) {}

  /** Whether its helper goes by the case table: the log is too large for one that reads the cases. */
  byTable(): boolean { return this.log.event_count > MOST_EVENTS; }

  /** Starts the helpers, which begin to read the cases (`follows`: those the page gives them, see `give`). */
  hire(follows = false): boolean {
    if (this.broken || !start) return false;
    const byTable = this.byTable();
    try {
      if (!this.helpers.length) this.reading = !byTable;
      while (this.helpers.length < (this.log.event_count > EVENTS_FOR_TWO && !byTable ? 1 : HELPERS)) {
        const thread = start(), helper: Helper = { thread, tables: new Set(), doing: null, told: new Set(), columns: new Set() };
        thread.onmessage = ({ data }: MessageEvent) => this.take(helper, data as HelpAnswered);
        thread.onerror = thread.onmessageerror = (event: Event) => { event.preventDefault(); this.fail((event as ErrorEvent).message ?? event.type); };
        this.helpers.push(helper);
        if (!byTable) thread.postMessage({ log: this.log, ...(follows ? { follows } : {}) } satisfies HelpAsked);
      }
      if (!this.broken) this.handing = this.along = follows;
    } catch (error) { this.fail(String(error)); return false; }
    this.rest();
    return true;
  }

  /** The next bytes of the server's answer, null after the last: only good until this returns, so each helper gets a copy. */
  give(piece: Uint8Array | null): void {
    for (const { thread } of this.helpers) if (piece) { const { buffer } = piece.slice(); thread.postMessage({ piece: buffer } satisfies HelpAsked, [buffer]); } else thread.postMessage({ piece: null } satisfies HelpAsked);
    if (!piece) { this.handing = false; this.rest(); }
  }
  /** Whether they were started for this log before its cases were read. */
  reads({ source_id, run_id }: HelpedLog): boolean { return this.along && this.helpers.length > 0 && this.log.source_id === source_id && this.log.run_id === run_id; }

  /** The number of these settings: helpers are told them once. */
  private settingsOf(are: FindingSettings): number {
    const key = JSON.stringify([are.names, are.logSpan, are.hours, are.endMarks, are.picks]);
    const place = this.known.findIndex((other) => other.key === key && sameClock(other.are.clock, are.clock));
    return place >= 0 ? place : this.known.push({ key, are, columns: undefined }) - 1;
  }

  /** The finding as asked before, or put in line now; null without helpers. `hires`: starts them again for it. `cases`: their table, where the asker has it. */
  ask(job: FindingJob, are: FindingSettings, hires = false, cases?: LogCases, given?: unknown): Ask | null {
    const settings = this.settingsOf(are), key = `${settings}/${job}`, known = this.asks.get(key);
    if (cases) this.tables.set(settings, cases);
    if (known) return known;
    if (this.byTable() ? !BY_TABLE.includes(job) || FROM_PAGE.includes(job) && given === undefined || job !== "columns" && !this.tables.has(settings) : job === "pairs") return null;
    if (!(hires ? this.hire() : this.helpers.length)) return null;
    let resolve!: () => void;
    const over = new Promise<void>((done) => { resolve = done; });
    const ask: Ask = { job, settings, answer: null, settled: false, over, settle: (answer) => { if (ask.settled) return; ask.answer = answer; ask.settled = true; resolve(); } };
    this.asks.set(key, ask);
    if (this.byTable() && given !== undefined) this.given.set(ask, given);
    this.waiting.push(ask);
    // Handed out once all that is asked for together is known.
    queueMicrotask(() => this.next());
    return ask;
  }

  /** Takes a finding back that no helper has begun; whether there was one. */
  takeBack(job: FindingJob, are: FindingSettings): boolean {
    const settings = this.settingsOf(are), ask = this.waiting.find((other) => other.job === job && other.settings === settings);
    if (!ask) return false;
    this.waiting = this.waiting.filter((other) => other !== ask);
    ask.settle(null);
    return true;
  }

  /** A finding of the cases alone: it is asked for with the first settings there are. */
  askByCases(job: CasesJob): Ask | null { return this.known.length ? this.ask(job, this.known[0].are) : null; }

  private drop(ask: Ask): void {
    this.waiting = this.waiting.filter((other) => other !== ask);
    for (const [key, other] of this.asks) if (other === ask) this.asks.delete(key);
    ask.settle(null);
  }

  /** The first settings whose columns are those of these ones: they go by how time is counted and what is added up. */
  private columnsBy(settings: number): number {
    const { are } = this.known[settings];
    return this.alike(are.hours, are.clock, are.picks);
  }

  /** The columns of a log (its values with the picked amount), by a helper that is there; null where the log was not asked about in this way. */
  columns(hours: WorkingNow | null, clock: LogClock, picks: readonly AmountPick[]): Ask | null {
    const settings = this.alike(hours, clock, picks);
    return settings < 0 ? null : this.ask("columns", this.known[settings].are);
  }

  /** Round NR: whether they can count the columns from what the page has of them: `numbers` is what it hands on, null where it has to do it itself. */
  countsFrom(): boolean { return this.byTable() && start !== null && !this.broken && this.known.length > 0; }
  columnsFrom(hours: WorkingNow | null, clock: LogClock, picks: readonly AmountPick[], numbers: unknown): Ask | null {
    const counted = this.columnsBy(this.settingsOf({ ...this.known[0].are, hours, clock, picks }));
    return this.ask("columns", this.known[counted].are, true, undefined, numbers);
  }

  /**
   * Round NI: whether the page had best count the columns itself: the helpers are still reading the cases, and with every
   * other finding of the page waiting for the columns it had nothing to do for four seconds. They get what it counted.
   */
  leavesColumns(): boolean { return this.reading && !this.along; }
  /** The page counts the columns for these settings, which gives them once it has. */
  pageCounts(hours: WorkingNow | null, clock: LogClock, picks: readonly AmountPick[]): (columns: unknown) => void {
    const settings = this.alike(hours, clock, picks);
    this.byPage.add(settings);
    return (columns) => { if (settings >= 0 && this.helpers.length) this.counted(settings, columns); };
  }
  /** The first settings by which time is counted and amounts are added up like this, -1 where the log was not asked about in this way. */
  private alike(hours: WorkingNow | null, clock: LogClock, picks: readonly AmountPick[]): number {
    const by = countedAlike({ hours, picks });
    return this.known.findIndex(({ are }) => countedAlike(are) === by && sameClock(are.clock, clock));
  }

  /** The columns are counted: what is found by them, for each question asked so far, can be. */
  private counted(settings: number, columns: unknown): void {
    this.known[settings].columns ??= columns;
    this.ahead.forEach((own) => { if (this.columnsBy(own) === settings) this.byColumns(own); });
  }
  private byColumns(settings: number): void { for (const job of AFTER_COLUMNS) this.ask(job, this.known[settings].are); }
  /** The questions the views have asked, by their settings. */
  private ahead = new Set<number>();

  /** Asks for all there is to find; whether anybody finds it. */
  askAll(are: FindingSettings, cases?: LogCases): boolean {
    const settings = this.settingsOf(are), columns = this.columnsBy(settings);
    this.ahead.add(settings);
    // With other settings than before, what nobody has begun with those is not asked for any more.
    for (const old of this.waiting.filter((other) => other.settings !== settings && other.settings !== columns && !BY_CASES.includes(other.job))) this.drop(old);
    const asked = (this.byTable() ? BY_TABLE : AHEAD).map((job) => this.ask(job, are, true, cases));
    // Those the page counts are taken once they are there.
    if (this.known[columns].columns !== undefined || !this.reading && !this.byPage.has(columns) && this.ask("columns", this.known[columns].are)?.answer) this.byColumns(settings);
    return asked.some((ask) => ask !== null);
  }

  private next(): void {
    this.helpers.forEach((helper, place) => {
      if (helper.doing || !this.waiting.length) return;
      const ask = (this.byTable() ? BY_TABLE : this.helpers.length === 1 ? ALONE : FIRST[place]).map((job) => this.waiting.find((other) => other.job === job)).find((found) => found) ?? this.waiting[this.waiting.length - 1];
      this.waiting = this.waiting.filter((other) => other !== ask);
      const number = this.count++, { are } = this.known[ask.settings], counted = this.columnsBy(ask.settings), { columns } = this.known[counted];
      if (!helper.told.has(ask.settings)) { helper.told.add(ask.settings); helper.thread.postMessage({ settings: ask.settings, are } satisfies HelpAsked); }
      if (columns !== undefined && WITH_COLUMNS.includes(ask.job) && !helper.columns.has(counted)) { helper.columns.add(counted); helper.thread.postMessage({ settings: ask.settings, columns } satisfies HelpAsked); }
      if (this.given.has(ask)) { helper.thread.postMessage({ settings: ask.settings, job: ask.job, given: this.given.get(ask) } satisfies HelpAsked); this.given.delete(ask); }
      if (this.byTable() && ask.job !== "columns" && !helper.tables.has(ask.settings)) { helper.tables.add(ask.settings); helper.thread.postMessage({ settings: ask.settings, table: casesToSend(this.tables.get(ask.settings)!) } satisfies HelpAsked); }
      helper.doing = { number, ask };
      helper.thread.postMessage({ ask: number, job: ask.job, settings: ask.settings } satisfies HelpAsked);
    });
    this.rest();
  }

  private take(helper: Helper, { ask: number, answer }: HelpAnswered): void {
    if (number < 0) { this.fail("the cases could not be read"); return; }
    if (helper.doing?.number !== number) return;
    const { ask } = helper.doing;
    helper.doing = null;
    this.reading = false;
    if (ask.job === "columns" && answer) { helper.columns.add(ask.settings); this.counted(ask.settings, answer.value); }
    ask.settle(answer ?? null);
    this.next();
  }

  private resting = () => !this.handing && !this.waiting.length && this.helpers.every(({ doing }) => !doing);
  /** Lets the helpers go once they have had nothing to do for a while; what they answered is kept. */
  private rest(): void {
    clearTimeout(this.idle);
    if (this.helpers.length && this.resting()) this.idle = setTimeout(() => { this.over(); this.idle = setTimeout(() => this.letGo(), IDLE_MS - SOON_MS); }, SOON_MS);
  }
  private over(): void { const ends = this.ends; this.ends = []; for (const end of ends) end(); }
  /** Once the helpers have had nothing to do for a moment, or are gone; null where they are gone already. */
  done(): Promise<void> | null {
    if (!this.helpers.length && !this.coming()) return null;
    const over = new Promise<void>((resolve) => { this.ends.push(resolve); });
    if (!this.helpers.length) setTimeout(() => { if (!this.helpers.length) this.over(); }, COMING_MS);
    return over;
  }
  /** Round NR: whether they are still to be started: the server's work on the models took the processor from the page while the table of 3.1 million events was being counted. */
  private coming(): boolean { return this.countsFrom() && this.asks.size === 0; }

  private fail(why: string): void {
    if (!this.broken) console.warn("What stands out is worked out without helper threads:", why);
    this.broken = true;
    this.letGo();
  }

  /** Ends the helpers; what they have not answered is left to the page. */
  letGo(): void {
    clearTimeout(this.idle);
    const ended = this.helpers, left = [...this.waiting, ...ended.flatMap(({ doing }) => doing ? [doing.ask] : [])];
    this.helpers = [];
    this.given.clear();
    this.handing = false;
    for (const { thread } of ended) thread.terminate();
    for (const ask of left) this.drop(ask);
    this.over();
  }
}

/** One log at a time: another one's helpers are let go. */
let crew: Crew | null = null;
const crews = new WeakMap<readonly Trace[], Crew>();

/** New helpers for a log where they are worth it, let go with `signal`; null without. */
function crewFor(log: HelpedLog, signal: AbortSignal, follows = false): Crew | null {
  if (!start || log.event_count < fewest) return null;
  crew?.letGo();
  const own = crew = new Crew(log);
  // Of a larger log one is started once its case table is there.
  if (log.event_count <= MOST_EVENTS && !own.hire(follows)) return null;
  signal.addEventListener("abort", () => own.letGo(), { once: true });
  return own;
}

/**
 * Round NP: starts helpers for a log whose cases the page is about to read: it gives them the server's answer as it comes
 * (null after the last piece), so that they have the cases when the page has. They asked for them once the page had them,
 * and began 2 to 3 s later on 900,000 events. `stop`: where the page cannot read them. Null where no helper is worth it.
 */
export function helpersAhead(log: HelpedLog, signal: AbortSignal): { give: (piece: Uint8Array | null) => void; stop: () => void } | null {
  const own = log.event_count > MOST_EVENTS ? null : crewFor(log, signal, true);
  return own && { give: (piece) => own.give(piece), stop: () => own.letGo() };
}

/** Lets helpers work on a log whose cases the page has just read: those started before (helpersAhead), or new ones. */
export function helpersFor(traces: readonly Trace[], log: HelpedLog, clock: LogClock, signal: AbortSignal): void {
  const own = crew?.reads(log) ? crew : crewFor(log, signal), setting = workingHours(), hours = workingSchedule(setting, clock);
  if (!own) return;
  crews.set(traces, own);
  // What every view of the cases begins with, and the Event log's table.
  const first: FindingSettings = { names: log.names, logSpan: null, hours: hours && measuredBy(hours.measure)!.setting, clock, endMarks: shownEndMarks(), picks: amountPicks() };
  own.ask("cases", first);
  if (own.along) own.ask("columns", first);
}

/** Round NN: cases shown once more, by the names the backend has them under now: helpers are started again only for what they have not answered yet. */
export function helpersAgain(traces: readonly Trace[], named: Pick<HelpedLog, "source_id" | "run_id">, signal: AbortSignal): void {
  const own = crews.get(traces);
  if (crew !== own) crew?.letGo();
  crew = own ?? null;
  if (!own) return;
  own.letGo();
  own.log = { ...own.log, ...named };
  signal.addEventListener("abort", () => own.letGo(), { once: true });
}

/** Round NI: the steps' names of a log whose columns the page had best count itself, with the amount picked added up, as its helpers would; null where a helper counts them or it has none. */
export function columnsByPage(traces: readonly Trace[], measure: Measure): readonly string[] | null {
  const own = neededNow() ? undefined : crews.get(traces);
  return own?.leavesColumns() && countedBy(traces, measure) ? own.log.names : null;
}

/** The part of a finding's question that is sent. */
export interface HelpWanted { traces: readonly Trace[]; activities: readonly string[]; logSpan?: readonly [number, number] | null; measure?: Measure; /** Their table, where it is there: a helper of a very large log goes by it. */ cases?: LogCases | null; /** Round NR: and by this, where the page has to read a part of it. */ given?: unknown; }

/** How a measure counts time, as it is sent; null where nobody can send it. */
const countedBy = (traces: readonly Trace[], measure: Measure) => measure === calendarSeconds ? { setting: null, clock: logClock(traces) } : measuredBy(measure) ?? null;

/** The settings of a question, or null where its time is counted by a function nobody can send. */
function settingsFor({ traces, activities, logSpan, measure = calendarSeconds }: HelpWanted): FindingSettings | null {
  const by = countedBy(traces, measure);
  return by && { names: activities, logSpan: logSpan ?? null, hours: by.setting, clock: by.clock, endMarks: shownEndMarks(), picks: amountPicks() };
}

/** Lets the helpers of a log, if it has any, begin with all they can find: whether they do. */
export function askAhead(wanted: HelpWanted): boolean {
  const own = crews.get(wanted.traces), settings = own && settingsFor(wanted);
  return settings ? own.askAll(settings, wanted.cases ?? undefined) : false;
}

/** Round NR: whether helpers of this log can begin once they have its case table. */
export const goByTable = (traces: readonly Trace[]): boolean => crews.get(traces)?.countsFrom() ?? false;

/** The helpers' work on the log opened last, while there is some: the models of a log are worked out after it (App.tsx). */
export const helpersDone = (): Promise<void> | null => crew?.done() ?? null;

/** Which of these findings the page had best see to next: one that no helper has begun, which it then does itself, else the first. */
export function nextFinding<T extends FindingJob>(jobs: readonly T[], wanted: HelpWanted): T {
  const own = crews.get(wanted.traces), settings = own && settingsFor(wanted);
  return (settings && jobs.find((job) => own.takeBack(job, settings))) ?? jobs[0];
}

/** The answer to a question asked, once it is there; undefined where the page finds it itself. */
function* answerOf<T>(ask: Ask | null): Slices<T | undefined> {
  while (ask && !ask.settled && !neededNow()) yield ask.over;
  return ask?.answer?.value as T | undefined;
}

/** The columns of a log by value (attributeBreakdownSlices), with the amount picked added up for each, counted by a helper where the log has one (`read`: as it sends them), else by `own`. */
export function* helpedColumns<T, Sent>(traces: readonly Trace[], measure: Measure, read: (sent: Sent) => T, own: () => Slices<T>, send: (columns: T) => Sent, /** What a helper that is given no log counts them from, null where it cannot. */ numbers: (steps: readonly string[]) => Slices<unknown>): Slices<T> {
  const by = neededNow() ? null : countedBy(traces, measure), helpers = by && crews.get(traces);
  if (by && helpers?.leavesColumns()) {
    const give = helpers.pageCounts(by.setting, by.clock, amountPicks()), counted = yield* own();
    give(send(counted));
    return counted;
  }
  if (by && helpers?.countsFrom()) {
    const given = yield* numbers(helpers.log.names), counted = given ? yield* answerOf<Sent>(helpers.columnsFrom(by.setting, by.clock, amountPicks(), given)) : undefined;
    return counted ? read(counted) : yield* own();
  }
  const sent = by && (yield* answerOf<Sent>(crews.get(traces)?.columns(by.setting, by.clock, amountPicks()) ?? null));
  return sent ? read(sent) : yield* own();
}

/** A finding by a helper of the log, where it has one, else (or where the answer is needed at once) by `own`. `clock`: the one it is read on, where the log can be read on another. */
export function* helped<T>(job: FindingJob, wanted: HelpWanted, own: () => Slices<T>, clock?: LogClock): Slices<T> {
  const helpers = neededNow() ? undefined : crews.get(wanted.traces), settings = helpers && settingsFor(wanted);
  return (settings && (!clock || sameClock(clock, settings.clock)) ? yield* answerOf<T>(helpers.ask(job, settings, wanted.given !== undefined, wanted.cases ?? undefined, wanted.given)) : undefined) ?? (yield* own());
}

/** What a notice looks for in the cases, by a helper of the log, where it has one, else by `own`. */
export function* helpedByCases<T>(job: CasesJob, traces: readonly Trace[], own: () => Slices<T>): Slices<T> {
  const ask = neededNow() ? null : crews.get(traces)?.askByCases(job) ?? null, answer = yield* answerOf<T>(ask);
  // Nothing to say is an answer too.
  return ask?.answer ? answer as T : yield* own();
}
