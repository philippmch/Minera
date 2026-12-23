// Round LM-C129: chats as their programs export them: Slack, Microsoft Teams, Telegram, Discord and Google Chat.
//
// A team that hands its orders on in a channel ("new order ORD-4100 from Miller", "packed", "shipped") has a log of them.
// Slack's history opened with whoever wrote as the case, Teams' with a step a message, each different. A message belongs
// to the order it names or, where it names none, to the one its conversation began with; what it says without its
// numbers is the step where such texts come back, and who wrote it did the step. A chat about nothing with a number is
// told by its conversations: a message and its replies.
import { aboutTexts, recurringSteps } from "./csv-step-texts";
import { count, inner, isObject, known, most, objects, under, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

/** One message, whichever program it was written in. */
export interface ChatMessage {
  id: string;
  /** ISO. */
  time: string;
  who: string;
  text: string;
  /** The message its conversation began with, or the one it answers. */
  answers?: string;
  channel?: string;
}

/** Of the conversations (or messages) so many must name an order for it to be the case. */
const NAMING = 0.6;
const LONGEST = 500;

/** A Teams message is HTML; what it quotes was said before. */
const plainHtml = (html: string): string => html.replace(/<(attachment|blockquote)\b[\s\S]*?<\/\1>/gi, " ").replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, " ").replace(/<[^>]*>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** A message as Slack writes it: its time is also what it is known by. */
export const isSlackMessage = (item: Json): boolean => inner(item, "type") === "message" && /^\d{9,10}\.\d{6}$/.test(word(inner(item, "ts")));

/** When a message was written, ISO. */
const slackTime = (item: JsonObject): string => new Date(Math.floor(Number(word(item.ts)) * 1000)).toISOString();

/** Messages Slack writes itself: someone joined, the topic was changed. */
const NOTICE = /^(channel|group)_|^(bot_add|bot_remove|reminder_add|pinned_item|unpinned_item|tombstone)$/;
const isSlackNotice = (item: JsonObject): boolean => NOTICE.test(word(item.subtype));

/** A message's text as it was read in Slack: names, channels and links without their marks. */
const slackText = (words: string, names: ReadonlyMap<string, string> = new Map()): string => words.replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => `@${names.get(id) ?? id}`).replace(/<#[A-Z0-9]+\|([^>]*)>/g, "#$1").replace(/<(https?:[^|>]+)(?:\|([^>]*))?>/g, (_, url: string, label?: string) => label ?? url)
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const slackWriter = (item: JsonObject) => word(inner(item, "user_profile", "real_name")) || word(inner(item, "user_profile", "name")) || word(item.username) || word(item.user);

function slack(value: Json): ChatMessage[] | null {
  const found = under(value, "messages");
  if (!found || !most(found.items, isSlackMessage)) return null;
  return found.items.filter((item) => isSlackMessage(item) && !isSlackNotice(item)).map((item) => ({
    id: word(item.ts), time: slackTime(item), text: slackText(word(item.text)), answers: word(item.thread_ts) || undefined,
    who: slackWriter(item),
  }));
}

/** Microsoft Graph's messages of a chat or a channel, whose replies stand apart ("replyToId") or within ("replies"). */
function teams(value: Json): ChatMessage[] | null {
  const found = under(value, "value") ?? under(value, "messages");
  if (!found || !most(found.items, (item) => typeof item.createdDateTime === "string" && isObject(item.body) && "content" in item.body)) return null;
  return found.items.flatMap((item) => [item, ...objects(item.replies).map((reply) => ({ replyToId: item.id, ...reply }))]).filter((item: JsonObject) => !word(item.messageType) || item.messageType === "message").map((item: JsonObject) => {
    const text = word(inner(item, "body", "content"));
    return { id: word(item.id), time: word(item.createdDateTime), text: inner(item, "body", "contentType") === "text" ? text : plainHtml(text), answers: word(item.replyToId) || undefined,
      who: word(inner(item, "from", "user", "displayName")) || word(inner(item, "from", "application", "displayName")) || word(inner(item, "from", "user", "id")) };
  });
}

/** Telegram Desktop's export, of one chat or of all of them. */
function telegram(value: Json): ChatMessage[] | null {
  const chats = isObject(value) && Array.isArray(inner(value, "chats", "list")) ? objects(inner(value, "chats", "list")) : isObject(value) && Array.isArray(value.messages) ? [value] : [];
  const items = chats.flatMap((chat) => objects(chat.messages));
  if (!most(items, (item) => typeof item.date === "string" && "date_unixtime" in item && "text" in item)) return null;
  const said = (text: Json | undefined): string => Array.isArray(text) ? text.map((part) => word(part) || word(inner(part, "text"))).join("") : word(text);
  // Ids count within a chat only.
  return chats.flatMap((chat, at) => objects(chat.messages).filter((item) => item.type !== "service").map((item) => ({
    id: `${at}/${word(item.id)}`, time: new Date(Number(item.date_unixtime) * 1000).toISOString(), who: word(item.from), text: said(item.text), answers: item.reply_to_message_id === undefined ? undefined : `${at}/${word(item.reply_to_message_id)}`,
    ...(chats.length > 1 ? { channel: word(chat.name) } : {}),
  })));
}

/** DiscordChatExporter's file of a channel. */
function discord(value: Json): ChatMessage[] | null {
  const items = isObject(value) && isObject(value.channel) ? objects(value.messages) : [];
  if (!most(items, (item) => typeof item.timestamp === "string" && "content" in item && isObject(item.author))) return null;
  return items.filter((item) => /^(?:Default|Reply)$/.test(word(item.type) || "Default")).map((item) => ({
    id: word(item.id), time: word(item.timestamp), who: word(inner(item, "author", "nickname")) || word(inner(item, "author", "name")), text: word(item.content), answers: word(inner(item, "reference", "messageId")) || undefined,
  }));
}

/** Google Chat out of Takeout: "Monday, March 3, 2025 at 8:15:10 AM UTC", the messages of a conversation by "topic_id". */
function googleChat(value: Json): ChatMessage[] | null {
  const items = isObject(value) ? objects(value.messages) : [];
  if (!most(items, (item) => typeof item.created_date === "string" && isObject(item.creator))) return null;
  const topics = new Map<string, string>();
  return items.flatMap((item, at) => {
    const time = Date.parse(word(item.created_date).replace(/^\p{L}+, /u, "").replace(" at ", " ").replace(/\u202f/g, " ")), topic = word(item.topic_id), id = word(item.message_id) || String(at);
    if (Number.isNaN(time)) return [];
    const first = topics.get(topic);
    if (topic && first === undefined) topics.set(topic, id);
    return [{ id, time: new Date(time).toISOString(), who: word(inner(item, "creator", "name")), text: word(item.text), ...(topic && first !== undefined ? { answers: first } : {}) }];
  });
}

const FROM: readonly [string, (value: Json) => ChatMessage[] | null][] = [["Slack", slack], ["Teams", teams], ["Telegram", telegram], ["Discord", discord], ["Google Chat", googleChat]];

/** The message each one's conversation began with. A reply to a reply goes back to the first of them. */
function beginnings(messages: readonly ChatMessage[]): string[] {
  const answers = new Map(messages.map(({ id, answers }) => [id, answers])), first = new Map<string, string>();
  return messages.map(({ id }) => {
    const way: string[] = [];
    let at = id;
    for (let next = answers.get(at); !first.has(at) && next && next !== at && !way.includes(next); next = answers.get(at)) { way.push(at); at = next; }
    const begun = first.get(at) ?? at;
    for (const passed of [id, ...way]) first.set(passed, begun);
    return begun;
  });
}

/** The records of a chat: a case an order (or a conversation), a step what was said. */
export function chatRecords(messages: readonly ChatMessage[], nameOf: (first: ChatMessage) => string): { records: JsonObject[]; orders: boolean; told: boolean; left: number } {
  const said = messages.filter(({ text, time }) => text.trim() && !Number.isNaN(Date.parse(time))).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const begun = beginnings(said), byId = new Map(said.map((message) => [message.id, message])), firsts = new Map<string, ChatMessage>();
  said.forEach((message, at) => { if (!firsts.has(begun[at])) firsts.set(begun[at], byId.get(begun[at]) ?? message); });
  // Each conversation names its order once: said twice, the names are as if others had come back to it.
  const texts = said.map(({ text }) => text), openings = [...firsts.values()].map(({ text }) => text), named = (firsts.size < said.length ? aboutTexts([...openings, ...openings]) : null) ?? aboutTexts(texts);
  const orders = named !== null && openings.filter((text) => named(text)).length >= NAMING * (firsts.size < said.length ? openings.length : 0);
  const steps = recurringSteps(texts);
  // Two conversations that began in one minute are two.
  const names = new Map<string, string>(), taken = new Set<string>();
  const caseOf = (id: string) => {
    let name = names.get(id);
    if (name === undefined) { const own = name = nameOf(firsts.get(id)!); for (let n = 2; taken.has(name); n++) name = `${own} (${n})`; taken.add(name); names.set(id, name); }
    return name;
  };
  let left = 0;
  const records = said.flatMap((message, at) => {
    const first = firsts.get(begun[at])!, order = orders ? named!(message.text) || named!(first.text) : "";
    if (orders && !order) { left++; return []; }
    return [known({ case_id: order || caseOf(begun[at]), activity: steps ? steps(message.text) : first === message ? "Message" : "Reply", timestamp: message.time, resource: message.who, channel: message.channel, text: message.text.slice(0, LONGEST) })];
  });
  return { records, orders, told: steps !== null, left };
}

const minute = (time: string) => time.slice(0, 16).replace("T", " ");

/** Round LM-C81: a Slack workspace's export, a folder a channel with a file a day. `days`: the messages of each file, in a folder named for its channel; `people`: users.json. */
export function slackRecords(days: ReadonlyArray<{ path: string; messages: readonly JsonObject[] }>, people: readonly JsonObject[]): JsonObject[] {
  const names = new Map(people.map((user) => [word(user.id), word(inner(user, "profile", "real_name")) || word(user.real_name) || word(user.name)]));
  // A reply also sent to the channel stands in the export twice.
  const messages = new Map<string, ChatMessage>();
  for (const { path, messages: written } of days) {
    const channel = path.split("/").slice(-2, -1)[0] ?? "";
    for (const item of written) {
      const id = `${channel}/${word(item.ts)}`, thread = word(item.thread_ts), who = word(item.user);
      if (isSlackNotice(item) || messages.has(id)) continue;
      messages.set(id, { id, time: slackTime(item), who: names.get(who) || slackWriter(item), text: slackText(word(item.text), names) || "(no text)", channel, ...(thread ? { answers: `${channel}/${thread}` } : {}) });
    }
  }
  return chatRecords([...messages.values()], ({ time, channel }) => `${channel ? `${channel} ` : ""}${minute(time)}`).records;
}

/** A chat's export as its conversations, or as the orders they are about. */
export function chat(value: Json): JsonFeed | null {
  for (const [program, read] of FROM) {
    const messages = read(value);
    if (!messages?.length) continue;
    const { records, orders, told, left } = chatRecords(messages, ({ time, who }) => `${minute(time)} ${who}`.trim()), cases = new Set(records.map((record) => record.case_id)).size;
    // Where nobody answers anybody and nothing is named, no message belongs to another.
    if (!records.length || cases === records.length) return null;
    const path = Array.isArray(value) ? "" : Array.isArray((value as JsonObject).value) ? "value" : "messages";
    return { records, ordered: true, ...(program === "Telegram" && isObject(value) && "chats" in value ? {} : { plain: path }),
      text: `Read as a ${program} chat: ${orders ? `a case is what its messages are about (${String(records[0].case_id)} and so on, ${cases.toLocaleString("en-US")} of them), with the replies to them` : `a case is a message with its replies (${cases.toLocaleString("en-US")} of them)`}, ${told ? "a step what a message says without its numbers" : "a step a message or a reply"}, and who wrote it did the step.${left ? ` ${count(left, "message")} that ${left === 1 ? "names" : "name"} nothing with a number ${left === 1 ? "is" : "are"} left out.` : ""}` };
  }
  return null;
}
