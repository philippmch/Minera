// Round LM-C90: the runs of workflow engines, as their JSON tells them.
//
// AWS Step Functions keeps an execution's history as twenty kinds of event ("TaskStateEntered", "LambdaFunctionScheduled")
// that name the state only inside; read as they came, the kinds were the steps. Argo Workflows (and Kubeflow's
// pipelines, which run on it) holds the steps of a run under their ids, so each run was one event in a table of hundreds
// of columns. A case is a run here and a step the state or task, with its start.
import { count, inner, isObject, known, most, objects, under, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

const several = (n: number) => n.toLocaleString("en-US");
const ENTERED = /StateEntered$/, EXITED = /StateExited$/, FAILED = /^Execution(Failed|TimedOut|Aborted)$/;

/** "aws stepfunctions get-execution-history", one answer or a list of them. */
function stepFunctions(value: Json): JsonFeed | null {
  const runs = Array.isArray(value) ? objects(value) : isObject(value) && Array.isArray(value.events) ? [value] : [];
  const isHistory = (run: JsonObject) => most(objects(run.events), (event) => typeof event.type === "string" && "timestamp" in event && "previousEventId" in event);
  if (!runs.length || !most(runs, isHistory)) return null;
  const time = (event: JsonObject) => typeof event.timestamp === "number" ? new Date(event.timestamp * 1000).toISOString() : word(event.timestamp);
  const records: JsonObject[] = [];
  let ended = 0;
  runs.forEach((run, at) => {
    const id = (word(run.executionArn) || word(run.executionName) || word(run.name)).replace(/^arn:.*:/, "") || `run ${at + 1}`, open = new Map<string, string[]>();
    for (const event of objects(run.events).sort((a, b) => Number(a.id) - Number(b.id))) {
      const type = word(event.type), name = word(inner(event, ENTERED.test(type) ? "stateEnteredEventDetails" : "stateExitedEventDetails", "name"));
      if (ENTERED.test(type)) open.set(name, [...open.get(name) ?? [], time(event)]);
      else if (EXITED.test(type)) records.push(known({ case_id: id, activity: name, timestamp: time(event), start_timestamp: open.get(name)?.shift(), kind: type.replace(EXITED, "") }));
      else if (FAILED.test(type)) {
        ended++;
        // The state it failed in was never left.
        for (const [state, starts] of open) for (const start of starts) records.push(known({ case_id: id, activity: state, timestamp: time(event), start_timestamp: start, kind: "failed" }));
        const details = Object.entries(event).find(([key]) => /EventDetails$/.test(key))?.[1];
        records.push(known({ case_id: id, activity: `Execution ${type.slice(9).replace("TimedOut", "timed out").toLowerCase()}`, timestamp: time(event), error: word(inner(details, "error")) }));
      }
    }
  });
  if (!records.length) return null;
  return { records, ordered: true, text: `Read as AWS Step Functions: a case is an execution (${several(runs.length)} of them), a step a state with when it was entered and left.${ended ? ` ${count(ended, "execution")} did not succeed; that is a last step of its own.` : ""}` };
}

/** Argo's workflows: "argo list -o json", "kubectl get workflows -o json", or one of them. */
function argo(value: Json): JsonFeed | null {
  const runs = isObject(value) && isObject(inner(value, "status", "nodes")) ? [value] : under(value, "items")?.items ?? [];
  if (!runs.length || !most(runs, (run) => { const nodes = inner(run, "status", "nodes"); return isObject(nodes) && most(objects(Object.values(nodes)), (node) => "phase" in node && "displayName" in node); })) return null;
  const records: JsonObject[] = [];
  let waiting = 0;
  for (const run of runs) {
    const nodes = inner(run, "status", "nodes"), id = word(inner(run, "metadata", "name"));
    // The whole run, its groups and retries are nodes too; the pods are what was done.
    for (const node of isObject(nodes) ? objects(Object.values(nodes)) : []) {
      if (/^(Workflow|DAG|Steps|StepGroup|TaskGroup|Retry)$/.test(word(node.type))) continue;
      const start = word(node.startedAt), end = word(node.finishedAt) || start;
      if (!end) { waiting++; continue; }
      records.push(known({ case_id: id, activity: word(node.displayName), timestamp: end, start_timestamp: start, result: word(node.phase), message: word(node.message), workflow: word(inner(run, "spec", "workflowTemplateRef", "name")) || word(inner(run, "metadata", "generateName")).replace(/-$/, ""), "result of the run": word(inner(run, "status", "phase")) }));
    }
  }
  if (!records.length) return null;
  return { records, plain: isObject(value) && Array.isArray(value.items) ? "items" : undefined, text: `Read as Argo's workflows: a case is a run (${several(runs.length)} of them), a step one of its tasks, with its start and its result.${waiting ? ` ${count(waiting, "task")} that never started ${waiting === 1 ? "is" : "are"} left out.` : ""}` };
}

export const runFeeds = [stepFunctions, argo];
