import { useEffect, useMemo, useRef, useState } from "react";
import { csvBlob, csvBlobInTurns, downloadBlob } from "../download";
import { COPY_NAME, downloadColumns, EXCEL_EVENT_LIMIT, exportBaseName, logCsvSlices, logSheetSlices, type LogColumnNames } from "../log-csv";
import { keepDownload } from "../log-setups";
import { loadedTraces, useTraces } from "../mine-traces";
import { shownLogName } from "../opened-log-file";
import { aliasWord, copyProfileSlices, drawnDays, FEW, keyCsv, proposedPlan, rarePathCases, sharedCopySlices, shownInCopy, stillNamed, treatmentsOf, type CopyColumn, type CopyPlan, type CopyProfile, type SharedCopy, type Treatment } from "../share-copy";
import { xlsxBlob } from "../sheet-export";
import { inSlices } from "../slices";
import type { MineraExport } from "../types";
import { TraceLoadNote } from "./TraceLoadNote";

const number = (value: number) => value.toLocaleString("en-US");
const DOES = (column: CopyColumn): Record<Treatment, string> => ({
  keep: "stays as it is", names: `a number instead (${aliasWord(column)} 1)`, drop: "left out", round: "rounded", moved: "moved by some weeks",
});
/** What a column is taken for, where its name does not say it. */
const TAKEN: Partial<Record<CopyColumn["kind"], string>> = { case: "the case", step: "the step", people: "who did it, or a name of theirs", many: "a name or number of its own", contact: "may say who somebody is", empty: "empty" };
type Doing = "csv" | "excel" | "open" | "key";

