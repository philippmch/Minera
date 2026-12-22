// Round LM-C81: the views of a SQLite database.
//
// Whoever prepared a database for process mining often left the event log in it as a view: one SELECT a step,
// put together. The tables are read in the browser, but only SQLite can compute a view, so the server is asked.
// A view that is an event log opens before the tables it was made from; the others can be opened instead.
import { backendFetch } from "./backend-fetch";
import { numberedTimes } from "./sqlite-tables";
import { isEventTable } from "./step-tables";

export interface DatabaseView { name: string; names: string[]; rows: string[][]; count: number; }

/** Databases above this size do not fit the server's upload limit (128 MB with what is around the file). */
export const VIEWS_LIMIT = 127 << 20;
/** Rows of each view looked at to tell what it holds. */
const SAMPLE = 1000;
/** More than any log the app opens. */
const EVERY_ROW = 10_000_000;

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

async function requestViews(file: Blob, query: string, signal?: AbortSignal): Promise<DatabaseView[]> {
  const body = new FormData();
  body.append("log", file, "log.sqlite");
  const response = await backendFetch(`/api/sqlite-views?${query}`, { method: "POST", body, ...(signal ? { signal } : {}) });
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(isPlain(answer) && typeof answer.error === "string" ? answer.error : "the views of this database could not be read.");
  if (!isPlain(answer) || !Array.isArray(answer.views)) throw new Error("the views of this database could not be read.");
  return answer.views.flatMap((view: unknown): DatabaseView[] => {
    // One whose tables are gone, or that never ends, has no rows to show.
    if (!isPlain(view) || typeof view.name !== "string" || !Array.isArray(view.columns) || !Array.isArray(view.rows)) return [];
    const names = view.columns.map(String), rows = (view.rows as Array<Array<string | null>>).map((row) => row.map((value) => value ?? ""));
    names.forEach((name, at) => {
      const times = numberedTimes(name, "", rows.slice(0, SAMPLE).map((row) => row[at]));
      if (times) for (const row of rows) row[at] = times(row[at]);
    });
    return [{ name: view.name, names, rows, count: typeof view.row_count === "number" ? view.row_count : rows.length }];
  });
}

/** The first rows of every view that has any; none where the server cannot be asked (the tables still open). */
export async function databaseViews(file: File, signal?: AbortSignal): Promise<DatabaseView[]> {
  if (file.size > VIEWS_LIMIT) return [];
  try {
    return (await requestViews(file, `max_rows=${SAMPLE}`, signal)).filter((view) => view.rows.length > 0);
  } catch (cause) {
    if (signal?.aborted) throw cause;
    return [];
  }
}

/** All rows of one view. */
export async function databaseView(file: File, name: string, signal?: AbortSignal): Promise<DatabaseView> {
  const [view] = await requestViews(file, `max_rows=${EVERY_ROW}&view=${encodeURIComponent(name)}`, signal);
  if (!view) throw new Error(`the view “${name}” holds no rows.`);
  return view;
}

/** The view that is an event log (several rows a case, with a step and a time); of several the one with the most rows. */
export const preparedLog = (views: readonly DatabaseView[]): DatabaseView | undefined =>
  views.filter((view) => isEventTable(view.names, view.rows)).sort((a, b) => b.count - a.count)[0];
