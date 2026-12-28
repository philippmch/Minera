// Process cubes from the open event log or a CSV case table (round KL): one
// row per case with measures (events, duration, ...) and case attributes,
// turned into the cube table the native /api/process-cube reads.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader, suggestCsvColumns } from "./app-logic";
import { requestLogQuery, type LogColumnRoles, type LogQueryResult, type LogQuerySchema, type QueryCell } from "./log-query";
import { casesOfLogSlices } from "./flat-cases";
import { inSlices, textParts, wholly, type Slices } from "./slices";
import { loadedTraces, loadTraces, traceLoad } from "./mine-traces";
import { type MineraExport, type ProcessCubeTable, type Trace } from "./types";

export interface CubeLogRoles {
  caseColumn: string;
  activityColumn?: string;
  timestampColumn?: string;
  resourceColumn?: string;
}

/** The case, activity, timestamp and resource columns of the open log's query table: those it was opened with where the server names them, else guessed. */
export function cubeLogRoles(columns: readonly string[], known?: LogColumnRoles | null): CubeLogRoles | null {
  if (known?.case && known.activity)
    return { caseColumn: known.case, activityColumn: known.activity, timestampColumn: known.timestamp ?? undefined, resourceColumn: known.resource ?? undefined };
  const pick = (names: readonly string[], suggested?: string) =>
    names.find((name) => columns.includes(name)) ?? (suggested && columns.includes(suggested) ? suggested : undefined);
  const suggested = suggestCsvColumns(columns);
  const caseColumn = pick(["case:concept:name", "case_id"], suggested.caseColumn);
  if (!caseColumn) return null;
  return {
    caseColumn,
    activityColumn: pick(["concept:name", "activity"], suggested.activityColumn),
    timestampColumn: pick(["time:timestamp", "timestamp"], suggested.timestampColumn),
    resourceColumn: pick(["org:resource", "resource"], suggested.resourceColumn),
  };
}

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const literal = (text: string) => "'" + text.replaceAll("'", "''") + "'";

export const CUBE_MEASURES = {
  events: "Events",
  activities: "Distinct activities",
  duration: "Duration (days)",
  resources: "Resources involved",
  month: "Start month",
  weekday: "Start weekday",
  hour: "Start hour",
} as const;

/**
 * SQLite over the open log: one row per case with its measures and every
 * case-level attribute (columns named case:..., constant within a case).
 */
export function cubeLogSql(columns: readonly string[], roles: CubeLogRoles, indexColumn: string): string {
  const parts = [`CAST(${quote(roles.caseColumn)} AS TEXT) AS ${quote("case_id")}`, `COUNT(*) AS ${quote(CUBE_MEASURES.events)}`];
  if (roles.activityColumn) parts.push(`COUNT(DISTINCT ${quote(roles.activityColumn)}) AS ${quote(CUBE_MEASURES.activities)}`);
  if (roles.timestampColumn) {
    const ts = quote(roles.timestampColumn);
    parts.push(`(julianday(MAX(${ts})) - julianday(MIN(${ts}))) AS ${quote(CUBE_MEASURES.duration)}`);
    // Month, weekday and hour on the log's own clock (round LM-C3): the
    // written date and time without the offset, which SQLite would apply and
    // so read "10:06+01:00" as hour 9. Durations keep the offsets.
    const wall = `substr(MIN(${ts}), 1, 19)`;
    parts.push(`strftime('%Y-%m', ${wall}) AS ${quote(CUBE_MEASURES.month)}`);
    parts.push(`CASE CAST(strftime('%w', ${wall}) AS INTEGER) ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => `WHEN ${i} THEN ${literal(i + " " + day)}`).join(" ")} END AS ${quote(CUBE_MEASURES.weekday)}`);
    parts.push(`CAST(strftime('%H', ${wall}) AS INTEGER) AS ${quote(CUBE_MEASURES.hour)}`);
  }
  if (roles.resourceColumn) parts.push(`COUNT(DISTINCT ${quote(roles.resourceColumn)}) AS ${quote(CUBE_MEASURES.resources)}`);
  const used = new Set([roles.caseColumn, indexColumn, "case_id"]);
  for (const column of columns) {
    if (used.has(column) || !column.startsWith("case:")) continue;
    parts.push(`MIN(${quote(column)}) AS ${quote(column.slice(5))}`);
  }
  return `SELECT ${parts.join(", ")} FROM dataframe GROUP BY ${quote(roles.caseColumn)} ORDER BY 1`;
}

/** At most this many distinct values keep a text column as a dimension (else it is an ID-like column). */
const MAX_CATEGORIES = 60;

