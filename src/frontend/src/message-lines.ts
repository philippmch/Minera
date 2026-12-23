// Round LM-C122: messages, mails and appointments that name an order open as a log.
//
//   [3/3/2025 8:15 AM] Ann Berg      Ann Berg              Subject: O-12 received
//   O-12 received                      8:15 AM             Date: Mon, 03 Mar 2025 08:15:00 +0100
//                                    O-12 received
//
// Copied out of Teams or Slack, a message stands under who wrote it and
// when; a mailbox (.mbox, .eml) and a calendar (.ics) have both in lines of
// their own. All of them become the lines text-notes.ts makes of a chat: a
// time, somebody and what is said; program-log.ts finds the order and the
// step in them. Those that name no order are left out and counted there.
import { monthOf } from "./loose-times";
import { clockText, dayText, SPACES, UNSEEN, type NotedLine } from "./text-notes";
import { dayFirstColumn } from "./step-durations";

export type MessageKind = "chat" | "mailbox" | "calendar";

const DAY = String.raw`\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d\d)|\d{4}-\d\d-\d\d`, CLOCK = String.raw`(\d{1,2})[:.]([0-5]\d)(?:[:.]([0-5]\d))?(?:\s?([ap])\.?\s?m\b\.?)?`;
/** "[3/3/2025 8:15 AM] Ann Berg", as Teams copies it. */
const TEAMS = new RegExp(String.raw`^\[(${DAY}),? ${CLOCK}\] ([^:]{1,60})$`, "i");
/** "8:15 AM" or "03/03/2025 08:15" under a name, and both behind it: "Ann Berg  8:15 AM". */
const WHEN = new RegExp(String.raw`^\[?(?:(${DAY}),? (?:at )?)?${CLOCK}\]?$`, "i"), NAME_WHEN = new RegExp(String.raw`^(.{1,60}?)(?: {2,}| \[|\t+)(?:(${DAY}),? )?${CLOCK}\]?$`, "i");
/** A name, with the little picture some put behind theirs. */
const NAME = /^\p{L}[\p{L}\p{M}.'’()-]*(?: [\p{L}\p{M}.'’()-]+){0,4}(?: ?:[\w+-]+:)*$/u;
const named = (text: string) => NAME.test(text) ? text.replace(/(?: ?:[\w+-]+:)+$/, "") : null;
/** "Monday, March 3rd", "Tuesday, March 4th, 2025", "Montag, 3. März", "Today" over the messages of a day. */
function dayLine(line: string, today: Date): { month: number; day: number; year: number | null } | null {
  const text = line.replace(/^[\s—–-]+|[\s—–-]+$/g, "");
  if (/^(?:today|yesterday|heute|gestern)$/i.test(text)) { const at = new Date(today.getTime() - (/^(?:y|g)/i.test(text) ? 86_400_000 : 0)); return { month: at.getMonth() + 1, day: at.getDate(), year: at.getFullYear() }; }
  const match = /^\p{L}{3,12},? (?:(\p{L}{3,12})\.? (\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th|\.)? (?:de |of )?(\p{L}{3,12})\.?)(?:,? (?:de )?(\d{4}))?$/u.exec(text), month = match ? monthOf(match[1] ?? match[4]) : 0;
  return month ? { month, day: Number(match![2] ?? match![3]), year: match![5] ? Number(match![5]) : null } : null;
}

