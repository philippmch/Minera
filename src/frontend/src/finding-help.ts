// Round NH: findings of a big log worked out by helper threads beside the page.
//
// What stands out in a log ("In short", Cases by attribute, the report) takes about 20 s of one thread on 940,000 events,
// and all of it was the page's. Two helpers (Web Workers, finding-worker.ts) now read the same cases from the server
// once the page has them, and work out the findings that are plain data: which cases take longer, wait longer, come
// to another end, and at which hours. The page does the rest meanwhile and takes the answers when it comes to them.
// A finding keeps its one function (log-findings.ts and others): `helped` only says who runs it. Without helpers (a
// small log, few cores, little memory, a file opened with its cases in it, a thread that breaks) the page does it all.
// Round NS: they hold the cases as numbers (lean-cases.ts), so that a log of any size has both of them.
import { joinedHalves, type HalfOfColumns } from "./attribute-breakdown";
import { amountPicks, type AmountPick } from "./case-amounts";
import { logClock, sameClock, type LogClock } from "./log-clock";
import { shownEndMarks } from "./end-marks";
import { openKey, shownStillOpen, type StillOpen } from "./still-open";
import { shownTimeColumns, type TimeColumns } from "./time-columns";
import type { ColumnCount } from "./event-codes";
import { calendarSeconds } from "./calendar-seconds";
import { expected, inSlices, neededNow, wholly, type Slices } from "./slices";
import { tableToSend, takeEndings, type SentEndings, type SentTable } from "./sent-table";
import type { HelperThread } from "./table-work";
import type { ReportRequest } from "./report-findings";
import type { Measure } from "./timing-overview";
import type { Trace } from "./types";
import { measuredBy, workingHours, workingSchedule, type WorkingNow } from "./working-hours";

/** What the notices above the Event log look for (each notice's own function): it depends on the cases alone. */
export type CasesJob = "snapshots" | "repeats" | "looks" | "unordered" | "bursts" | "rounds";
/** Findings a helper can work out (`cases`: nothing yet, but what the others begin with); each with what it says in log-findings.ts, week-times.ts, late-outcomes.ts, skipped-steps.ts, resource-work.ts and resource-waits.ts. */
/** Round OV: "columns1" and "columns2" are the halves of "columns". Round PD: "ends" is no finding, but which cases still run or stopped early, which nearly all others and the page begin with. */
export type FindingJob = "cases" | "ends" | "columns" | "columns1" | "columns2" | "longer" | "through" | "waits" | "outcomes" | "said" | "combined" | "numbers" | "own" | "steps" | "week" | "late" | "skipped" | "queues" | "growing" | "people" | "hands" | "changes" | CasesJob | ProcessJob;
/** Round SQ: all that stands out in one of the processes of a log by itself, the one with the most cases first (each-process.ts). */
export type ProcessJob = `process${number}`;
const ofProcess = (job: FindingJob): job is ProcessJob => job.startsWith("process");

/** What a finding depends on besides the cases, as it can be sent. */
export interface FindingSettings {
  names: readonly string[];
  logSpan: readonly [number, number] | null;
  /** The working hours durations count, on the log's clock; null for the calendar. */
  hours: WorkingNow | null;
  clock: LogClock;
  endMarks: readonly string[];
  /** Round LM-C299: the cases with steps nobody has done yet; what goes by the ends goes by them. */
  stillOpen?: StillOpen | null;
  /** What was picked to add up for each value of a column. */
  picks: readonly AmountPick[];
  /** Round LM-C235: the reader's own columns that are a time, or told by one: the same for all that is asked of a log read once. */
  timed?: TimeColumns;
  /** Round PD: who is no member of the staff, for "hands" alone. */
  who?: WhoElse | null;
  /** Round SQ: what else a report on one process is asked with, for those alone. */
  report?: ProcessSettings;
  /** Round TC: a finding among the cases of one process alone, by its place (each-process.ts). */
  process?: number;
}
/** Round SQ: the targets and rules cases should keep, and what else of a ReportRequest can be sent. */
export type ProcessSettings = Pick<ReportRequest, "working" | "targets" | "rules" | "systemMarks" | "stoppedFiltered" | "allCases"> & { dataset: string };
/** Round PD: the systems and those outside among who does the steps, and of them the systems (names in small letters, in order); null where all are staff. Without them a helper found out for whom the cases wait as if all were, and the page did it once more. */
export interface WhoElse { apart: readonly string[]; systems: readonly string[]; }
/** The log a helper reads: what GET /api/traces is asked with and checked against. */
export interface HelpedLog { source_id: string; run_id: string; trace_count: number; event_count: number; names: readonly string[]; /** Round NL: what the server counted of its columns. */ counts?: readonly ColumnCount[]; /** Round LM-C251: what the column of the cases' owners is called (owner-key.ts). */ owner?: string; }

