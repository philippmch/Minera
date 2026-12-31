// Round LM-C79: the text logs programs write open as event logs.
//
// A shop, a robot or a web server writes a line for everything it does
// ("2025-03-03 08:07:18,352 INFO [worker-3] OrderService - Payment received
// for order ORD-1000"). That is an event log in all but form: a moment, a
// step, and somewhere in the text the order, request or visitor it is about.
// Such a file did not open at all. Its lines are read here into a table: the
// time and level in front, "name=value" pairs and named ids ("order
// ORD-1000", "#4711") as columns, and what is left of the text, without its
// numbers and ids, as the step. The case is the id that most lines share.
// A web server's access log has no such id: its cases are visits, the pages
// one visitor opens without half an hour's pause.
import { fieldsTable } from "./fields-log";
import { pageStep, readPages } from "./page-steps";
import { csvHeaderNames } from "./app-logic";
import { jsonPick, jsonPickFile } from "./json-table";
import { inWords } from "./json-values";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import { calendarEntries, copiedChat, isCalendarName, isMailName, mailReader, messageOf, messageText } from "./message-lines";
import { notedText, SIGNED, type NotedLine, type NotedText } from "./text-notes";

const NAME = /\.(log|out|err|trace|syslog)(\.gz)?$|\.log[._-][\w.-]*?(\.gz)?$|^(syslog|messages|catalina\.out|access_log|error_log)([._-][\w.-]*)?$/i;
/** A name programs give their logs: "shop.log", rotated "shop.log.2.gz" and "shop.log-20250303", "access_log". */
export const isProgramLogName = (name: string): boolean => NAME.test(name) && !/\.(csv|tsv|xes|json|jsonl|ndjson|xml|xlsx|txt|zip)(\.gz)?$/i.test(name);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*";
const ZONE = "(?:\\s?(?:Z\\b|UTC\\b|GMT\\b|[+-]\\d\\d:?\\d\\d\\b))?";
const CLOCK = "\\d\\d:\\d\\d:\\d\\d(?:[.,]\\d{1,9})?";
/** The moment a line was written, in the forms programs write it. */
const TIME = new RegExp(`(\\d{4})[-/](\\d\\d)[-/](\\d\\d)[T ](${CLOCK})(${ZONE})|(\\d\\d)[ /-](${MONTH})[ /-](\\d{4})[ :](${CLOCK})(${ZONE})|(\\d\\d?[./-]\\d\\d?[./-]\\d{4})[, ] ?(${CLOCK})|(?:\\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?\\b(${MONTH}) +(\\d{1,2}) (${CLOCK})(?: (\\d{4}))?|^(\\d\\d)([01]\\d)([0-3]\\d) ([0-2]\\d)([0-5]\\d)([0-5]\\d)(?= )`);
/** How far into a line its time may stand ("[INFO] ", "web_1  | "). */
const TIME_WITHIN = 40;

