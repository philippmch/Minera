// Round LM-C40: a log whose steps' starts come from a column of their own
// ("Beginn", "Start Time", "Startdatum Startzeit") downloads as XES with
// those starts as times. The server writes the column as the text it read
// (<string key="Beginn" value="23.03.2024 13:55"/>), so ProM, Disco and
// pm4py saw text and no step took any time. The app rewrites the server's
// XES as it arrives: the start goes out as a <date> on the event's own
// offset, and on request each step goes out as a start and a complete event
// (lifecycle:transition), the form ProM and Disco measure step durations
// from.

import { parseInstant } from "./log-clock";
import { parseStartTime, type StartSource } from "./step-durations";

export interface XesStartRewrite {
  /** The event attribute the starts are read from. */
  key: string;
  /** Whether its numeric dates are day-first ("05.03.2024"). */
  dayFirst: boolean;
  /** Write each step as a start and a complete event instead of one event with a start date. */
  lifecycle: boolean;
}

/** The rewrite for a log's start column, or null when its starts are not a column (lifecycle events, none). */
export function xesStartRewrite(source: StartSource | null, lifecycle: boolean): XesStartRewrite | null {
  return source?.kind === "column" ? { key: source.key, dayFirst: source.dayFirst, lifecycle } : null;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;", "\t": "&#9;", "\r": "&#13;", "\n": "&#10;" };
export function xmlEscape(text: string): string {
  return text.replace(/[&<>"'\t\r\n]/g, (c) => ESCAPES[c]);
}
export function xmlUnescape(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));/gi, (whole, name: string, dec?: string, hex?: string) => {
    if (dec) return String.fromCodePoint(Number(dec));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return ({ amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" } as Record<string, string>)[name.toLowerCase()] ?? whole;
  });
}

const OFFSET = /(Z|[+-]\d\d:\d\d)$/i;
const pad = (n: number, width = 2) => String(n).padStart(width, "0");

const offsetMinutes = (offset: string) => offset.toUpperCase() === "Z" ? 0 : (offset[0] === "-" ? -1 : 1) * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)));

/**
 * An instant written as XES dates are, on the given offset ("Z", "+01:00", or
 * "" for none) with `fraction` digits of the second: "2024-03-23T13:55:00",
 * "2024-03-23T13:55:00.000+01:00".
 */
export function xesDate(time: number, offset: string, fraction = 3): string {
  const wall = new Date(time + (offset ? offsetMinutes(offset) : 0) * 60_000);
  const digits = fraction > 0 ? `.${pad(wall.getUTCMilliseconds(), 3).padEnd(fraction, "0").slice(0, fraction)}` : "";
  return `${pad(wall.getUTCFullYear(), 4)}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}${digits}${offset}`;
}

/**
 * A start cell written as the event's end time is ("2024-03-23T17:27:00", or
 * with its fraction and offset): a start with no offset of its own ("23.03.2024
 * 13:55") is a time on the end's wall clock and takes its offset; one with an
 * offset or "Z" is that instant on the end's offset. Null when the cell reads
 * as no time.
 */
export function startDate(cell: string, end: string, dayFirst: boolean): { text: string; time: number } | null {
  const trimmed = end.trim();
  const offset = OFFSET.exec(trimmed)?.[1] ?? "";
  const fraction = /:\d\d\.(\d+)/.exec(trimmed)?.[1].length ?? 0;
  const time = parseStartTime(cell, dayFirst);
  if (!Number.isFinite(time)) return null;
  const own = OFFSET.exec(cell.trim())?.[1];
  if (own && /\d\d:\d\d/.test(cell)) return { text: xesDate(time, offset || own, fraction), time };
  // parseStartTime reads a time without an offset on the UTC clock: its wall-clock fields, the instant on the end's offset.
  const instant = time - (offset ? offsetMinutes(offset) : 0) * 60_000;
  return { text: xesDate(instant, offset, fraction), time: instant };
}

interface EventText { text: string; time: number; order: number }

const TIMESTAMP = /<date\s+key="time:timestamp"\s+value="[^"]*"\s*\/>/;
const TRANSITION = /<string\s+key="lifecycle:transition"\s+value="[^"]*"\s*\/>/;

/** The event's lifecycle:transition set to `value`: in place, else as its last attribute. */
function withTransition(event: string, value: "start" | "complete", indent: string): string {
  const element = `<string key="lifecycle:transition" value="${value}"/>`;
  if (TRANSITION.test(event)) return event.replace(TRANSITION, element);
  const close = event.lastIndexOf("</event>");
  const lineStart = event.lastIndexOf("\n", close - 1) + 1;
  return `${event.slice(0, lineStart)}${indent}${element}\n${event.slice(lineStart)}`;
}