const two = (value: number) => String(value).padStart(2, "0");
/** The messages of a chat copied out of Teams or Slack, or null for any other text. `now`: when it was copied, for days without a year. */
export function copiedChat(lines: readonly string[], now: number): NotedLine[] | null {
  const plain = lines.map((line) => line.replace(UNSEEN, "").replace(SPACES, " ")).filter((line) => line.trim() !== "");
  interface Head { who: string | null; day: string; clock: [string, string, string | undefined, string | undefined]; from: number }
  const heads: Head[] = [], dated: (ReturnType<typeof dayLine> & object & { at: number })[] = [], today = new Date(now);
  let named_ = 0;
  for (let at = 0; at < plain.length; at++) {
    const line = plain[at].trim(), teams = TEAMS.exec(line);
    if (teams) { heads.push({ who: teams[6].trim(), day: teams[1], clock: [teams[2], teams[3], teams[4], teams[5]], from: at + 1 }); named_++; continue; }
    const beside = NAME_WHEN.exec(line), own = beside && named(beside[1].trim());
    if (own) { heads.push({ who: own, day: beside[2] ?? "", clock: [beside[3], beside[4], beside[5], beside[6]], from: at + 1 }); named_++; continue; }
    const when = WHEN.exec(line);
    if (when) {
      const who = at > 0 && heads[heads.length - 1]?.from !== at && !dayLine(plain[at - 1], today) ? named(plain[at - 1].trim()) : null;
      heads.push({ who, day: when[1] ?? "", clock: [when[2], when[3], when[4], when[5]], from: at + 1 });
      if (who) named_++;
      continue;
    }
    const day = dayLine(line, today);
    if (day) dated.push({ ...day, at });
  }
  const said = heads.filter((head, index) => (heads[index + 1]?.from ?? plain.length + 1) - head.from > 1).length, writers = new Set(heads.flatMap((head) => head.who ?? []));
  // A program's lines have a time each, and nothing under them; whoever writes comes back.
  if (named_ < 3 || heads.length < plain.length * 0.15 || said < heads.length * 0.8 || writers.size > Math.max(3, named_ * 0.5) || heads.some((head) => !head.day) && !dated.length) return null;
  // A day without its year is the latest one before the next day named.
  let later = { year: today.getFullYear(), month: today.getMonth() + 1, day: today.getDate() };
  for (const day of [...dated].reverse()) {
    day.year ??= day.month * 40 + day.day > later.month * 40 + later.day ? later.year - 1 : later.year;
    later = { year: day.year, month: day.month, day: day.day };
  }
  const dayFirst = dayFirstColumn(heads.map((head) => head.day).filter(Boolean)), out: NotedLine[] = [];
  let who = "", over = -1, minutes = -1, half = "";
  heads.forEach((head, index) => {
    if (head.who) who = head.who;
    while (over + 1 < dated.length && dated[over + 1].at < head.from) { over++; minutes = -1; half = ""; }
    const day = head.day ? dayText(head.day, dayFirst) : over >= 0 ? `${dated[over].year}-${two(dated[over].month)}-${two(dated[over].day)}` : dated[0] ? `${dated[0].year}-${two(dated[0].month)}-${two(dated[0].day)}` : null;
    // Slack leaves "AM" out of the times of messages that follow one of the same person.
    let clock = clockText(head.clock[0], head.clock[1], head.clock[2], head.clock[3] ?? half);
    const minute = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
    if (clock && !head.clock[3] && half === "a" && minute(clock) < minutes) { half = "p"; clock = clockText(head.clock[0], head.clock[1], head.clock[2], "p"); }
    if (head.clock[3]) half = head.clock[3].toLowerCase();
    if (!day || !clock) return;
    minutes = minute(clock);
    const next = heads[index + 1], to = next ? next.from - (next.who && named(plain[next.from - 2]?.trim() ?? "") === next.who ? 2 : 1) : plain.length;
    const texts = plain.slice(head.from, to).map((line) => line.trim()).filter((line) => !dayLine(line, today)), numbers = texts.filter((line) => /\d/.test(line));
    for (const text of numbers.length ? numbers : texts.slice(0, 1)) out.push({ time: `${day}T${clock}`, who, text });
  });
  return out.length >= 3 ? out : null;
}

/** "=?utf-8?B?…?=" in a mail's subject or sender, as the letters it stands for. */
export const mailWords = (text: string): string => text.replace(/(\?=)\s+(?==\?)/g, "$1").replace(/=\?([\w-]+)(?:\*\w+)?\?([bq])\?([^?]*)\?=/gi, (whole, charset: string, way: string, body: string) => {
  try {
    const bytes = /b/i.test(way) ? atob(body) : body.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)));
    return new TextDecoder(charset).decode(Uint8Array.from(bytes, (letter) => letter.charCodeAt(0)));
  } catch { return whole; }
});
/** "RE: AW: Fwd: " before a subject. */
const REPLY = /^\s*(?:(?:re|aw|fwd?|wg|sv|vs|tr|rv|antw|odp|ynt)(?:\[\d+\])?\s*:\s*)+/i;
const iso = (at: number, zone: number) => new Date(at + zone * 60_000).toISOString().slice(0, 19);