const LEVEL = /^[\s[(<|]*(trace|debug|verbose|info|information|notice|warn|warning|error|err|fatal|critical|severe|alert|emerg)\b[\s\])>|:]*/i;
const PAIR = /(^|[\s,;([{])([A-Za-z_][\w.-]{0,40})=("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;)\]}]*)/g;
/** What stands in the line's text for a value that changes from line to line. */
const VARIES = "…";
/** Words before a number or id that do not say what it is of. */
const NO_NOUN = new Set("a an and the in at of on to from for by with after before within took is was be are as or not no than then that this last first next line lines port version attempt retry retries try size count total code status error step steps page level about around only over under max min per since until via item items took took: sent received read wrote got left value values".split(" "));
/** Ids that name a business object or a request before those that name who or where. */
const CASE_WORD = /^(order|case|ticket|request|req|trace|correlation|corr|transaction|txn|tx|job|claim|invoice|session|process|instance|workflow|task|incident|application|shipment|delivery|payment|booking|loan|contract|patient|visit|execution|run|batch|message|msg|flow|document|doc|parcel|bestellung|auftrag|vorgang|rechnung|antrag|fall)$/i;
const WHO_OR_WHERE = /^(user|username|usr|login|agent|operator|employee|customer|client|host|hostname|server|thread|pid|worker|ip|node|pod|service|logger|level|product|item|sku|kunde|benutzer|duration|ms|amount|price|port|size|bytes|status|code|attempt|line|version)$/i;
/** What a line measures or says of itself: never what it is about. */
const MEASURE = /(^|_)(duration|elapsed|ms|millis|milliseconds|seconds|took|amount|price|total|bytes|size|length|status|code|level|severity|line|port|attempt|version|thread|pid)$/i;
const RESOURCE_WORD = /^(user|username|usr|login|agent|operator|employee|clerk|benutzer|bearbeiter|handled_by|assignee)$/i;
/** Ids of one call or connection of the program: what it was about goes through several of them. */
const PASSING = /^(request|req|trace|correlation|corr|session|span|call|message|msg|connection|conn|process|id)$/i;
/** An id: a digit in it, at least three signs long, a UUID, or a "req-…" or long hexadecimal number that begins with letters. */
const ID = "(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|(?:req|trace|corr|cid|rid|txn?)[-_](?=[a-z-]*\\d)[0-9a-z-]{6,}|(?=[a-f]*\\d)[0-9a-f]{12,40}(?![\\w-])|[A-Za-z]{1,8}[-_/]{0,2}\\d[\\w-]*|\\d[\\w-]{2,})";
const TRACED = /^(?:([\w.-]*),)?([0-9a-f]{32}|[0-9a-f]{16})[,-][0-9a-f]{16}(?:,\w*)?$/;
const WHOLE_ID = new RegExp(`^${ID}$`), CONTEXT_ID = new RegExp(`^([A-Za-z_]{2,24})\\s*[:=]\\s*(${ID})$`);
const NAMED_ID = new RegExp(`(?:\\b(for|of|on|to|by|with|from|in|about)\\s+)?\\b([A-Za-zÀ-ž]{2,24})(?:[ _-]?(?:id|ID|Id|no\\.?|nr\\.?|number))?\\s?(?:[:#=]\\s?#?|\\s|\\(|\\[)["']?(${ID})(?![\\w.,:]*\\d)["')\\]]?`, "g");
const BARE_ID = new RegExp(`(^|[\\s[(<"'#])(${ID})(?=$|[\\s\\])>"',:;.]|$)`, "g");

const idNames = new Map<string, string>();
/** "order_id", "orderId", "Order-No" and "order" are one name: "order". */
export function idName(name: string): string {
  let known = idNames.get(name);
  if (known === undefined) { known = plainIdName(name); if (idNames.size >= 10_000) idNames.clear(); idNames.set(name, known); }
  return known;
}
function plainIdName(name: string): string {
  const words = name.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().split(/[._\-\s]+/).filter(Boolean);
  while (words.length > 1 && /^(id|no|nr|number|num|key|ref|uuid)$/.test(words[words.length - 1])) words.pop();
  return words.join("_");
}

/** The letters an id begins with ("ORD-1000": "ORD"), or what kind of id it is where it has none. */
function idShape(id: string): string {
  if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}/i.test(id) || /^[0-9a-f]{12,}$/i.test(id)) return "id";
  return /^([A-Za-z]{1,8})[-_/]{0,2}\d|^([A-Za-z]{2,5})[-_](?=[a-z-]*\d)/.exec(id)?.slice(1).find(Boolean)?.toUpperCase() ?? "number";
}

interface Entry {
  /** ISO, with the zone the line has. */
  time: string;
  level: string;
  source: string;
  fields: Map<string, string>;
  /** The step as the line words it, its values taken out. */
  step: string;
  text: string;
  /** Round LM-C123: when an appointment ends; and whether its order was named only in the text under its title. */
  end?: string;
  within?: boolean;
}

const iso = (year: string | number, month: string | number, day: string | number, clock: string, zone = "") => {
  const at = zone.trim(), offset = !at ? "" : /^(Z|UTC|GMT)$/.test(at) ? "Z" : at.replace(/^([+-]\d\d):?(\d\d)$/, "$1:$2");
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${clock.replace(",", ".").replace(/(\.\d{6})\d+$/, "$1")}${offset}`;
};
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** The time in a line: where it stands, and as ISO. `year` stands in where the line has none (syslog). */
function timeIn(line: string, dayFirst: boolean, year: (month: number, day: number) => number): { from: number; to: number; time: string } | null {
  const found = TIME.exec(line.length > 120 ? line.slice(0, 120) : line);
  if (!found || found.index > TIME_WITHIN) return null;
  const [all, y, m, d, clock, zone, d2, month2, y2, clock2, zone2, date3, clock3, month4, d4, clock4, y4, ...packed] = found, from = found.index, to = from + all.length;
  if (y) return { from, to, time: iso(y, m, d, clock, zone) };
  if (d2) return { from, to, time: iso(y2, monthOf(month2), d2, clock2, zone2) };
  if (date3) {
    const at = new Date(parseStartTime(`${date3} ${clock3.slice(0, 8)}`, dayFirst));
    return Number.isNaN(at.getTime()) ? null : { from, to, time: iso(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), clock3) };
  }
  // Hadoop's "250303 080718".
  if (packed[0]) return { from, to, time: iso(`20${packed[0]}`, packed[1], packed[2], packed.slice(3, 6).join(":")) };
  return { from, to, time: iso(y4 ?? year(monthOf(month4), Number(d4)), monthOf(month4), d4, clock4) };
}

const unquoted = (value: string) => /^(["']).*\1$/s.test(value) ? value.slice(1, -1).replace(/\\(["\\])/g, "$1") : value;

/** A line's own names of its values, taken from its end ('Order placed {"orderId":17}'). */
function jsonTail(text: string, fields: Map<string, string>): string {
  const at = text.indexOf("{\"");
  if (at < 0 || !text.endsWith("}")) return text;
  try {
    for (const [key, value] of Object.entries(JSON.parse(text.slice(at)) as Record<string, unknown>)) if (value !== null && typeof value !== "object") fields.set(key, String(value));
    return text.slice(0, at);
  } catch { return text; }
}

/** The words left when a line's values are gone, without the brackets, commas and "for" they leave behind. */
function tidied(text: string): string {
  let step = text.replace(/"(\/[^"\s]*)"/g, (_, path: string) => pageName(path)).replace(/"[^"]*"|“[^”]*”|'[^']{2,}'/g, VARIES).replace(/(^|[\s(:=])[-+]?\d[\d.,]*\s?(?:ms|s|secs?|seconds|min|minutes|hours|[kmg]i?b|bytes|eur|usd|chf|gbp|€|\$|%)(?![\p{L}\d])/giu, `$1${VARIES}`).replace(/\b(?:https?|wss?|jdbc:\w+|ftp):\/\/\S+|\S+@\S+\.\w+/g, VARIES)
    .replace(/(^|[\s([{=:#,/])[^\s([{=:#,/]*\d[^\s,;)\]}]*/g, `$1${VARIES}`)
    // Round LM-C132: all of "(Charge ID: ch_3Pq…)", before the value alone is taken and "(Charge )" left.
    .replace(/\/*…/g, VARIES).replace(/\([^()]*…[^()]*\)/g, " ").replace(/\s+(?:[\w.-]+:\s*|port\s+)…(?![\p{L}])/gu, " ").replace(/\([^()]*…[^()]*\)/g, " ").replace(/[[({<]\s*[….,:;=\s]*\s*[\])}>]/g, " ").replace(/…(?:[\s.,:/%-]*…)+/g, VARIES).replace(/\s+/g, " ").trim();
  // What comes after a comma or a colon is mostly a value ("…, amount … EUR").
  const cut = /^(.{4,}?)\s*[,;(]\s*[^,;(]*….*$/.exec(step);
  if (cut && !cut[1].includes(VARIES)) step = cut[1];
  step = ending(step.replace(/^[\s,;:=#–.\-|]+/, "").replace(/\s+([:,;.])/g, "$1"));
  return step.length > 100 ? `${step.slice(0, 99)}${VARIES}` : step;
}
/** Without the value a text ends with, and the word that led to it ("Assigned to …": "Assigned"). */
const ending = (step: string) => step.replace(/(?:[\s,;:=–-]+(?:for|of|on|to|by|with|from|in|at|after|within|is|and|took|#))*[\s,;:=#–.-]*…?[\s,;:=#–.-]*$/i, "").trim();

/** `tidied`, once for all texts that differ in their numbers only; "" where no word is left. */
const tidy = new Map<string, string>();
export function stepOf(whole: string): string {
  const text = whole.length > 300 ? whole.slice(0, 300) : whole;
  // A version in an address ("/api/v2") stays as it is.
  const key = /\/v\d/.test(text) ? text : text.replace(/\d+/g, "0");
  let step = tidy.get(key);
  if (step === undefined) {
    step = tidied(text);
    if (!/\p{L}/u.test(step)) step = "";
    if (tidy.size >= 50_000) tidy.clear();
    tidy.set(key, step);
  }
  return step;
}

/**
 * Round LM-C333: a line of a Celery worker, "INFO/ForkPoolWorker-3] Task mail.deliver[5ccec58f-…] succeeded in 0.88s: None". Its steps read
 * "/MainProcess] Task mail.deliver ] received", one for each task. A step is what became of the task; which task and which worker are columns.
 */
const CELERY = /^([A-Z]{4,8})\/([\w.@-]+)\]\s+(?:(Received) task: |Task )?([\w.-]+)\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22})\][:\s]*(.*)$/s;
const CELERY_ENDS: readonly (readonly [RegExp, string])[] = [[/^received\b/i, "Received"], [/^succeeded\b/, "Succeeded"], [/^retry\b/, "Retry"], [/^(?:raised unexpected|raised exception|failed)\b/, "Failed"], [/^(?:revoked|terminated|ignored|rejected)\b/, ""]];
function celeryText(rest: string, time: string, ids: ReadonlyMap<string, string>): Entry | null {
  const [, level, worker, received, task, id, said] = CELERY.exec(rest) ?? [];
  if (!id) return null;
  const known = CELERY_ENDS.find(([begins]) => begins.test(said)), took = /^succeeded in ([\d.]+)s/.exec(said)?.[1];
  // "retry: Retry in 60s: TimeoutError('renderer did not answer')", "raised unexpected: ValueError('no address')".
  const why = known && /\b([A-Z]\w*(?:Error|Exception|Timeout|Exceeded|Lost\w*))\b/.exec(said)?.[1];
  // What the task's own code wrote ("mail.deliver[…]: Sending order 4711") is read as any other line.
  const written = !received && !known ? readText(said, time, ids) : null;
  return { time, level: level.replace(/^WARN$/, "WARNING"), source: "", step: received ?? (written ? written.step || task : known![1] || inWords(/^\w+/.exec(said)![0])), text: said.length > MOST_OF_TEXT ? `${said.slice(0, MOST_OF_TEXT)}${VARIES}` : said, fields: new Map([["task_id", id], ["task", task], ["worker", worker], ...took ? [["seconds", took] as const] : [], ...why ? [["error", why] as const] : [], ...written?.fields ?? []]) };
}

const MOST_OF_LINE = 4000, MOST_OF_TEXT = 500;
/** Everything a line says after its time and level. `known`: what ids beginning with these letters were called elsewhere in the log. */
function readText(line: string, time: string, known: ReadonlyMap<string, string>): Entry {
  const fields = new Map<string, string>();
  // Of a line that carries a whole document, its beginning says what happened.
  let rest = (line.length > MOST_OF_LINE && !line.trimEnd().endsWith("}") ? line.slice(0, MOST_OF_LINE) : line).trim(), level = "", source = "";
  const celery = celeryText(rest, time, known);
  if (celery) return celery;
  // What docker compose ("shop_1  | ") and Ruby ("I, [… #881]  INFO -- : ") put around it.
  const container = /^([\w.-]+)\s+\|\s+/.exec(rest);
  if (container) { fields.set("container", container[1]); rest = rest.slice(container[0].length); }
  rest = rest.replace(/^[A-Z],\s+/, "").replace(/^#\d+\]\s*/, "");
  // The parts programs put before their text: the level, a process number, the thread and context in brackets, the logger.
  for (let part = 0; part < 7; part++) {
    const word = level ? null : LEVEL.exec(rest);
    if (word && (/^[\s[(<|]*[A-Z]{3,}/.test(rest) || /^[\s]*[[(<|]/.test(rest) || /^\s*\w+\s*[:|\]]/.test(rest))) { level = word[1].toUpperCase().replace(/^WARN(ING)?$/, "WARNING").replace(/^ERR$/, "ERROR"); rest = rest.slice(word[0].length); continue; }
    const pid = /^(?:\d+\s+)?-{2,3}\s+|^[|\-–:]+\s+|^\(?\d+\)?\s+(?=[[A-Z-])/.exec(rest);
    if (pid) { rest = rest.slice(pid[0].length); continue; }
    const bracket = /^\[([^\]]*)\]\s*:?\s*/.exec(rest);
    if (bracket) {
      const inside = bracket[1].trim(), id = WHOLE_ID.test(inside) && !/^\d+$/.test(inside) && !/^(worker|thread|main|pool|http|exec|nio|task|consumer|scheduling)/i.test(inside);
      const named = CONTEXT_ID.exec(inside), traced = TRACED.exec(inside);
      // Spring writes "[shop,<trace>,<span>]", its later versions "[<trace>-<span>]".
      if (traced) { fields.set("trace", traced[2]); if (traced[1] && !source) fields.set("app", traced[1]); }
      else if (named) fields.set(named[1], named[2]);
      else if (id) fields.set(known.get(idShape(inside)) ?? idShape(inside), inside);
      else if (inside.includes("=")) for (const [, , key, value] of inside.matchAll(PAIR)) fields.set(key, unquoted(value));
      else if (/^[\w.$/-]*[a-z][\w$]*$/i.test(inside) && !/\d/.test(inside) && inside !== "main" && !source) source = inside;
      rest = rest.slice(bracket[0].length); continue;
    }
    // "prod odoo.addons.sale: …", "com.shop.Orders.place …": a dotted name is the part of the program that wrote the line.
    const dotted = source ? null : /^(?:[\w-]+ )?[a-z_][\w$]*((?:\.[\w$<>]+)+):\s+|^[a-z]\w*(?=\.)((?:\.[\w$<>]+){2,})\s+/.exec(rest);
    if (dotted) { const name = dotted[1] ?? dotted[2]; source = name.slice(name.lastIndexOf(".") + 1); rest = rest.slice(dotted[0].length); continue; }
    const program = /^(?:([\w.-]+) )?([A-Za-z][\w./-]*)\[(\d+)\]:\s+/.exec(rest);
    // One connection of sshd or postfix is one process: its lines belong together where nothing else says so.
    if (program) { source = program[2]; fields.set("process", program[3]); if (program[1]) fields.set("host", program[1]); rest = rest.slice(program[0].length); continue; }
    const logger = source ? null : /^([A-Za-z_$][\w$]*(?:[./][\w$]+)*)(?:\s*\[[\w:.-]*\])?(?::\d+)?\s*(?::\s| - | -- |\s—\s)/.exec(rest);
    // "Payment received - order 7" is text; a logger is one word, dotted, in capitals within, or behind the level.
    if (logger && (level || /[./]|[a-z][A-Z]/.test(logger[1]))) { source = logger[1].slice(Math.max(logger[1].lastIndexOf("."), logger[1].lastIndexOf("/")) + 1); rest = rest.slice(logger[0].length); continue; }
    break;
  }
  let text = rest.trim();
  rest = jsonTail(text, fields).replace(PAIR, (_, before: string, key: string, value: string) => { if (value !== "") fields.set(key, unquoted(value)); return before; });
  const own = ["msg", "message", "event", "action", "activity", "step"].find((key) => fields.has(key));
  if (!rest.replace(/[\s,;.:|-]/g, "") && own) { rest = text = fields.get(own)!; fields.delete(own); }
  for (const key of ["level", "severity", "lvl"]) if (fields.has(key)) { level ||= fields.get(key)!.toUpperCase(); fields.delete(key); }
  for (const key of ["ts", "time", "timestamp", "@timestamp"]) fields.delete(key);
  rest = rest.replace(NAMED_ID, (all: string, before: string | undefined, noun: string, id: string, at: number, whole: string) => {
    const name = idName(noun);
    // "Completed 201 Created": a short number behind any word is a count or a code.
    // Round LM-C121: "Prüfung O-012", "Versand O-012": the words before these ids say what was done.
    const shape = idShape(id);
    // Round LM-C123: and "packed O-12" is about the order where the others say "order O-12".
    const called = known.get(shape);
    if (called !== undefined && (called === shape || shape !== "number" && called !== name && CASE_WORD.test(idName(called)) && !CASE_WORD.test(name) && !WHO_OR_WHERE.test(name))) { if (!fields.has(called)) fields.set(called, id); return `${before ? ` ${before}` : ""} ${noun} `; }
    if (NO_NOUN.has(name) || /^\d{1,3}$/.test(id) && !CASE_WORD.test(name) && !/[:#=]/.test(all)) return all;
    if (!fields.has(name)) fields.set(name, id);
    // "Order 17 shipped" keeps its noun, "shipped for order 17" does not need it.
    if (whole.slice(0, at).trim() === "" && /^\s*[:|-]\s/.test(whole.slice(at + all.length))) return " ";
    return before && CASE_WORD.test(name) ? " " : before ? ` ${before} ${noun} ` : ` ${noun} `;
  });
  rest = rest.replace(BARE_ID, (all: string, before: string, id: string) => {
    const shape = idShape(id), name = known.get(shape);
    if (!name && (shape === "number" || /^(v|ver|x|p|t|h|q|utf|sha|md|http|ipv?)$/i.test(shape))) return all;
    if (!fields.has(name ?? shape)) fields.set(name ?? shape, id);
    return before.trim() === "" ? before : " ";
  });
  rest = rest.replace(/\b(user|username|login)\s+["']?([\w.@-]+)["']?(?=\s+(?:from|at|on|with|by)\b|\s*[,;]|$)/gi, (all: string, noun: string, name: string) => {
    if (/^(in|out|not|is|was|\w+(ed|ing))$/i.test(name) || !/\w/.test(name)) return all;
    if (!fields.has("user")) fields.set("user", name);
    return noun;
  });
  // Numbers with a word before them ("amount 630.00", "took 35 ms" has none) are values of the line.
  for (const [, noun, value] of rest.matchAll(/\b([A-Za-zÀ-ž]{3,24})[ :=]+(-?\d+(?:\.\d+)?)(?![\w.:-]*[\d:])/g)) { const name = idName(noun); if (!NO_NOUN.has(name) && !/(ed|ing)$/.test(name) && !fields.has(name)) fields.set(name, value); }
  return { time, level, source, fields, step: stepOf(rest) || source, text: text.length > MOST_OF_TEXT ? `${text.slice(0, MOST_OF_TEXT)}${VARIES}` : text };
}

type Reader = (line: string) => Entry | "aside" | null;

const ACCESS = /^(?:[\w.-]+:\d+ )?(\S+) \S+ (\S+|"[^"]*") \[(\d\d)\/(\w{3})\/(\d{4}):(\d\d:\d\d:\d\d) ([+-]\d{4})\] "([A-Z]+) (\S+)[^"]*" (\d{3}) (\d+|-)(?: "([^"]*)" "([^"]*)")?/;
const ASSET = /\.(css|js|mjs|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|mp4|webm|txt|xml)$/i;
const ROBOT = /bot\b|crawl|spider|slurp|monitor|uptime|curl\/|wget|python-requests|healthcheck/i;
/** Half an hour without a page ends a visit, as web statistics count them. */
const VISIT_PAUSE = 30 * 60_000;

/** A page's address without its query, and with "…" for the ids in it: "/orders/4711/pay" is "/orders/…/pay". */
export function pageName(address: string): string {
  const path = address.replace(/^https?:\/\/[^/]+/, "").split(/[?#;]/, 1)[0].replace(/\/+$/, "") || "/";
  return path.split("/").map((part) => /^v\d{1,2}$/.test(part) ? part : /\d/.test(part) && (/^\W*\d+\W*$/.test(part) || /\d{2,}/.test(part) || part.length > 12) || part.length > 40 ? VARIES : part).join("/");
}

function pageEntry(time: string, visitor: string, user: string, method: string, address: string, fields: [string, string][]): Entry | "aside" {
  const page = pageName(address);
  if (ASSET.test(page)) return "aside";
  const all = new Map<string, string>([...user && user !== "-" ? [["user", user] as const] : [], ...address === page ? [] : [["address", address] as const], ...fields.filter(([, value]) => value && value !== "-")]);
  // An id in the address ("/orders/4711/pay") can be the case, too.
  for (const [, noun, id] of address.split("?", 1)[0].matchAll(/\/([A-Za-z_-]{3,})\/([^/]*\d[^/]*)(?=\/|$)/g)) { const name = idName(noun).replace(/ies$/, "y").replace(/s$/, ""); if (!all.has(name)) all.set(name, id); }
  all.set(VISIT, user && user !== "-" ? user : visitor);
  return { time, level: "", source: "", fields: all, step: method === "GET" || method === "HEAD" ? page : `${method} ${page}`, text: "" };
}
const VISIT = "\u0000visitor";

const accessReader: Reader = (line) => {
  const found = ACCESS.exec(line);
  if (!found) return null;
  const [, ip, user, day, month, year, clock, zone, method, address, status, bytes, from, browser] = found;
  if (browser && ROBOT.test(browser)) return "aside";
  return pageEntry(iso(year, monthOf(month), day, clock, zone), `${ip}\u0000${browser ?? ""}`, unquoted(user), method, address, [["status", status], ["bytes", bytes], ["referrer", from ?? ""]]);
};

/** The web server of Windows (IIS): a "#Fields:" line names the columns, times are UTC. */
function iisReader(): Reader {
  let names: string[] = [];
  return (line) => {
    if (line.startsWith("#")) { if (line.startsWith("#Fields:")) names = line.slice(8).trim().split(" "); return "aside"; }
    const values = line.split(" "), get = (name: string) => { const value = values[names.indexOf(name)] ?? ""; return value === "-" ? "" : value; };
    if (!names.length || values.length !== names.length || !get("date") || !get("time") || !get("cs-uri-stem")) return null;
    const browser = get("cs(User-Agent)");
    return ROBOT.test(browser) ? "aside" : pageEntry(`${get("date")}T${get("time")}Z`, `${get("c-ip")}\u0000${browser}`, get("cs-username"), get("cs-method"), get("cs-uri-stem"), [["status", get("sc-status")], ["milliseconds", get("time-taken")]]);
  };
}

/** Round LM-C132: the log of Nagios, Icinga and Naemon: "[1740992262] SERVICE ALERT: web5;HTTP;CRITICAL;HARD;3;Connection refused". */
const MONITOR = /^\[(\d{10})\] ([A-Z][A-Z ]+): (.+)$/;
const FINE = /^(?:OK|UP|RECOVERY)$/;
/** A notice of the end of a trouble comes a moment after it. */
const MONITOR_AFTER = 300;
/** A case is one trouble of a service or host: from the first check that failed to the one that went well again. */
function monitorReader(): Reader {
  const open = new Map<string, { id: string; since: number; ended?: number }>();
  return (line) => {
    const [, at, kind, rest] = MONITOR.exec(line) ?? [];
    if (!at) return null;
    const time = Number(at), said = new Date(time * 1000).toISOString().replace(".000Z", "Z"), values = rest.split(";").map((value) => value.trim());
    const entry = (step: string, fields: [string, string | undefined][], text = ""): Entry => ({ time: said, level: "", source: "", step, text, fields: new Map(fields.filter((field): field is [string, string] => !!field[1])) });
    const alert = /^(SERVICE|HOST) ALERT$/.exec(kind), notice = /^(SERVICE|HOST) NOTIFICATION$/.exec(kind), told = kind === "EXTERNAL COMMAND" ? /^ACKNOWLEDGE_(SVC|HOST)_PROBLEM$/.exec(values[0]) : null;
    const of = (alert ?? notice ?? told)?.[1];
    if (!of) return entry(inWords(kind), []);
    const [host, service = ""] = (alert ? values : values.slice(1)).slice(0, of === "HOST" ? 1 : 2), own = `${host}\u0000${service}`, name = `${host} ${service}`.trim(), now = (alert ? values : values.slice(1))[of === "HOST" ? 1 : 2] ?? "";
    let trouble = open.get(own);
    if (trouble && (time < trouble.since || trouble.ended !== undefined && (alert && !FINE.test(now) || time > trouble.ended + MONITOR_AFTER || time < trouble.ended))) trouble = undefined;
    if (!trouble && alert && !FINE.test(now)) open.set(own, trouble = { id: `${name} ${said.slice(0, 16).replace("T", " ")}`, since: time });
    const about: [string, string | undefined][] = [["incident", trouble?.id], ["host", host], ["check", service]];
    if (alert) {
      if (trouble && FINE.test(now)) trouble.ended = time;
      // "Soft" is a state that is still being checked again.
      return entry(`${inWords(now)}${FINE.test(now) ? "" : values[of === "HOST" ? 2 : 3] === "SOFT" ? " (first checks)" : " (confirmed)"}`, about, values.slice(of === "HOST" ? 4 : 5).join("; "));
    }
    return told ? entry("Acknowledged", [...about, ["user", values.at(-2)]], values.at(-1)) : entry(`Notified: ${/^\w+/.exec(now)?.[0].toLowerCase() ?? ""}`, [...about, ["user", values[0]]]);
  };
}

/** Lines of which one in `n` or more reads as a line of the log are one (a stack trace adds lines of its own). */
const readable = (lines: readonly string[], read: Reader) => { let good = 0; for (const line of lines) if (read(line)) good++; return good / Math.max(1, lines.length); };

/** A table that happens to be named ".log" or start with a time: the same number of fields on every line. */
const isTabular = (lines: readonly string[]) => !lines[0]?.includes("{\"") && ["\t", ";", "|", ","].some((delimiter) => {
  // A line of a log has its time in front of a text; a table's row has it in a cell of its own.
  const timed = lines.slice(0, 20).find((line) => TIME.test(line))?.replace(/(:\d\d),(\d{3})\b/, "$1.$2");
  if (timed && !csvHeaderNames(timed, delimiter).some((value) => { const found = TIME.exec(value); return found !== null && value.trim().length <= found[0].trim().length + 4; })) return false;
  const widths = lines.slice(0, 60).map((line) => csvHeaderNames(line, delimiter).length);
  return widths[0] >= 3 && widths.filter((width) => width === widths[0]).length >= widths.length * 0.95;
});

export interface ProgramLogNote {
  source: File;
  /** What a case is: "order", or null for the visits of a web server's log. */
  by: string | null;
  cases: number;
  rows: number;
  /** Lines that name no case, those that carry one on (a stack trace), and those of robots, pictures and scripts. */
  without: number;
  continued: number;
  aside: number;
  /** Round LM-C80: the ids by which lines that do not name the case are put with it ("request": those of a request that names it elsewhere). */
  through?: string[];
  /** Round LM-C121: the lines are a chat's, or stand under the days of a journal. */
  noted?: NotedText["kind"];
  /** Round LM-C123: the mails or appointments whose order only their text names. */
  within?: number;
  /** Other ids the lines could be put together by, null for visits. */
  others: (string | null)[];
}
const notes = new WeakMap<File, ProgramLogNote>();
export const programLogNote = (file: File | null | undefined): ProgramLogNote | undefined => file ? notes.get(file) : undefined;
export function keepProgramLogNote(from: File, to: File): void { const note = notes.get(from); if (note) notes.set(to, note); }

const VISITS = "visits";
/** The log to open again with its lines put together by another id (null: by visit). */
export const programLogBy = (source: File, by: string | null): File => jsonPickFile(source, by ?? VISITS);

const count = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
/** What a case is called: “order id”, or “ORD-…” for ids nothing in the log names. */
export const caseWord = (by: string) => /^[A-Z]{1,8}$/.test(by) ? `${by}-…` : by.replace(/_/g, " ");
/** What a chat, a mailbox and a calendar are made of. */
const ENTRY: Partial<Record<string, string>> = { chat: "message", mailbox: "mail", calendar: "appointment" };
export function programLogNoteText(note: ProgramLogNote): string {
  const how = note.by === null
    ? `This web server log was read as visits: the ${count(note.cases, "case")} are the pages one visitor opened without a pause of half an hour, and a step is a page.`
    : `${note.noted === "chat" ? "This chat was read message by message, with who wrote it as who did the step" : note.noted === "journal" ? "This journal was read line by line, each with the day over it" : note.noted === "mailbox" ? "This mailbox was read by the subjects of its mails, with who sent one as who did the step" : note.noted === "calendar" ? "This calendar was read by the titles of its appointments, each from when it begins to when it ends" : "This log was read line by line"}: a case is all ${ENTRY[note.noted!] ?? "line"}s with the same “${caseWord(note.by)}” (${note.cases.toLocaleString("en-US")} of them), and a step is what ${note.noted === "calendar" ? "an" : "a"} ${ENTRY[note.noted!] ?? "line"} says without its numbers and ids.`;
  const within = note.within ? ` ${count(note.within, ENTRY[note.noted!] ?? "line")} ${note.within === 1 ? "names" : "name"} it only in ${note.within === 1 ? "its" : "their"} text.` : "";
  const through = `${within}${note.through?.length ? ` Lines that name only a ${note.through.map((name) => `“${caseWord(name)}”`).join(" or ")} are put with the “${caseWord(note.by!)}” it is about.` : ""}`;
  const out = [
    note.without ? `${count(note.without, ENTRY[note.noted!] ?? "line")} without ${note.by === null ? "a visitor" : `“${caseWord(note.by)}”`}` : "",
    note.aside ? `${count(note.aside, "request")} for pictures and scripts or by robots` : "",
    note.continued && note.noted !== "journal" ? `${count(note.continued, "line")} without a time${note.noted ? "" : " (such as error details)"}` : "",
  ].filter(Boolean);
  return out.length ? `${how}${through} Left out: ${out.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : how + through;
}

/**
 * Round LM-C80: the names by whose values lines without a `by` belong to one: a request's lines name its order once, at
 * most. Each value goes with one `by` only, and some of its lines do not say which.
 */
function linksTo(entries: readonly Entry[], by: string): string[] {
  const found = new Map<string, { of: Map<string, string | null>; alone: Map<string, number> }>();
  for (const { fields } of entries) {
    const own = fields.get(by);
    for (const [name, value] of fields) {
      if (name === by || name === VISIT || !value || value.length > 80) continue;
      let link = found.get(name);
      if (!link) {
        const plain = idName(name);
        if (MEASURE.test(plain) || WHO_OR_WHERE.test(plain) || RESOURCE_WORD.test(plain)) continue;
        found.set(name, link = { of: new Map(), alone: new Map() });
      }
      if (own === undefined) link.alone.set(value, (link.alone.get(value) ?? 0) + 1);
      else { const known = link.of.get(value); link.of.set(value, known === undefined || known === own ? own : null); }
    }
  }
  return [...found].flatMap(([name, { of, alone }]) => {
    const single = [...of.values()].filter((own) => own !== null), helped = [...alone].reduce((sum, [value, lines]) => sum + (of.get(value) ? lines : 0), 0);
    return single.length >= 0.95 * of.size && new Set(single).size >= 2 && helped >= Math.max(2, 0.01 * entries.length) ? [{ name, helped }] : [];
  }).sort((a, b) => b.helped - a.helped).slice(0, 3).map(({ name }) => name);
}

/** The id the lines are about where `first`, which most of them share, is one of the program's own: an order goes through several requests. */
function caseBehind(entries: readonly Entry[], first: string, names: readonly string[]): string {
  if (!PASSING.test(idName(first)) && first !== "REQ") return first;
  const all = entries.filter(({ fields }) => fields.has(first)).length;
  let best = first, most = 0.5 * all;
  for (const name of names) {
    const plain = idName(name);
    if (name === first || PASSING.test(plain) || name === "REQ" || WHO_OR_WHERE.test(plain) || !(CASE_WORD.test(plain) || plain.split("_").some((word) => CASE_WORD.test(word)) || /^[A-Z]+$/.test(name) || /(^|_)id$|Id$|ID$/.test(name))) continue;
    if (!linksTo(entries, name).includes(first)) continue;
    const of = new Map<string, string>(), passes = new Map<string, number>();
    for (const { fields } of entries) { const value = fields.get(first), own = fields.get(name); if (value && own && !of.has(value)) { of.set(value, own); passes.set(own, (passes.get(own) ?? 0) + 1); } }
    const lines = entries.filter(({ fields }) => fields.has(name) || of.has(fields.get(first) ?? "")).length;
    // One request an order: the request says as much, and also holds those of no order.
    if (of.size >= 1.2 * passes.size && lines > most) { best = name; most = lines; }
  }
  return best;
}

/** Names whose values make cases: several lines share each, and those lines say more than one thing. */
function caseNames(entries: readonly Entry[]): string[] {
  const groups = new Map<string, Map<string, Set<string>>>(), lines = new Map<string, number>();
  for (const { fields, step } of entries) for (const [name, value] of fields) {
    if (name === VISIT || !value || value.length > 80 || MEASURE.test(idName(name))) continue;
    let values = groups.get(name);
    if (!values) groups.set(name, values = new Map());
    let steps = values.get(value);
    if (!steps) values.set(value, steps = new Set());
    steps.add(step);
    lines.set(name, (lines.get(name) ?? 0) + 1);
  }
  const scored = [...groups].flatMap(([name, values]) => {
    const of = lines.get(name)!, each = of / values.size, steps = [...values.values()].reduce((sum, own) => sum + own.size, 0) / values.size, plain = idName(name);
    // A handful of values, each on hundreds of lines, are a status or a machine; a number with a decimal point is an amount.
    // Round LM-C333: "task" names one of four kinds of work beside the "task_id" of each.
    if ((groups.get(`${name}_id`)?.size ?? 0) >= 3 * values.size) return [];
    if (values.size < 2 || steps < 1.5 || each < 1.5 || [...values.keys()].some((value) => /^-?\d*\.\d+$/.test(value))) return [];
    const kind = plain === "process" ? 0.3 : CASE_WORD.test(plain) || plain.split("_").some((word) => CASE_WORD.test(word)) || /^[A-Z]+$/.test(name) || /(^|_)id$|Id$|ID$/.test(name) && !WHO_OR_WHERE.test(plain) ? 1 : WHO_OR_WHERE.test(plain) ? 0.15 : 0.5;
    return [{ name, score: kind * (of / entries.length) * Math.min(1, steps / 3) * (each > 200 ? 0.3 : 1) }];
  });
  return scored.filter(({ score }) => score > 0.01).sort((a, b) => b.score - a.score).map(({ name }) => name);
}

/** Words that change from line to line in a text that is otherwise the same ("Assigned to Anna"): read as "…" from this many on. */
const MANY_WORDS = 20;
/** The words of a step; a name of several ("Anna Berg") behind the first word is one. */
const wordsOf = (step: string) => step.match(/(?<=\S )[\p{Lu}][\p{L}'.-]*(?: [\p{Lu}][\p{L}'.-]*)+|\S+/gu) ?? [];
const keys = (step: string) => { const words = wordsOf(step); return words.length < 2 || words.length > 25 ? [] : words.map((_, index) => [...words.slice(0, index), VARIES, ...words.slice(index + 1)].join(" ")); };
/**
 * Steps whose texts differ in one word (or name) only, by that word taken out; learned from the sample. `value`: the word,
 * where the text says it was done by it ("approved by Anna Berg").
 */
export const mergedSteps = (steps: Iterable<string>): (step: string) => { step: string; by?: string } => mergedBy(varyingSteps(steps));

/** Round NF: what mergedSteps learns, as data for the helpers that read a large table: the steps with a word left out that many share. */
export function varyingSteps(steps: Iterable<string>): ReadonlySet<string> {
  const at = new Map<string, Set<string>>();
  for (const step of new Set(steps)) for (const key of keys(step)) { let words = at.get(key); if (!words) at.set(key, words = new Set()); words.add(step); }
  // "… received" is every step of a small log; two words must stay.
  return new Set([...at].filter(([key, words]) => words.size >= MANY_WORDS && key.replace(/…/g, "").trim().includes(" ")).map(([key]) => key));
}
export function mergedBy(many: ReadonlySet<string>): (step: string) => { step: string; by?: string } {
  if (!many.size) return (step) => ({ step });
  const seen = new Map<string, { step: string; by?: string }>();
  return (step) => {
    let found = seen.get(step);
    if (!found) {
      const index = keys(step).findIndex((key) => many.has(key)), words = wordsOf(step);
      found = index < 0 ? { step } : { step: ending(keys(step)[index]), ...(/^(by|von|par|por|da|door)$/i.test(words[index - 1] ?? "") ? { by: words[index] } : {}) };
      if (seen.size < 100_000) seen.set(step, found);
    }
    return found;
  };
}

const cell = (value: string) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
/** The first part of a log, from which its form, ids and columns are learned. */
const SAMPLE_BYTES = 4 << 20, COLUMNS = 14;

async function forEachLine(file: File, take: (line: string) => void, signal?: AbortSignal): Promise<void> {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let carry = "", since = performance.now();
  for (;;) {
    const { done, value } = await reader.read();
    signal?.throwIfAborted();
    if (done) break;
    const lines = (carry + value).split(/\r?\n/);
    carry = lines.pop()!;
    for (const line of lines) take(line);
    // A file held in memory streams without a pause: the page gets its turn.
    if (performance.now() - since > 40) { await new Promise((resolve) => setTimeout(resolve, 0)); since = performance.now(); }
  }
  if (carry) take(carry);
}

/** A line's JSON record: the whole line, or behind a short head where the record has its own time (UiPath's robots). */
function jsonOf(line: string): string | null {
  const [, head, record] = /^([^{]{0,60})(\{.*\})\s*$/.exec(line) ?? [];
  if (!record) return null;
  try { const value = JSON.parse(record) as object; return !head.trim() || Object.keys(value).some((key) => /time|date|^@?ts$/i.test(key)) ? record : null; } catch { return null; }
}

const TEXT_KEY = ["message", "msg", "@m", "@mt", "short_message", "event", "eventName", "event_name", "action", "log", "text"], TIME_KEY = /^@?(t|ts|time|timestamp|date|datetime|event_?time|asctime|logged_?at|created_?at)$/i;
/** A time written as a number: seconds, or thousandths, millionths or billionths of one. */
const clockOf = (value: unknown): string | null => {
  if (typeof value === "string") { const at = timeIn(value, true, () => new Date().getUTCFullYear()); return at && at.from === 0 ? at.time : /^\d{10}(\.\d+)?$|^\d{13}$/.test(value) ? clockOf(Number(value)) : null; }
  if (typeof value !== "number" || value < 1e8) return null;
  const at = new Date(value < 1e11 ? value * 1000 : value < 1e14 ? value : value < 1e17 ? value / 1e3 : value / 1e6);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
};
/** Bunyan and pino write levels as numbers. */
const LEVELS: Record<string, string> = { 10: "TRACE", 20: "DEBUG", 30: "INFO", 40: "WARNING", 50: "ERROR", 60: "FATAL" };

/** A log of JSON records, one a line, each with a text and a time: its text is read as a line's is, its fields are the line's. */
const recordReader = (known: ReadonlyMap<string, string>, ownNames = new Map<string, string>()): Reader => (line) => {
  const record = jsonOf(line);
  if (record === null) return null;
  const values = JSON.parse(record) as Record<string, unknown>, textKey = TEXT_KEY.find((key) => typeof values[key] === "string"), timeKey = Object.keys(values).find((key) => TIME_KEY.test(key) && clockOf(values[key]) !== null);
  if (!textKey || !timeKey) return null;
  const own = (values[textKey] as string).trim(), inside = timeIn(own, true, () => new Date().getUTCFullYear());
  const entry = readText(inside?.from === 0 ? own.slice(inside.to).replace(/^[\])}:,|\s]+/, "") : own, clockOf(values[timeKey])!, known);
  const fields = new Map<string, string>();
  const add = (name: string, value: unknown) => {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) { for (const [key, inner] of Object.entries(value)) if (typeof inner !== "object") add(key, inner); return; }
    if (value === null || typeof value === "object" || value === "") return;
    if (/^(level|severity|lvl|@l|levelname)$/i.test(name)) entry.level = LEVELS[String(value)] ?? String(value).toUpperCase(); else if (!fields.has(name)) fields.set(name, String(value));
  };
  for (const [name, value] of Object.entries(values)) if (name !== textKey && name !== timeKey) add(name, value);
  // The record's own names go before those read out of its text; "order ORD-7" in one is the "orderId" of others.
  for (const name of fields.keys()) if (!ownNames.has(idName(name))) ownNames.set(idName(name), name);
  for (const [name, value] of entry.fields) { const own = ownNames.get(idName(name)) ?? name; if (!fields.has(own)) fields.set(own, value); }
  return { ...entry, fields };
};

