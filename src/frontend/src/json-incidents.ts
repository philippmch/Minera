// Round LM-C334: what a security desk did with its cases, as TheHive's audit trail tells it.
//
// Its API answers a line for each change of a case, of one of its tasks or of what was found, with what changed in "details". Read as
// they came, a case and each of its tasks were cases of their own, and a task's step was "Completed" whichever it was. Here a case is
// TheHive's, a task that was done a step by its title, with its start where that was written down.
import { count, inWords, isObject, known, most, under, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

/** What a change was: "action" since version 4, "operation" before. */
const doneTo = (entry: JsonObject) => (word(entry.action) || word(entry.operation)).toLowerCase();
const timeOf = (entry: JsonObject) => { const at = entry._createdAt ?? entry.createdAt ?? entry.startDate, ms = typeof at === "number" ? at : Date.parse(word(at)); return Number.isFinite(ms) ? ms : NaN; };
/** What a case is told by: those of its own fields that are short and plain. */
const ABOUT = ["title", "severity", "tlp", "pap", "source", "template", "caseTemplate", "resolutionStatus", "impactStatus", "stage"];
const ADDED: Record<string, string> = { case_artifact: "Observable added", case_task_log: "Note added", alert: "Alert linked", observable: "Observable added", log: "Note added" };
const TASKS = /^(?:case_)?task$/;

function theHive(value: Json): JsonFeed | null {
  const found = under(value, "audits");
  if (!found || !most(found.items, (entry) => word(entry.rootId) !== "" && word(entry.objectType) !== "" && word(entry.objectId) !== "" && doneTo(entry) !== "" && Number.isFinite(timeOf(entry)))) return null;
  const entries = found.items.filter((entry) => word(entry.rootId) !== "" && Number.isFinite(timeOf(entry))).sort((a, b) => timeOf(a) - timeOf(b));
  const about = new Map<string, JsonObject>(), titles = new Map<string, string>(), begun = new Map<string, number>(), records: JsonObject[] = [], cases = new Set<string>();
  let left = 0;
  for (const entry of entries) {
    const root = word(entry.rootId), own = word(entry.objectId), type = word(entry.objectType).toLowerCase(), action = doneTo(entry), details = isObject(entry.details) ? entry.details : {}, at = timeOf(entry), status = word(details.status);
    const who = word(entry._createdBy) || word(entry.createdBy), add = (activity: string, more: { [key: string]: Json | undefined } = {}) => { cases.add(root); records.push(known({ case_id: root, activity, timestamp: new Date(at).toISOString(), resource: who, ...more })); };
    if (type === "case") {
      const told = about.get(root) ?? {};
      for (const key of ABOUT) if (word(details[key]) !== "") told[key] = details[key];
      if (word(details.number) || word(details.caseId)) told["case number"] = word(details.number) || word(details.caseId);
      about.set(root, told);
      if (/^creat/.test(action)) add("Case created"); else if (/^delet/.test(action)) add("Case deleted"); else if (status) add(inWords(status)); else left++;
    } else if (TASKS.test(type)) {
      if (word(details.title)) titles.set(own, word(details.title));
      // A template writes a case's tasks down as it is opened: that is nobody's work.
      if (/^complet/i.test(status) || /^cancel/i.test(status)) { const start = begun.get(own); add(titles.get(own) ?? "Task", { start_timestamp: start === undefined ? undefined : new Date(start).toISOString(), "task ended as": inWords(status) }); begun.delete(own); }
      else { if (/^in ?progress/i.test(status)) begun.set(own, at); left++; }
    } else if (/^creat/.test(action)) add(ADDED[type] ?? `${inWords(type)} added`); else left++;
  }
  if (!records.length) return null;
  return { records: records.map((record) => ({ ...about.get(word(record.case_id)), ...record })), plain: found.path, ordered: true, text: `Read as TheHive's audit trail: a case is one of its cases (${cases.size.toLocaleString("en-US")} of them), its steps are the states it was given, its tasks as they were done, and what was added to it.${left ? ` ${count(left, "other change")} ${left === 1 ? "is" : "are"} left out.` : ""}` };
}

export const incidentFeeds = [theHive];