export type HelpAsked =
  /** `follows`: the server's answer with its cases comes piece by piece, else the helper asks for it. */
  | { log: HelpedLog; follows?: true }
  /** The next bytes of that answer, null after the last. */
  | { piece: ArrayBuffer | null }
  | { settings: number; are: FindingSettings }
  | { ask: number; job: FindingJob; settings: number }
  /** The columns another thread counted for these settings. */
  | { settings: number; columns: unknown }
  /** Round PC: the cases as the page put them into a table, and which of them still run or stopped early (sent-table.ts). */
  | { settings: number; table: SentTable }
  | { settings: number; endings: SentEndings }
  /** Round SQ: to leave off with the process it is at, as there is something else to do. */
  | { stop: number }
  /** Round TC: the answer to what this helper offered (HelpOffered), by its number; none where it has to find it itself. */
  | { given: number; answer?: { value: unknown } };
/** `ask` -1: the cases could not be read. No answer: the page does it. */
/** Round SQ: `stopped`: it left off, as it was told to, and goes on from there when it is asked again. */
export interface HelpAnswered { ask: number; answer?: { value: unknown }; stopped?: true; offered?: HelpOffered }
/** Round TC: a finding of the process a helper is at, for another one with nothing else to do; `back`: it has nothing else left itself, and takes it back unless it is begun. */
export type HelpOffered = { offer: number; job: FindingJob; are: FindingSettings } | { back: number };

/** A smaller log is done before the helpers have read it. */
const FEWEST_EVENTS = 150_000;
/**
 * Each holds the cases once more, in some 70 to 200 bytes an event outside the memory all threads of a tab share for their objects; none on a machine of less memory (GB, where the browser says).
 * Four threads at once are no quicker than three on four cores: a third helper from eight on.
 */
const HELPERS = 2, CORES_FOR_THREE = 8, FEWEST_CORES = 4, LEAST_MEMORY = 8;
/** Helpers with nothing to do let go of their cases after this (ms). Round OB: of a log of a million events two hold a quarter of a gigabyte, and whoever looks at it presses something again: they stay a minute. */
const IDLE_MS = 8_000, IDLE_MS_SMALLER = 60_000, SMALLER = 1_500_000;
/** And are done, as far as anyone can tell, after this. */
const SOON_MS = 1_000;

let start: (() => HelperThread) | null = null, fewest = FEWEST_EVENTS, most = HELPERS;
/** Set once by the page (main.tsx): how a helper is started, and whether this machine has room for them. */
export function useFindingHelpers(starter: (() => HelperThread) | null, { cores, memory = LEAST_MEMORY, fewestEvents = FEWEST_EVENTS }: { cores: number; memory?: number; fewestEvents?: number }): void {
  crew?.letGo();
  start = cores >= FEWEST_CORES && memory >= LEAST_MEMORY ? starter : null;
  fewest = fewestEvents;
  most = cores >= CORES_FOR_THREE ? HELPERS + 1 : HELPERS;
}

/** One finding asked for: `over` settles once it is answered or given up. */
interface Ask { job: FindingJob; settings: number; answer: { value: unknown } | null; settled: boolean; over: Promise<void>; settle: (answer: { value: unknown } | null) => void; }
interface Helper { thread: HelperThread; doing: { number: number; ask: Ask; /** Round SQ: whether it was told to leave off. */ stopping?: true } | null; told: Set<number>; columns: Set<number>; /** Round PC: whether it has the case table, and by which settings the cases' ends. */ table: boolean; endings: Set<number>; /** Round TC: what it offered, by its number. */ offers: Map<number, Ask>; }

const BY_CASES: readonly FindingJob[] = ["snapshots", "repeats", "looks", "unordered", "bursts", "rounds"];
/** Round OV: a log of this many events has its columns counted in two halves, by two helpers at once (halfOfColumnsSlices); a smaller one is done before that is worth its messages. */
const HALVED = 300_000, HALVES: readonly FindingJob[] = ["columns1", "columns2"];
/**
 * What each helper does first; one without work takes the other's. Round PC: what takes long comes before what is soon found, so that
 * all of them end together: "numbers" was begun last of all, and the page and the other helper waited up to 5 s for it. The first two are lines of "In short" on most logs.
 */
const LONG_FIRST: readonly FindingJob[] = ["longer", "outcomes", "numbers", "combined", "week", "queues", "hands", "own", "steps", "said", "late", "people", "growing", "through", "skipped"];
const FIRST: readonly (readonly FindingJob[])[] = [["columns2", "ends", "cases", ...BY_CASES, "columns", "columns1", ...LONG_FIRST], ["columns", "columns1", "columns2", "ends", "changes", "combined", "waits", ...LONG_FIRST, ...BY_CASES], ["ends", "changes", "week", ...LONG_FIRST, ...BY_CASES]];
/**
 * Round OB: what is found whatever is said of the log: with a step marked as an end or other working hours all
 * was found anew, also what cannot come out otherwise. Every finding goes by the steps' names, the log's span, its clock and the amounts picked.
 */
