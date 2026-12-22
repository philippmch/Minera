// Round LM-C101: a project plan in Microsoft Project's XML, which most planning programs write.
//
// Its tasks lie in one list, a summary task ("House 3") ahead of those it holds, told apart only by their level. Read as
// records each task was a case with a start and a finish. Where a plan holds the same work several times over, for each
// house, site or release, those are the cases and the tasks in them their steps.
import { known, listed, most, objects, word, type Json, type JsonFeed, type JsonObject, isObject } from "./json-values";

function msProject(value: Json): JsonFeed | null {
  if (!isObject(value)) return null;
  const holder = isObject(value.Tasks) ? value.Tasks.Task : value.Tasks ?? value.Task, tasks = objects(holder);
  if (tasks.length < 3 || !most(tasks, (task) => "OutlineLevel" in task && "UID" in task)) return null;
  const level = (task: JsonObject) => Number(word(task.OutlineLevel)), summary = (task: JsonObject) => /^(1|true)$/i.test(word(task.Summary));
  const people = new Map<string, string>(), doers = new Map<string, string[]>();
  for (const person of objects(isObject(value.Resources) ? value.Resources.Resource : value.Resources)) people.set(word(person.UID), word(person.Name));
  for (const { TaskUID, ResourceUID } of objects(isObject(value.Assignments) ? value.Assignments.Assignment : value.Assignments)) { const name = people.get(word(ResourceUID)); if (name) doers.set(word(TaskUID), [...doers.get(word(TaskUID)) ?? [], name]); }
  // The summaries of the level at which there are several with tasks of the same names.
  for (const at of [1, 2, 3]) {
    if (tasks.filter((task) => level(task) === at && summary(task)).length < 2) continue;
    const records: JsonObject[] = [], cases = new Set<string>(), names = new Map<string, Set<string>>();
    let owner = "";
    for (const task of tasks) {
      if (level(task) <= at) { owner = level(task) === at && summary(task) ? word(task.Name) : ""; if (owner && cases.has(owner)) owner = `${owner} (${word(task.ID) || word(task.UID)})`; if (owner) cases.add(owner); continue; }
      const start = word(task.ActualStart) || word(task.Start), end = word(task.ActualFinish) || word(task.Finish), name = word(task.Name);
      if (!owner || summary(task) || !name || !end) continue;
      names.set(name, (names.get(name) ?? new Set()).add(owner));
      records.push(known({ case_id: owner, activity: name, start_timestamp: start, timestamp: end, resource: doers.get(word(task.UID))?.join(", "), "percent complete": word(task.PercentComplete) }));
    }
    if (cases.size < 2 || [...names.values()].filter((held) => held.size > 1).length < names.size * 0.5) continue;
    return { records, plain: "Tasks", text: `Read as a project plan (Microsoft Project): a case is a summary task (${cases.size.toLocaleString("en-US")} of them: ${listed(cases, 3)}), the tasks in it are its steps with their start and finish. Dates of tasks not begun yet are the plan's.` };
  }
  return null;
}

export const planFeeds = [msProject];
