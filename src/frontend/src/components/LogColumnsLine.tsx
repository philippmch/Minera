import { useEffect, useMemo, useState } from "react";
import type { MineOptions } from "../api";
import type { MineraExport, Trace } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { caseLevelColumn, findStartSource } from "../step-durations";
import { tookName } from "../csv-durations";
import { csvHeaderLine, csvHeaderNames, delimiterForFile, isDelimitedTextName } from "../app-logic";
import { CSV_PICKER_ROLES, type CsvPickerRole } from "./CsvColumnPicker";
import { isXesName, wideLogText } from "../own-columns";
import type { LogColumnNames } from "../log-csv";
import { stepUnits } from "../csv-milestones";
import type { JoinedFileChoice } from "../csv-activity-join";
import { caseReadFrom } from "../csv-case-join";
import { EACH_ROW } from "../csv-each-row";
import { visitsText, WHOLE_TABLE } from "../csv-visits";
import { PauseSelect } from "./PauseNotice";
import { stepDurationColumnsText } from "../csv-step-duration";
import { statusColumnsText } from "../csv-status-times";
import { stepMarksText, START_COLUMNS, stepsReadTogether } from "../csv-step-marks";
import { newestFirstText } from "../csv-newest-first";
import { tieOrderText } from "../csv-row-order";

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
/** Round LM-C59: `steps` names the date columns of a table of one row per case read as its steps. */
/** Round LM-C60: `stepBy` names the column holding who did each step, and `stepResource` the resource picked for the others. */
export function logColumnsText(roles: Partial<Record<CsvPickerRole, string>>, startColumn?: string | null, steps?: readonly string[],
  stepBy?: Readonly<Record<string, string>>, stepResource?: string,
  /** Round LM-C62: a step's start and end column were read as two steps. */
  stepsApart = false,
  /** Round LM-C64: each step's other end reckoned from how long it took, or the time in each status read as steps. */
  choice?: Pick<JoinedFileChoice, "took" | "statuses" | "roles" | "visits" | "namesAgain" | "undated" | "caseWith" | "unnumbered">, timeColumn?: string): string {
  // Round LM-C362: what was done with rows without a number, behind everything else.
  if (choice?.unnumbered) {
    const { unnumbered, ...others } = choice, one = unnumbered === 1;
    return `${logColumnsText(roles, startColumn, steps, stepBy, stepResource, stepsApart, others, timeColumn)} ${one ? "1 row has" : `${unnumbered.toLocaleString("en-US")} rows have`} no “${choice.roles?.caseColumn ?? roles.caseColumn}”: ${one ? "it is a case of its own, called" : "each is a case of its own, called"} “No number” with its date and amount.`;
  }
  // Round LM-C93: cases made of pauses are said last, in place of the column written for them.
  if (choice?.visits) {
    const { visits, ...others } = choice, { caseColumn: _made, ...rest } = roles, read = logColumnsText(rest, startColumn, steps, stepBy, stepResource, stepsApart, others, timeColumn);
    return `${read.replace(/\.$/, "")}; ${visitsText(choice.roles.caseColumn === WHOLE_TABLE ? null : caseReadFrom(choice) ?? null, visits.pause)}.`;
  }
  // Round LM-C217: so are cases that are the rows.
  if (choice?.roles?.caseColumn === EACH_ROW) {
    const { caseColumn: _made, ...rest } = roles, read = logColumnsText(rest, startColumn, steps, stepBy, stepResource, stepsApart, { ...choice, roles: { ...choice.roles, caseColumn: undefined } }, timeColumn);
    return `${read.replace(/\.$/, "").replace("Read with ; the", "The")}; each row of the table is a case.`;
  }
  if (choice?.statuses || choice?.took) {
    const parts = CSV_PICKER_ROLES.filter(role => roles[role.key] && role.key !== "timestampColumn" && !(choice.statuses && role.key === "activityColumn")).map(role => `${role.label.toLowerCase()} from “${roles[role.key]}”`);
    if (choice.statuses) return `Read with ${parts.join(" and ")}; ${statusColumnsText(choice.statuses.columns, choice.statuses.from)}.`;
    return `Read with ${[...parts, stepDurationColumnsText(timeColumn ?? "", choice.took!)].join(", ").replace(/, ([^,]*)$/, " and $1")}.`;
  }
  const units = steps?.length ? stepUnits(steps, stepsApart) : [];
  const own = stepBy ? units.filter(unit => stepBy[unit.column]) : [];
  const parts = CSV_PICKER_ROLES.filter(role => roles[role.key] && !(steps?.length && (role.key === "activityColumn" || role.key === "timestampColumn")))
    .map(role => role.key === "resourceColumn" && own.length
      ? `resource from ${own.map(unit => stepBy![unit.column] === unit.column ? `the author of each “${unit.name}”` : `“${stepBy![unit.column]}” for “${unit.name}”`).join(", ")}${stepResource && own.length < units.length ? ` and “${stepResource}” for the other steps` : ""}`
      : `${role.label.toLowerCase()} from “${roles[role.key]}”`);
  if (steps?.length) {
    const listed = (items: readonly string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
    return `Read with ${listed(parts)}; the steps are the dates in ${listed(units.map(unit => unit.start ? `“${unit.start}” to “${unit.column}”` : `“${unit.column}”`))}.${choice?.namesAgain ? ` ${choice.namesAgain === 1 ? "1 row has a" : `${choice.namesAgain.toLocaleString("en-US")} rows have a`} ${roles.caseColumn} that stands on an earlier row too, with other dates: ${choice.namesAgain === 1 ? "it is a case of its own, with “(2)” behind the name" : "each is a case of its own, with “(2)” behind the name"}.` : ""}${choice?.undated ? ` ${choice.undated === 1 ? "1 row has no date in any of them and is" : `${choice.undated.toLocaleString("en-US")} rows have no date in any of them and are`} left out.` : ""}`;
  }
  if (parts.length && startColumn && !Object.values(roles).includes(startColumn)) parts.push(`each step's start from “${startColumn}”`);
  return parts.length ? `Read with ${parts.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "";
}

/** The column names of a delimited text file's header (null while read, or for another kind of file). */
export function useCsvHeaderNames(file: File | null | undefined, delimiter: string | undefined): string[] | null {
  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    setNames(null);
    if (!file || !isDelimitedTextName(file.name)) return;
    void file.slice(0, 1 << 16).text().then(sample => {
      const header = csvHeaderLine(sample);
      if (live && header) setNames(csvHeaderNames(header, delimiter ?? delimiterForFile(file.name) ?? ","));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [file, delimiter]);
  return names;
}

/**
 * Round LM-C53: the names the log's own table gave its case, activity, time, resource and lifecycle columns
 * ("Ticket ID", "Date", "Agent"), for the downloads of the log: they came back as "case_id", "timestamp" and
 * "resource", so a filtered export shared with a colleague or loaded into a report no longer matched its source.
 * Null where the table named none of them otherwise.
 */
export function logExportNames(names: readonly string[] | null, options: Partial<MineOptions> | undefined): LogColumnNames | null {
  if (!names || names.length < 2) return null;
  const roles = logColumnRoles(names, options);
  const fixed: Record<CsvPickerRole, keyof LogColumnNames> = { caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "resource", lifecycleColumn: "lifecycle" };
  const out: LogColumnNames = {};
  const taken = new Set<string>();
  for (const role of CSV_PICKER_ROLES) {
    const name = roles[role.key];
    if (!name || taken.has(name) || name === fixed[role.key]) continue;
    taken.add(name);
    out[fixed[role.key]] = name;
  }
  return Object.keys(out).length ? out : null;
}

/** Round LM-C64: a column named and filled like how long each step took, which the log was opened without reading. */
export function tookColumnOf(names: readonly string[], used: ReadonlySet<string>, traces: readonly Trace[]): string | null {
  return names.find(name => {
    if (used.has(name) || !tookName(name)) return false;
    let seen = 0, numbers = 0, clocked = 0;
    for (const trace of traces.slice(0, 200)) for (const event of trace.events) {
      if (/\d:\d\d/.test(event.timestamp) && !/[T ]00:00(:00)?(\.0+)?(Z|[+-]\d\d:?\d\d)?$/.test(event.timestamp)) clocked++;
      const value = event.attributes?.[name];
      if (!value) continue;
      seen++;
      if (/^\d+(\.\d+)?$|^\d+:\d\d/.test(value)) numbers++;
    }
    return clocked > 0 && seen > 0 && numbers >= seen * 0.95 && !caseLevelColumn(traces, name);
  }) ?? null;
}

export function LogColumnsLine({ file, options, onChange, data, onChooseKept, onPause, onRounds, filtered, steps, stepBy, stepResource, stepsApart, choice, before }: {
  /** Round LM-C76: the log whose columns were chosen by hand, which this one was read as. */
  before?: string;
  file: File; options: Partial<MineOptions> | undefined; onChange: (roles: Partial<Record<CsvPickerRole, string>>) => void; data?: MineraExport;
  /** Round LM-C59: the date columns a table of one row per case was read with as its steps. */
  steps?: readonly string[];
  /** Round LM-C60: the column holding who did each step, and the resource picked for the others. */
  stepBy?: Readonly<Record<string, string>>; stepResource?: string;
  /** Round LM-C62: a step's start and end column were read as two steps. */
  stepsApart?: boolean;
  /** Round LM-C64: how the file was rewritten when it was opened (durations or statuses read as steps). */
  choice?: JoinedFileChoice;
  /** Round LM-C32: a wide table of many events offers to leave out columns (see wideLogText). */
  onChooseKept?: () => void;
  /** Round LM-C94: the log is read again with another pause (undefined: none) starting a new case. */
  onPause?: (pause: number | undefined) => void;
  /** Round LM-C149: or with a step that begins a round. */
  onRounds?: (step: string) => void;
  /** The data shown is of a filtered log. */
  filtered?: boolean;
}) {
  const names = useCsvHeaderNames(file, options?.delimiter);
  // The Event log loads the cases anyway; their start column (the Timing view's step durations) is named too.
  const traces = loadedTraces(useTraces(data ?? NO_DATA, Boolean(data)));
  const start = useMemo(() => { const found = findStartSource(traces); return found?.kind === "column" ? found.key : null; }, [traces]);
  // Round LM-C33: an XES log's attributes too (its own and its traces', each held for every event), by the log's
  // attribute statistics: an XES log has no header line to name them.
  if (isXesName(file.name)) {
    const wide = onChooseKept && data ? wideLogText(xesFurtherAttributes(data), data.event_count ?? 0, "attributes") : "";
    return wide ? <p className="log-columns-line">{wide} <button type="button" className="link-button" onClick={onChooseKept}>Choose the attributes to keep…</button></p> : null;
  }
  if (!names || names.length < 2) return null;
  const roles = logColumnRoles(names, options);
  // Round LM-C59: a table of one row per case names the date columns its steps came from, not the columns made of them.
  // Round LM-C184: nor the column a step's start was written to where its two rows were read together ("start_timestamp"): no such column is in the file, and the notice below says it.
  const written = stepsReadTogether(file) !== null && start !== null && START_COLUMNS.includes(start);
  const text = logColumnsText(roles, written ? null : start, steps, stepBy, stepResource, stepsApart, choice, choice?.took?.of);
  if (!text) return null;
  const used = new Set([...Object.values(roles), start].filter((name): name is string => !!name));
  // Round LM-C64: a "duration" without a unit is not read by itself; the line says where to.
  const took = !start && !steps?.length && !choice?.statuses && !choice?.took ? tookColumnOf(names, used, traces) : null;
  const marks = [stepMarksText(file), newestFirstText(file), tieOrderText(file)].filter(Boolean).join(" ");
  const wide = onChooseKept ? wideLogText(names.filter(name => !used.has(name)).length, data?.event_count ?? 0) : "";
  return (
    <p className="log-columns-line">
      {before ? `${text.replace(/\.$/, "")}, as you chose for ${before}.` : text} {marks && <>{marks} </>}<button type="button" className="link-button" onClick={() => onChange(roles)}>Choose other columns</button>
      {onPause && choice?.visits && data && <> <PauseSelect key={choice.visits.pause} data={data} pause={choice.visits.pause} of={choice.roles.caseColumn === WHOLE_TABLE ? null : caseReadFrom(choice)} filtered={filtered} onApply={onPause} onRounds={onRounds} /></>}
      {took && <> “{took}” looks like how long each step took: choose the columns again to have Timing read it, with its unit.</>}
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
