// Round LM-C148: names for the cases of an XES log that have none (from xes-text.ts since round PY).

import { textPieces } from "./log-sample";
import { element, valueOf, withValue } from "./xes-text";
import { xmlEscape } from "./xes-starts";
import { traceJob, tracesRewritten } from "./xes-traces";

/** What else a trace without a name may be called by. */
const OTHER_NAME = /<\w+\s[^>]*?key\s*=\s*(["'])(?:identity:id|id|case[ _:-]?id|name)\1[^>]*>/i;
const TRACE_NAME = element("concept:name"), TRACE = /<trace\b[^>]*>[\s\S]*?(?:<event\b|<\/trace>)/g;
const NAMES_SAMPLE = 2 << 20;
const nameless = (start: string) => !valueOf(start, TRACE_NAME);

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
  const without = (head.match(TRACE) ?? []).filter(nameless);
  if (!without.length) return null;
  const ids = without.map((start) => valueOf(start, OTHER_NAME)), told = ids.every(Boolean) && new Set(ids).size === ids.length;
  return (await tracesRewritten(file, namesJob, told)).log;
}

/** `ids`: whether every trace without a name has an id of its own to be called by. */
const namesJob = traceJob<boolean, null>("case names", (ids) => () => ({
  rewrite: (trace, place) => {
    const first = trace.search(/<event\b/), start = first < 0 ? trace : trace.slice(0, first);
    if (!nameless(start)) return trace;
    const name = ids && valueOf(start, OTHER_NAME) || `Case ${place()}`;
    // A name that is there but empty is filled in.
    if (TRACE_NAME.test(start)) return withValue(start, TRACE_NAME, name) + trace.slice(start.length);
    return trace.replace(/<trace\b[^>]*>/, (tag) => `${tag}<string key="concept:name" value="${xmlEscape(name)}"/>`);
  },
  told: () => null,
}));