const END_NEEDLE = `<date key="time:timestamp" value="`;
const needles = new Map<string, string>();
/** How the server writes the start column's text: `<string key="Beginn" value="`. */
function startNeedle(key: string): string {
  let needle = needles.get(key);
  if (needle === undefined) needles.set(key, needle = `<string key="${xmlEscape(key)}" value="`);
  return needle;
}

interface Found { at: number; close: number; value: string; end: string | null }

/** The start element at `at` (its needle found there) and the end time of its event within [open, close). */
function found(text: string, at: number, needle: string, open: number, close: number): Found | null {
  const valueEnd = text.indexOf("\"", at + needle.length);
  const elementEnd = valueEnd < 0 ? -1 : text.indexOf(">", valueEnd);
  if (elementEnd < 0 || elementEnd > close) return null;
  const endAt = text.indexOf(END_NEEDLE, open);
  const end = endAt < 0 || endAt > close ? null : text.slice(endAt + END_NEEDLE.length, text.indexOf("\"", endAt + END_NEEDLE.length));
  return { at, close: elementEnd + 1, value: xmlUnescape(text.slice(at + needle.length, valueEnd)), end };
}

/** One <event> element's text rewritten: its start as a date, or (lifecycle) a start event before it. */
function rewriteEvent(text: string, rewrite: XesStartRewrite, order: number): EventText[] {
  // An XES log may already hold its starts as dates (a download of this one): they still open their steps.
  let needle = startNeedle(rewrite.key), at = text.indexOf(needle);
  if (at < 0) { needle = `<date${needle.slice(7)}`; at = text.indexOf(needle); }
  const start = at < 0 ? null : found(text, at, needle, 0, text.length);
  const endAt = text.indexOf(END_NEEDLE);
  const end = start ? start.end : endAt < 0 ? null : text.slice(endAt + END_NEEDLE.length, text.indexOf("\"", endAt + END_NEEDLE.length));
  const endTime = end !== null ? parseInstant(end) ?? NaN : NaN;
  const read = start && end !== null ? startDate(start.value, end, rewrite.dayFirst) : null;
  if (!start || !read) return [{ text, time: endTime, order }];
  const indent = text.slice(text.lastIndexOf("\n", at) + 1, at);
  const typed = text.slice(0, at) + `<date key="${xmlEscape(rewrite.key)}" value="${read.text}"/>` + text.slice(start.close);
  // A start after its own end (a slip in the data) stays on its one event rather than opening the step late.
  if (!rewrite.lifecycle) return [{ text: typed, time: endTime, order }];
  if (read.time > endTime) return [{ text: withTransition(typed, "complete", indent), time: endTime, order }];
  // The start event: the step's attributes with its start as the time; both carry their transition.
  const opened = typed.replace(TIMESTAMP, `<date key="time:timestamp" value="${read.text}"/>`);
  return [
    { text: withTransition(opened, "start", indent), time: read.time, order },
    { text: withTransition(typed, "complete", indent), time: endTime, order: order + 0.5 },
  ];
}

/**
 * Whole <trace> elements (and the text between them) rewritten, each on its
 * own (see rewriteXesTrace). Without lifecycle events only the start cells
 * change, found by their text (470,000 events in about 0.3 s).
 */
export function rewriteXesTraces(text: string, rewrite: XesStartRewrite): string {
  if (!rewrite.lifecycle) {
    const needle = startNeedle(rewrite.key), parts: string[] = [];
    let copied = 0;
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
      // Only an event's own start: the nearest <event> before it still open.
      const open = text.lastIndexOf("<event>", at);
      if (open < 0 || text.lastIndexOf("</event>", at) > open) continue;
      const close = text.indexOf("</event>", at);
      const hit = close < 0 ? null : found(text, at, needle, open, close);
      const read = hit && hit.end !== null ? startDate(hit.value, hit.end, rewrite.dayFirst) : null;
      if (!hit || !read) continue;
      parts.push(text.slice(copied, at), `<date key="${xmlEscape(rewrite.key)}" value="${read.text}"/>`);
      copied = hit.close;
    }
    if (!parts.length) return text;
    parts.push(text.slice(copied));
    return parts.join("");
  }
  const parts: string[] = [];
  let at = 0;
  for (let open = text.indexOf("<trace>"); open >= 0; open = text.indexOf("<trace>", at)) {
    const close = text.indexOf("</trace>", open);
    if (close < 0) break;
    parts.push(text.slice(at, open), rewriteXesTrace(text.slice(open, close + 8), rewrite));
    at = close + 8;
  }
  parts.push(text.slice(at));
  return parts.join("");
}

