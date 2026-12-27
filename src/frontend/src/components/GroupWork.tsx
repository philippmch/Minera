import { Fragment, useMemo, useState } from "react";
import { durationCell } from "../timing-overview";
import { type MineraExport, type Trace, numberFormat } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { caseHandsOver, caseReturns, changesWithinCases, groupColumnCandidates, groupWorkSlices, type GroupWork } from "../group-work";
import type { BreakdownFilterRequest } from "../attribute-breakdown";
import type { SheetTable } from "../sheet-export";
import { known, SLICED_EVENTS } from "../slices";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { useRowsShown } from "./useRowsShown";
import { useSliced } from "./useSliced";
import type { MapWho } from "../work-on-map";
import { stepsOf } from "../steps-only";
import { type OnFilterSteps, StepsOnlyButton, StepsOnlyChoice } from "./StepsOnly";

const SHOWN = 10;
/** XES's standard group and role keys read as words ("org:group" as "Staff group"). */
const columnLabel = (key: string) => key === "org:group" ? "Staff group" : key === "org:role" ? "Role" : key;
const count = (n: number) => numberFormat.format(n);
const share = (part: number, whole: number) => whole > 0 ? `${part / whole >= 0.1 || part === 0 ? Math.round(part / whole * 100) : Math.round(part / whole * 1000) / 10}%` : "—";

const hoursOf = (seconds: number | null) => seconds === null ? null : seconds / 3600;

/** Round LM-C50: the groups and the handovers between them as sheets (Copy / Excel). */
export function groupWorkTables(work: GroupWork): SheetTable[] {
  return [
    {
      name: columnLabel(work.key).slice(0, 31) || "Groups",
      columns: [{ header: columnLabel(work.key) }, { header: "Events", kind: "count" }, { header: "Cases", kind: "count" }, { header: "People", kind: "count" }, { header: "Typical time with a case (hours)", kind: "hours" }],
      rows: work.groups.map((group) => [group.name, group.events, group.cases, group.people, group.time === null ? null : group.time / 3600]),
    },
    {
      name: "Handovers between groups",
      columns: [{ header: "From" }, { header: "To" }, { header: "Times", kind: "count" }, { header: "Cases", kind: "count" }, { header: "Typical wait (hours)", kind: "hours" },
        { header: "Typical case time (hours)", kind: "hours" }, { header: "Cases without it, where notably different (hours)", kind: "hours" }],
      rows: work.handovers.map((handover) => [handover.from, handover.to, handover.times, handover.cases, hoursOf(handover.wait), hoursOf(handover.caseTime), hoursOf(handover.othersTime)]),
    },
  ];
}

/**
 * Round LM-C50: work between teams or groups, read from a column of the log ("Assignment Group", "Team",
 * "org:group"): each group's events, cases and people, the handovers between groups with the typical wait at each,
 * and the cases that went back to a group they had handed on, each with Keep / Leave out.
 */