/** What a text's first lines are: the reader of a program's log, "json" for JSON records a line, or null for any other text. */
function readerOf(lines: readonly string[], known: ReadonlyMap<string, string>, now: number): Reader | "json" | null {
  if (jsonOf(lines[0] ?? "") !== null && readable(lines, (line) => jsonOf(line) === null ? null : "aside") > 0.6) return "json";
  if (readable(lines, accessReader) > 0.6) return accessReader;
  if (lines.some((line) => line.startsWith("#Fields:")) && readable(lines, iisReader()) > 0.6) return iisReader();
  if (readable(lines, (line) => MONITOR.test(line) ? "aside" : null) > 0.6) return monitorReader();
  const dates = lines.flatMap((line) => { const found = TIME.exec(line.slice(0, 120)); return found?.[11] ? [found[11]] : []; }), dayFirst = dayFirstColumn(dates);
  // Syslog leaves the year out: the latest one that is not after the file was written.
  const year = (month: number, day: number) => { const last = new Date(now + 86_400_000); return Date.UTC(last.getUTCFullYear(), month - 1, day) > last.getTime() ? last.getUTCFullYear() - 1 : last.getUTCFullYear(); };
  const stamped: Reader = (line) => {
    // "ts=2025-03-03T08:07:18Z level=info …" has its time among its pairs.
    const at = timeIn(line, dayFirst, year);
    if (!at) return null;
    const before = line.slice(0, at.from).replace(/[\s[("]*(?:@?t(?:s|ime(?:stamp)?)=)?[["(]*$/i, "");
    return readText(`${before} ${line.slice(at.to).replace(/^["\]):,|\s]+/, "")}`, at.time, known);
  };
  return readable(lines, (line) => timeIn(line, dayFirst, year) ? "aside" : null) > 0.4 ? stamped : null;
}

/**
 * Round LM-C120: lines somebody wrote down: "03.03.2025 08:15 O-12 received (Ann)", "3/3/25: …". A program's lines have
 * the seconds, these hardly ever, and none was read. The day stands first on (nearly) every line.
 */
const NOTED = /^[\s[(*•–-]{0,4}(\d{4}-\d\d?-\d\d?|\d{1,2}([./-])\d{1,2}\2(?:\d{4}|\d\d))(?:(?:,?\s+|T)(\d{1,2})[:.]([0-5]\d)(?:\s?(?:uhr|h)\b|\s?([ap])\.?m\b\.?)?)?(?=[\s:,;\])–-])[\s:,;\])–-]*/i;
function noteReader(lines: readonly string[], known: ReadonlyMap<string, string>): Reader | null {
  const noted = lines.filter((line) => NOTED.test(line)).length >= lines.length * 0.8;
  if (!noted) return null;
  const days = lines.flatMap((line) => { const day = NOTED.exec(line)?.[1]; return day ? [day] : []; }), dayFirst = dayFirstColumn(days);
  return (line) => {
    const found = NOTED.exec(line);
    if (!found) return null;
    const [all, day, , hour, minute, half] = found, clock = hour === undefined ? "00:00" : `${String(Number(hour) % (half ? 12 : 24) + (half?.toLowerCase() === "p" ? 12 : 0)).padStart(2, "0")}:${minute}`;
    const at = new Date(parseStartTime(`${day.replace(/^(\d{1,2}[./-]\d{1,2}[./-])(\d\d)$/, (_, before: string, year: string) => `${before}20${year}`)} ${clock}:00`, dayFirst));
    if (Number.isNaN(at.getTime())) return null;
    // Who did it, in brackets or behind a dash at the end.
    const rest = line.slice(all.length), by = SIGNED.exec(rest), who = by?.[2] ?? by?.[3];
    const entry = readText(by ? by[1] : rest, iso(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), `${clock}:00`), known);
    if (who && !entry.fields.has("user")) entry.fields.set("user", who);
    return entry;
  };
}