/** One <trace> element rewritten; lifecycle events in time order within the trace. */
export function rewriteXesTrace(text: string, rewrite: XesStartRewrite): string {
  const events: EventText[] = [];
  let first = -1, last = 0, order = 0;
  for (let open = text.indexOf("<event>"); open >= 0; open = text.indexOf("<event>", last)) {
    const close = text.indexOf("</event>", open);
    if (close < 0) break;
    // The element with its line: the indent before it, the line end after it.
    const from = text.lastIndexOf("\n", open) + 1;
    const lineEnd = text.indexOf("\n", close);
    const to = lineEnd < 0 ? close + 8 : lineEnd + 1;
    if (first < 0) first = from;
    last = to;
    events.push(...rewriteEvent(text.slice(from, to), rewrite, order++));
  }
  if (first < 0) return text;
  // A start comes before the end it opens and after the ends before it (steps that overlap interleave);
  // events without a readable time keep their place after the one before them.
  if (rewrite.lifecycle) {
    let previous = -Infinity;
    for (const event of events) { if (Number.isFinite(event.time)) previous = event.time; else event.time = previous; }
    events.sort((a, b) => a.time - b.time || a.order - b.order);
  }
  let body = "";
  for (const event of events) body += event.text;
  return text.slice(0, first) + body + text.slice(last);
}

/** The document's head (before the first trace): the start column declared as a date, the lifecycle extension added. */
export function rewriteXesHead(head: string, rewrite: XesStartRewrite): string {
  const key = xmlEscape(rewrite.key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = head.replace(new RegExp(`<string(\\s+key="${key}"\\s+value=")[^"]*("\\s*/>)`, "g"), `<date$11970-01-01T00:00:00.000+00:00$2`);
  if (rewrite.lifecycle && !/prefix="lifecycle"/.test(out)) {
    out = out.replace(/(<log\b[^>]*>[ \t]*\r?\n?)/, (open) => {
      const indent = /\n([ \t]*)</.exec(out.slice(out.indexOf(open) + open.length))?.[1] ?? "  ";
      return `${open}${indent}<extension name="Lifecycle" prefix="lifecycle" uri="http://www.xes-standard.org/lifecycle.xesext"/>\n`;
    });
  }
  return out;
}

/** XES text rewritten as it arrives: the head once, then whole traces (see rewriteXesTraces). */
export function xesStartRewriter(rewrite: XesStartRewrite): { push: (chunk: string) => string; end: () => string } {
  let buffer = "", headDone = false;
  const take = (final: boolean): string => {
    let out = "";
    if (!headDone) {
      const at = buffer.indexOf("<trace");
      if (at < 0) {
        if (!final) return "";
        out = rewriteXesHead(buffer, rewrite); buffer = "";
        return out;
      }
      const lineStart = buffer.lastIndexOf("\n", at) + 1;
      out = rewriteXesHead(buffer.slice(0, lineStart), rewrite);
      buffer = buffer.slice(lineStart);
      headDone = true;
    }
    let cut = buffer.length;
    if (!final) {
      const close = buffer.lastIndexOf("</trace>");
      if (close < 0) return out;
      const newline = buffer.indexOf("\n", close + 8);
      cut = newline < 0 ? close + 8 : newline + 1;
    }
    out += rewriteXesTraces(buffer.slice(0, cut), rewrite);
    buffer = buffer.slice(cut);
    return out;
  };
  return { push: (chunk) => { buffer += chunk; return take(false); }, end: () => take(true) };
}

/** A stream of XES text rewritten trace by trace (see xesStartRewriter). */
export function xesStartStream(rewrite: XesStartRewrite): TransformStream<string, string> {
  const rewriter = xesStartRewriter(rewrite);
  return new TransformStream<string, string>({
    transform(chunk, controller) { const out = rewriter.push(chunk); if (out) controller.enqueue(out); },
    flush(controller) { const out = rewriter.end(); if (out) controller.enqueue(out); },
  });
}

/**
 * The server's XES (plain bytes) rewritten for the start column, gzipped when
 * asked. Decoded and encoded by hand: the stream forms of TextDecoder and
 * TextEncoder took seconds more on a 120 MB document.
 */
export async function rewriteXesBlob(body: ReadableStream<Uint8Array>, rewrite: XesStartRewrite, gzip: boolean): Promise<Blob> {
  const rewriter = xesStartRewriter(rewrite), decoder = new TextDecoder(), encoder = new TextEncoder();
  const reader = body.getReader();
  const gz = gzip ? new CompressionStream("gzip") : null;
  const writer = gz?.writable.getWriter();
  const compressed = gz ? new Response(gz.readable).blob() : null;
  const parts: string[] = [];
  const emit = async (text: string) => {
    if (!text) return;
    if (writer) { await writer.ready; await writer.write(encoder.encode(text)); } else parts.push(text);
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      await emit(rewriter.push(decoder.decode(value, { stream: true })));
    }
    await emit(rewriter.push(decoder.decode()) + rewriter.end());
  } catch (cause) {
    await writer?.abort(cause).catch(() => undefined);
    throw cause;
  }
  if (!writer || !compressed) return new Blob(parts, { type: "application/xml" });
  await writer.close();
  return new Blob([await compressed], { type: "application/gzip" });
}
