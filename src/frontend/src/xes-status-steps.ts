// Round LM-C189: an XES log whose events all have one name, and say in attributes which state a case came to.
//
// Ticket and workflow systems write "Status changed" for each event, with "from_state" and "to_state" beside it. Such a log
// opened with a single step: "62% of the cases take the most common path (Status changed (4×))", and nothing else to see on
// any page. A table of the same moves has long been read by its states (csv-column-guess.ts, csv-first-stages.ts); so is this.
import { CREATED, NOT_CREATED } from "./csv-first-stages";
import { keepStepsTogether } from "./csv-step-marks";
import { parseInstant } from "./log-clock";
import { textPieces } from "./log-sample";
import { element, EVENT, valueOf, withValue } from "./xes-text";
import { xmlEscape, xmlUnescape } from "./xes-starts";
import { traceJob, tracesRewritten } from "./xes-traces";

const NAME = element("concept:name"), TIME = element("time:timestamp");
const SAMPLE = 2 << 20;
/** The part of all events that has the one name, from which on the log says little by its names. */
const MOSTLY = 0.5;
/** Moves that follow another one of their case: how many there must be, and the share that begins where the one before went. */
const FOLLOWING = 5, JOINED = 0.95;
/** States a log can have. More are texts, not states. */
const MOST_STATES = 100;
/** Attributes that name a state, for logs that say only where a case went. */
const STATE = /stat(?:e|us|o)\b|status|zustand|stage|phase|\bstep\b|estado|[eé]tat|statut|stadium|activity|task/i;
const ATTRIBUTE = /<(?:string|id|int|boolean)\s[^>]*?\/?>/g, KEY = /\skey\s*=\s*(?:"([^"]*)"|'([^']*)')/, VALUE = /\svalue\s*=\s*(?:"([^"]*)"|'([^']*)')/;

function attributesOf(event: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [tag] of event.matchAll(ATTRIBUTE)) {
    const key = KEY.exec(tag), value = VALUE.exec(tag);
    if (key) found.set(xmlUnescape(key[1] ?? key[2]), xmlUnescape(value?.[1] ?? value?.[2] ?? "").trim());
  }
  return found;
}

/** The events' one name, and the attributes with the state a case came to and the one it left (null where none says so). */
export interface StatusSteps { name: string; to: string; from: string | null; }

/** How the states of these traces are written; null where the names of the events say what happened. */
export function statusSteps(traces: readonly string[]): StatusSteps | null {
  const cases = traces.map((trace) => (trace.match(EVENT) ?? []).map((text) => ({ name: valueOf(text, NAME).trim(), at: parseInstant(valueOf(text, TIME)) ?? NaN, text })));
  const names = new Map<string, number>();
  let all = 0;
  for (const events of cases) for (const { name } of events) { all++; names.set(name, (names.get(name) ?? 0) + 1); }
  const [name, times] = [...names].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (!name || times <= MOSTLY * all) return null;
  const moves = cases.map((events) => events.filter((event) => event.name === name).map((event) => ({ at: event.at, said: attributesOf(event.text) })).sort((a, b) => a.at - b.at));
  const values = new Map<string, Set<string>>(), given = new Map<string, number>();
  for (const { said } of moves.flat()) for (const [key, value] of said) if (value && !/^(?:concept|time|org|lifecycle|identity|cost):/.test(key)) {
    values.set(key, (values.get(key) ?? new Set()).add(value));
    given.set(key, (given.get(key) ?? 0) + 1);
  }
  // Every change says where it went, in words that come back.
  const states = [...values].filter(([key, own]) => own.size > 1 && own.size <= MOST_STATES && 2 * own.size <= times && given.get(key)! >= JOINED * times).map(([key]) => key);
  for (const to of states) for (const from of values.keys()) {
    if (from === to) continue;
    let following = 0, joined = 0, stayed = 0;
    for (const own of moves) for (let at = 1; at < own.length; at++) {
      // Two changes of one moment may be written either way round.
      if (!(own[at].at > own[at - 1].at)) continue;
      const left = own[at].said.get(from);
      following++;
      if (left && left === own[at - 1].said.get(to)) joined++;
      if (left && left === own[at - 1].said.get(from)) stayed++;
    }
    // What stays the same in a case, as its category does, follows on from itself.
    if (following >= FOLLOWING && joined >= JOINED * following && stayed <= following / 2) return { name, to, from };
  }
  // Only where the case went: the names tell nothing at all, and the attribute says that it is a state.
  if (names.size > 1) return null;
  const to = states.find((key) => STATE.test(key.replace(/_/g, " ")) && !/\b(?:from|old|prev\w*|last|before)\b/i.test(key.replace(/_/g, " ")) && moves.filter((own) => new Set(own.map(({ said }) => said.get(key))).size > 1).length * 2 > moves.filter((own) => own.length > 1).length);
  return to === undefined ? null : { name, to, from: null };
}