/** Round LM-C121: a chat's or a journal's lines, each with who wrote it. */
const notedReader = ({ read }: NotedText, known: ReadonlyMap<string, string>): Reader => (line) => {
  const noted = read(line);
  if (!noted) return null;
  const entry = readText(noted.text, noted.time, known);
  if (noted.who && !entry.fields.has("user")) entry.fields.set("user", noted.who);
  if (noted.end) entry.end = noted.end;
  // Round LM-C123: "Your order has shipped" says in its text which one.
  if (noted.more && ![...entry.fields].some(([name, value]) => orderId(name, value))) for (const [name, value] of readText(noted.more, noted.time, known).fields) if (orderId(name, value) && !entry.fields.has(name)) { entry.fields.set(name, value); entry.within = true; }
  return entry;
};
/** Whether a value read out of a text names what the text is about: "order 4711", "O-12", not a telephone number or a year. */
const orderId = (name: string, value: string) => WHOLE_ID.test(value) && (CASE_WORD.test(idName(name)) || /^[A-Z]{1,8}$/.test(idShape(value)));

/** Round LM-C122: messages that name no order: what they are, and what to do. */
const NO_ORDERS = (what: string) => `${what} name no order, request or other number they are about, so they cannot be put together into cases. Open the list the process is kept in as CSV or Excel, with a column for the case and one for the step.`;
/** Round LM-C122: a mailbox, a calendar or messages copied out of a chat, a line for each; null for any other text. */
async function messagesLog(file: File, messages: readonly NotedLine[], kind: NotedText["kind"], signal: AbortSignal | undefined, source: File): Promise<File | null> {
  const text = messageText(messages), known = new Map<string, string>();
  return linesTable(new File([text], file.name, { type: "text/plain", lastModified: file.lastModified }), text.split("\n").slice(0, 2000), notedReader({ kind, read: messageOf }, known), known, false, signal, source, kind);
}
/** Round LM-C122: the log in a mailbox (.mbox, .eml) or a calendar (.ics). */
export async function messageFileLog(file: File, signal?: AbortSignal, source = file): Promise<File> {
  const mail = isMailName(file.name), reader = mailReader();
  if (mail) await forEachLine(file, reader.take, signal);
  const messages = mail ? reader.end() : isCalendarName(file.name) ? calendarEntries(await file.text(), file.lastModified || Date.now()) : [];
  if (!messages.length) throw new Error(mail ? "this file holds no mails Minera can read (.mbox and .eml do). Open a CSV, Excel, XES or OCEL file." : "this calendar holds no appointments. Open a CSV, Excel, XES or OCEL file.");
  const log = await messagesLog(file, messages, mail ? "mailbox" : "calendar", signal, source);
  if (!log) throw new Error(NO_ORDERS(mail ? "the subjects of these mails" : "the titles of these appointments"));
  return log;
}

