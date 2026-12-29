import type { DfgAlignmentResult, EditDistanceResult, ProcessTreeAlignmentResult,
  DecomposedAlignmentResult, PetriAntiAlignmentResult, PetriMultiAlignmentResult,
  ProcessTreeReductionResult, EmdResult } from "./types";
import { nativeCell, nativeJson, nativeJsonBlob } from "./native-json";
import { lazyDiagnosticTable } from "./model-diagnostics";
import { listedOf, shownEntries, type ShownEntries } from "./repeated-results";
import { readNativeResponse, nativeResponseJson, nativeResponseRequest, hasNativeResponse, type NativeRequest } from "./native-response";

export type AlignmentKind = "dfg" | "edit" | "process-tree" | "decomposed" | "anti" | "multi" | "reduction" | "emd";
export type InspectableAlignment = DfgAlignmentResult | EditDistanceResult | ProcessTreeAlignmentResult |
  DecomposedAlignmentResult | PetriAntiAlignmentResult | PetriMultiAlignmentResult | ProcessTreeReductionResult | EmdResult;
export interface AlignmentEntry { kind: AlignmentKind; label: string; result: InspectableAlignment; }
export type AlignmentRequest = NativeRequest;

/** Retain the actual response and submitted settings, including native numeric tokens. */
export const readAlignmentResponse = readNativeResponse;
export function alignmentRequest(result: InspectableAlignment): AlignmentRequest | undefined { return nativeResponseRequest(result); }
export function alignmentJson(result: InspectableAlignment): string { return nativeResponseJson(result); }
const reportOf = (entry: AlignmentEntry, dataset: string) => ({ family: "ALIGNMENT_INSPECTION", kind: entry.kind, dataset,
    origin: hasNativeResponse(entry.result) ? "native_http_response" : "embedded_result",
    request: nativeResponseRequest(entry.result) ?? null, ...listedOf(alignmentShown(entry.result)), native_result: entry.result });
export function alignmentReport(entry: AlignmentEntry, dataset: string): string { return nativeJson(reportOf(entry, dataset), 2); }
/** alignmentReport as a file, however long it is. */
export function alignmentReportBlob(entry: AlignmentEntry, dataset: string): Blob {
  const encoder = new TextEncoder();
  return nativeJsonBlob(reportOf(entry, dataset), 2, (piece) => encoder.encode(piece));
}
export function alignmentCell(value: unknown): string {
  if (value === undefined) return "";
  return typeof value === "object" ? nativeJson(value) : typeof value === "string" ? value : String(value);
}
export interface AlignmentTable { id: string; title: string; columns: string[]; rows: unknown[][]; }
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const cell = (row: object, key: string | number): unknown => {
  const value = nativeCell(row, key);
  return value && typeof value === "object" ? nativeJson(value) : value;
};
/** The columns of the rows of several lists; what cases share (repeated-results.ts) is looked at once. */
function columnsOf(lists: Iterable<unknown[]>, omit: string[]): string[] {
  const columns = new Set<string>(), seen = new Set<unknown>();
  for (const list of lists) {
    if (seen.has(list)) continue;
    seen.add(list);
    for (const row of list) {
      if (!record(row)) { columns.add("value"); continue; }
      if (seen.has(row)) continue;
      seen.add(row);
      for (const key in row) if (!omit.includes(key)) columns.add(key);
    }
  }
  return [...columns];
}
function rowsTable(id: string, title: string, rows: unknown[], prefix: string[] = [], identities: unknown[][] = [], omit: string[] = []): AlignmentTable {
  const columns = columnsOf([rows], omit);
  return { id, title, columns: [...prefix, ...columns], rows: rows.map((row, i) => [
    ...(identities[i] ?? []), ...columns.map(key => record(row) ? cell(row, key) : key === "value" ? cell(rows, i) : undefined),
  ]) };
}
function properties(id: string, title: string, value: Record<string, unknown>, omit: string[] = []): AlignmentTable {
  return { id, title, columns: ["field", "value"], rows: Object.keys(value).filter(key => !omit.includes(key)).map(key => [key, cell(value, key)]) };
}
export function alignmentTraceRows(result: InspectableAlignment): Record<string, unknown>[] {
  const root = result as unknown as Record<string, unknown>;
  return (Array.isArray(root.alignments) ? root.alignments : Array.isArray(root.traces) ? root.traces : []).filter(record);
}
/** Which entries of them all alignmentTraceRows gives, where it is not every one. */
export function alignmentShown(result: InspectableAlignment): ShownEntries | undefined {
  const root = result as unknown as { alignments?: object; traces?: object };
  return shownEntries(root.alignments ?? root.traces);
}
export function alignmentMoves(trace: Record<string, unknown>): unknown[] {
  return Array.isArray(trace.moves) ? trace.moves : Array.isArray(trace.alignment) ? trace.alignment : [];
}

