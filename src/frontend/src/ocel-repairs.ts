// Round LM-C312: object-centric logs other programs write a little differently.
//
//   ocpa writes OCEL 1.0 JSON without "ocel:global-event" and "ocel:global-object", which hold nothing but defaults: its own
//   sample logs did not open ("KeyError: 'ocel:global-event'").
//   The first draft of OCEL 2.0 names an event's objects <object object-id="…"/> in XML, later <relationship object-id="…"/>. ocpa's
//   samples of it did not open either ("'NoneType' object has no attribute 'index'").
//
// The file is only looked at again after it could not be read, so a log that opens is never held up by this.
import { isObjectCentricFile, markObjectCentricFile } from "./json-table";

const DEFAULTS = '"ocel:global-event":{"ocel:activity":"__INVALID__"},"ocel:global-object":{"ocel:type":"__INVALID__"},';
const MOST_XML = 256 << 20;

/** The log as the standard has it, or null for a file nothing is known to be wrong with. */
export async function repairedOcel(file: File): Promise<File | null> {
  const head = (await file.slice(0, 1 << 16).text()).replace(/^\uFEFF/, ""), start = /^\s*/.exec(head)![0].length;
  const made = (parts: BlobPart[]) => { const log = new File(parts, file.name, { type: file.type, lastModified: file.lastModified }); if (isObjectCentricFile(file)) markObjectCentricFile(log); return log; };
  if (head[start] === "{") {
    // Were they further down, the ones written there would count: the later of two of one name does.
    if (!/"ocel:(?:global-log|events|objects)"\s*:/.test(head) || head.includes('"ocel:global-event"')) return null;
    const bytes = new Uint8Array(await file.slice(0, 1 << 12).arrayBuffer()), brace = bytes.indexOf(123);
    return brace < 0 ? null : made(["{", DEFAULTS, file.slice(brace + 1)]);
  }
  if (head[start] !== "<" || !/<(?:object-types|event-types|log)[\s>]/.test(head) || file.size > MOST_XML) return null;
  const text = await file.text(), written = text.replace(/<object(?=\s+object-id\s*=)/g, "<relationship").replace(/(<relationship\s+object-id\s*=[^<>]*>)<\/object>/g, "$1</relationship>");
  return written === text ? null : made([written]);
}

/** What `ask` answers of the log, or of the log repaired where it cannot be read as it is. A second failure says what the first did. */
export async function askedOfOcel<T>(file: File, ask: (log: File) => Promise<T>, signal: AbortSignal): Promise<{ log: File; answer: T }> {
  try { return { log: file, answer: await ask(file) }; }
  catch (cause) {
    const log = signal.aborted ? null : await repairedOcel(file);
    if (!log) throw cause;
    try { return { log, answer: await ask(log) }; } catch { throw cause; }
  }
}
