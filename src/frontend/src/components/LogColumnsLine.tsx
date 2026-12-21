import { useEffect, useMemo, useState } from "react";
import type { MineOptions } from "../api";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { findStartSource } from "../step-durations";
import { csvHeaderLine, csvHeaderNames, delimiterForFile, isDelimitedTextName } from "../app-logic";
import { CSV_PICKER_ROLES, type CsvPickerRole } from "./CsvColumnPicker";
import { isXesName, wideLogText } from "../own-columns";

/**
 * Round LM-C12: the columns a table was read with. Minera opens a CSV whose
 * names it knows (or guesses) without asking, so a wrong guess ("Created"
 * read as the event time, "Status" as the activity) showed only as odd
 * figures; the line names each column and opens the picker on them.
 */
export function logColumnRoles(names: readonly string[], options: Partial<MineOptions> | undefined): Partial<Record<CsvPickerRole, string>> {
  const roles: Partial<Record<CsvPickerRole, string>> = {};
  for (const role of CSV_PICKER_ROLES) {
    const chosen = options?.[role.key];
    const column = typeof chosen === "string" && names.includes(chosen) ? chosen : role.native.find(name => names.includes(name));
    roles[role.key] = column ?? "";
  }
  return roles;
}

/** Round LM-C13: `startColumn` names the column each step's start was taken from (a start/end export's "Start"). */
export function logColumnsText(roles: Partial<Record<CsvPickerRole, string>>, startColumn?: string | null): string {
  const parts = CSV_PICKER_ROLES.filter(role => roles[role.key]).map(role => `${role.label.toLowerCase()} from “${roles[role.key]}”`);
  if (parts.length && startColumn && !Object.values(roles).includes(startColumn)) parts.push(`each step's start from “${startColumn}”`);
  return parts.length ? `Read with ${parts.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "";
}

export function LogColumnsLine({ file, options, onChange, data, onChooseKept }: {
  file: File; options: Partial<MineOptions> | undefined; onChange: (roles: Partial<Record<CsvPickerRole, string>>) => void; data?: MineraExport;
  /** Round LM-C32: a wide table of many events offers to leave out columns (see wideLogText). */
  onChooseKept?: () => void;
}) {
  const [names, setNames] = useState<string[] | null>(null);
  // The Event log loads the cases anyway; their start column (the Timing view's step durations) is named too.
  const traces = loadedTraces(useTraces(data ?? NO_DATA, Boolean(data)));
  const start = useMemo(() => { const found = findStartSource(traces); return found?.kind === "column" ? found.key : null; }, [traces]);
  useEffect(() => {
    let live = true;
    setNames(null);
    if (!isDelimitedTextName(file.name)) return;
    void file.slice(0, 1 << 16).text().then(sample => {
      const header = csvHeaderLine(sample);
      if (live && header) setNames(csvHeaderNames(header, options?.delimiter ?? delimiterForFile(file.name) ?? ","));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [file, options?.delimiter]);
  // Round LM-C33: an XES log's attributes too (its own and its traces', each held for every event), by the log's
  // attribute statistics: an XES log has no header line to name them.
  if (isXesName(file.name)) {
    const wide = onChooseKept && data ? wideLogText(xesFurtherAttributes(data), data.event_count ?? 0, "attributes") : "";
    return wide ? <p className="log-columns-line">{wide} <button type="button" className="link-button" onClick={onChooseKept}>Choose the attributes to keep…</button></p> : null;
  }
  if (!names || names.length < 2) return null;
  const roles = logColumnRoles(names, options);
  const text = logColumnsText(roles, start);
  if (!text) return null;
  const used = new Set([...Object.values(roles), start].filter(Boolean));
  const wide = onChooseKept ? wideLogText(names.filter(name => !used.has(name)).length, data?.event_count ?? 0) : "";
  return (
    <p className="log-columns-line">
      {text} <button type="button" className="link-button" onClick={() => onChange(roles)}>Choose other columns</button>
      {wide && <> {wide} <button type="button" className="link-button" onClick={onChooseKept}>Choose the columns to keep…</button></>}
    </p>
  );
}

/** The XES attributes an event carries beyond its name, time, resource and lifecycle: its own and its trace's. */
const XES_READ = new Set(["concept:name", "time:timestamp", "org:resource", "lifecycle:transition", "start_timestamp"]);
export function xesFurtherAttributes(data: Pick<MineraExport, "event_attributes" | "case_attributes">): number {
  const own = (data.event_attributes ?? []).filter(item => !XES_READ.has(item.key)).length;
  const trace = (data.case_attributes ?? []).filter(item => item.key !== "concept:name").length;
  return own + trace;
}

const NO_DATA = { activities: [], edges: [], variants: [], trace_count: 0, event_count: 0, dataset: "" } as unknown as MineraExport;
