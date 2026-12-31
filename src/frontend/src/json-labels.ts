// Round LM-C332: tasks of a labelling tool, as Label Studio exports them (JSON).
//
// A project's export is a list of tasks, each with its annotations and, inside those, their reviews. Read as nested lists the
// table's events were the reviews alone and its steps "true" and "false" ("accepted"), and when a task came in, how long
// somebody worked on it and who did were nowhere. A case is a task here, its steps "Task created", "Annotated" (with its start,
// by the time spent on it), "Skipped" and what the reviewer said.
import { inner, isObject, known, most, objects, under, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

/** Who did it: an id, or a person with their address. */
const person = (who: Json | undefined) => isObject(who) ? word(who.email) || [word(who.first_name), word(who.last_name)].filter(Boolean).join(" ") || word(who.username) || word(who.id) : word(who);
/** What was said of a task: the choices and labels put on it, each once. */
function answer(annotation: JsonObject): string {
  const said = new Set<string>();
  for (const result of objects(annotation.result)) {
    const value = inner(result, "value");
    if (isObject(value)) for (const [kind, held] of Object.entries(value)) if (kind === "choices" || /labels$/.test(kind)) for (const one of Array.isArray(held) ? held : [held]) if (word(one)) said.add(word(one));
  }
  return [...said].sort().join(", ");
}

function labelStudio(value: Json): JsonFeed | null {
  const found = under(value, "tasks");
  const held = (task: JsonObject) => Array.isArray(task.annotations) ? task.annotations : task.completions;
  if (!found || !most(found.items, (task) => "id" in task && isObject(task.data) && Array.isArray(held(task))) || !found.items.some((task) => objects(held(task)).some((annotation) => "lead_time" in annotation || "completed_by" in annotation))) return null;
  const records: JsonObject[] = [];
  for (const task of found.items) {
    // What the task is about stands in "data": a picture's address, its text, and what kind it is.
    const about = isObject(task.data) ? Object.fromEntries(Object.entries(task.data).filter(([key, one]) => word(one) !== "" && !["case_id", "activity", "timestamp"].includes(key))) : {};
    const own = { ...about, case_id: word(task.id), project: word(task.project) };
    if (word(task.created_at)) records.push(known({ ...own, activity: "Task created", timestamp: word(task.created_at) }));
    for (const annotation of objects(held(task))) {
      const at = word(annotation.created_at), spent = typeof annotation.lead_time === "number" && annotation.lead_time > 0 ? annotation.lead_time : 0, start = spent && Number.isFinite(Date.parse(at)) ? new Date(Date.parse(at) - spent * 1000).toISOString() : undefined, by = person(annotation.completed_by);
      if (at) records.push(known({ ...own, activity: annotation.was_cancelled === true ? "Skipped" : "Annotated", timestamp: at, start_timestamp: start, resource: by, annotator: by, answer: answer(annotation) }));
      for (const review of objects(annotation.reviews)) if (word(review.created_at)) records.push(known({ ...own, activity: review.accepted === false ? "Review: rejected" : "Review: accepted", timestamp: word(review.created_at), resource: person(review.created_by), annotator: by, answer: answer(annotation) }));
    }
  }
  if (!records.length) return null;
  const cases = new Set(records.map((record) => record.case_id)).size;
  return { records, plain: found.path, text: `Read as Label Studio's export: a case is a task (${cases.toLocaleString("en-US")} of them), its steps are when it came in, each annotation with the time spent on it, and each review.` };
}

export const labelFeeds = [labelStudio];
