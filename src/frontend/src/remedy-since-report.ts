// Round LM-C377: whether what was proposed has come about (remedy-since.ts), in words: on "What would help", where the next
// export is opened, and in the report and its workbook.

import { dayWords } from "./case-groups";
import { limitOf } from "./case-target";
import { clockDay, type LogClock } from "./log-clock";
import { hasLimit, remedyWords, type Remedy } from "./remedies";
import type { RemedySince, Since, SinceTold } from "./remedy-since";
import type { ReportBlock, ReportText } from "./report";
import { shareText } from "./share-words";
import { hours, type SheetTable } from "./sheet-export";
import type { WorkingSchedule } from "./working-hours";

const count = (value: number) => value.toLocaleString("en-US");
type Schedule = Pick<WorkingSchedule, "dayHours"> | null;
type Share = { cases: number; kept: number };

export const STATE_WORDS: Record<Since, string> = { done: "It has come about", better: "Better, not there yet", same: "No change so far", worse: "Worse than it was", early: "Too early to say", hours: "Counted in another way then", gone: "Not in this log" };
/** A change as it was proposed, its days as they were counted then. */
export const proposedWords = ({ remedy, was }: Pick<RemedySince, "remedy" | "was">): string => remedyWords(remedy, was.hours === undefined ? null : { dayHours: was.hours });
/** Waits and work are counted by the time, steps done again by the case. */
const unitOf = (remedy: Remedy, many: number) => hasLimit(remedy) ? many === 1 ? "time" : "times" : many === 1 ? "case" : "cases";
export const keptWords = (remedy: Remedy, { cases, kept }: Share): string => cases ? `${shareText(kept, cases)} of ${count(cases)} ${unitOf(remedy, cases)}` : "–";
export const sinceDay = (until: number, clock: LogClock): string => dayWords(clockDay(clock, until));
/** The log they were proposed with, which may have had this one's name. */
export const proposedWith = (log: string, name: string): string => log === name ? "the export before this one" : log;
export const MONTHS_TITLE = "How many keep to it, month by month";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthWords = (month: string): string => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** What is still missing for an answer, or null where there is one. */
export function sinceNote({ remedy, was, state, now }: RemedySince, schedule: Schedule): string | null {
  if (state === "hours") return was.hours === undefined ? "It was counted by the clock then. Without working hours the two can be held against each other." : "It was counted in working hours then. With them switched on the two can be held against each other.";
  if (state === "gone") return "These cases do not have its steps.";
  if (state !== "early") return null;
  const limit = hasLimit(remedy) ? limitOf({ amount: remedy.amount ?? "", unit: remedy.unit ?? "days" }, schedule)?.words ?? null : null;
  return `${now!.cases ? `Only ${count(now!.cases)} ${unitOf(remedy, now!.cases)} since ${now!.cases === 1 ? "was" : "were"} long enough ago to tell` : "Nothing since was long enough ago to tell"}${limit ? `: what is not over yet may still keep within ${limit}` : ""}.`;
}

/** The cases over within the target, or within what half of them were to be over in: then, as hoped, and now. */
export function wholeSentence({ all }: SinceTold, schedule: Schedule): ReportText[] | null {
  if (!all || all.state === "early") return null;
  const { was, now } = all, limit = limitOf(was, schedule)?.words ?? "";
  return [{ b: shareText(now.kept, now.cases) }, ` of the ${count(now.cases)} cases begun since are over within ${was.target ? "the target of " : ""}${limit}: it was ${shareText(was.kept, was.cases)} then, and ${was.changes === 1 ? "the change was" : "the changes were"} to make it ${shareText(was.hoped, was.cases)}.`];
}

/** "91% in Sep 2026": a change takes weeks to come about. */
export const lateWords = ({ cases, kept, month }: { cases: number; kept: number; month: string }): string => `${shareText(kept, cases)} in ${monthWords(month)}`;