export const WHATEVER: Partial<Record<FindingJob, readonly ("hours" | "endMarks")[]>> = {
  cases: ["hours", "endMarks"], people: ["hours", "endMarks"], columns: ["endMarks"], columns1: ["endMarks"], columns2: ["endMarks"], waits: ["endMarks"], queues: ["endMarks"], growing: ["endMarks"], numbers: ["endMarks"], own: ["endMarks"],
};
/** What the answer to a question depends on, as a text; the clock apart. */
const goesBy = ({ names, logSpan, hours, endMarks, stillOpen, picks, who, report, process }: FindingSettings, job: FindingJob): string =>
  JSON.stringify([process ?? null, ofProcess(job) && (report ?? null), names, logSpan, job === "ends" || picks, job === "hands" && (who ?? null), WHATEVER[job]?.includes("hours") || hours, WHATEVER[job]?.includes("endMarks") || [endMarks, openKey(stillOpen)]]);
const countedAlike = ({ hours, picks }: Pick<FindingSettings, "hours" | "picks">) => JSON.stringify([hours, picks]);
/** What begins at once, and what goes by the columns and begins once they are counted. */
const AHEAD: readonly FindingJob[] = ["through", "week", "steps", "late", "queues", "growing", "people", "hands", "skipped"], AFTER_COLUMNS: readonly FindingJob[] = ["changes", "outcomes", "said", "combined", "longer", "waits", "numbers", "own"];
/** Those that go by the columns, or are found sooner with them. */
const WITH_COLUMNS: readonly FindingJob[] = [...AFTER_COLUMNS, "steps"];
/** Round PC: those that need no table of the cases, nor which of them still run: a helper does them while the page is at that. */
const WITHOUT_TABLE: readonly FindingJob[] = ["columns", "columns1", "columns2", ...BY_CASES, "waits", "people"];
/** Round PD: and what they do while one of them is at the cases' ends. */
const BEFORE_ENDS: readonly FindingJob[] = [...WITHOUT_TABLE, "ends", "cases"];
/** How long the page waits to be asked for the ends of a log's cases (ms), which the views that need them do as they appear. */
const ASKED_WITHIN = 500;

/** The helpers of one log. */
class Crew {
  private helpers: Helper[] = [];
  private waiting: Ask[] = [];
  private asks = new Map<string, Ask>();
  private known: { key: string; are: FindingSettings; columns: unknown }[] = [];
  private idle: ReturnType<typeof setTimeout> | undefined;
  private count = 0;
  private broken = false;
  /** Round PE: the name under which the backend refused the cases: another filter was set meanwhile. They are asked for again once these cases are shown again, under another name; helpers were given up for them for good. */
  private refused: string | null = null;
  /** Whether no helper has read the cases yet. */
  private reading = false;
  /** Round NP: whether the page is handing on what it reads. */
  private handing = false;
  /** Whether they were given the cases as the page read them, and have them when it does. */
  along = false;
  /** The settings by which the page counts the columns, or did. */
  private byPage = new Set<number>();
  private ends: (() => void)[] = [];
  /** Whether they have had nothing to do for a moment already. */
  private idling = false;

  /** The log's cases, once the page has them. */
  traces: readonly Trace[] | null = null;
  /** Round PC: the case table and, by the settings, the cases' ends, as the page worked them out; while it is `making` them the helpers do what needs neither. */
  private table: SentTable | null = null;
  private endings = new Map<number, SentEndings>();
  private making = 0;
  /** Round PD: ends what the page waits for the cases' ends. */
  private there: (() => void) | null = null;
  private notAsked: ReturnType<typeof setTimeout> | undefined;

  constructor(public log: HelpedLog) {}

