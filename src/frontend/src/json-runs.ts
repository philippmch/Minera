// Round LM-C90: the runs of workflow engines, as their JSON tells them.
//
// AWS Step Functions keeps an execution's history as twenty kinds of event ("TaskStateEntered", "LambdaFunctionScheduled")
// that name the state only inside; read as they came, the kinds were the steps. Argo Workflows (and Kubeflow's
// pipelines, which run on it) holds the steps of a run under their ids, so each run was one event in a table of hundreds
// of columns. A case is a run here and a step the state or task, with its start.
import { count, inner, inWords, isObject, known, most, objects, under, word, type Json, type JsonFeed, type JsonObject } from "./json-values";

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

/**
 * Round LM-C334: Tekton's task runs ("kubectl get taskruns -o json", "tkn taskrun list -o json"): the run of a pipeline and the task in it stand
 * among the labels. Each task run was a case of one step, "Status", and which task fails and which repository builds slowly was told of columns
 * called "metadata.labels.tekton.dev/pipelineTask".
 */
const TEKTON = "tekton.dev/";
function tekton(value: Json): JsonFeed | null {
  const found = under(value, "items");
  if (!found || !most(found.items, (run) => run.kind === "TaskRun" || word(run.apiVersion).startsWith(TEKTON) && inner(run, "metadata", "labels", `${TEKTON}pipelineTask`) !== undefined)) return null;
  const records: JsonObject[] = [], runs = new Set<string>();
  let waiting = 0;
  for (const run of found.items) {
    const labels = inner(run, "metadata", "labels"), label = (name: string) => word(inner(labels, TEKTON + name)), id = label("pipelineRun") || word(inner(run, "metadata", "name")), start = word(inner(run, "status", "startTime")), end = word(inner(run, "status", "completionTime")) || start;
    if (!end) { waiting++; continue; }
    // What the platform itself wrote among the labels says nothing of the run; a team's own ("repo", "acme.com/branch") do.
    const own = isObject(labels) ? Object.fromEntries(Object.entries(labels).filter(([name]) => !name.includes(TEKTON) && !/(?:^|\.)(?:kubernetes|k8s)\.io\//.test(name)).map(([name, text]) => [name.replace(/^.*\//, ""), text])) : {};
    const state = objects(inner(run, "status", "conditions")).find((one) => one.type === "Succeeded");
    runs.add(id);
    records.push(known({ ...own, case_id: id, activity: label("pipelineTask") || word(inner(run, "spec", "taskRef", "name")) || "Task", timestamp: end, start_timestamp: start, created: word(inner(run, "metadata", "creationTimestamp")), result: inWords(word(state?.reason)), message: state?.status === "False" ? word(state.message) : undefined, pipeline: label("pipeline") }));
  }
  if (!records.length) return null;
  return { records, plain: found.path, text: `Read as Tekton's task runs: a case is a run of a pipeline (${several(runs.size)} of them), a step one of its tasks, with its start and its result.${waiting ? ` ${count(waiting, "task run")} that never started ${waiting === 1 ? "is" : "are"} left out.` : ""}` };
}

/** What an ARN names, without its version: "job-queue/spot-low" is "spot-low". */
const named = (arn: string) => arn.replace(/:\d+$/, "").replace(/^arn:.*[:/]/, "");
/**
 * Round LM-C331: "aws batch describe-jobs": each job with when it was handed in and its attempts, in milliseconds. The jobs opened with the reason they
 * stopped for as their step; that those of one queue wait 47 minutes for a machine, and lose it in the middle of the work, was nowhere.
 */
function awsBatch(value: Json): JsonFeed | null {
  const found = under(value, "jobs");
  if (!found || !most(found.items, (job) => word(job.jobId) !== "" && word(job.jobQueue) !== "" && typeof job.createdAt === "number" && Array.isArray(job.attempts))) return null;
  const records: JsonObject[] = [], time = (at: Json | undefined) => typeof at === "number" ? new Date(at).toISOString() : "";
  let waiting = 0;
  for (const job of [...found.items].sort((a, b) => Number(a.createdAt) - Number(b.createdAt))) {
    const about = { job: word(job.jobName), queue: named(word(job.jobQueue)), definition: named(word(job.jobDefinition)), "job result": inWords(word(job.status)) }, id = word(job.jobId), before = records.length;
    // A job without a finished attempt says itself since when it runs.
    const attempts = objects(job.attempts).filter((attempt) => typeof attempt.startedAt === "number"), runs = attempts.length ? attempts : typeof job.startedAt === "number" ? [job] : [];
    let since = job.createdAt;
    for (const run of runs) {
      records.push(known({ case_id: id, activity: "Wait in the queue", timestamp: time(run.startedAt), start_timestamp: time(since), ...about }));
      if (typeof run.stoppedAt !== "number") break;
      records.push(known({ case_id: id, activity: "Run", timestamp: time(run.stoppedAt), start_timestamp: time(run.startedAt), reason: word(run.statusReason).replace(/ \(instance i-\w+\)/, ""), "exit code": word(inner(run, "container", "exitCode")), ...about }));
      since = run.stoppedAt;
    }
    if (records.length === before) waiting++;
  }
  if (!records.length) return null;
  return { records, plain: found.path, ordered: true, text: `Read as jobs of AWS Batch: a case is a job (${several(found.items.length - waiting)} of them), its steps are “Wait in the queue” and “Run”, once for each attempt.${waiting ? ` ${count(waiting, "job")} that never ran ${waiting === 1 ? "is" : "are"} left out.` : ""}` };
}

/** Temporal's kinds of event, as its newer ("EVENT_TYPE_ACTIVITY_TASK_STARTED") and its older histories ("ActivityTaskStarted") write them. */
const kindOf = (event: JsonObject) => word(event.eventType).replace(/^EVENT_TYPE_/, "").replace(/_/g, "").toLowerCase();
/** The fields a kind of event has of its own ("activityTaskScheduledEventAttributes"). */
const attributesOf = (event: JsonObject) => Object.entries(event).find(([key]) => /EventAttributes$/.test(key))?.[1];

/** Round LM-C99: Temporal's (and Cadence's) workflow histories, "temporal workflow show -o json" or its web page's download, one or a list of them. */
function temporal(value: Json): JsonFeed | null {
  const runs = Array.isArray(value) ? objects(value) : isObject(value) && Array.isArray(value.events) ? [value] : [];
  if (!runs.length || !most(runs, (run) => most(objects(run.events), (event) => "eventId" in event && "eventTime" in event && "eventType" in event))) return null;
  const records: JsonObject[] = [];
  let ended = 0;
  runs.forEach((run, at) => {
    const events = objects(run.events), begun = attributesOf(events[0] ?? {}), kind = word(inner(begun, "workflowType", "name"));
    const id = word(inner(begun, "workflowId")) || word(run.executionName) || `run ${at + 1}`;
    // What was scheduled goes by the number of its event, which its start and its end refer to.
    const scheduled = new Map<string, { name: string; start: string }>();
    const add = (activity: string, timestamp: string, more: { [key: string]: Json | undefined } = {}) => records.push(known({ case_id: id, activity, timestamp, ...more, workflow: kind }));
    for (const event of events) {
      const type = kindOf(event), time = word(event.eventTime), own = attributesOf(event), of = word(inner(own, "scheduledEventId")) || word(inner(own, "initiatedEventId")) || word(inner(own, "startedEventId"));
      if (type === "activitytaskscheduled") scheduled.set(word(event.eventId), { name: word(inner(own, "activityType", "name")), start: time });
      else if (type === "startchildworkflowexecutioninitiated") scheduled.set(word(event.eventId), { name: word(inner(own, "workflowType", "name")), start: time });
      else if (type === "timerstarted") scheduled.set(word(event.eventId), { name: "Timer", start: time });
      else if (type === "activitytaskstarted" || type === "childworkflowexecutionstarted") { const step = scheduled.get(of); if (step) step.start = time; }
      else if (type === "workflowexecutionsignaled") add(`Signal ${word(inner(own, "signalName"))}`.trim(), time);
      else if (/^(activitytask|childworkflowexecution|timer)(completed|failed|timedout|canceled|terminated|fired)$/.test(type)) {
        const step = scheduled.get(of), result = /failed|timedout|canceled|terminated/.exec(type)?.[0];
        if (step?.name) add(step.name, time, { start_timestamp: step.start, result: result?.replace("timedout", "timed out") ?? "completed", error: word(inner(own, "failure", "message")) });
      } else if (/^workflowexecution(failed|timedout|canceled|terminated)$/.test(type)) { ended++; add(`Workflow ${type.slice(17).replace("timedout", "timed out")}`, time, { error: word(inner(own, "failure", "message")) || word(inner(own, "reason")) }); }
    }
  });
  if (!records.length) return null;
  return { records, ordered: true, text: `Read as Temporal's workflow histories: a case is a workflow (${several(runs.length)} of them), a step an activity, a timer or a signal, with when it was started and done.${ended ? ` ${count(ended, "workflow")} did not succeed; that is ${ended === 1 ? "its" : "their"} last step.` : ""}` };
}

/**
 * Round LM-C99: histories that came a file each, as one list. An execution says who it is nowhere in its own history, so
 * it goes by its file's name; read as events alone they were cases by their number, all first events one case.
 */
export function runsOfFiles(files: ReadonlyArray<{ name: string; value: JsonObject }>): JsonObject[] | null {
  if (!files.every(({ value }) => Array.isArray(value.events) && (stepFunctions(value) ?? temporal(value)) !== null)) return null;
  return files.map(({ name, value }) => ({ ...value, executionName: word(value.executionName) || name }));
}

/**
 * Round LM-C132: what Prometheus' Alertmanager sends (a webhook's calls, kept a line each) or answers. Each call lists the
 * alerts of a group and is sent again every few hours, and an alert that still fires "ends" in the year 1.
 */
function alertmanager(value: Json): JsonFeed | null {
  const isAlert = (item: JsonObject) => isObject(item.labels) && "startsAt" in item && "endsAt" in item && ("fingerprint" in item || "alertname" in item.labels);
  const calls = Array.isArray(value) ? objects(value) : isObject(value) ? [value] : [], sent = most(calls, (call) => Array.isArray(call.alerts) && objects(call.alerts).some(isAlert));
  if (!sent && !(Array.isArray(value) && most(calls, isAlert))) return null;
  const records: JsonObject[] = [], seen = new Set<string>(), alerts = new Set<string>();
  let again = 0;
  for (const call of calls) for (const alert of sent ? objects(call.alerts).filter(isAlert) : isAlert(call) ? [call] : []) {
    const labels = alert.labels as JsonObject, own = Object.fromEntries(Object.entries(labels).filter(([name]) => name !== "alertname"));
    const id = word(alert.fingerprint) || JSON.stringify(labels), state = word(alert.status) || word(inner(alert, "status", "state")), over = state === "resolved", start = word(alert.startsAt), at = over ? word(alert.endsAt) : start;
    if (!at) continue;
    alerts.add(id);
    // An alert first heard of when it was over has fired as well.
    for (const [activity, timestamp] of over ? [["Firing", start], ["Resolved", at]] : [["Firing", at]]) {
      const key = `${id}\n${activity}\n${timestamp}`;
      if (seen.has(key)) { if (!over) again++; continue; }
      seen.add(key);
      records.push(known({ case_id: id, activity, timestamp, alert: word(labels.alertname), ...own, summary: word(inner(alert, "annotations", "summary")), receiver: word(call.receiver) }));
    }
  }
  if (!records.length) return null;
  return { records, text: `Read as alerts of Prometheus' Alertmanager: a case is an alert (${several(alerts.size)} of them), its steps are when it began to fire and when it was resolved.${again ? ` ${count(again, "reminder")} of alerts still firing ${again === 1 ? "is" : "are"} left out.` : ""}` };
}

export const runFeeds = [stepFunctions, temporal, argo, tekton, awsBatch, alertmanager];