const ANSWERED: readonly Since[] = ["done", "better", "same", "worse"];
const ONE: Record<string, string> = { done: "has come about", better: "is on its way", same: "has not come about so far", worse: "is further off than it was" };
const SOME: Record<string, readonly [one: string, more: string]> = { done: ["has come about", "have come about"], better: ["is on its way", "are on their way"], same: ["shows no change so far", "show no change so far"], worse: ["is further off than it was", "are further off than they were"] };
const inARow = (parts: readonly string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
/** In a sentence or two, for who opens the next export; null where there is nothing to say yet. */
export function sinceHeadline(told: SinceTold, name: string, schedule: Schedule): ReportText[] | null {
  const { each } = told, answered = each.filter(({ state }) => ANSWERED.includes(state)), from = proposedWith(told.log, name);
  if (!answered.length) return null;
  const whole = wholeSentence(told, schedule), close: ReportText[] = whole ? [" ", ...whole] : [];
  if (each.length === 1) { const [{ remedy, was, state, now }] = each; return [`What was proposed with ${from} `, { b: ONE[state] }, ` (${proposedWords(each[0])}): ${keptWords(remedy, now!)} since${now!.late ? ` (${lateWords(now!.late)})` : ""}, ${shareText(was.kept, was.cases)} then.`, ...close]; }
  const of = (state: Since) => each.filter((own) => own.state === state), parts = ANSWERED.flatMap((state) => { const own = of(state); return own.length ? [`${own.length} ${SOME[state][own.length === 1 ? 0 : 1]}${state === "done" && own.length === 1 ? ` (${proposedWords(own[0])})` : ""}`] : []; });
  const open = each.length - answered.length, [{ state: first }] = answered;
  if (!open && answered.every(({ state }) => state === first)) return [`${each.length === 2 ? "Both" : `All ${each.length}`} changes proposed with ${from} `, { b: SOME[first][1] }, ".", ...close];
  return [`Of the ${each.length} changes proposed with ${from} `, { b: inARow([...parts, ...(open ? [`${open} cannot be told yet`] : [])]) }, ".", ...close];
}

interface Told { told: SinceTold; name: string; clock: LogClock; schedule: Schedule; duration: (seconds: number) => string; filtered: boolean; }
export const sinceIntro = ({ told: { log, until, each }, name, clock }: Pick<Told, "told" | "name" | "clock">): string =>
  `${each.length === 1 ? "This change was" : `These ${each.length} changes were`} proposed with ${proposedWith(log, name)}, which ends on ${sinceDay(until, clock)}. What began after that day is held against how it was then.`;
/** Where one was of a filtered log and the other is not, they are of different cases. */
export const partNote = (part: boolean, filtered: boolean): string | null => part === filtered ? null : part ? "But the log was filtered then and is not now: the two are of different cases." : "But that was of the whole log, and this is a filtered part of it: the two are of different cases.";
export const SINCE_COUNTED = "Only what began long enough before the log ends is counted, since of its last days a log has what went quickly and not what is still waiting. It counts as come about once nine in ten keep to it.";
export const SINCE_TITLE = "Has it come about?";

export function sinceRow({ remedy, was, state, now }: RemedySince, duration: (seconds: number) => string): string[] {
  const typical = (own: { typical?: number } | null) => own?.typical === undefined ? "–" : duration(own.typical), none = !now || state === "early";
  return [proposedWords({ remedy, was }), keptWords(remedy, was), none ? "–" : keptWords(remedy, now), hasLimit(remedy) ? state === "hours" ? "–" : typical(was) : "", hasLimit(remedy) ? none ? "–" : typical(now) : "", STATE_WORDS[state]];
}
export const sinceHeads = (until: number, clock: LogClock): string[] => ["What was proposed", "Kept to then", `Kept to since ${sinceDay(until, clock)}`, "Half took at most, then", "Since", "What came of it"];

/** The report's part of it, before what would help next. */
export function sinceBlocks({ told, name, clock, schedule, duration, filtered }: Told): ReportBlock[] {
  const limits = told.each.some(({ remedy }) => hasLimit(remedy)), keep = (row: string[]) => limits ? row : row.filter((_, at) => at !== 3 && at !== 4), whole = wholeSentence(told, schedule), apart = partNote(told.part, filtered);
  return [
    { kind: "text", text: [sinceIntro({ told, name, clock }), ...(apart ? [` ${apart}`] : []), ...(whole ? [" ", ...whole] : [])] },
    { kind: "table", columns: keep(sinceHeads(told.until, clock)).map((header, at, all) => ({ header, ...(at && at < all.length - 1 ? { right: true } : {}) })), rows: told.each.map((own) => keep(sinceRow(own, duration))) },
    ...(told.months.length ? [{ kind: "table" as const, columns: [{ header: "Kept to, by month" }, ...told.each.map((own) => ({ header: proposedWords(own), right: true }))], rows: told.months.map(({ month, told: own }) => [monthWords(month), ...own.map((share, at) => share ? keptWords(told.each[at].remedy, share) : "–")]) }] : []),
    { kind: "text", small: true, text: [SINCE_COUNTED] },
  ];
}

/** And as a sheet, a line for each change. */
export function sinceSheet(all: readonly SinceTold[], { name, clock, schedule }: Pick<Told, "name" | "clock" | "schedule">): SheetTable {
  const unit = schedule ? "working hours" : "hours", share = ({ cases, kept }: Share) => cases ? kept / cases : null, half = (own: { typical?: number } | null) => own?.typical === undefined ? null : hours(own.typical);
  return {
    name: "Has it come about", about: "What was proposed with an earlier export, and how many keep to it since",
    columns: [{ header: "What was proposed" }, { header: "Proposed with" }, { header: "That log ends on" }, { header: "Counted then", kind: "count" }, { header: "Kept to then", kind: "percent" }, { header: "Counted since", kind: "count" }, { header: "Kept to since", kind: "percent" }, { header: `Half took at most, then (${unit})`, kind: "hours" }, { header: `Half took at most, since (${unit})`, kind: "hours" }, { header: "What came of it" }],
    rows: all.flatMap(({ log, until, each }) => each.map(({ remedy, was, state, now }) => [proposedWords({ remedy, was }), proposedWith(log, name), sinceDay(until, clock), was.cases, share(was), now?.cases ?? null, now && share(now), state === "hours" ? null : half(was), half(now), STATE_WORDS[state]])),
  };
}
