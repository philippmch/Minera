import {useEffect, useState} from "react";
import {csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForFile, delimiterForHeader, isDelimitedTextName, suggestCsvColumns} from "../app-logic";
import type {MineOptions} from "../api";
import {utf8TableFile} from "../opened-log-file";
import {guessCsvRoles} from "../csv-column-guess";

/** The roles a CSV column can play when a log is opened, required ones first. */
export const CSV_PICKER_ROLES = [
  {key: "caseColumn", label: "Case", hint: "groups the events of one case (order, ticket, patient)", required: true, native: ["case_id", "case:concept:name"]},
  {key: "activityColumn", label: "Activity", hint: "what happened", required: true, native: ["activity", "concept:name"]},
  {key: "timestampColumn", label: "Timestamp", hint: "when it happened", required: true, native: ["timestamp", "time:timestamp"]},
  {key: "resourceColumn", label: "Resource", hint: "who did it (optional)", required: false, native: ["resource", "org:resource"]},
] as const;
export type CsvPickerRole = typeof CSV_PICKER_ROLES[number]["key"];

export interface CsvPreview {names: string[]; rows: string[][]; delimiter: string | undefined;}

/** The header names, the first data rows and the delimiter of a CSV or TSV text sample. */
export function csvPreview(name: string, sample: string, truncated: boolean, rowCount = 5): CsvPreview | null {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const delimiter = delimiterForHeader(name, header, csvDataRows(sample, truncated)) ?? delimiterForFile(name);
  const names = csvHeaderNames(header, delimiter ?? ",");
  return {names, delimiter, rows: csvDataRows(sample, truncated, rowCount).map(row => csvHeaderNames(row, delimiter ?? ","))};
}

/** The column picked for each role at first: names other tools use (suggestCsvColumns), then the importer's own names. */
export function initialCsvRoles(names: readonly string[]): Partial<Record<CsvPickerRole, string>> {
  const suggested = suggestCsvColumns(names), picked: Partial<Record<CsvPickerRole, string>> = {};
  for (const role of CSV_PICKER_ROLES) {
    const column = suggested[role.key] ?? role.native.find(name => names.includes(name));
    if (column !== undefined) picked[role.key] = column;
  }
  return picked;
}

/** The mining options that open the CSV with the picked columns, or the reason it cannot open yet. */
export function csvPickerOptions(picked: Partial<Record<CsvPickerRole, string>>, delimiter: string | undefined): {options: MineOptions} | {missing: string} {
  const missing = CSV_PICKER_ROLES.filter(role => role.required && !picked[role.key]).map(role => role.label.toLowerCase());
  if (missing.length) return {missing: `Choose the ${missing.join(", ").replace(/, ([^,]*)$/, " and $1")} column${missing.length > 1 ? "s" : ""}.`};
  const used = CSV_PICKER_ROLES.map(role => picked[role.key]).filter((value): value is string => !!value);
  if (new Set(used).size !== used.length) return {missing: "Each column can play one role only."};
  const options: MineOptions = {delimiter};
  for (const role of CSV_PICKER_ROLES) if (picked[role.key]) options[role.key] = picked[role.key];
  return {options};
}

/**
 * The first thing Source inspector shows for a CSV or TSV file: one menu per role listing the file's own column names
 * (preselected where a name is recognized), a few rows of the file to pick from, and a button that opens the log.
 */
/** The roles picked at first: recognized names (initialCsvRoles), then guesses from the values of up to 200 rows for the rest. */
export function guessedCsvRoles(names: readonly string[], rows: readonly string[][]): Partial<Record<CsvPickerRole, string>> {
  const named = initialCsvRoles(names), guessed = guessCsvRoles(names, rows), picked: Partial<Record<CsvPickerRole, string>> = {...named};
  const used = new Set(Object.values(named));
  for (const role of CSV_PICKER_ROLES) {
    const column = guessed[role.key];
    if ((role.required || role.key === "resourceColumn") && !picked[role.key] && column !== undefined && !used.has(column)) { picked[role.key] = column; used.add(column); }
  }
  return picked;
}

export function CsvColumnPicker({file, disabled, onOpen, onCancel, guessed = false}: {file: File; disabled: boolean; onOpen: (file: File, options: MineOptions) => void; onCancel?: () => void; guessed?: boolean}) {
  const [preview, setPreview] = useState<CsvPreview | null>(null), [picked, setPicked] = useState<Partial<Record<CsvPickerRole, string>>>({});
  useEffect(() => {
    let live = true;
    setPreview(null);
    void (async () => {
      const readable = await utf8TableFile(file);
      const sample = await readable.slice(0, 1 << 16).text();
      const result = csvPreview(file.name, sample, readable.size > 1 << 16);
      if (!live) return;
      setPreview(result);
      const delimiter = result?.delimiter ?? ",";
      setPicked(result ? guessedCsvRoles(result.names, csvDataRows(sample, readable.size > 1 << 16, 200).map(row => csvHeaderNames(row, delimiter))) : {});
    })().catch(() => {if (live) setPreview(null);});
    return () => {live = false;};
  }, [file]);
  if (!isDelimitedTextName(file.name) || !preview || preview.names.length < 2) return null;
  const outcome = csvPickerOptions(picked, preview.delimiter);
  return <section className="panel csv-column-picker" aria-label="Choose the log columns">
    <div className="panel-head"><h2>Choose the columns</h2><span className="panel-meta">{file.name} · {preview.names.length} columns</span></div>
    <p>{guessed ? "The header does not use the usual column names, so Minera guessed from the values. Check the guesses and open the log; the other columns are kept as event attributes." : "Tell Minera which column holds each part of an event. The other columns are kept as event attributes."}</p>
    <div className="query-options">
      {CSV_PICKER_ROLES.map(role => <label className="filters-field" key={role.key}><span>{role.label}</span>
        <select value={picked[role.key] ?? ""} onChange={event => setPicked(current => ({...current, [role.key]: event.target.value || undefined}))}>
          <option value="">{role.required ? "Choose a column" : "None"}</option>
          {preview.names.map(name => <option key={name} value={name}>{name || "(unnamed column)"}</option>)}
        </select><small>{role.hint}</small></label>)}
    </div>
    {preview.rows.length > 0 && <div className="table-scroll"><table className="csv-picker-preview"><thead><tr>{preview.names.map((name, index) => {const role = CSV_PICKER_ROLES.find(item => picked[item.key] === name); return <th key={index}>{name}{role && <em> · {role.label}</em>}</th>;})}</tr></thead>
      <tbody>{preview.rows.map((row, index) => <tr key={index}>{preview.names.map((_, column) => <td key={column}>{row[column] ?? ""}</td>)}</tr>)}</tbody></table></div>}
    <div className="query-actions">
      <button className="btn-open" disabled={disabled || "missing" in outcome} onClick={() => {if ("options" in outcome) onOpen(file, outcome.options);}}>Open log with these columns</button>
      {"missing" in outcome && <span role="status">{outcome.missing}</span>}
      {onCancel && <button className="btn-ghost" onClick={onCancel}>Cancel</button>}
    </div>
  </section>;
}
