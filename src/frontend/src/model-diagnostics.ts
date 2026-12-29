import type { ModelEvaluation, PetriAnalysisResult, PublicEvaluationValue } from "./types";
import { nativeCell, nativeFieldRecord, nativeJson, nativeJsonBlob } from "./native-json";
import { listedOf, shownResult } from "./repeated-results";
import { hasNativeResponse, nativeResponseRequest } from "./native-response";

export interface DiagnosticEntry {
  id: number;
  kind: "evaluation" | "petri";
  label: string;
  dataset: string;
  model: string;
  model_generation: number;
  result: ModelEvaluation | PetriAnalysisResult;
}
export interface DiagnosticTable {
  id: string; title: string; columns: string[]; rows: unknown[][];
  records?: unknown[];
}
const rowCounts = new WeakMap<DiagnosticTable, number>();
/** How many rows a table has, without building those of a lazy one. */
export const diagnosticRowCount = (table: DiagnosticTable): number => rowCounts.get(table) ?? table.rows.length;
/** A table whose rows and records are built when they are first read. An
 * answer of a big log has tables of a million rows (every performance sample
 * of a process map), of which one page of one table is looked at: building
 * them all stopped the page for seconds. */
export function lazyDiagnosticTable(id: string, title: string, columns: string[], count: number,
  buildRows: () => unknown[][], buildRecords?: () => unknown[]): DiagnosticTable {
  const table = { id, title, columns } as DiagnosticTable;
  const lazily = <T>(name: "rows" | "records", build: () => T) => {
    let built: { value: T } | undefined;
    Object.defineProperty(table, name, { enumerable: true, configurable: true,
      get: () => (built ??= { value: build() }).value,
      set: (value: T) => { built = { value }; if (name === "rows") rowCounts.delete(table); } });
  };
  lazily("rows", buildRows);
  lazily("records", buildRecords ?? (() => table.rows.map(row => Object.fromEntries(columns.map((column, i) => [column, row[i]])))));
  rowCounts.set(table, count);
  return table;
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const pointer = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");
export const diagnosticCell = (value: unknown): string => value === undefined ? "" :
  typeof value === "string" ? value : typeof value === "object" ? nativeJson(value) : String(value);
export function diagnosticCsv(table: DiagnosticTable): string {
  const quote = (value: unknown) => '"' + diagnosticCell(value).replace(/"/g, '""') + '"';
  return [table.columns, ...table.rows].map(row => row.map(quote).join(",")).join("\r\n") + "\r\n";
}
export function diagnosticPage<T>(rows: T[], page: number, size = 25): T[] {
  return rows.slice(Math.max(0, page) * size, (Math.max(0, page) + 1) * size);
}
export function parseDiagnosticWeight(text: string): number | undefined {
  const value = text.trim();
  if (!value) return undefined;
  if (/^[+]?inf(?:inity)?$/i.test(value)) return Infinity;
  if (/^-inf(?:inity)?$/i.test(value)) return -Infinity;
  if (/^[+-]?nan$/i.test(value)) return NaN;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) {
    throw new Error("Weights must be numbers, NaN, inf or -inf.");
  }
  return Number(value);
}

/** The ordered public value is inspected as tags and exact hex, never rescaled. */
export function publicEvaluationTable(value: PublicEvaluationValue): DiagnosticTable {
  const rows: unknown[][] = [];
  const visit = (node: PublicEvaluationValue, path: string, index?: number, key?: {type:string;value:string}) => {
    rows.push([path, index, key?.type, key?.value, node.type,
      node.type === "float" ? node.hex : undefined,
      node.type === "int" ? nativeCell(node, "value") : undefined]);
    if (node.type === "dict") node.items.forEach(([name, child], i) => visit(child, `${path}/items/${i}`, i, name));
  };
  visit(value, "/public_result");
  return { id: "public_value", title: "Typed public result (ordered entries)",
    columns: ["path", "entry_index", "key_type", "key", "value_type", "float_hex", "int_value"], rows };
}

/** Every property is retained; nested array cells include their complete JSON. */
export function nativeObjectTables(result: object): DiagnosticTable[] {
  const tables: DiagnosticTable[] = [];
  // Field records share canonical subtrees, so building every table stays
  // linear in the result size (a text round trip per field was quadratic in
  // nesting depth). Each record still equals its text round trip.
  const canonical = new WeakMap<object, boolean>();
  const visit = (value: unknown, path: string) => {
    if (record(value)) {
      const keys = Object.keys(value);
      tables.push(lazyDiagnosticTable(path || "summary", path || "Native summary", ["field", "type", "value"], keys.length,
        () => keys.map(key => [key, value[key] === null ? "null" : Array.isArray(value[key]) ? "array" : typeof value[key], nativeCell(value,key)]),
        () => keys.map(key => nativeFieldRecord(key, value, key, canonical))));
      for (const key of keys) if (value[key] !== null && typeof value[key] === "object") visit(value[key], `${path}/${pointer(key)}`);
    } else if (Array.isArray(value)) {
      const named = new Set<string>();
      for (const row of value) {
        if (!record(row)) named.add("value");
        else for (const key of Object.keys(row)) named.add(key);
      }
      const columns = [...named];
      tables.push(lazyDiagnosticTable(path, path, ["row_index", ...columns], value.length,
        () => value.map((row, i) => [i, ...columns.map(key => record(row) ? nativeCell(row,key) : key === "value" ? nativeCell(value,i) : undefined)]),
        () => value));
    }
  };
  visit(result, "");
  return tables;
}
export function diagnosticTables(entry: DiagnosticEntry): DiagnosticTable[] {
  const tables = nativeObjectTables(entry.result);
  const publicResult = entry.kind === "evaluation" ? (entry.result as ModelEvaluation).public_result : undefined;
  if (publicResult) tables.push(publicEvaluationTable(publicResult));
  const request = nativeResponseRequest(entry.result);
  if (request) tables.push({ id: "request", title: "Submitted request", columns: ["field", "value"], rows: [
    ["method", "POST"], ["path", request.path.split("?")[0]],
    ...new URLSearchParams(request.path.split("?")[1] ?? ""), ...(request.fields ?? []),
  ] });
  return tables;
}
function savedEntry(entry: DiagnosticEntry) {
  return { id: entry.id, kind: entry.kind, label: entry.label, dataset: entry.dataset, model: entry.model,
    model_generation: entry.model_generation,
    origin: hasNativeResponse(entry.result) ? "native_http_response" : "embedded_result",
    request: nativeResponseRequest(entry.result) ?? null, ...listedOf(shownResult(entry.result)), native_result: entry.result };
}
const reportOf = (entry: DiagnosticEntry) => ({ family: "MODEL_DIAGNOSTICS_INSPECTION", ...savedEntry(entry) });
const comparisonOf = (entries: DiagnosticEntry[]) => ({ family: "MODEL_DIAGNOSTICS_COMPARISON", entries: entries.map(savedEntry) });
export function diagnosticReport(entry: DiagnosticEntry): string { return nativeJson(reportOf(entry), 2); }
export function diagnosticComparisonReport(entries: DiagnosticEntry[]): string { return nativeJson(comparisonOf(entries), 2); }
/** The reports as files: that of a big log's evaluation is longer than a string may be. */
const reportBlob = (value: object): Blob => { const encoder = new TextEncoder(); return nativeJsonBlob(value, 2, (piece) => encoder.encode(piece)); };
export function diagnosticReportBlob(entry: DiagnosticEntry): Blob { return reportBlob(reportOf(entry)); }
export function diagnosticComparisonReportBlob(entries: DiagnosticEntry[]): Blob { return reportBlob(comparisonOf(entries)); }
export function diagnosticComparison(entries: DiagnosticEntry[]): DiagnosticTable {
  const rows = entries.map(entry => {
    const values: Record<string,unknown> = { id: entry.id, kind: entry.kind, dataset: entry.dataset,
      model: entry.model, model_generation: entry.model_generation, label: entry.label };
    const walk = (obj: unknown, prefix: string) => {
      if (!record(obj)) return;
      for (const [key, value] of Object.entries(obj)) {
        if (key === "public_result" || Array.isArray(value)) continue;
        const path = prefix ? prefix + "." + key : key;
        if (record(value)) walk(value, path); else values[path] = nativeCell(obj,key);
      }
    };
    walk(entry.result, "");
    return values;
  });
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
  return { id: "comparison", title: "Saved diagnostic comparisons", columns,
    rows: rows.map(row => columns.map(key => row[key])), records: entries.map(savedEntry) };
}