export interface CubeTableBuild {
  table: ProcessCubeTable;
  /** Columns that can be a value to aggregate. */
  numeric: string[];
  /** Columns that can be an axis (numeric ones get binned). */
  dimensions: string[];
  skipped: string[];
}

function cellNumber(cell: QueryCell | string): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  if (typeof cell === "string" && cell.trim() !== "" && /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(cell.trim())) {
    const value = Number(cell.trim());
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

function cellText(cell: QueryCell | string): string | null {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === "string") return cell;
  if (typeof cell === "number" || typeof cell === "boolean") return String(cell);
  return JSON.stringify(cell);
}

/**
 * Rows (one per case; column `caseColumn` holds the ID) into a cube table: a
 * column whose cells are all numbers is numeric, one with few distinct texts
 * is categorical (missing cells read "(missing)"); the rest are skipped.
 */
export const cubeTableFromRows = (columns: readonly string[], rows: readonly (readonly (QueryCell | string)[])[], caseColumn: string): CubeTableBuild =>
  wholly(cubeTableSlices(columns, rows, caseColumn));

/** Round PL: the same a column at a time: 600,000 cases of a dozen columns held the page for seconds. */
function* cubeTableSlices(columns: readonly string[], rows: readonly (readonly (QueryCell | string)[])[], caseColumn: string): Slices<CubeTableBuild> {
  const caseIndex = columns.indexOf(caseColumn);
  if (caseIndex < 0) throw new Error(`The table has no case ID column "${caseColumn}".`);
  const build: CubeTableBuild = { table: { case_ids: rows.map((row) => cellText(row[caseIndex]) ?? ""), columns: {}, categorical_columns: {} }, numeric: [], dimensions: [], skipped: [] };
  for (const [index, name] of columns.entries()) {
    if (index === caseIndex || !name) continue;
    yield;
    addColumn(build, name, rows.map((row) => row[index]));
  }
  return build;
}

function addColumn({ table, numeric, dimensions, skipped }: CubeTableBuild, name: string, cells: readonly (QueryCell | string)[]): void {
  const numbers = cells.map(cellNumber);
  if (cells.length > 0 && numbers.every((value) => value !== null)) {
    table.columns[name] = numbers as number[];
    numeric.push(name);
    dimensions.push(name);
    return;
  }
  const texts = cells.map((cell) => cellText(cell) ?? "(missing)");
  const distinct = new Set(texts).size;
  if (distinct >= 1 && distinct <= MAX_CATEGORIES && !(distinct === cells.length && cells.length > MAX_CATEGORIES)) {
    table.categorical_columns![name] = texts;
    dimensions.push(name);
  } else skipped.push(name);
}

/** The page's cases, none where it cannot hold them: the cube has the log's own figures then. */
const pageCases = (data: MineraExport): Promise<readonly Trace[]> => loadTraces(data).then(() => loadedTraces(traceLoad(data)), () => []);

/**
 * Round PL: a table's own columns that say what kind of case each is ("service", "plan"), read from the page's cases:
 * only columns named case:... were offered before, which a CSV rarely has.
 */
function* addKinds(build: CubeTableBuild, traces: readonly Trace[], activities: readonly string[]): Slices<void> {
  if (traces.length !== build.table.case_ids.length) return;
  const { ids, columns } = yield* casesOfLogSlices(traces, activities);
  const places = new Map(ids.map((id, place) => [id, place]));
  const own = build.table.case_ids.map((id) => places.get(id) ?? -1);
  if (places.size !== ids.length || own.includes(-1)) return;
  const taken = new Set([...build.dimensions, ...build.skipped]);
  for (const [id, { label, values, of, tells }] of columns ?? []) {
    if (!tells || !id.startsWith("event:") || taken.has(label)) continue;
    yield;
    // 255 stands for no value: past the end of the values.
    addColumn(build, label, own.map((place) => values[of[place]] ?? null));
  }
}

/** Runs the per-case query on the open log and builds its cube table; `data`: the log as the page has it. */
export async function cubeTableFromOpenLog(schema: LogQuerySchema, signal?: AbortSignal, data?: MineraExport | null): Promise<CubeTableBuild & { query: LogQueryResult }> {
  const roles = cubeLogRoles(schema.columns, schema.roles);
  if (!roles) throw new Error("Could not tell which column of the open log holds the case IDs.");
  const sql = cubeLogSql(schema.columns, roles, schema.event_index_column);
  const limit = Math.min(1000000, Math.max(1, (schema.case_count ?? schema.event_count) + 1));
  const query = await requestLogQuery(schema, "sqlite", sql, limit, signal, true);
  if (query.output_truncated) throw new Error("The log has too many cases for a process cube (more than 1,000,000).");
  const build = await inSlices(cubeTableSlices(query.columns, query.rows, "case_id"), signal);
  if (data) await inSlices(addKinds(build, await pageCases(data), data.activities.map(({ name }) => name)), signal);
  return { ...build, query };
}