  /** Starts the helpers, which begin to read the cases (`follows`: those the page gives them, see `give`). */
  hire(follows = false): boolean {
    if (this.broken || !start || this.refused === this.log.source_id) return false;
    // Round OR: those there are already go on as they began: asked for a finding while they still read, they were taken for ones that had started late, and the page counted all columns beside them.
    if (this.helpers.length) { this.rest(); return true; }
    try {
      this.reading = true;
      while (this.helpers.length < most) {
        const thread = start(), helper: Helper = { thread, doing: null, told: new Set(), columns: new Set(), table: false, endings: new Set(), offers: new Map() };
        thread.onmessage = ({ data }: MessageEvent) => this.take(helper, data as HelpAnswered);
        thread.onerror = thread.onmessageerror = (event: Event) => { event.preventDefault(); this.fail((event as ErrorEvent).message ?? event.type); };
        this.helpers.push(helper);
        thread.postMessage({ log: this.log, ...(follows ? { follows } : {}) } satisfies HelpAsked);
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
    const key = JSON.stringify([are.names, are.logSpan, are.hours, are.endMarks, openKey(are.stillOpen), are.picks, are.who ?? null, are.report ?? null, are.process ?? null]);
    const place = this.known.findIndex((other) => other.key === key && sameClock(other.are.clock, are.clock));
    return place >= 0 ? place : this.known.push({ key, are, columns: undefined }) - 1;
  }

  /** The first settings with which this finding is the same. */
  private settingsFor(job: FindingJob, are: FindingSettings): number {
    const own = this.settingsOf(are), by = goesBy(are, job);
    return this.known.findIndex((other, place) => place === own || sameClock(other.are.clock, are.clock) && goesBy(other.are, job) === by);
  }

  /** The finding as asked before, or put in line now; null without helpers. `hires`: starts them again for it. */
  ask(job: FindingJob, are: FindingSettings, hires = false): Ask | null {
    const settings = this.settingsFor(job, are), key = `${settings}/${job}`, known = this.asks.get(key);
    if (known) return known;
    if (!(hires ? this.hire() : this.helpers.length)) return null;
    let resolve!: () => void;
    const over = new Promise<void>((done) => { resolve = done; });
    const ask: Ask = { job, settings, answer: null, settled: false, over, settle: (answer) => { if (ask.settled) return; ask.answer = answer; ask.settled = true; resolve(); } };
    this.asks.set(key, ask);
    if (job === "columns" && this.traces && this.helpers.length > 1 && this.log.event_count >= HALVED) { void this.inHalves(ask, are); return ask; }
    this.waiting.push(ask);
    // Handed out once all that is asked for together is known.
    queueMicrotask(() => this.next());
    return ask;
  }

  /** Round OV: the columns by two helpers at once, put together by the page. */
  private async inHalves(ask: Ask, are: FindingSettings): Promise<void> {
    const halves = HALVES.map((job) => this.ask(job, are)!);
    await Promise.all(halves.map(({ over }) => over));
    const values = halves.map(({ answer }) => answer?.value as HalfOfColumns | undefined);
    // They stay with the whole.
    for (const half of halves) this.drop(half);
    const whole = values.some((value) => !value) ? undefined : await inSlices(joinedHalves(this.traces!, values as HalfOfColumns[]), undefined, undefined, "first").catch(() => undefined);
    if (whole === undefined) { this.drop(ask); return; }
    this.counted(ask.settings, whole);
    ask.settle({ value: whole });
  }

  /** Round PC: whether a helper has found this. */
  answered(job: FindingJob, are: FindingSettings): boolean { return this.asks.get(`${this.settingsFor(job, are)}/${job}`)?.answer != null; }

  /** Takes a finding back that no helper has begun; whether there was one. */
  takeBack(job: FindingJob, are: FindingSettings): boolean {
    const settings = this.settingsFor(job, are), ask = this.waiting.find((other) => other.job === job && other.settings === settings);
    if (!ask) return false;
    this.waiting = this.waiting.filter((other) => other !== ask);
    ask.settle(null);
    return true;
  }

  /** A finding of the cases alone: it is asked for with the first settings there are. */
  askByCases(job: CasesJob): Ask | null { return this.known.length ? this.ask(job, this.known[0].are) : null; }

  /** Round PC: works out here, before all else but the first lines, what the page and each helper begin with. */
  private make<T>(work: Slices<T>, signal: AbortSignal | undefined, keep: (made: T) => void): void {
    this.making++;
    // What goes wrong with it goes wrong where it is asked for too.
    inSlices(work, signal, undefined, "next").then(keep, () => undefined).finally(() => { this.making--; if (this.helpers.length) this.next(); });
  }
  makeTable(traces: readonly Trace[], signal: AbortSignal): void { this.make(tableToSend({ traces, names: this.log.names }), signal, (table) => { this.table = table; }); }
  /**
   * Round PD: from now on the page leaves the cases' ends to the helpers, before any view has begun with them. Working them
   * out was the longest of all the page did for a big log's panels, while a helper had nothing to do but to wait for them.
   */
  expectEnds(traces: readonly Trace[]): void { this.there = expected(traces); this.notAsked = setTimeout(() => this.endsThere(), ASKED_WITHIN); }
  private endsThere(): void { clearTimeout(this.notAsked); this.there?.(); this.there = null; }
  private askEnds(are: FindingSettings, traces: readonly Trace[], measure: Measure): void {
    const before = this.there;
    this.there = expected(traces);
    clearTimeout(this.notAsked);
    before?.();
    const own = this.there, ask = this.ask("ends", are);
    const over = () => {
      const endings = ask?.answer?.value as SentEndings | undefined;
      // A step marked as an end meanwhile: these are not the ends the views ask for now.
      if (endings && are.endMarks.join("\u0000") === shownEndMarks().join("\u0000") && openKey(are.stillOpen) === openKey(shownStillOpen())) wholly(takeEndings({ traces, names: are.names, logSpan: are.logSpan, measure }, endings));
      own();
      if (this.there === own) this.there = null;
    };
    if (ask && !ask.settled) void ask.over.then(over); else over();
  }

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
    return this.known.findIndex(({ are }) => are.process === undefined && countedAlike(are) === by && sameClock(are.clock, clock));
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
  askAll(are: FindingSettings, measure: Measure): boolean {
    const settings = this.settingsOf(are), columns = this.columnsBy(settings);
    if (this.traces && this.helpers.length && !this.ahead.has(settings) && !this.endings.has(this.settingsFor("ends", are))) this.askEnds(are, this.traces, measure);
    this.ahead = new Set([settings]);
    // With other settings than before, what nobody has begun with those is not asked for any more.
    const over = (ask: Ask) => { const { job, settings: by } = ask; return this.isPart(ask) ? goesBy({ ...this.known[by].are, process: undefined, logSpan: are.logSpan }, "changes") !== goesBy(are, "changes") : ofProcess(job) ? goesBy(this.known[by].are, "changes") !== goesBy(are, "changes") : by !== this.settingsFor(job, are) && by !== columns && !BY_CASES.includes(job); };
    for (const old of [...this.waiting, ...this.helpers.flatMap(({ doing }) => doing && this.canWait(doing.ask) ? [doing.ask] : [])].filter(over)) this.drop(old);
    const asked = AHEAD.map((job) => this.ask(job, are, true));
    // Those the page counts are taken once they are there.
    if (this.known[columns].columns !== undefined || !this.reading && !this.byPage.has(columns) && this.ask("columns", this.known[columns].are)?.answer) this.byColumns(settings);
    return asked.some((ask) => ask !== null);
  }

  /** Round TC: whether it is a finding of one process alone, which somebody is at. */
  private isPart = ({ settings }: Ask): boolean => this.known[settings].are.process !== undefined;
  /** Whether all else comes before it. */
  private canWait = (ask: Ask): boolean => ofProcess(ask.job) || this.isPart(ask);

  /** A helper has a finding of its process for another one, or wants it back. */
  private offered(helper: Helper, said: HelpOffered): void {
    if ("back" in said) { const ask = helper.offers.get(said.back); if (ask) this.giveBack(ask); return; }
    const ask = this.ask(said.job, said.are), give = () => helper.thread.postMessage({ given: said.offer, ...(ask?.answer ? { answer: ask.answer } : {}) } satisfies HelpAsked);
    if (!ask) { give(); return; }
    helper.offers.set(said.offer, ask);
    void ask.over.then(() => { helper.offers.delete(said.offer); give(); });
  }
  /** Gives a finding back that nobody has begun. */
  giveBack(ask: Ask): void { if (this.waiting.includes(ask)) this.drop(ask); }

  private next(): void {
    this.helpers.forEach((helper, place) => {
      const jobs = this.making ? WITHOUT_TABLE : this.waiting.some(({ job }) => job === "ends") || this.helpers.some(({ doing }) => doing?.ask.job === "ends") ? BEFORE_ENDS : null, open = jobs ? this.waiting.filter(({ job }) => jobs.includes(job)) : this.waiting;
      if (helper.doing || !open.length) return;
      const first = open.filter((other) => !this.canWait(other)), ask = FIRST[place].map((job) => first.find((other) => other.job === job)).find((found) => found) ?? first.at(-1) ?? open.find(this.isPart) ?? open[0];
      this.waiting = this.waiting.filter((other) => other !== ask);
      const number = this.count++, { are } = this.known[ask.settings], part = this.isPart(ask), counted = part ? ask.settings : this.columnsBy(ask.settings), { columns } = this.known[counted];
      if (!helper.told.has(ask.settings)) { helper.told.add(ask.settings); helper.thread.postMessage({ settings: ask.settings, are } satisfies HelpAsked); }
      if (columns !== undefined && WITH_COLUMNS.includes(ask.job) && !helper.columns.has(counted)) { helper.columns.add(counted); helper.thread.postMessage({ settings: ask.settings, columns } satisfies HelpAsked); }
      if (!part && !WITHOUT_TABLE.includes(ask.job)) {
        const ends = this.settingsFor("ends", are), endings = this.endings.get(ends);
        if (this.table && !helper.table) { helper.table = true; helper.thread.postMessage({ settings: ask.settings, table: this.table } satisfies HelpAsked); }
        if (endings && !helper.endings.has(ends)) { helper.endings.add(ends); helper.thread.postMessage({ settings: ask.settings, endings } satisfies HelpAsked); }
      }
      helper.doing = { number, ask };
      helper.thread.postMessage({ ask: number, job: ask.job, settings: ask.settings } satisfies HelpAsked);
    });
    // Round SQ: a process takes up to ten seconds, and all that is asked for is wanted before it.
    let wanted = this.waiting.filter((ask) => !this.canWait(ask)).length;
    for (const { thread, doing } of this.helpers) if (doing && this.canWait(doing.ask) && !doing.stopping && (doing.ask.settled || wanted-- > 0)) { doing.stopping = true; thread.postMessage({ stop: doing.number } satisfies HelpAsked); }
    this.rest();
  }

  private take(helper: Helper, { ask: number, answer, stopped, offered }: HelpAnswered): void {
    if (offered) { this.offered(helper, offered); return; }
    if (number < 0) { this.refused = this.log.source_id; this.letGo(); return; }
    if (helper.doing?.number !== number) return;
    const { ask } = helper.doing;
    helper.doing = null;
    this.reading = false;
    if (stopped && !ask.settled) { this.waiting.unshift(ask); this.next(); return; }
    if (ask.job === "columns" && answer) { helper.columns.add(ask.settings); this.counted(ask.settings, answer.value); }
    if (ask.job === "ends" && answer) { helper.endings.add(ask.settings); this.endings.set(ask.settings, answer.value as SentEndings); }
    ask.settle(answer ?? null);
    this.next();
  }

  private resting = () => !this.handing && this.waiting.every(this.canWait) && this.helpers.every(({ doing }) => !doing || this.canWait(doing.ask));
  /** Round SQ: whether one of them is at a process: the models of the log need not wait for that, but the helpers stay. */
  private atProcess = () => this.waiting.length > 0 || this.helpers.some(({ doing }) => doing);
  /** Lets the helpers go once they have had nothing to do for a while; what they answered is kept. */
  private rest(): void {
    clearTimeout(this.idle);
    this.idling = false;
    if (this.helpers.length && this.resting()) this.idle = setTimeout(() => { this.over(); if (!this.atProcess()) this.idle = setTimeout(() => this.letGo(), (this.log.event_count < SMALLER ? IDLE_MS_SMALLER : IDLE_MS) - SOON_MS); }, SOON_MS);
  }
  private over(): void { this.idling = true; const ends = this.ends; this.ends = []; for (const end of ends) end(); }
  /** Once the helpers have had nothing to do for a moment, or are gone; null where that is so already. */
  done(): Promise<void> | null {
    return this.helpers.length && !this.idling ? new Promise<void>((resolve) => { this.ends.push(resolve); }) : null;
  }

  private fail(why: string): void {
    if (!this.broken) console.warn("What stands out is worked out without helper threads:", why);
    this.broken = true;
    this.letGo();
  }

  /** Ends the helpers; what they have not answered is left to the page. */
  letGo(): void {
    clearTimeout(this.idle);
    this.endsThere();
    const ended = this.helpers, left = [...this.waiting, ...ended.flatMap(({ doing }) => doing ? [doing.ask] : [])];
    this.helpers = [];
    this.handing = false;
    for (const { thread } of ended) thread.terminate();
    for (const ask of left) this.drop(ask);
    this.over();
  }
}

/** What takes long first: as measured on the largest process of a million invoices. */
const PARTS: readonly FindingJob[] = ["combined", "changes", "waits", "week", "outcomes", "hands", "longer", "skipped", "late", "people", "queues", "growing", "numbers", "through", "steps", "own", "said"];
/** Gives one finding away: `answer` gets what was found, or nothing. What it returns takes it back, unless it is begun. */
type GiveAway = (job: FindingJob, are: FindingSettings, answer: (found: { value: unknown } | null) => void) => () => void;
interface Given { by: string; clock: LogClock; answer: { value: unknown } | null; settled: boolean; over: Promise<void>; back: () => void; }

/**
 * Round TC: the findings of one process, shared between whoever is at it and the helper threads that have nothing else to do. Where
 * one process holds most of a log one helper was at it alone for twenty seconds, while the other looked on; and for a filtered log
 * both did, as only the page has the cases the filter leaves out. Whoever is at the process keeps the list, takes what is
 * longest itself, and has `most` others under way meanwhile.
 */
class Sharing {
  private open: FindingJob[] = [];
  private are: FindingSettings | null = null;
  private given = new Map<FindingJob, Given>();
  constructor(private most: number, private process: number, private giveAway: GiveAway) {}

  /** Gives some away before whoever is at the process has got ready for any itself: what there is to find is known, and the others have as much to get ready. */
  begin(are: FindingSettings): void {
    if (this.are) return;
    this.are = { ...are, process: this.process };
    this.open = [...PARTS];
    this.offer();
  }
  /** Which of these to see to next: one that is there, else the longest nobody has begun, else one that is waited for. */
  next<T extends FindingJob>(jobs: readonly T[], are: FindingSettings): T {
    this.are = { ...are, process: this.process };
    const there = jobs.find((job) => this.given.get(job)?.settled);
    this.open = PARTS.filter((job) => jobs.includes(job as T) && !this.given.has(job));
    const own = there ?? this.open.shift() as T | undefined;
    this.offer();
    if (own) return own;
    for (const job of jobs) this.given.get(job)?.back();
    return jobs[0];
  }
  private offer(): void {
    while (this.open.length && [...this.given.values()].filter(({ settled }) => !settled).length < this.most) {
      const job = this.open.shift()!, are = this.are!;
      let over!: () => void;
      const own: Given = { by: goesBy(are, job), clock: are.clock, answer: null, settled: false, over: new Promise<void>((resolve) => { over = resolve; }), back: () => undefined };
      this.given.set(job, own);
      own.back = this.giveAway(job, are, (answer) => { own.answer = answer; own.settled = true; over(); this.offer(); });
    }
  }
  /** What was found by another thread, if this was given away and is the same question. */
  * answerTo<T>(job: FindingJob, are: FindingSettings, clock: LogClock | undefined): Slices<T | undefined> {
    const given = this.given.get(job);
    if (!given || given.by !== goesBy({ ...are, process: this.process }, job) || !sameClock(given.clock, clock ?? are.clock)) return undefined;
    while (!given.settled) yield given.over;
    return given.answer?.value as T | undefined;
  }
}
const sharings = new WeakMap<readonly Trace[], Sharing>();
/** Lets others find a part of what stands out among the cases of one process, which this thread is at. */
export function shareFindings(its: readonly Trace[], process: number, giveAway: GiveAway, most = HELPERS - 1): void { sharings.set(its, new Sharing(most, process, giveAway)); }
/** The same on the page, with the helpers of the log these cases are of. */
export function shareWithHelpers(traces: readonly Trace[], its: readonly Trace[], process: number): void {
  const own = crews.get(traces);
  if (own) shareFindings(its, process, (job, are, answer) => {
    const ask = own.ask(job, are, true);
    if (ask) void ask.over.then(() => answer(ask.answer)); else answer(null);
    return () => { if (ask) own.giveBack(ask); };
  }, most);
}

/** One log at a time: another one's helpers are let go. */
let crew: Crew | null = null;
const crews = new WeakMap<readonly Trace[], Crew>();

/** New helpers for a log where they are worth it, let go with `signal`; null without. */
function crewFor(log: HelpedLog, signal: AbortSignal, follows = false): Crew | null {
  if (!start || log.event_count < fewest) return null;
  crew?.letGo();
  const own = crew = new Crew(log);
  if (!own.hire(follows)) return null;
  signal.addEventListener("abort", () => own.letGo(), { once: true });
  return own;
}

/**
 * Round NP: starts helpers for a log whose cases the page is about to read: it gives them the server's answer as it comes
 * (null after the last piece), so that they have the cases when the page has. They asked for them once the page had them,
 * and began 2 to 3 s later on 900,000 events. `stop`: where the page cannot read them. Null where no helper is worth it.
 */
export function helpersAhead(log: HelpedLog, signal: AbortSignal): { give: (piece: Uint8Array | null) => void; stop: () => void } | null {
  const own = crewFor(log, signal, true);
  return own && { give: (piece) => own.give(piece), stop: () => own.letGo() };
}

/** Lets helpers work on a log whose cases the page has just read: those started before (helpersAhead), or new ones. */
export function helpersFor(traces: readonly Trace[], log: HelpedLog, clock: LogClock, signal: AbortSignal): void {
  const own = crew?.reads(log) ? crew : crewFor(log, signal), setting = workingHours(), hours = workingSchedule(setting, clock);
  if (!own) return;
  crews.set(traces, own);
  own.traces = traces;
  // What every view of the cases begins with, and the Event log's table.
  const first: FindingSettings = { names: log.names, logSpan: null, hours: hours && measuredBy(hours.measure)!.setting, clock, endMarks: shownEndMarks(), stillOpen: shownStillOpen(), picks: amountPicks(), timed: shownTimeColumns() };
  own.makeTable(traces, signal);
  own.expectEnds(traces);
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
export interface HelpWanted { traces: readonly Trace[]; activities: readonly string[]; logSpan?: readonly [number, number] | null; measure?: Measure; /** Round PD: who is no member of the staff, where that is known. */ who?: WhoElse | null; }

/** How a measure counts time, as it is sent; null where nobody can send it. */
const countedBy = (traces: readonly Trace[], measure: Measure) => measure === calendarSeconds ? { setting: null, clock: logClock(traces) } : measuredBy(measure) ?? null;

/** The settings of a question, or null where its time is counted by a function nobody can send. */
function settingsFor({ traces, activities, logSpan, measure = calendarSeconds, who }: HelpWanted): FindingSettings | null {
  const by = countedBy(traces, measure);
  return by && { names: activities, logSpan: logSpan ?? null, hours: by.setting, clock: by.clock, endMarks: shownEndMarks(), stillOpen: shownStillOpen(), picks: amountPicks(), timed: shownTimeColumns(), who: who ?? null };
}

/** Different steps up to which what stands out is looked for. */
const MOST_STEPS = 5000;
/**
 * Round OP: whether a log has too many different steps for it (77,131 addresses chosen as the steps). Each step is held
 * beside each other one: with 7,226 of them that took 27 s, with all of the addresses the helper threads took 8 GB and
 * the browser tab was gone. And little stands out where hardly two cases go the same way.
 */
export const tooManySteps = ({ activities }: { activities: { readonly length: number } }): boolean => activities.length > MOST_STEPS;

/** Lets the helpers of a log, if it has any, begin with all they can find: whether they do. */
export function askAhead(wanted: HelpWanted): boolean {
  if (tooManySteps(wanted)) return false;
  const sharing = neededNow() ? undefined : sharings.get(wanted.traces), are = sharing && settingsFor(wanted);
  if (are) { sharing.begin(are); return true; }
  const own = crews.get(wanted.traces), settings = own && settingsFor(wanted);
  return settings ? own.askAll(settings, wanted.measure ?? calendarSeconds) : false;
}

/** The helpers' work on the log opened last, while there is some: the models of a log are worked out after it (App.tsx). */
export const helpersDone = (): Promise<void> | null => crew?.done() ?? null;

/** Round TF: the page took what comes first on it, half a second here and there, and then waited two to four for the week, which a helper had begun just before. */
const longestFirst = <T extends FindingJob>(jobs: readonly T[]): T[] => [...PARTS.filter((job): job is T & (typeof PARTS)[number] => jobs.includes(job as T)), ...jobs.filter((job) => !PARTS.includes(job))];
/** Round TF: of these one that a helper has found meanwhile. */
export function foundMeanwhile<T extends FindingJob>(jobs: readonly T[], wanted: HelpWanted): T | undefined {
  const own = neededNow() ? undefined : crews.get(wanted.traces), settings = own && settingsFor(wanted);
  return settings ? jobs.find((job) => own.answered(job, settings)) : undefined;
}
/** Which of these findings the page had best see to next: one that a helper has found (round PC: it is told at once), else the longest of those none has begun, which the page then does itself, else the first. */
export function nextFinding<T extends FindingJob>(jobs: readonly T[], wanted: HelpWanted): T {
  const sharing = neededNow() ? undefined : sharings.get(wanted.traces), are = sharing && settingsFor(wanted);
  if (are) return sharing.next(jobs, are);
  const own = crews.get(wanted.traces), settings = own && settingsFor(wanted);
  return (settings && (jobs.find((job) => own.answered(job, settings)) ?? longestFirst(jobs).find((job) => own.takeBack(job, settings)))) ?? jobs[0];
}

/** The answer to a question asked, once it is there; undefined where the page finds it itself. */
function* answerOf<T>(ask: Ask | null): Slices<T | undefined> {
  while (ask && !ask.settled && !neededNow()) yield ask.over;
  return ask?.answer?.value as T | undefined;
}

/** The columns of a log by value (attributeBreakdownSlices), with the amount picked added up for each, counted by a helper where the log has one (`read`: as it sends them), else by `own`. */
export function* helpedColumns<T, Sent>(traces: readonly Trace[], measure: Measure, read: (sent: Sent) => T, own: () => Slices<T>, send: (columns: T) => Sent): Slices<T> {
  const by = neededNow() ? null : countedBy(traces, measure), helpers = by && crews.get(traces);
  if (by && helpers?.leavesColumns()) {
    const give = helpers.pageCounts(by.setting, by.clock, amountPicks()), counted = yield* own();
    give(send(counted));
    return counted;
  }
  const sent = by && (yield* answerOf<Sent>(helpers?.columns(by.setting, by.clock, amountPicks()) ?? null));
  return sent ? read(sent) : yield* own();
}

/** Round SQ: asks for what stands out in each of the `count` largest processes of a log: the answers in their order, undefined for one the page finds itself; null where no helper is there for it. */
export function askOfProcesses<T>(wanted: HelpWanted, report: ProcessSettings, count: number): (() => Slices<T | undefined>)[] | null {
  const own = neededNow() ? undefined : crews.get(wanted.traces), by = own && settingsFor(wanted);
  if (!by) return null;
  const asks = Array.from({ length: count }, (_, place) => own.ask(`process${place}`, { ...by, report }, true));
  return asks.some((ask) => !ask) ? null : asks.map((ask) => () => answerOf<T>(ask));
}

/** A finding by a helper of the log, where it has one, else (or where the answer is needed at once) by `own`. `clock`: the one it is read on, where the log can be read on another. */
export function* helped<T>(job: FindingJob, wanted: HelpWanted, own: () => Slices<T>, clock?: LogClock): Slices<T> {
  const sharing = neededNow() ? undefined : sharings.get(wanted.traces), are = sharing && settingsFor(wanted);
  if (are) return (yield* sharing.answerTo<T>(job, are, clock)) ?? (yield* own());
  const helpers = neededNow() ? undefined : crews.get(wanted.traces), settings = helpers && settingsFor(wanted);
  return (settings && (!clock || sameClock(clock, settings.clock)) ? yield* answerOf<T>(helpers.ask(job, settings)) : undefined) ?? (yield* own());
}

/** What a notice looks for in the cases, by a helper of the log, where it has one, else by `own`. */
export function* helpedByCases<T>(job: CasesJob, traces: readonly Trace[], own: () => Slices<T>): Slices<T> {
  const ask = neededNow() ? null : crews.get(traces)?.askByCases(job) ?? null, answer = yield* answerOf<T>(ask);
  // Nothing to say is an answer too.
  return ask?.answer ? answer as T : yield* own();
}
