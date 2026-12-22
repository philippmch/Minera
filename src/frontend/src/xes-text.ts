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
