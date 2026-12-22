// Round LM-C81: a Slack workspace's export, a folder a channel with a file a day.
//
// Its messages name people by their number and times as "1741003200.123456". A case is a
// thread: who asked, who answered and how long that took.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const text = (value: Json | undefined): string => typeof value === "string" ? value : "";
const inside = (value: Json | undefined, key: string): Json | undefined => typeof value === "object" && value !== null && !Array.isArray(value) ? value[key] : undefined;

/** A message as Slack writes it: its time is also what it is known by. */
export const isSlackMessage = (item: Json): boolean => inside(item, "type") === "message" && /^\d{9,10}\.\d{6}$/.test(text(inside(item, "ts")));

/** Messages Slack writes itself: someone joined, the topic was changed. */
const NOTICE = /^(channel|group)_|^(bot_add|bot_remove|reminder_add|pinned_item|unpinned_item|tombstone)$/;

/** One record a message, by thread. `days`: the messages of each file, in a folder named for its channel; `people`: users.json. */
export function slackRecords(days: ReadonlyArray<{ path: string; messages: readonly JsonObject[] }>, people: readonly JsonObject[]): JsonObject[] {
  const names = new Map(people.map((user) => [text(user.id), text(inside(user.profile, "real_name")) || text(user.real_name) || text(user.name)]));
  const readable = (words: string) => words.replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => `@${names.get(id) ?? id}`).replace(/<#[A-Z0-9]+\|([^>]*)>/g, "#$1").replace(/<(https?:[^|>]+)(?:\|([^>]*))?>/g, (_, url: string, label?: string) => label ?? url)
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const seen = new Set<string>(), records: Array<{ at: string; record: JsonObject }> = [];
  for (const { path, messages } of days) {
    const channel = path.split("/").slice(-2, -1)[0] ?? "";
    for (const message of messages) {
      const at = text(message.ts), thread = text(message.thread_ts) || at, key = `${channel}/${at}`;
      // A reply also sent to the channel stands in the export twice.
      if (NOTICE.test(text(message.subtype)) || seen.has(key)) continue;
      seen.add(key);
      const who = text(message.user), time = new Date(Math.floor(Number(at) * 1000));
      records.push({ at, record: {
        case_id: `${channel ? `${channel} ` : ""}${thread}`, activity: thread === at ? "Message" : "Reply", timestamp: time.toISOString(),
        resource: names.get(who) || text(inside(message.user_profile, "real_name")) || text(message.username) || who, channel, text: readable(text(message.text)).slice(0, 500),
      } });
    }
  }
  return records.sort((a, b) => Number(a.at) - Number(b.at)).map(({ record }) => record);
}
