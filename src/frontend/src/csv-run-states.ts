// Round LM-C332: a run of a step that a scheduler writes down once for each state it is in.
//
//   Pipeline run, Activity, Activity run, Time,  Status
//   51f0…,        Copy,     9a3c…,        09:00, Queued
//   51f0…,        Copy,     9a3c…,        09:09, InProgress
//   51f0…,        Copy,     9a3c…,        09:13, Failed
//
// Azure Data Factory, Airflow's log of its tasks, build servers and job queues write such tables. Each step was there three
// times ("Copy (3×)"), took two seconds, and nothing said that one waited nine minutes in the queue or failed in a quarter of
// its runs. They are read as LM-C92 reads a step's whole life: one event at its end, with when it started; the state it
// ended in stays in its column.
import type { StepMoment } from "./step-lifecycle";

const STATES = new Map<string, StepMoment>([
  ...["queued", "enqueued", "in queue", "pending", "waiting", "scheduled", "submitted", "not started", "ready", "accepted", "wartend", "geplant", "in warteschlange", "en attente", "en cola", "pendiente"].map((word) => [word, "wait"] as const),
  ...["in progress", "running", "started", "executing", "processing", "active", "lauft", "laeuft", "gestartet", "in bearbeitung", "en cours", "en curso", "en ejecucion"].map((word) => [word, "start"] as const),
  ...["succeeded", "success", "successful", "passed", "failed", "failure", "error", "errored", "completed", "complete", "finished", "done", "cancelled", "canceled", "timed out", "timeout", "aborted", "stopped", "terminated", "killed", "skipped", "partially succeeded",
    "completed with errors", "completed with warnings", "erfolgreich", "fehlgeschlagen", "abgebrochen", "beendet", "abgeschlossen", "termine", "echoue", "reussi", "annule", "completado", "fallido", "cancelado"].map((word) => [word, "complete"] as const),
]);

/** What a state says of the run it is of ("InProgress", "TIMED_OUT"); null for any other word. */
export const runState = (value: string): StepMoment | null =>
  STATES.get(value.trim().replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\s-]+/g, " ").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")) ?? null;

/** Runs that must be seen whole in the first rows, and their part of those that ended there: in a busy queue most of what these rows hold is still waiting. */
const FEWEST = 5, MOST_WHOLE = 0.75;

/** The column with the state of each row's run, and the one that names the run, where there is one. */
export interface RunStates { state: string; run?: string }

/** Whether a table's rows are the states of its steps' runs. */
export function runStatesOf(names: readonly string[], rows: readonly (readonly string[])[], columns: { id: string; step: string; time: string }): RunStates | null {
  const [id, step, time] = [columns.id, columns.step, columns.time].map((name) => names.indexOf(name)), at = (row: readonly string[], column: number) => (row[column] ?? "").trim();
  if (Math.min(id, step, time) < 0 || new Set(rows.map((row) => at(row, step))).size < 2) return null;
  const own = (row: readonly string[]) => `${at(row, id)}\u0000${at(row, step)}`;
  for (let state = 0; state < names.length; state++) {
    if (state === id || state === step || state === time || !rows.every((row) => runState(at(row, state)))) continue;
    // What names a run never stands twice with one state.
    const run = names.findIndex((_, column) => {
      if ([id, step, time, state].includes(column)) return false;
      const runs = new Set<string>(), met = new Set<string>();
      for (const row of rows) {
        const value = at(row, column), stated = `${value}\u0000${at(row, state)}`;
        if (!value || met.has(stated)) return false;
        runs.add(value); met.add(stated);
      }
      return rows.length - runs.size >= FEWEST;
    });
    const runs = new Map<string, { open: number; closed: number }>();
    for (const row of rows) {
      const key = run < 0 ? own(row) : at(row, run), known = runs.get(key) ?? { open: 0, closed: 0 };
      if (runState(at(row, state)) === "complete") known.closed++; else known.open++;
      runs.set(key, known);
    }
    const whole = [...runs.values()].filter(({ open, closed }) => open >= closed && closed > 0).length;
    if (whole >= FEWEST && whole >= MOST_WHOLE * [...runs.values()].filter(({ closed }) => closed > 0).length) return { state: names[state], ...(run < 0 ? {} : { run: names[run] }) };
  }
  return null;
}

/** What a table calls the things that a scheduler runs. */
const RUN_THING = /^(?:(?:etl|batch|load|sub|child)[ _-]?)?(?:job|task|step|process|procedure|proc|package|mapping|workflow|session|script|module|component|activity|operation|program|routine|notebook|stage|phase|schritt|prozess|aufgabe|tache|etape|tarea|proceso|paso)(?:[ _-]?(?:name|desc|description|label|key|bezeichnung))?$/;
/**
 * Round LM-C333: what was run, where a table says of each run that it started and that it completed or failed: an audit table kept by hand
 * ("batch_id", "job_name", "status", "log_time") opened with "STARTED" and "COMPLETED" as its only steps, and its six jobs were nowhere.
 */
export function ranBeside(names: readonly string[], rows: readonly (readonly string[])[], status: number, caseIndex: number): string | undefined {
  const at = (row: readonly string[], column: number) => (row[column] ?? "").trim();
  if (caseIndex < 0 || status < 0 || rows.length < 2 * FEWEST || !rows.every((row) => runState(at(row, status)))) return undefined;
  return names.find((name, column) => {
    if (column === status || column === caseIndex || !RUN_THING.test(name.trim().replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().normalize("NFD").replace(/\p{M}/gu, ""))) return false;
    const runs = new Map<string, { open: number; closed: number }>(), things = new Map<string, Set<string>>();
    for (const row of rows) {
      const id = at(row, caseIndex), thing = at(row, column), key = `${id}\u0000${thing}`, known = runs.get(key) ?? { open: 0, closed: 0 };
      if (!thing) return false;
      if (runState(at(row, status)) === "complete") known.closed++; else known.open++;
      runs.set(key, known);
      things.set(id, (things.get(id) ?? new Set()).add(thing));
    }
    const whole = [...runs.values()].filter(({ open, closed }) => closed > 0 && open >= closed).length;
    return whole >= FEWEST && whole >= MOST_WHOLE * [...runs.values()].filter(({ closed }) => closed > 0).length && [...things.values()].filter((own) => own.size > 1).length * 2 > things.size;
  });
}

const listed = (words: readonly string[]) => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** What is said of a table read so. `words`: the states as the table writes them. */
export const runStatesText = (state: string, words: readonly string[]) =>
  `This table has a row for each state of a step (${listed(words.slice(0, 5).map((word) => `“${word}”`))}). They are read together: a step is one event at its end, with when it started beside it, and “${state}” says how it ended.`;
