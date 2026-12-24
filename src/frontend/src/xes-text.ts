// An XES log's text, read and written an event at a time (from xes-step-marks.ts, shared since round LM-C92).

import { textPieces } from "./log-sample";
import { nextTurn } from "./slices";
import { xmlEscape, xmlUnescape } from "./xes-starts";

export const EVENT = /<event\b[^>]*>[\s\S]*?<\/event>/g;
/** The element of `key`, whatever the order of its attributes. */
export const element = (key: string) => new RegExp(`<\\w+\\s[^>]*?key\\s*=\\s*(["'])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1[^>]*>`);
const VALUE = /(\svalue\s*=\s*)(?:"([^"]*)"|'([^']*)')/;
export const valueOf = (event: string, key: RegExp): string => { const found = VALUE.exec(key.exec(event)?.[0] ?? ""); return found ? xmlUnescape(found[2] ?? found[3] ?? "") : ""; };
export const withValue = (event: string, key: RegExp, value: string) => event.replace(key, (whole) => whole.replace(VALUE, (_, before: string) => `${before}"${xmlEscape(value)}"`));

/** The event with these attributes after its own. */
export function withElements(event: string, elements: readonly (readonly [type: string, key: string, value: string])[]): string {
  if (!elements.length) return event;
  const end = event.lastIndexOf("</event>");
  return event.slice(0, end) + elements.map(([type, key, value]) => `<${type} key="${xmlEscape(key)}" value="${xmlEscape(value)}"/>`).join("") + event.slice(end);
}

/** The log's text with every whole trace passed through `rewrite`, in pieces, packed files unpacked. */
export async function rewrittenXes(file: File, rewrite: (trace: string) => string): Promise<File> {
  const reader = await textPieces(file), parts: string[] = [];
  let rest = "", looked = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (!done) rest += value;
    // A stream gives a few kilobytes at a time; looked through each time, long metadata before the first trace took seconds.
    if (!done && rest.length < looked + (1 << 20)) continue;
    const end = rest.lastIndexOf("</trace>");
    if (end >= 0) { parts.push(rest.slice(0, end + 8).replace(/<trace\b[^>]*>[\s\S]*?<\/trace>/g, rewrite)); rest = rest.slice(end + 8); }
    looked = rest.length;
    if (done) break;
    // The page answers between the pieces.
    await nextTurn();
  }
  return new File([...parts, rest], file.name.replace(/\.gz$/i, ""), { type: "application/xml", lastModified: file.lastModified });
}

/** What else a trace without a name may be called by. */
const OTHER_NAME = /<\w+\s[^>]*?key\s*=\s*(["'])(?:identity:id|id|case[ _:-]?id|name)\1[^>]*>/i;
const TRACE_NAME = element("concept:name"), TRACE = /<trace\b[^>]*>[\s\S]*?(?:<event\b|<\/trace>)/g;
const NAMES_SAMPLE = 2 << 20;

/**
 * Round LM-C148: the log with a name for every trace, or null where the first ones all have theirs. Traces without one are nothing
 * unusual in logs written by hand or by a program; they were listed as blank lines, no filter could tell them apart, and Timing
 * said "KeyError: 'case:concept:name'". They are called by their id where each has its own, else by their place ("Case 12").
 */
export async function xesWithCaseNames(file: File): Promise<File | null> {
  if (!/\.xes(\.gz)?$/i.test(file.name)) return null;
  const reader = await textPieces(file);
  let head = "";
  for (;;) { const { done, value } = await reader.read(); if (done) break; head += value; if (head.length > NAMES_SAMPLE) { await reader.cancel(); break; } }
  const nameless = (start: string) => !valueOf(start, TRACE_NAME);
  const without = (head.match(TRACE) ?? []).filter(nameless);
  if (!without.length) return null;
  const ids = without.map((start) => valueOf(start, OTHER_NAME)), told = ids.every(Boolean) && new Set(ids).size === ids.length;
  let place = 0;
  return rewrittenXes(file, (trace) => {
    place += 1;
    const first = trace.search(/<event\b/), start = first < 0 ? trace : trace.slice(0, first);
    if (!nameless(start)) return trace;
    const name = told && valueOf(start, OTHER_NAME) || `Case ${place}`;
    // A name that is there but empty is filled in.
    if (TRACE_NAME.test(start)) return withValue(start, TRACE_NAME, name) + trace.slice(start.length);
    return trace.replace(/<trace\b[^>]*>/, (tag) => `${tag}<string key="concept:name" value="${xmlEscape(name)}"/>`);
  });
}