/** Round QO: a copy of the log to send to somebody outside: names replaced, what points at a person left out, times moved. */
export function ShareCopy({ data, names, onOpen }: { data: MineraExport; names?: LogColumnNames | null; onOpen: (file: File) => void }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const steps = useMemo(() => data.activities.map(({ name }) => name), [data.activities]);
  const [profile, setProfile] = useState<CopyProfile | null>(null), [plan, setPlan] = useState<CopyPlan | null>(null);
  const [doing, setDoing] = useState<{ what: Doing; share: number } | null>(null), [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null), made = useRef<{ plan: CopyPlan; copy: SharedCopy } | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => {
    if (!ready) return undefined;
    const controller = new AbortController();
    inSlices(copyProfileSlices(traces, steps, names), controller.signal)
      .then((found) => { setProfile(found); setPlan((before) => before ?? proposedPlan(found, drawnDays())); }, (cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, [ready, traces, steps, names]);
  const change = (next: Partial<CopyPlan>) => setPlan((before) => before && { ...before, ...next });
  const work = async (what: Doing) => {
    if (!profile || !plan || doing) return;
    const controller = new AbortController();
    stop.current = controller;
    setDoing({ what, share: 0 }); setError(null);
    try {
      const copy = made.current?.plan === plan ? made.current.copy : await inSlices(sharedCopySlices(traces, steps, names, profile, plan), controller.signal);
      made.current = { plan, copy };
      const base = `${exportBaseName(shownLogName(data.dataset), false)}${COPY_NAME}`;
      if (what === "key") { downloadBlob(csvBlob([keyCsv(copy.key)]), `${exportBaseName(shownLogName(data.dataset), false)} - key, keep to yourself.csv`); return; }
      const told = (share: number) => setDoing({ what, share });
      if (what === "excel") {
        const sheet = await inSlices(logSheetSlices(copy.traces, copy.activityNames, copy.names), controller.signal);
        downloadBlob(await xlsxBlob([sheet], { signal: controller.signal, onProgress: ({ rows, total }) => told(total ? Math.min(1, rows / total) : 0) }), `${base}.xlsx`);
        return;
      }
      const blob = await csvBlobInTurns(await inSlices(logCsvSlices(copy.traces, copy.activityNames, told, copy.names), controller.signal), controller.signal);
      if (what === "csv") { downloadBlob(blob, `${base}.csv`); return; }
      const { header, roles } = downloadColumns(copy.traces, copy.names);
      keepDownload(base, header, roles);
      onOpen(new File([blob], `${base}.csv`, { type: "text/csv" }));
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (stop.current === controller) { stop.current = null; setDoing(null); } }
  };
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;
  if (error && !profile) return <div className="error-banner" role="alert">{error}</div>;
  if (!profile || !plan) return <p className="empty-note" role="status">Looking at the columns…</p>;
  const rare = rarePathCases(profile), named = stillNamed(profile, plan, steps), left = plan.commonPathsOnly ? traces.length - rare : traces.length;
  const label = (what: Doing, text: string) => doing?.what === what ? `Writing… ${Math.floor(doing.share * 100)} %` : text;
  const button = (what: Doing, text: string, look: string, off = false, title?: string) => <button type="button" className={look} disabled={!!doing || !left || off} title={title} onClick={() => void work(what)}>{label(what, text)}</button>;
  const tooMany = data.event_count > EXCEL_EVENT_LIMIT, moves = plan.treatments.time !== "keep";
  return <div className="share-copy">
    <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Column</th><th>In the log</th><th>What becomes of it</th><th>In the copy</th></tr></thead><tbody>
      {profile.columns.map((column) => <tr key={column.id}>
        <td>{column.name.replace(/^case:/, "")}{TAKEN[column.kind] && <small>{TAKEN[column.kind]}</small>}</td>
        <td title={column.example}>{column.example || "–"}</td>
        <td><select aria-label={`What becomes of ${column.name}`} value={plan.treatments[column.id]} disabled={!!doing} onChange={(event) => change({ treatments: { ...plan.treatments, [column.id]: event.target.value as Treatment } })}>{treatmentsOf(column).map((what) => <option key={what} value={what}>{column.kind === "date" && what === "moved" ? "moved as the times are" : DOES(column)[what]}</option>)}</select></td>
        <td title={shownInCopy(column, plan, profile)}>{shownInCopy(column, plan, profile) || "–"}</td>
      </tr>)}
    </tbody></table></div>
    <p>The same name has the same number everywhere, so who works with whom and who takes how long can still be seen. {moves ? "All times are moved by the same number of whole weeks: weekdays, hours and durations stay, months and holidays do not." : "The times stay as they are: whoever knows when something was done can find the case by it."}</p>
    <div className="context-switches">
      <label><input type="checkbox" checked={plan.hideRare} disabled={!!doing} onChange={(event) => change({ hideRare: event.target.checked })} />Values that fewer than {FEW} cases have read “other”</label>
      {rare > 0 && <label><input type="checkbox" checked={plan.commonPathsOnly} disabled={!!doing} onChange={(event) => change({ commonPathsOnly: event.target.checked })} />Leave out the {number(rare)} cases whose path fewer than {FEW} cases take</label>}
    </div>
    {named.map(({ name, column }) => <p key={column} className="preparation-preview" role="note">“{name}” gets a number in one column and can still be read in <b>{column}</b>, which stays as it is.</p>)}
    {rare > 0 && !plan.commonPathsOnly && <p className="preparation-preview" role="note">Without names, a case can still be known by what happened in it: {number(rare)} of {number(traces.length)} cases take a path that fewer than {FEW} cases take.</p>}
    <div className="query-actions">
      {button("csv", "Download the copy as CSV", "btn-open")}
      {button("excel", "Excel", "btn-ghost", tooMany, tooMany ? `An Excel sheet holds ${number(EXCEL_EVENT_LIMIT)} rows` : undefined)}
      {button("open", "Open the copy", "btn-ghost", false, "Looks at the copy as whoever gets it will see it")}
      {button("key", "Download the key", "btn-ghost")}
      <span className="share-copy-count">{number(left)} cases</span>
    </div>
    <p>The key lists which name each number stands for{moves ? " and by how many days the times were moved" : ""}, so that what others find in the copy leads you back to the case. Do not send it along.</p>
    {error && <div className="error-banner" role="alert">{error}</div>}
  </div>;
}