/** The table as a file, a column at a time. */
export async function cubeTableFile({ case_ids, columns, categorical_columns }: ProcessCubeTable, name: string, signal?: AbortSignal): Promise<File> {
  function* pieces(): Slices<string[]> {
    const parts = ['{"case_ids":' + JSON.stringify(case_ids)];
    for (const [key, group] of [["columns", columns], ["categorical_columns", categorical_columns ?? {}]] as const) {
      parts.push(`,"${key}":{`);
      for (const [index, column] of Object.keys(group).entries()) { yield; parts.push(`${index ? "," : ""}${JSON.stringify(column)}:${JSON.stringify(group[column])}`); }
      parts.push("}");
    }
    return [...parts, "}"];
  }
  return new File(await textParts(await inSlices(pieces(), signal), signal), name, { type: "application/json" });
}

/** A CSV with one row per case into a cube table; the case column is guessed from the header. */
export async function cubeTableFromCsv(file: File): Promise<CubeTableBuild & { caseColumn: string }> {
  const text = await file.text();
  const header = csvHeaderLine(text);
  const delimiter = delimiterForHeader(file.name, header) ?? ",";
  const names = csvHeaderNames(header, delimiter).map((name) => name.trim());
  const caseColumn = names.find((name) => name === "case_id" || name === "case:concept:name") ?? suggestCsvColumns(names).caseColumn ?? names[0];
  if (!caseColumn) throw new Error("The CSV has no header row.");
  const rows = csvDataRows(text, false, 1000000).map((line) => csvHeaderNames(line, delimiter).map((cell) => cell.trim()));
  const cells = rows.map((row) => names.map((_, i) => row[i] ?? null));
  if (delimiter === ";") decimalCommaColumns(cells, names.length);
  return { ...cubeTableFromRows(names, cells, caseColumn), caseColumn };
}

const DECIMAL_COMMA = /^[-+]?\d+(,\d+)?$/;

/** European CSVs (semicolon separated) write 1,5 for 1.5: a column of such numbers reads as numbers. */
function decimalCommaColumns(rows: (string | null)[][], width: number): void {
  for (let index = 0; index < width; index += 1) {
    let comma = false;
    const all = rows.length > 0 && rows.every((row) => {
      const cell = row[index];
      if (cell === null || !DECIMAL_COMMA.test(cell)) return false;
      if (cell.includes(",")) comma = true;
      return true;
    });
    if (all && comma) rows.forEach((row) => { row[index] = row[index]!.replace(",", "."); });
  }
}

/** First guesses for the axes and the value: a time axis and a case attribute, mean duration. */
export function cubeLogDefaults(build: CubeTableBuild): { x: string; y: string; value: string } {
  const categorical = build.dimensions.filter((name) => !build.numeric.includes(name));
  const prefer = (names: string[], wanted: readonly string[]) => wanted.find((name) => names.includes(name));
  const x = prefer(build.dimensions, [CUBE_MEASURES.month]) ?? categorical[0] ?? build.dimensions[0] ?? "";
  // The case attribute with the fewest groups (2 to 12) reads best as rows.
  const groups = (name: string) => new Set(build.table.categorical_columns?.[name] ?? []).size;
  const compact = categorical
    .filter((name) => name !== x && name !== CUBE_MEASURES.weekday && name !== CUBE_MEASURES.month && groups(name) >= 2 && groups(name) <= 12)
    .sort((a, b) => groups(a) - groups(b))[0];
  const y = compact ??
    prefer(build.dimensions.filter((name) => name !== x), [CUBE_MEASURES.weekday, CUBE_MEASURES.events]) ?? build.dimensions.find((name) => name !== x) ?? x;
  const value = prefer(build.numeric, [CUBE_MEASURES.duration, CUBE_MEASURES.events]) ?? build.numeric[0] ?? "";
  return { x, y, value };
}

/** A cube cell value for reading: about three significant digits (exports keep every digit). */
export function cubeCellText(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (!Number.isFinite(value)) return String(value);
  const size = Math.abs(value);
  const digits = size >= 100 || Number.isInteger(value) ? 0 : size >= 10 ? 1 : size >= 1 ? 2 : 3;
  return value.toLocaleString("en-US", { maximumFractionDigits: digits });
}
