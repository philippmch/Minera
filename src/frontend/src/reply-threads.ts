// Round LM-C308: messages that say which other message they answer.
//
//   tweet_id  author_id   created_at                      text                    response_tweet_id  in_response_to_tweet_id
//   119237    105834      Wed Oct 11 06:55:44 +0000 2017  @AppleSupport causing …  119236
//   119236    AppleSupport Wed Oct 11 13:25:49 +0000 2017  @105834 Your business …                    119237
//
// Support by tweet, forums, comments and mailing lists are kept so. No column says which conversation a message belongs to:
// it opened with whoever wrote as the case, a company's 40,000 answers one of them, and every text a step of its own.
// Two columns beside it say the first message of each conversation, and whether a message begins it, answers it or comes
// from whoever began it.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { looksLikeDate, personNamed, surelyStep } from "./csv-column-guess";
import { fileRewrittenInPieces, forEachPieceOf, unixTimeUnit } from "./csv-date-time";

/** The columns added, and what the second says. */
export const CONVERSATION_COLUMN = "Conversation", MESSAGE_COLUMN = "Message or reply";
export const FIRST_MESSAGE = "First message", REPLY = "Reply", FOLLOW_UP = "Follow-up", COMMENT = "Comment";

const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z\d]+/g, " ").trim();
const ANSWERS = /^(?:in )?(?:repl(?:y|ied|ies)|response|respond(?:s|ed)?|answer(?:s|ed)?) to(?: |$)/, PARENT = /^parent(?: (?:comment|message|post|tweet|mail|email|reply|entry|note))?(?: (?:id|no|nr|key|uuid))?$/;
const TEXT = /(?:^| )(?:text|body|comment|comments|message|content|selftext|subject|snippet)$/, OWN_ID = /^(?:(?:tweet|message|comment|post|mail|email|reply|entry|note|status|msg) )?(?:id|key|uuid|no|nr)$/;
/** A column that says already which messages belong together. */
const TOGETHER = /^(?:thread|conversation|discussion|topic|ticket|case|chat|issue|link|submission|root)(?: (?:id|no|nr|key|uuid|number|index))?$/;
const WRITER = /^(?:author|from|sender|user|username|screen name|poster|by|account|posted by|created by|written by)(?: (?:id|name|username|screen name|login|email))?$/;
const ROWS = 10;
/** Of the messages that answer one, the share whose other message the table has. */
const IN_TABLE = 0.2;

/** `thread`: round LM-C310, the column of what is talked about, where each message names that too (Reddit's "link_id" beside "parent_id"). */
export interface ReplyColumns { own: string; answers: string; date: string; writer?: string; thread?: string }
/** Reddit says of which kind each id is: "t1_" a comment, "t3_" what was posted. */
const bareId = (id: string) => id.replace(/^t\d_/, "");

/** The columns of a table of messages that answer each other, or null for any other table. */
export function replyColumns(names: readonly string[], rows: readonly (readonly string[])[]): ReplyColumns | null {
  if (rows.length < ROWS || names.includes(CONVERSATION_COLUMN) || names.some((name) => surelyStep(name))) return null;
  const threads = names.flatMap((name, at) => TOGETHER.test(plain(name)) ? [at] : []);
  if (threads.length > 1) return null;
  const cells = (at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean), text = names.some((name) => TEXT.test(plain(name)));
  if (!text) return null;
  const own = names.findIndex((name, at) => OWN_ID.test(plain(name)) && cells(at).length === rows.length && new Set(cells(at)).size === rows.length);
  const answers = names.findIndex((name, at) => at !== own && (ANSWERS.test(plain(name)) || PARENT.test(plain(name))) && !/user|author|name|count|status$/.test(plain(name)) && cells(at).length > 0 && (threads.length > 0 || cells(at).length < rows.length) && cells(at).every((value) => !/\s/.test(value)));
  const date = names.findIndex((_, at) => { const filled = cells(at); return filled.length === rows.length && (filled.every(looksLikeDate) || /(?:^| )(?:created|time|timestamp|date|utc|published)(?: |$)/.test(plain(names[at])) && unixTimeUnit(rows as string[][], at) !== null); });
  if (own < 0 || answers < 0 || date < 0) return null;
  // What a ticket's comments hang below is no matter; where a message can answer another one of its thread, that tells more than its text.
  // A message and the one it answers are in one thread, or the column names something else.
  const [thread] = threads;
  if (thread !== undefined) {
    const about = new Map(rows.map((row) => [bareId((row[own] ?? "").trim()), (row[thread] ?? "").trim()])), pairs = rows.flatMap((row) => { const other = about.get(bareId((row[answers] ?? "").trim())); return other === undefined ? [] : [other === (row[thread] ?? "").trim()]; });
    if (thread === answers || cells(thread).length < rows.length || !pairs.length || !pairs.every(Boolean)) return null;
  }
  const writers = names.flatMap((name, at) => at !== own && at !== answers && (WRITER.test(plain(name)) || personNamed(name)) && cells(at).length >= rows.length * 0.8 ? [name] : []);
  return { own: names[own], answers: names[answers], date: names[date], ...(thread === undefined ? {} : { thread: names[thread] }), ...(writers.length ? { writer: writers.find((name) => WRITER.test(plain(name))) ?? writers[0] } : {}) };
}

