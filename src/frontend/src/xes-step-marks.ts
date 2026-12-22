// Round LM-C81: an XES log whose steps are written as two events under other words than the standard's.
//
// lifecycle:transition is "start" and "complete" by the standard; exports also write "started" and "completed",
// or name the two ends as steps of their own ("Triage started", "Triage completed"). Such a log opened with every
// step twice and no durations. Tables have been read right since LM-C78; the same is done here to the log's text.

import { textPieces } from "./log-sample";
import { keepStepsTogether, lifecycleWords, togetherText, type StepMark } from "./csv-step-marks";
import { UsualOrder, usualMoves, usualOrderText } from "./csv-usual-order";
import { parseInstant } from "./log-clock";
import { xmlEscape, xmlUnescape } from "./xes-starts";

const isXesName = (name: string) => /\.xes(\.gz)?$/i.test(name);
const EVENT = /<event\b[^>]*>[\s\S]*?<\/event>/g;
/** The element of `key`, whatever the order of its attributes. */
const element = (key: string) => new RegExp(`<\\w+\\s[^>]*?key\\s*=\\s*(["'])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1[^>]*>`);
const NAME = element("concept:name"), TRANSITION = element("lifecycle:transition"), TIME = element("time:timestamp");
const VALUE = /(\svalue\s*=\s*)(?:"([^"]*)"|'([^']*)')/;
const valueOf = (event: string, key: RegExp): string => { const found = VALUE.exec(key.exec(event)?.[0] ?? ""); return found ? xmlUnescape(found[2] ?? found[3] ?? "") : ""; };
const withValue = (event: string, key: RegExp, value: string) => event.replace(key, (whole) => whole.replace(VALUE, (_, before: string) => `${before}"${xmlEscape(value)}"`));

/** Text looked at to tell which words a log uses. */
const SAMPLE = 2 << 20;

/** The log's text with every whole trace passed through `rewrite`, in pieces, packed files unpacked. */
async function rewritten(file: File, rewrite: (trace: string) => string): Promise<File> {
  const reader = await textPieces(file), parts: string[] = [];
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (!done) rest += value;
    const end = rest.lastIndexOf("</trace>");
    if (end >= 0) { parts.push(rest.slice(0, end + 8).replace(/<trace\b[^>]*>[\s\S]*?<\/trace>/g, rewrite)); rest = rest.slice(end + 8); }
    if (done) break;
  }
  return new File([...parts, rest], file.name.replace(/\.gz$/i, ""), { type: "application/xml", lastModified: file.lastModified });
}

const wordsRead = new WeakMap<File, string>();
/** "“started” and “completed” are read as …", for a log whose words were; "" for any other file. */
export const xesStepWordsText = (file: File | null | undefined): string => file ? wordsRead.get(file) ?? "" : "";

/** The log with its own words for a step's start and end as the standard's; the file itself where it has none. */
export async function xesWithStepWords(file: File): Promise<File> {
  if (!isXesName(file.name)) return file;
  const reader = await textPieces(file);
  let head = "";
  for (;;) { const { done, value } = await reader.read(); if (done) break; head += value; if (head.length > SAMPLE) { await reader.cancel(); break; } }
  // Most logs say "complete": told without reading on.
  if (!head.includes("lifecycle:transition")) return file;
  const rows: string[][] = [];
  head.split(/<trace\b/).slice(1).forEach((trace, index) => { for (const event of trace.match(EVENT) ?? []) rows.push([String(index), valueOf(event, NAME), valueOf(event, TRANSITION)]); });
  const words = lifecycleWords(["id", "step", "lifecycle"], rows, { id: "id", step: "step", lifecycle: "lifecycle" });
  if (!words) return file;
  const log = await rewritten(file, (trace) => trace.replace(EVENT, (event) => { const mark = words.get(valueOf(event, TRANSITION).trim()); return mark ? withValue(event, TRANSITION, mark) : event; }));
  const word = (mark: StepMark) => [...words].find(([, as]) => as === mark)![0];
  wordsRead.set(log, `The log's words “${word("start")}” and “${word("complete")}” are read as the start and the end of a step.`);
  return log;
}

/** One event a step, at its end and with its start beside it, for steps named as two; `apart` is the file to go back to. */
export async function xesWithStepsTogether(file: File, steps: ReadonlyMap<string, readonly [string, string]>, apart: File): Promise<File> {
  const named = new Map<string, readonly [string, StepMark]>();
  for (const [step, [start, end]] of steps) { named.set(start, [step, "start"]); named.set(end, [step, "complete"]); }
  const log = await rewritten(file, (trace) => {
    const events = [...trace.matchAll(EVENT)].map((match) => {
      const text = match[0], time = valueOf(text, TIME), read = named.get(valueOf(text, NAME));
      return { from: match.index, text, time, at: parseInstant(time) ?? NaN, step: read?.[0], mark: read?.[1], start: undefined as string | undefined, gone: false };
    });
    const open = new Map<string, typeof events>();
    // By time, and of one time in the order written.
    for (const event of [...events].sort((a, b) => a.at - b.at || a.from - b.from)) {
      if (event.step === undefined) continue;
      const starts = open.get(event.step) ?? [];
      if (event.mark === "start") open.set(event.step, [...starts, event]);
      else { const start = starts.shift(); if (start) { event.start = start.time; start.gone = true; } }
    }
    let out = "", at = 0;
    for (const event of events) {
      out += trace.slice(at, event.from);
      at = event.from + event.text.length;
      if (event.gone) continue;
      let text = event.step === undefined ? event.text : withValue(event.text, NAME, event.step);
      if (event.start !== undefined) text = text.replace("</event>", `<date key="start_timestamp" value="${xmlEscape(event.start)}"/></event>`);
      out += text;
    }
    return out + trace.slice(at);
  });
  keepStepsTogether(log, { apart, text: togetherText({ steps }) });
  return log;
}


/** Round LM-C90: the log with the steps of a trace at one time in the order they usually come in (csv-usual-order.ts); `apart` is the file to go back to. */
export async function xesInUsualOrder(file: File, apart: File): Promise<File> {
  const eventsOf = (trace: string) => [...trace.matchAll(EVENT)].map((match, place) => ({ place, from: match.index, text: match[0], step: valueOf(match[0], NAME), when: parseInstant(valueOf(match[0], TIME)) ?? NaN }));
  const timed = (events: ReturnType<typeof eventsOf>) => events.filter((event) => event.step !== "" && !Number.isNaN(event.when));
  const order = new UsualOrder<string>();
  await rewritten(file, (trace) => { order.learn(timed(eventsOf(trace))); return ""; });
  let cases = 0;
  const log = await rewritten(file, (trace) => {
    const events = eventsOf(trace), moves = new Map(usualMoves(timed(events), order));
    if (!moves.size) return trace;
    cases++;
    let out = "", at = 0;
    for (const event of events) { out += trace.slice(at, event.from) + events[moves.get(event.place) ?? event.place].text; at = event.from + event.text.length; }
    return out + trace.slice(at);
  });
  keepStepsTogether(log, { apart, text: usualOrderText(cases), back: "Keep the order of the file" });
  return log;
}