const DATE = /<date\s[^>]*?>/g;
/** The time a trace says it was created at, no later than its first event. */
function createdAt(start: string, first: number): string | null {
  for (const [tag] of start.matchAll(DATE)) {
    const key = KEY.exec(tag), value = VALUE.exec(tag), name = key ? xmlUnescape(key[1] ?? key[2]) : "", time = xmlUnescape(value?.[1] ?? value?.[2] ?? "");
    if (CREATED.test(name) && !NOT_CREATED.test(name) && (parseInstant(time) ?? Infinity) <= first) return time;
  }
  return null;
}

/** The log with the states as its steps, and the state each case began in put in before its first change; null for any other log. */
export async function xesWithStatusSteps(file: File, apart: File): Promise<File | null> {
  if (!/\.xes(\.gz)?$/i.test(file.name)) return null;
  const reader = await textPieces(file);
  let head = "";
  for (;;) { const { done, value } = await reader.read(); if (done) break; head += value; if (head.length > SAMPLE) { await reader.cancel(); break; } }
  // The last trace of a sample may be cut off.
  const found = statusSteps(head.match(/<trace\b[^>]*>[\s\S]*?<\/trace>/g) ?? []);
  if (!found) return null;
  const { log, told } = await tracesRewritten(file, statusStepsJob, found), stages = new Map<string, number>();
  for (const part of told) for (const [stage, times] of part.stages) stages.set(stage, (stages.get(stage) ?? 0) + times);
  const sum = (of: "begun" | "dated") => told.reduce((all, part) => all + part[of], 0), others = told.some((part) => part.others), begun = sum("begun"), dated = sum("dated");
  const stage = [...stages].sort((a, b) => b[1] - a[1])[0]?.[0];
  keepStepsTogether(log, {
    apart,
    text: `${others ? `Events called “${found.name}” are read as the state they went to` : `Every event is called “${found.name}”, so each is read as the state it went to`} (“${found.to}”).${stage === undefined ? "" : ` ${begun === 1 ? "One case begins" : `${begun.toLocaleString("en-US")} cases begin`} with the state the first change left (“${found.from}”), such as “${stage}”${2 * dated >= begun ? "." : "; the file does not say since when."}`}`,
    back: `Read them as “${found.name}”`,
  });
  return log;
}
/** Every change of a state as a step of the state's name, and the state a case began in before its first one. */
const statusStepsJob = traceJob("status steps", (found: StatusSteps) => {
  const to = element(found.to), from = found.from === null ? null : element(found.from);
  return () => {
    const stages = new Map<string, number>();
    let others = false, begun = 0, dated = 0;
    return { told: () => ({ stages, others, begun, dated }), rewrite: (trace) => {
    const events = [...trace.matchAll(EVENT)].map((match) => ({ from: match.index, text: match[0], at: parseInstant(valueOf(match[0], TIME)) ?? NaN }));
    const earliest = events.reduce((least, { at }) => at < least ? at : least, Infinity), tied = events.filter((event) => event.at === earliest);
    // Of changes at one moment, the one that begins where no other of them went.
    const first = tied.find((event) => !from || !tied.some((other) => other !== event && valueOf(other.text, to).trim() === valueOf(event.text, from).trim())) ?? tied[0] ?? events[0];
    let out = "", at = 0;
    for (const event of events) {
      out += trace.slice(at, event.from);
      at = event.from + event.text.length;
      const changed = valueOf(event.text, NAME).trim() === found.name, state = changed ? valueOf(event.text, to).trim() : "";
      if (!changed) others = true;
      const left = changed && from && event === first ? valueOf(event.text, from).trim() : "";
      if (left) {
        const created = createdAt(trace.slice(0, events[0].from), event.at), time = created ?? valueOf(event.text, TIME);
        begun++;
        if (created) dated++;
        stages.set(left, (stages.get(left) ?? 0) + 1);
        out += `<event><string key="concept:name" value="${xmlEscape(left)}"/>${time ? `<date key="time:timestamp" value="${xmlEscape(time)}"/>` : ""}</event>`;
      }
      out += state ? withValue(event.text, NAME, state) : event.text;
    }
    return out + trace.slice(at);
    } };
  };
});