/** Of a mail's own text: its first lines, up to what it answers. */
const TEXT_LINES = 40, ANSWERED = /^\s*(?:>|-{2,}\s*(?:original|forwarded|ursprüngliche|weitergeleitete|message d'origine|mensaje original)|(?:on|am|le|el|il|op) .{6,120}(?:wrote|schrieb|a écrit|escribió|ha scritto|schreef)\b.*:\s*$|_{10,}$)/i;
/** A line of a text sent as "quoted-printable", as it was written, in the letters its mail names. */
const quotedLine = (line: string, charset: string) => {
  if (!/=[0-9A-F]{2}/.test(line)) return line;
  const letters: number[] = [];
  for (let at = 0; at < line.length; at++) { const code = line[at] === "=" ? Number.parseInt(line.slice(at + 1, at + 3), 16) : NaN; if (Number.isNaN(code)) letters.push(line.charCodeAt(at) & 255); else { letters.push(code); at += 2; } }
  try { return new TextDecoder(charset).decode(Uint8Array.from(letters)); } catch { return line; }
};

/** Reads a mailbox line by line: the mails' heads and, round LM-C123, the first lines of their texts, not their attachments. */
export function mailReader(): { take: (line: string) => void; end: () => NotedLine[] } {
  const mails: { at: number; zone: number; who: string; text: string; body: string[] }[] = [];
  let head: string[] | null = [], blank = true;
  // The mail whose text is read, and how that is written; a part's own head says what it is.
  let open: { mail: string[]; way: string; charset: string; plain: boolean; base64: string; inHead: boolean; bounds: string[] } | null = null;
  const typed = (lines: readonly string[]) => {
    const line = (name: string) => lines.find((text) => text.slice(0, name.length + 1).toLowerCase() === `${name}:`)?.slice(name.length + 1).trim() ?? "", type = line("content-type");
    return { plain: !type || /^text\/plain/i.test(type), charset: /charset="?([\w-]+)/i.exec(type)?.[1] ?? "utf-8", way: line("content-transfer-encoding").toLowerCase(), bound: /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type)?.slice(1).find(Boolean) };
  };
  let part: string[] = [];
  const endPart = () => {
    if (!open?.base64) return;
    try { const bytes = Uint8Array.from(atob(open.base64.slice(0, open.base64.length - open.base64.length % 4)), (letter) => letter.charCodeAt(0)); for (const line of new TextDecoder(open.charset).decode(bytes).split(/\r?\n/)) say(line); } catch { /* cut short */ }
    if (open) open.base64 = "";
  };
  const say = (line: string) => {
    if (!open || !open.plain || open.mail.length >= TEXT_LINES) return;
    if (ANSWERED.test(line)) { open.plain = false; open.bounds = []; return; }
    if (line.trim()) open.mail.push(line.trim().slice(0, 300));
  };
  const body = (line: string) => {
    if (!open) return;
    if (line.startsWith("--") && open.bounds.some((bound) => line.startsWith(`--${bound}`))) { endPart(); open.inHead = !line.trimEnd().endsWith("--"); open.plain = false; part = []; return; }
    if (open.inHead) {
      if (line !== "") { if (/^[ \t]/.test(line) && part.length) part[part.length - 1] += ` ${line.trim()}`; else part.push(line); return; }
      const { plain, charset, way, bound } = typed(part);
      // The text once, not again as the web page beside it nor what is attached.
      open.inHead = false; open.plain = plain && !open.mail.length && !part.some((text) => /^content-disposition:\s*attachment/i.test(text)); open.charset = charset; open.way = way;
      if (bound) open.bounds.push(bound);
      return;
    }
    if (!open.plain) return;
    if (open.way === "base64") { if (open.base64.length < 8000) open.base64 += line.trim(); } else say(open.way === "quoted-printable" ? quotedLine(line, open.charset).replace(/=$/, "") : line);
  };
  const close = () => {
    if (!head) return;
    const field = (name: string) => mailWords(head!.find((line) => line.slice(0, name.length + 1).toLowerCase() === `${name}:`)?.slice(name.length + 1).trim() ?? "");
    const date = field("date"), at = Date.parse(date.replace(/\s*\([^()]*\)\s*$/, "")), zone = /([+-])(\d\d):?(\d\d)\b/.exec(date), from = field("from"), sender = /^\s*"?([^"<]*?)"?\s*<([^>]*)>/.exec(from);
    if (!Number.isNaN(at)) mails.push({ at, zone: zone ? (Number(zone[2]) * 60 + Number(zone[3])) * (zone[1] === "-" ? -1 : 1) : 0, who: sender?.[1] || sender?.[2] || from, text: field("subject").replace(REPLY, ""), body: [] });
    const { plain, charset, way, bound } = typed(head);
    open = Number.isNaN(at) ? null : { mail: mails[mails.length - 1].body, way, charset, plain, base64: "", inHead: false, bounds: bound ? [bound] : [] };
    head = null;
  };
  return {
    take(line) {
      if (blank && line.startsWith("From ")) { close(); endPart(); open = null; head = []; blank = false; return; }
      blank = line === "";
      if (!head) { body(line); return; }
      if (blank) { if (head.length) close(); } else if (/^[ \t]/.test(line) && head.length) head[head.length - 1] += ` ${line.trim()}`; else head.push(line);
    },
    // Mails written in several zones are told in the one most were written in.
    end() {
      close();
      endPart();
      const zones = new Map<number, number>();
      for (const { zone } of mails) zones.set(zone, (zones.get(zone) ?? 0) + 1);
      const zone = [...zones].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
      return mails.map(({ at, who, text, body }) => ({ time: iso(at, zone), who, text, ...(body.length ? { more: body.join(" \u2028 ") } : {}) }));
    },
  };
}

const DAY_MS = 86_400_000, WEEK = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** An appointment that never stops repeating, at most this often. */
const REPEATS = 500;
/** Round LM-C123: when an appointment that repeats takes place, from its first time on ("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6"), none after `until`; a rule of another kind stands for its first time only. */
export function repeatedTimes(first: number, rule: string, until: number): number[] {
  const parts = new Map(rule.toUpperCase().split(";").map((part) => part.split("=") as [string, string])), often = parts.get("FREQ"), every = Math.max(1, Number(parts.get("INTERVAL") ?? 1)), most = Math.min(REPEATS, Number(parts.get("COUNT") ?? REPEATS));
  const end = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d))?/.exec(parts.get("UNTIL") ?? ""), last = Math.min(until, end ? Date.UTC(+end[1], +end[2] - 1, +end[3], +(end[4] ?? 23), +(end[5] ?? 59), +(end[6] ?? 59)) : Infinity);
  const known = ["FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST", ...often === "WEEKLY" || often === "DAILY" ? ["BYDAY"] : []];
  if (!/^(?:DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(often ?? "") || !Number.isFinite(every) || !Number.isFinite(most) || [...parts.keys()].some((name) => name && !known.includes(name))) return [first];
  const start = new Date(first), days = parts.get("BYDAY")?.split(",").map((day) => WEEK.indexOf(day)).filter((day) => day >= 0) ?? [], begins = Math.max(0, WEEK.indexOf(parts.get("WKST") ?? "MO")), found: number[] = [];
  if (often === "WEEKLY" || often === "DAILY") {
    const monday = first - (start.getUTCDay() - begins + 7) % 7 * DAY_MS;
    for (let at = first; at <= last && found.length < most; at += DAY_MS) {
      const day = new Date(at).getUTCDay(), turn = often === "DAILY" ? Math.round((at - first) / DAY_MS) : Math.floor((at - monday) / (7 * DAY_MS));
      if (turn % every === 0 && (days.length ? days.includes(day) : often === "DAILY" || day === start.getUTCDay())) found.push(at);
    }
  } else for (let turn = 0; turn < 12 * REPEATS && found.length < most; turn += every) {
    const at = Date.UTC(start.getUTCFullYear() + (often === "YEARLY" ? turn : 0), start.getUTCMonth() + (often === "MONTHLY" ? turn : 0), start.getUTCDate(), start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds());
    if (at > last) break;
    // The 31st of a month that has none is left out.
    if (new Date(at).getUTCDate() === start.getUTCDate()) found.push(at);
  }
  return found.length ? found : [first];
}
/** "PT1H30M", "P1D" in ms; NaN for any other text. */
const lasting = (text: string) => { const found = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text.trim()); return found ? (Number(found[1] ?? 0) * 7 + Number(found[2] ?? 0)) * DAY_MS + (Number(found[3] ?? 0) * 60 + Number(found[4] ?? 0)) * 60_000 + Number(found[5] ?? 0) * 1000 : NaN; };