/** For each message the first of its conversation: the one it answers, the one that answered, and so on; one the table lacks too. */
export function firstMessages(answers: ReadonlyMap<string, string>): Map<string, string> {
  const first = new Map<string, string>();
  for (const id of answers.keys()) {
    const way: string[] = [], seen = new Set<string>();
    let at = id;
    while (!first.has(at) && !seen.has(at) && answers.get(at)) { way.push(at); seen.add(at); at = answers.get(at)!; }
    const begun = first.get(at) ?? at;
    for (const passed of way) first.set(passed, begun);
    first.set(id, begun);
  }
  return first;
}

const read = new WeakMap<File, string>();
export function keepReplies(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const repliesText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The table with each message's conversation and its place in it; null for any other. */
export async function fileWithConversations(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  const found = replyColumns(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!found) return null;
  const own = names.indexOf(found.own), to = names.indexOf(found.answers), by = found.writer === undefined ? -1 : names.indexOf(found.writer), about = found.thread === undefined ? -1 : names.indexOf(found.thread), plainId = about < 0 ? (id: string) => id.trim() : (id: string) => bareId(id.trim());
  const answers = new Map<string, string>(), writers = new Map<string, string>(), threads = new Set<string>();
  await forEachPieceOf(file, (text) => {
    for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
      const values = csvHeaderNames(record, delimiter), id = plainId(values[own] ?? "");
      if (!id) continue;
      const other = plainId(values[to] ?? "");
      answers.set(id, about >= 0 && other === plainId(values[about] ?? "") ? "" : other);
      if (about >= 0) threads.add((values[about] ?? "").trim());
      if (by >= 0) writers.set(id, (values[by] ?? "").trim());
    }
  });
  let replies = 0, known = 0;
  for (const other of answers.values()) if (other) { replies++; if (answers.has(other)) known++; }
  if (known < replies * IN_TABLE || known < 1) return null;
  const first = firstMessages(answers), conversations = new Set(first.values()).size;
  const said = (id: string): string => {
    if (about >= 0) {
      const other = answers.get(id), before = other && answers.get(other), who = writers.get(id);
      return !other ? COMMENT : who && before && writers.get(before) === who ? FOLLOW_UP : REPLY;
    }
    const begun = first.get(id);
    if (begun === undefined || begun === id) return FIRST_MESSAGE;
    const who = writers.get(begun);
    return who && writers.get(id) === who ? FOLLOW_UP : REPLY;
  };
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const values = csvHeaderNames(record, delimiter), id = plainId(values[own] ?? "");
    return record + delimiter.repeat(Math.max(1, names.length - values.length + 1)) + (at === 0 ? [CONVERSATION_COLUMN, MESSAGE_COLUMN] : [about < 0 ? first.get(id) ?? id : (values[about] ?? "").trim(), said(id)]).map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n");
  read.set(written, about >= 0 ? `“${found.answers}” says which message each one answers, so the steps are “${COMMENT}”, for one that answers none, “${REPLY}”${by >= 0 ? ` and “${FOLLOW_UP}”, where somebody answers a reply to their own` : ""}. A case is all that was written below one “${found.thread}” (${threads.size.toLocaleString("en-US")} of them).`
    : `“${found.answers}” says which message each one answers, so a case is a conversation (${conversations.toLocaleString("en-US")} of them), called by its first message: “${CONVERSATION_COLUMN}”. The steps are “${FIRST_MESSAGE}”, “${REPLY}”${by >= 0 ? ` and “${FOLLOW_UP}”, a later message of whoever began it` : ""}.`);
  return written;
}

/** The roles of a table read so, by the columns it had; null for any other. */
export function conversationRoles(names: readonly string[], rows: readonly (readonly string[])[]): { caseColumn: string; activityColumn: string; timestampColumn: string; resourceColumn?: string } | null {
  if (names.at(-2) !== CONVERSATION_COLUMN || names.at(-1) !== MESSAGE_COLUMN) return null;
  const found = replyColumns(names.slice(0, -2), rows.map((row) => row.slice(0, -2)));
  return found && { caseColumn: CONVERSATION_COLUMN, activityColumn: MESSAGE_COLUMN, timestampColumn: found.date, ...(found.writer === undefined ? {} : { resourceColumn: found.writer }) };
}
