// Round LM-C83: what the readers of well-known systems' JSON (json-feeds.ts, json-forges.ts) share.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface JsonFeed {
  /** One record an event: "case_id", "activity", "timestamp", "resource" and what else is known of it. */
  records: JsonObject[];
  /** What was read and how, for the note on the log. */
  text: string;
  /** Where the records are, to open them as a plain table instead; undefined where a table of them says nothing. */
  plain?: string;
  /** The records are in the order they happened, also where two are of one moment. */
  ordered?: boolean;
}

export const isObject = (value: Json | undefined): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
/** The records of a long list: every reader of a system's JSON looks through it, twenty of them one after another (round MV). */
const longLists = new WeakMap<Json[], JsonObject[]>();
export const objects = (value: Json | undefined): JsonObject[] => {
  if (!Array.isArray(value)) return [];
  if (value.length < 1000) return value.filter(isObject);
  let kept = longLists.get(value);
  if (!kept) longLists.set(value, kept = value.filter(isObject));
  // A list of its own, as the caller may put it in another order.
  return kept.slice();
};
export const inner = (value: Json | undefined, ...path: string[]): Json | undefined => path.reduce<Json | undefined>((at, key) => isObject(at) ? at[key] : undefined, value);
export const word = (value: Json | undefined): string => typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "";
export const count = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
export const listed = (items: Iterable<string>, most = 4) => { const all = [...new Set(items)]; return all.length > most ? `${all.slice(0, most).join(", ")} and ${all.length - most} more` : all.join(", ").replace(/, ([^,]*)$/, " and $1"); };
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "addMemberToCard" and "due_date" in words: "Add member to card", "Due date". */
export const inWords = (name: string) => capital(name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase());
/** Most of the first records have what makes them that system's. */
export const most = (items: readonly JsonObject[], is: (item: JsonObject) => boolean) => { const first = items.slice(0, 50); return first.length > 0 && first.filter(is).length >= first.length * 0.8; };
/** A record without the fields nothing is known of. */
export const known = (record: { [key: string]: Json | undefined }): JsonObject => Object.fromEntries(Object.entries(record).filter((entry): entry is [string, Json] => entry[1] !== undefined && entry[1] !== null && entry[1] !== ""));

/** The records of `value`, itself a list or one under `key`, and where they are. */
export function under(value: Json, key: string): { items: JsonObject[]; path: string } | null {
  if (Array.isArray(value)) return { items: objects(value), path: "" };
  return isObject(value) && Array.isArray(value[key]) ? { items: objects(value[key]), path: key } : null;
}