/** Tables retain all fields. Nested native records remain complete JSON cells. */
export function alignmentTables(entry: AlignmentEntry): AlignmentTable[] {
  const root = entry.result as unknown as Record<string, unknown>;
  const tables: AlignmentTable[] = [properties("summary", "Native summary", root,
    ["alignments", "traces", "diagnostics", "projected_log", "projected_dfg", "process_tree", "activities", "transitions"])];
  const request = nativeResponseRequest(entry.result);
  if (request) {
    const params = [...new URLSearchParams(request.path.split("?")[1] ?? ""), ...(request.fields ?? [])];
    tables.push({ id: "request", title: "Submitted request", columns: ["field", "value"], rows: [
      ["method", "POST"], ["path", request.path.split("?")[0]], ...params,
      ...(request.reference ? Object.entries(request.reference).map(([key, value]) => ["reference_" + key, value]) : []),
    ] });
  }
  if (record(root.diagnostics)) tables.push(properties("diagnostics", "Search diagnostics", root.diagnostics));
  const traces = alignmentTraceRows(entry.result), shown = alignmentShown(entry.result);
  if (Array.isArray(root.alignments) || Array.isArray(root.traces)) {
    // Round PK: 190,000 cases have 1.4 million moves, of which one page is looked at: the rows are made when they are read.
    const later = (id: string, title: string, prefix: string[], lists: Iterable<unknown[]>, omit: string[], count: number, eachRow: (put: (identity: unknown[], list: unknown[], at: number) => void) => void) => {
      const columns = columnsOf(lists, omit);
      tables.push(lazyDiagnosticTable(id, title, [...prefix, ...columns], count, () => {
        const rows: unknown[][] = [];
        eachRow((identity, list, at) => { const row = list[at]; rows.push([...identity, ...columns.map(key => record(row) ? cell(row, key) : key === "value" ? cell(list, at) : undefined)]); });
        return rows;
      }));
    };
    later("traces", entry.kind === "decomposed" ? "Decomposed entries (native counts)" : "Alignment traces", ["entry_index"], [traces], ["moves", "alignment"], traces.length,
      put => traces.forEach((_, i) => put([shown?.at[i] ?? i], traces, i)));
    const moves = traces.map(alignmentMoves);
    later("moves", "All alignment moves", ["entry_index", "move_index"], moves, [], moves.reduce((sum, list) => sum + list.length, 0),
      put => moves.forEach((list, i) => list.forEach((_, j) => put([shown?.at[i] ?? i, j], list, j))));
  }
  if (record(root.projected_dfg)) {
    for (const [key, value] of Object.entries(root.projected_dfg)) if (Array.isArray(value))
      tables.push(rowsTable("projected_dfg_" + key, "Projected DFG " + key, value, ["row_index"], value.map((_, i) => [i])));
  }
  if (record(root.projected_log)) {
    tables.push(properties("projected_log_summary", "Projected log metadata", root.projected_log, ["traces"]));
    if (Array.isArray(root.projected_log.traces)) {
      const projected = root.projected_log.traces;
      tables.push(rowsTable("projected_traces", "Projected traces", projected, ["trace_index"], projected.map((_, i) => [i]), ["events"]));
      const events = projected.flatMap(trace => record(trace) && Array.isArray(trace.events) ? trace.events : []);
      const identities = projected.flatMap((trace, i) => record(trace) && Array.isArray(trace.events) ? trace.events.map((_, j) => [i, j]) : []);
      tables.push(rowsTable("projected_events", "Projected events (native attributes)", events, ["trace_index", "event_index"], identities));
    }
  }
  for (const name of ["activities", "transitions"]) if (Array.isArray(root[name]))
    tables.push(rowsTable(name, name === "activities" ? "Visible activity sequence" : "Transition sequence (includes silent moves)", root[name], ["sequence_index"], root[name].map((_, i) => [i])));
  if (record(root.process_tree)) {
    const nodes: unknown[] = []; const identities: unknown[][] = [];
    const visit = (node: Record<string, unknown>, path: string) => {
      nodes.push(node); identities.push([path]);
      if (Array.isArray(node.children)) node.children.forEach((child, i) => { if (record(child)) visit(child, path + "." + i); });
    };
    visit(root.process_tree, "root");
    tables.push(rowsTable("process_tree", "Reduced process-tree nodes", nodes, ["node_path"], identities, ["children"]));
  }
  return tables;
}
export function alignmentCsv(table: AlignmentTable): string {
  const encode = (v: unknown) => '"' + alignmentCell(v).replaceAll('"', '""') + '"';
  return [table.columns, ...table.rows].map(row => row.map(encode).join(",")).join("\r\n") + "\r\n";
}
export function alignmentPage<T>(values: readonly T[], page: number, size = 25): T[] { return values.slice(page * size, (page + 1) * size); }
