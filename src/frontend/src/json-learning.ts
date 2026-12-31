// Round LM-C329: what learners did, as learning platforms write it down (xAPI, also called Tin Can).
//
// Every course platform and record store exports "statements": who ("actor") did what ("verb") with what ("object"), each
// with an id of its own, the time it happened and the time it was stored. The two times made each statement a case of two
// steps, "Submitted" and "Stored", two seconds apart: 8,587 cases of a course 520 people went through. A case is one
// person's way through a course (its "registration"), its steps are what they did there: "Passed Module 3 quiz".
import { capital, inner, isObject, known, most, under, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

/** A text in the languages it is given in: English first, else any. */
function said(texts: Json | undefined): string {
  if (!isObject(texts)) return word(texts);
  const keys = Object.keys(texts), key = keys.find((language) => /^en(?:-US)?$/i.test(language)) ?? keys.find((language) => /^en/i.test(language)) ?? keys[0];
  return key === undefined ? "" : word(texts[key]).trim();
}
/** What an address ends with: "https://lms.example/xapi/verbs/completed" is "completed". */
const tail = (address: string) => decodeURIComponentSafe(address.replace(/[/#?]+$/, "").split(/[/#]/).pop() ?? "");
function decodeURIComponentSafe(text: string): string { try { return decodeURIComponent(text); } catch { return text; } }
const learner = (actor: Json | undefined) => word(inner(actor, "account", "name")) || word(inner(actor, "mbox")).replace(/^mailto:/, "") || word(inner(actor, "mbox_sha1sum")) || word(inner(actor, "openid")) || word(inner(actor, "name"));
const verbOf = (item: JsonObject) => said(inner(item, "verb", "display")) || tail(word(inner(item, "verb", "id"))).replace(/[-_]+/g, " ");
const nameOf = (activity: Json | undefined) => said(inner(activity, "definition", "name")) || tail(word(inner(activity, "id"))).replace(/[-_]+/g, " ");
/** The course a statement's object belongs to. */
function courseOf(item: JsonObject): string {
  for (const kind of ["grouping", "parent"]) { const held = inner(item, "context", "contextActivities", kind), first = Array.isArray(held) ? held[0] : held; if (first !== undefined && nameOf(first)) return nameOf(first); }
  return "";
}
/** Steps up to which each thing done has one of its own; of more, what kind of thing it was says it. */
const MOST_STEPS = 80;

function learning(value: Json): JsonFeed | null {
  const found = under(value, "statements");
  if (!found || !most(found.items, (item) => isObject(item.actor) && typeof inner(item, "verb", "id") === "string" && isObject(item.object) && (word(item.timestamp) || word(item.stored)) !== "")) return null;
  // A statement that takes back another one is nothing a learner did.
  const items = found.items.filter((item) => !/\/voided$/.test(word(inner(item, "verb", "id"))));
  const registered = items.filter((item) => word(inner(item, "context", "registration"))).length >= items.length * 0.9;
  const kindOf = (item: JsonObject) => tail(word(inner(item, "object", "definition", "type"))).replace(/[-_]+/g, " ");
  const steps = new Set(items.map((item) => `${verbOf(item)} ${nameOf(item.object)}`)).size;
  const what = (item: JsonObject) => steps <= MOST_STEPS ? nameOf(item.object) : kindOf(item);
  const records = items.flatMap((item) => {
    const who = learner(item.actor), course = courseOf(item), id = word(inner(item, "context", "registration")) || (registered ? "" : [who, course].filter(Boolean).join(" · ")), result = item.result, extras = inner(item, "context", "extensions");
    if (!id) return [];
    const beside = isObject(extras) ? Object.fromEntries(Object.entries(extras).filter(([, held]) => word(held)).map(([key, held]) => [tail(key) || key, word(held)])) : {};
    return [known({
      ...beside, case_id: id, activity: capital(`${verbOf(item)} ${what(item)}`.trim()), timestamp: word(item.timestamp) || word(item.stored), learner: word(inner(item.actor, "name")) || who, course,
      platform: word(inner(item, "context", "platform")), language: word(inner(item, "context", "language")), instructor: word(inner(item, "context", "instructor", "name")), about: steps > MOST_STEPS ? nameOf(item.object) : "", kind: kindOf(item),
      score: word(inner(result, "score", "scaled")) || word(inner(result, "score", "raw")), response: word(inner(result, "response")),
    })];
  });
  const cases = new Set(records.map((record) => record.case_id)).size.toLocaleString("en-US");
  return records.length ? { records, plain: found.path, text: `Read as a learning platform's records (xAPI): a case is ${registered ? "one registration, a learner's way through a course" : "what one learner did in a course"} (${cases} of them), a step what they did with what.` } : null;
}

export const learningFeeds = [learning];