const NO_CASE = "its lines share no order, request or other id, so they cannot be put together into cases. Open a log whose lines name what they are about (“order=4711”, “for order 4711”), or a CSV with a column for it.";

/**
 * The log's lines as a table with a case, a step and a time; null when the text is no program's log. `sure`: its name says
 * it is one, so what cannot be read is an error.
 */
export async function programLogFile(file: File, sure: boolean, signal?: AbortSignal, source = file): Promise<File | null> {
  const head = await file.slice(0, SAMPLE_BYTES).text(), lines = head.split(/\r?\n/), known = new Map<string, string>();
  if (file.size > SAMPLE_BYTES) lines.pop();
  if (head.includes("\0")) { if (sure) throw new Error("this file is not a text log. Open a CSV, XES or OCEL file, or a program's log as text."); return null; }
  const table = await fieldsTable(file, signal);
  if (table) return table;
  const filled = lines.filter((line) => line.trim() !== "");
  const noted = sure ? null : notedText(filled.slice(0, 2000));
  const read = noted ? notedReader(noted, known) : filled.length > 1 ? readerOf(filled.slice(0, 2000), known, file.lastModified || Date.now()) ?? noteReader(filled.slice(0, 2000), known) : null;
  if (read === "json") {
    if (!sure) return null;
    // Records that are a program's lines are put together as those are; any others are a table of their own.
    const lines = recordReader(known), log = readable(filled.slice(0, 2000), lines) > 0.6 ? await linesTable(file, filled, lines, known, false, signal, source) : null;
    if (log) return log;
    const parts: string[] = [];
    let written = "";
    await forEachLine(file, (line) => { const record = jsonOf(line); if (record === null) return; written += `${record}\n`; if (written.length > 1 << 22) { parts.push(written); written = ""; } }, signal);
    return new File([...parts, written], `${file.name}.jsonl`, { type: "application/json", lastModified: file.lastModified });
  }
  const copied = sure || noted || file.size > SAMPLE_BYTES * 64 || !copiedChat(filled.slice(0, 2000), file.lastModified) ? null : copiedChat((await file.text()).split(/\r?\n/), file.lastModified);
  if (copied) { const log = await messagesLog(file, copied, "chat", signal, source); if (log) return log; }
  if (!noted && isTabular(filled) && !ACCESS.test(filled[0]) && !MONITOR.test(filled[0])) return sure ? new File([file], `${file.name}.csv`, { type: "text/csv", lastModified: file.lastModified }) : null;
  if (!read) { if (sure) throw new Error("this file is not an event log Minera can read: its lines have no date and time. Open a CSV, XES or OCEL file, or a program's log whose lines begin with their time."); return null; }
  return linesTable(file, filled, read, known, sure, signal, source, noted?.kind);
}

