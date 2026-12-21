// Round LM-C63: MXML logs open.
//
// MXML is what process mining tools wrote before XES (ProM 5, Nitro), and
// many published logs are still in it. It was refused as broken XES. Its
// process instances and audit trail entries are written here as the XES
// traces and events they became: the same texts, times and offsets.

/** Whether an XML's first bytes are an MXML log. */
export const isMxmlHead = (head: string): boolean => /<WorkflowLog\b/.test(head);

/** Markup is kept escaped as it is written; only a quote must not end the attribute it goes into. */
const value = (text: string) => text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, raw: string) => raw.replace(/&/g, "&amp;").replace(/</g, "&lt;")).trim().replace(/"/g, "&quot;").replace(/\r?\n/g, "&#10;");
const element = (body: string, name: string): string | undefined => {
  const match = new RegExp(`<${name}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${name}>)`, "i").exec(body);
  return match ? value(match[2] ?? "") : undefined;
};
const attribute = (tag: string, name: string) => { const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag); return match ? value(match[1] ?? match[2] ?? "") : undefined; };
const text = (key: string, content: string) => `<string key="${key}" value="${content}"/>`;

const NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?([+-]\d\d:?\d\d|Z)?$/;
/** The data attributes of an instance or an entry; names already taken are left out. */
function dataAttributes(body: string, taken: ReadonlySet<string>): string {
  const data = /<Data\b[^>]*>([\s\S]*?)<\/Data>/i.exec(body)?.[1];
  if (!data) return "";
  const seen = new Set(taken);
  let written = "";
  for (const match of data.matchAll(/<Attribute\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Attribute>)/gi)) {
    const key = attribute(match[1], "name"), content = value(match[2] ?? "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    written += NUMBER.test(content) ? `<${content.includes(".") ? "float" : "int"} key="${key}" value="${content}"/>` : text(key, content);
  }
  return written;
}

/** Lifecycle names as XES spells them; MXML's are the same words in lower case, "unknown" with the real name beside it. */
const eventType = (body: string) => {
  const match = /<EventType\b([^>]*?)(?:\/>|>([\s\S]*?)<\/EventType>)/i.exec(body);
  if (!match) return undefined;
  const name = value(match[2] ?? "");
  return name.toLowerCase() === "unknown" ? attribute(match[1], "unknownType") || name : name;
};

const EVENT_KEYS = new Set(["concept:name", "lifecycle:transition", "time:timestamp", "org:resource"]);
/** One audit trail entry as an XES event. */
function eventOf(body: string): string {
  const step = element(body, "WorkflowModelElement"), type = eventType(body), time = element(body, "Timestamp"), who = element(body, "Originator");
  return `<event>${step !== undefined ? text("concept:name", step) : ""}${type ? text("lifecycle:transition", type) : ""}`
    + `${time ? TIME.test(time) ? `<date key="time:timestamp" value="${time}"/>` : text("time:timestamp", time) : ""}${who ? text("org:resource", who) : ""}`
    + `${dataAttributes(body, EVENT_KEYS)}</event>`;
}

/** The MXML text as XES, in parts. Instances of several processes in one file all become cases of the log. */
export function mxmlAsXes(mxml: string): string[] {
  const parts = ['<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1.0" xmlns="http://www.xes-standard.org/">\n<extension name="Concept" prefix="concept" uri="http://www.xes-standard.org/concept.xesext"/>\n<extension name="Lifecycle" prefix="lifecycle" uri="http://www.xes-standard.org/lifecycle.xesext"/>\n<extension name="Time" prefix="time" uri="http://www.xes-standard.org/time.xesext"/>\n<extension name="Organizational" prefix="org" uri="http://www.xes-standard.org/org.xesext"/>\n'];
  let cases = 0;
  for (const match of mxml.matchAll(/<ProcessInstance\b([^>]*?)(?:\/>|>([\s\S]*?)<\/ProcessInstance>)/g)) {
    const body = match[2] ?? "", first = body.search(/<AuditTrailEntry\b/);
    const own = first < 0 ? body : body.slice(0, first), description = attribute(match[1], "description");
    let trace = `<trace>${text("concept:name", attribute(match[1], "id") || String(cases + 1))}${description ? text("description", description) : ""}${dataAttributes(own, new Set(["concept:name", "description"]))}`;
    for (const entry of body.matchAll(/<AuditTrailEntry\b[^>]*>([\s\S]*?)<\/AuditTrailEntry>/g)) trace += eventOf(entry[1]);
    parts.push(trace + "</trace>\n");
    cases++;
  }
  if (!cases) throw new Error("this MXML log holds no process instances.");
  parts.push("</log>\n");
  return parts;
}

/** The MXML log as an XES file of the same name ("repair.mxml" as "repair.mxml.xes"). */
export async function mxmlLogFile(file: File): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = /^[^>]*\bencoding=["']([\w-]+)/.exec(new TextDecoder("latin1").decode(bytes.subarray(0, 200)))?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(encoding); } catch { decoder = new TextDecoder(); }
  return new File(mxmlAsXes(decoder.decode(bytes)), `${file.name}.xes`, { type: "application/xml", lastModified: file.lastModified });
}