/** The appointments of a calendar, by when they begin, each with its end; one that was cancelled did not take place. `now`: one that goes on repeating is told up to then. */
export function calendarEntries(text: string, now = Date.now()): NotedLine[] {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/), zone = lines.find((line) => /^X-WR-TIMEZONE:/i.test(line))?.slice(14).trim(), out: NotedLine[] = [];
  let shown: Intl.DateTimeFormat | null = null;
  try { shown = zone ? new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "medium" }) : null; } catch { /* a zone of its own name */ }
  const words = (value: string) => value.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
  /** A moment as its calendar's clock shows it, in ms; NaN for none. */
  const moment = (value: string) => {
    const [found, year, month, day, hour = "00", minute = "00", second = "00", utc] = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/.exec(value) ?? [];
    if (!found) return NaN;
    const at = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
    return utc && shown && !Number.isNaN(at) ? Date.parse(`${shown.format(new Date(at)).replace(" ", "T")}Z`) : at;
  };
  const entries: { fields: Map<string, [string, string]>; except: number[] }[] = [];
  let entry: (typeof entries)[number] | null = null, inner = 0;
  for (const line of lines) {
    if (/^BEGIN:VEVENT\s*$/i.test(line)) { entry = { fields: new Map(), except: [] }; inner = 0; continue; }
    if (!entry) continue;
    if (/^BEGIN:/i.test(line)) { inner++; continue; }
    if (/^END:VEVENT\s*$/i.test(line)) { entries.push(entry); entry = null; continue; }
    if (/^END:/i.test(line)) { inner--; continue; }
    const cut = inner ? null : /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^";:]*))*):(.*)$/.exec(line), name = cut?.[1].toUpperCase();
    if (cut && name === "EXDATE") entry.except.push(...cut[3].split(",").map(moment)); else if (cut && !entry.fields.has(name!)) entry.fields.set(name!, [cut[2], cut[3]]);
  }
  // One of a row that was moved has an entry of its own, and does not take place when it would have.
  const moved = new Map<string, number[]>();
  for (const { fields } of entries) { const from = fields.get("RECURRENCE-ID"), id = fields.get("UID")?.[1] ?? ""; if (from) moved.set(id, [...moved.get(id) ?? [], moment(from[1])]); }
  for (const { fields, except } of entries) {
    const field = (name: string) => fields.get(name)?.[1] ?? "", start = moment(field("DTSTART"));
    if (Number.isNaN(start) || /cancel/i.test(field("STATUS"))) continue;
    // A whole day has no hours it lasts.
    const timed = field("DTSTART").includes("T"), end = !timed ? NaN : field("DTEND") ? moment(field("DTEND")) : start + lasting(field("DURATION")), lasts = end > start ? end - start : 0;
    const [asked, organizer] = fields.get("ORGANIZER") ?? ["", ""], by = /;CN=(?:"([^"]*)"|([^;:]*))/i.exec(asked), who = words(by?.[1] ?? by?.[2] ?? organizer.replace(/^mailto:/i, "")), said = words(field("SUMMARY")), more = words(field("DESCRIPTION"));
    const without = new Set([...except, ...fields.has("RECURRENCE-ID") ? [] : moved.get(field("UID")) ?? []]), times = field("RRULE") && !fields.has("RECURRENCE-ID") ? repeatedTimes(start, field("RRULE"), Math.max(now, start)) : [start];
    for (const at of times) if (!without.has(at)) out.push({ time: iso(at, 0), who, text: said, ...(lasts ? { end: iso(at + lasts, 0) } : {}), ...(more ? { more } : {}) });
  }
  return out.sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
}

/** Between the parts of a message's line. */
const APART = "\u001f";
/** Messages as lines, and a line as the message it was. */
export const messageText = (messages: readonly NotedLine[]): string => messages.map(({ time, who, text, end, more }) => [time, who, text, end ?? "", (more ?? "").slice(0, 4000)].map((part) => part.replace(/[\u001f\r\n]+/g, " ")).join(APART)).join("\n");
export const messageOf = (line: string): NotedLine | null => { const [time, who, text, end, more] = line.split(APART); return text === undefined ? null : { time, who, text, ...(end ? { end } : {}), ...(more ? { more } : {}) }; };

export const isMailName = (name: string): boolean => /\.(?:mbox|eml)$/i.test(name);
export const isCalendarName = (name: string): boolean => /\.(?:ics|ical|vcs)$/i.test(name);
/** Mails saved one by one, as the mailbox they came from. */
export const joinedMails = (files: readonly File[], name: string): File => new File(files.flatMap((file) => ["From - \n", file, "\n\n"]), name, { type: "application/mbox", lastModified: Math.max(...files.map((file) => file.lastModified)) });