/** Round OP: a site of hundreds of articles is one of "/blog/…" (page-steps.ts), as in a table of clicks; the address stays a column. Null where its pages are few. */
function pagesFolded(entries: readonly Entry[]): ((entry: Entry) => void) | null {
  const PAGE = /^(?:[A-Z]+ )?(?=\/)/, rows = new Map<string, number>();
  for (const { step } of entries) if (PAGE.test(step)) { const page = step.replace(PAGE, ""); rows.set(page, (rows.get(page) ?? 0) + 1); }
  const read = readPages(rows);
  if (!read.folded.size) return null;
  const stepOf = pageStep(read);
  return (entry) => {
    const page = entry.step.replace(PAGE, ""), step = page[0] === "/" ? stepOf(page) : page;
    if (step === page) return;
    if (!entry.fields.has("address")) entry.fields.set("address", page);
    entry.step = entry.step.slice(0, entry.step.length - page.length) + step;
  };
}

/** A program that begins anew after so long under the same number is another run of it (ms). */
const RUN_PAUSE = 3_600_000;
/** A message's words alone: "O-12 received!" says no more than its order and its step. */
const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The table of a log whose lines `read` understands; null (or, for one that is `sure` a log, an error) where nothing says which belong together. */
async function linesTable(file: File, filled: readonly string[], read: Reader, known: Map<string, string>, sure: boolean, signal: AbortSignal | undefined, source: File, noted?: NotedText["kind"]): Promise<File | null> {
  const sampled = () => filled.map(read).filter((entry): entry is Entry => entry !== null && entry !== "aside");
  let entries = sampled();
  // "order ORD-1000" on one line names the "ORD-1000" of the others.
  const called = new Map<string, Map<string, number>>();
  for (const { fields } of entries) for (const [name, value] of fields) {
    const shape = idShape(value);
    if (shape === "number" || shape === name || !WHOLE_ID.test(value)) continue;
    const names = called.get(shape) ?? new Map<string, number>();
    called.set(shape, names.set(name, (names.get(name) ?? 0) + 1));
  }
  for (const [shape, names] of called) {
    const often = [...names].sort((a, b) => b[1] - a[1]), all = often.reduce((sum, [, count]) => sum + count, 0);
    // Several words before the ids of one kind, none of them the usual one, are steps and no name for it.
    known.set(shape, often.length > 1 && often[0][1] < all * 0.6 && !often.some(([name]) => CASE_WORD.test(idName(name)) || idName(name).split("_").some((word) => CASE_WORD.test(word)) || name !== idName(name)) ? shape : often[0][0]);
  }
  if (known.size) entries = sampled();
  const visits = entries.some(({ fields }) => fields.has(VISIT)), names = caseNames(entries), picked = jsonPick(source);
  const folded = visits ? pagesFolded(entries) : null;
  if (folded) entries.forEach(folded);
  const by = visits && (picked === undefined || picked === VISITS || !names.includes(picked)) ? null : picked !== undefined && names.includes(picked) ? picked : names.length ? caseBehind(entries, names[0], names) : undefined;
  if (by === undefined) { if (sure) throw new Error(NO_CASE); return null; }
  const links = by === null ? [] : linksTo(entries, by);
  const often = new Map<string, number>(), first = new Map<string, string>(), varied = new Set<string>();
  for (const { fields } of entries) for (const [name, value] of fields) {
    if (name === VISIT || name === by) continue;
    often.set(name, (often.get(name) ?? 0) + 1);
    if (!first.has(name)) first.set(name, value); else if (first.get(name) !== value) varied.add(name);
  }
  const resource = [...often.keys()].find((name) => RESOURCE_WORD.test(idName(name)));
  const columns = [...often].filter(([name, times]) => name !== resource && varied.has(name) && times >= Math.max(2, entries.length * 0.02)).sort((a, b) => b[1] - a[1]).slice(0, COLUMNS).map(([name]) => name);
  const step = mergedSteps(entries.map((entry) => entry.step)), who = resource !== undefined || entries.some((entry) => step(entry.step).by);
  const levels = new Set(entries.map((entry) => entry.level)).size > 1, sources = new Set(entries.map((entry) => entry.source)).size > 1, texts = entries.some((entry) => entry.text && entry.text !== entry.step && !(noted && by && bare(entry.text.replace(entry.fields.get(by) ?? "", "")) === bare(entry.step)));
  const taken = new Set(["case_id", "activity", "start_timestamp", "timestamp", "resource", "level", "source", "text"]), lasting = noted === "calendar" && entries.filter((entry) => entry.end).length >= entries.length / 2, header = ["case_id", "activity", ...lasting ? ["start_timestamp"] : [], "timestamp", ...who ? ["resource"] : [], ...levels ? ["level"] : [], ...sources ? ["source"] : [], ...columns.map((name) => { let own = name; while (taken.has(own.toLowerCase())) own = `${own}_value`; taken.add(own.toLowerCase()); return own; }), ...texts ? ["text"] : []];
  const parts: string[] = [], cases = new Set<string>(), visitors = new Map<string, { last: number; visit: string }>(), named = new Map<string, number>();
  /** The case each request (or other id by which lines are linked) is about; null where it is about several. */
  const linked = new Map<string, string | null>();
  let within = 0, rows = 0, without = 0, continued = 0, aside = 0, written = `${header.map(cell).join(",")}\n`;
  /** Round LM-C338: the lines of a program's own runs, by its number alone, which a machine gives again to another. */
  const runs = new Map<string, { last: number; began: string; run: string }>(), numbered = new Map<string, number>();
  const runOf = (number: string, entry: Entry): string => {
    const key = [entry.fields.get("host") ?? "", entry.source, number].join("\u0000"), at = Date.parse(entry.time), open = runs.get(key);
    if (open && !(at - open.last > RUN_PAUSE && entry.step === open.began)) { open.last = Math.max(at, open.last); return open.run; }
    const times = (numbered.get(number) ?? 0) + 1, run = times === 1 ? number : `${number} (${times})`;
    numbered.set(number, times);
    runs.set(key, { last: at, began: entry.step, run });
    return run;
  };
  const visitOf = (visitor: string, time: string) => {
    const at = Date.parse(time), open = visitors.get(visitor);
    if (open && at - open.last <= VISIT_PAUSE) { open.last = Math.max(at, open.last); return open.visit; }
    const name = visitor.split("\u0000", 1)[0], number = (named.get(name) ?? 0) + 1, visit = number === 1 ? name : `${name} (${number})`;
    named.set(name, number);
    visitors.set(visitor, { last: at, visit });
    return visit;
  };
  await forEachLine(file, (line) => {
    if (line.trim() === "") return;
    const entry = read(line);
    if (entry === null) { continued++; return; }
    if (entry === "aside") { if (!line.startsWith("#")) aside++; return; }
    folded?.(entry);
    const { fields } = entry;
    let id = by === null ? visitOf(fields.get(VISIT) ?? "", entry.time) : fields.get(by);
    if (id && by === "process" && !links.length) id = runOf(id, entry);
    const keys = links.flatMap((name, index) => { const value = fields.get(name); return value ? [`${index}${value}`] : []; });
    // The line that says which order a request is about may come later: the case is written in at the end.
    if (!id && keys.length) id = `\u0001${keys.join("\u0002")}\u0001`;
    else if (!id) { without++; return; }
    else { cases.add(id); rows++; for (const key of keys) { const known = linked.get(key); if (known === undefined) linked.set(key, id); else if (known !== null && known !== id) linked.set(key, null); } }
    if (entry.within) within++;
    const done = step(entry.step);
    written += `${[id, done.step || entry.level || "(no text)", ...lasting ? [entry.time, entry.end ?? entry.time] : [entry.time], ...who ? [resource !== undefined && fields.get(resource) || (done.by ?? "")] : [], ...levels ? [entry.level] : [], ...sources ? [entry.source] : [], ...columns.map((name) => fields.get(name) ?? ""), ...texts ? [entry.text] : []].map(cell).join(",")}\n`;
    if (written.length > 1 << 22) { parts.push(written); written = ""; }
  }, signal);
  parts.push(written);
  if (links.length) for (let part = 0; part < parts.length; part++) {
    parts[part] = parts[part].replace(/^"?\u0001([^\u0001]*)\u0001"?(.*\n)/gm, (_, keys: string, rest: string) => {
      const id = keys.split("\u0002").map((key) => linked.get(key.replace(/""/g, '"'))).find(Boolean);
      if (!id) { without++; return ""; }
      cases.add(id); rows++;
      return cell(id) + rest;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const table = new File(parts, `${file.name}.csv`, { type: "text/csv", lastModified: file.lastModified });
  notes.set(table, { source, by, cases: cases.size, rows, without, continued, aside, ...(noted ? { noted } : {}), ...(within ? { within } : {}), ...(links.length ? { through: links } : {}), others: [...visits && by !== null ? [null] : [], ...names.filter((name) => name !== by)].slice(0, 3) });
  return table;
}

/** Parts of one program's log ("shop.log", "shop.log.1"), the oldest lines first, as one text. */
export async function joinedProgramLogs(files: readonly File[], name: string): Promise<File> {
  const started = await Promise.all(files.map(async (file) => {
    const lines = (await file.slice(0, 1 << 16).text()).split(/\r?\n/).filter((line) => line.trim() !== "");
    for (const line of lines) { const access = accessReader(line), time = access && access !== "aside" ? access.time : timeIn(line, true, () => new Date(file.lastModified).getUTCFullYear())?.time; if (time) return Date.parse(time); }
    return Number.POSITIVE_INFINITY;
  }));
  const ordered = files.map((file, index) => ({ file, at: started[index] })).sort((a, b) => a.at - b.at).map(({ file }) => file);
  return new File(ordered.flatMap((file) => [file, "\n"]), name, { type: "text/plain", lastModified: Math.max(...files.map((file) => file.lastModified)) });
}