export function GroupWorkPanel({ data, mining = false, fileBase, onFilter, onKeepCases, onShowOnMap, onShowOverTime, onFilterSteps }: {
  data: MineraExport; mining?: boolean; fileBase?: string;
  /** Keep or leave out the cases a group worked on (the attribute filter on the column, as Cases by attribute does). */
  onFilter?: (request: BreakdownFilterRequest) => void;
  /** Keep or leave out the cases that pass a test (a handover between two groups, a return), by id. */
  onKeepCases?: (test: (trace: Trace) => boolean, keep: boolean, text: string) => void;
  /** Round LM-C52: light a group's steps on the Process map. */
  onShowOnMap?: (who: MapWho, value: string) => void;
  /** Round LM-C52: Work over time split by the group's column with this group alone. */
  onShowOverTime?: (level: "event", key: string, value: string) => void;
  /** Round LM-C241: only a group's steps left out or kept, not whole cases. */
  onFilterSteps?: OnFilterSteps;
}) {
  const [stepsFor, setStepsFor] = useState<string | null>(null), activityNames = useMemo(() => (data.activities ?? []).map((activity) => activity.name), [data.activities]);
  const candidates = useMemo(() => groupColumnCandidates(data), [data]);
  const [chosen, setChosen] = useState<string | null>(null);
  // The cases load at once when a column is named like a group; otherwise once one is picked.
  const wanted = chosen ?? candidates.find((column) => column.named)?.key ?? null;
  const load = useTraces(data, wanted !== null);
  const traces = loadedTraces(load);
  // Only columns whose value changes within a case hand work on; the others are a case's attribute.
  const columns = useMemo(() => traces.length ? candidates.filter((column) => changesWithinCases(traces, column.key)) : candidates, [traces, candidates]);
  const key = wanted !== null && columns.some((column) => column.key === wanted) ? wanted : null;
  const work = useSliced(() => key !== null && traces.length ? groupWorkSlices(traces, key) : known(null), [traces, key], !(data.event_count >= SLICED_EVENTS));
  const groupRows = useRowsShown(work?.groups ?? [], SHOWN, { noun: "groups", text: (group) => group.name });
  const handoverRows = useRowsShown(work?.handovers ?? [], SHOWN, { noun: "handovers", text: (handover) => `${handover.from} → ${handover.to}` });
  if (!candidates.length || (traces.length && !columns.length)) return null;

  const picker = (
    <label className="group-work-column">Groups from{" "}
      <select aria-label="Groups from" value={key ?? ""} onChange={(event) => setChosen(event.target.value || null)}>
        {key === null && <option value="">pick a column…</option>}
        {columns.map((column) => <option key={column.key} value={column.key}>{columnLabel(column.key)} ({count(column.values)} values)</option>)}
      </select>
    </label>
  );
  const head = (
    <div className="panel-head">
      <h2>Work between groups</h2>
      {work && <span className="panel-meta">{count(work.groups.length)} groups · {count(work.total)} handovers in {count(work.casesHanded)} of {count(work.cases)} cases</span>}
      {work && fileBase !== undefined && <TableExport file={`${fileBase} - work between ${columnLabel(work.key)}s`} label={`every ${columnLabel(work.key)} and the handovers between them`} tables={() => groupWorkTables(work)} />}
    </div>
  );
  // A column named like a group is looked at while the cases load: the panel shows once it holds handovers.
  if (chosen === null && wanted !== null && (load.status === "loading" || (key !== null && !work))) return null;
  if (wanted === null || load.status !== "ready" || !work) {
    return (
      <section className="panel activities-panel reveal group-work">
        {head}
        <p className="filters-hint">How work moves between teams or groups: pick the column that names each step's group (an assignment group, a team, a department).</p>
        {picker}
        {wanted !== null && <TraceLoadNote load={load} />}
        {key !== null && load.status === "ready" && <p className="empty-note" role="status">Counting the work between groups…</p>}
        {wanted !== null && load.status === "ready" && key === null && <p className="empty-note">{columnLabel(wanted)} never changes within a case, so no work goes from one of its values to another; Cases by attribute on the Event log breaks the cases down by it.</p>}
      </section>
    );
  }

  const label = columnLabel(work.key);
  const groupText = (name: string) => `cases ${label} “${name}” worked on`;
  const handoverText = (from: string, to: string) => `cases handed from ${label} “${from}” to “${to}”`;
  const returnText = ([a, b]: readonly string[]) => `cases that went from ${label} “${a}” to “${b}” and back`;
  const keepGroup = (name: string, cases: number, events: number, keep: boolean) =>
    onFilter?.({ key: work.key, level: "event", keep, row: { label: name, value: name, cases, events, median: null, mean: null }, shown: traces });
  const maxEvents = work.groups[0]?.events ?? 1, maxTimes = work.handovers[0]?.times ?? 1;
  const groups = groupRows.shown, handovers = handoverRows.shown;
  const filterButtonsInline = (title: string, onKeep: (keep: boolean) => void, all = false) => <>
    <button type="button" className="btn-ghost" disabled={mining || all} title={all ? "Every case is in it" : `Keep only the ${title}`} aria-label={`Keep the ${title}`} onClick={() => onKeep(true)}>Keep</button>
    <button type="button" className="btn-ghost" disabled={mining || all} title={all ? "Every case is in it" : `Leave out the ${title}`} aria-label={`Leave out the ${title}`} onClick={() => onKeep(false)}>Leave out</button>
  </>;
  const filterButtons = (title: string, onKeep: (keep: boolean) => void, all = false) => <td className="attribute-breakdown-actions">{filterButtonsInline(title, onKeep, all)}</td>;
  const { bounces } = work;
  // Round LM-C51: the handover whose cases take longest beside those without it (a wrong first group, a reassignment).
  const longer = work.handovers.filter((handover) => handover.othersTime !== null && handover.caseTime !== null && handover.caseTime > handover.othersTime);
  const slowerCount = longer.length;
  const slower = longer.reduce<GroupWork["handovers"][number] | null>((best, handover) => !best || handover.caseTime! - handover.othersTime! > best.caseTime! - best.othersTime! ? handover : best, null);
  // Round LM-C51: the group cases typically stay with longest, among those that worked on a tenth of the cases or more.
  const slowest = work.groups.filter((group) => group.time !== null && group.cases * 10 >= work.cases)
    .reduce<GroupWork["groups"][number] | null>((best, group) => !best || group.time! > best.time! ? group : best, null);
  return (
    <section className="panel activities-panel reveal group-work">
      {head}
      {picker}
      <p className="filters-hint">
        Each step's group is its {label}; work goes from one group to another where a step of one is directly followed by a step of the other
        (a step with no {label} breaks the chain). {count(work.casesHanded)} of {count(work.cases)} cases ({share(work.casesHanded, work.cases)}) changed groups at least once
        {bounces.cases > 0 ? <>, and <strong>{count(bounces.cases)} ({share(bounces.cases, work.cases)}) went back to a group they had handed on</strong></> : null}.
        {slowest && <> Cases stay longest with <strong>{slowest.name}</strong>: typically {durationCell(slowest.time)}, counted from the step that handed it the work.</>}
        {slower && <> Cases handed from <strong>{slower.from}</strong> to <strong>{slower.to}</strong> typically take {durationCell(slower.caseTime)} against {durationCell(slower.othersTime)} without it{slowerCount > 1 ? <> ({count(slowerCount)} handovers tagged “longer”)</> : null}.</>}
      </p>
      <div className="activity-table-scroll"><table className="activity-table group-work-groups">
        <thead>
          <tr><th>{label}</th><th className="num">Events</th><th className="num">Cases</th><th className="num" title="Different resources who did the group's steps">People</th>
            <th className="num" title="Typical (median) time a case spent with the group: from the step that handed it the work (or its own first step) to its last step, each turn of a case added up">Typical time with it</th><th className="bar-col" />{(onFilter || onShowOnMap || onShowOverTime || onFilterSteps) && <th aria-label="Actions" />}</tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <Fragment key={group.name}><tr>
              <td>{group.name}</td>
              <td className="num">{count(group.events)}</td>
              <td className="num">{count(group.cases)}</td>
              <td className="num">{group.people ? count(group.people) : "—"}</td>
              <td className="num">{durationCell(group.time)}</td>
              <td className="bar-col"><div className="freq-bar"><i style={{ width: `${(group.events / maxEvents * 100).toFixed(1)}%` }} /></div></td>
              {(onFilter || onShowOnMap || onShowOverTime || onFilterSteps) && <td className="attribute-breakdown-actions">
                {onShowOnMap && <button type="button" className="btn-ghost" title={`Light the steps of ${label} “${group.name}” on the Process map, with the wait before work handed to it`}
                  aria-label={`Show the work of ${label} “${group.name}” on the Process map`} onClick={() => onShowOnMap({ kind: "event", key: work.key }, group.name)}>Map</button>}
                {onShowOverTime && <button type="button" className="btn-ghost" title={`Work over time split by ${label}, with “${group.name}” alone`}
                  aria-label={`Show the work of ${label} “${group.name}” over time`} onClick={() => onShowOverTime("event", work.key, group.name)}>Over time</button>}
                {onFilter && filterButtonsInline(groupText(group.name), (keep) => keepGroup(group.name, group.cases, group.events, keep), group.cases >= work.cases)}
                {onFilterSteps && work.groups.length > 1 && <StepsOnlyButton of={`of ${label} “${group.name}”`} open={stepsFor === group.name} busy={mining} onToggle={() => setStepsFor(stepsFor === group.name ? null : group.name)} />}
              </td>}
            </tr>
            {onFilterSteps && stepsFor === group.name && <tr className="timing-rename-row"><td colSpan={7}><StepsOnlyChoice of={`of ${label} “${group.name}”`} steps={stepsOf(work.key, [group.name])} traces={traces} activities={activityNames} busy={mining}
              onFilterSteps={onFilterSteps} onCancel={() => setStepsFor(null)} /></td></tr>}</Fragment>
          ))}
        </tbody>
      </table></div>
      {groupRows.more}
      {work.handovers.length > 0 && <>
        <h3 className="group-work-sub">Handovers between groups</h3>
        {handoverRows.find}
        <div className="activity-table-scroll"><table className="activity-table group-work-handovers">
          <thead>
            <tr><th>From → To</th><th className="num">Times</th><th className="num">Cases</th>
              <th className="num" title="Typical (median) time from the last step of one group to the first step of the next">Typical wait</th>
              <th className="num" title="Typical (median) time of the cases with this handover, first step to last; tagged when notably longer or shorter than the cases without it">Typical case</th><th className="bar-col" />{onKeepCases && <th aria-label="Filter" />}</tr>
          </thead>
          <tbody>
            {handovers.map((handover) => (
              <tr key={`${handover.from}\u0000${handover.to}`}>
                <td>{handover.from} <span className="trail-sep">→</span> {handover.to}</td>
                <td className="num">{count(handover.times)}</td>
                <td className="num">{count(handover.cases)}</td>
                <td className="num">{durationCell(handover.wait)}</td>
                <td className="num">{durationCell(handover.caseTime)}{handover.othersTime !== null && handover.caseTime !== null && <span className="tag" title={`Cases handed from “${handover.from}” to “${handover.to}” typically take ${durationCell(handover.caseTime)}, the cases without it ${durationCell(handover.othersTime)}`}>{handover.caseTime > handover.othersTime ? "longer" : "shorter"}</span>}</td>
                <td className="bar-col"><div className="freq-bar"><i style={{ width: `${(handover.times / maxTimes * 100).toFixed(1)}%` }} /></div></td>
                {onKeepCases && filterButtons(handoverText(handover.from, handover.to),
                  (keep) => onKeepCases((trace) => caseHandsOver(trace, work.key, handover.from, handover.to), keep, handoverText(handover.from, handover.to)), handover.cases >= work.cases)}
              </tr>
            ))}
          </tbody>
        </table></div>
        {handoverRows.more}
      </>}
      {bounces.returns.length > 0 && <>
        <h3 className="group-work-sub">Back and forth</h3>
        <p className="filters-hint">Cases that went to another group and straight back again, most common first:</p>
        <ul className="group-work-returns">
          {bounces.returns.map((entry) => (
            <li key={entry.path.join("\u0000")}>
              {entry.path[0]} <span className="trail-sep">→</span> {entry.path[1]} <span className="trail-sep">→</span> {entry.path[2]}: {count(entry.cases)} case{entry.cases === 1 ? "" : "s"} ({share(entry.cases, work.cases)})
              {onKeepCases && <>{" "}
                <button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={mining || entry.cases >= work.cases} aria-label={`Keep the ${returnText(entry.path)}`} title={`Keep only the ${returnText(entry.path)}`}
                  onClick={() => onKeepCases((trace) => caseReturns(trace, work.key, entry.path[0], entry.path[1]), true, returnText(entry.path))}>Keep</button>
                <button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={mining || entry.cases >= work.cases} aria-label={`Leave out the ${returnText(entry.path)}`} title={`Leave out the ${returnText(entry.path)}`}
                  onClick={() => onKeepCases((trace) => caseReturns(trace, work.key, entry.path[0], entry.path[1]), false, returnText(entry.path))}>Leave out</button></>}
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}

