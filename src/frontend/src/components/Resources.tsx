import { cutName } from "../display-label";
import { Fragment, useMemo, useState } from "react";
import { logCasesSlices } from "../over-time";
import { durationCell } from "../timing-overview";
import { type MineraExport, numberFormat } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { resourceWorkSlices } from "../resource-work";
import { known, SLICED_EVENTS } from "../slices";
import { useRowsShown } from "./useRowsShown";
import { useSliced } from "./useSliced";
import { useResourceWaits } from "./useResourceWaits";
import { largerJobsSentence, longestWaitedSentence, workedSentence } from "../resource-waits";
import { longerStepSlices } from "../log-findings";
import { slowWorkers, slowWorkSentence } from "../path-reasons";
import { slowHandsTold, weekCasesWords, weekSentence, type HandsTold } from "../week-times";
import { casesTogether, handsNextCases, slowHandsCases, type HandsCases } from "../hands-cases";
import { handsNextSentence, type HandsNext } from "../hands-next";
import { shareText } from "../share-words";
import { SocialNetwork } from "./SocialNetwork";
import { OrganizationalWorkspace } from "./OrganizationalWorkspace";
import { SystemWorkPanel } from "./SystemWork";
import { BookedHours } from "./BookedHours";
import { doerOf, useSystemMarks } from "../system-work";
import { shownLogName } from "../opened-log-file";
import { GroupWorkPanel } from "./GroupWork";
import type { BreakdownFilterRequest } from "../attribute-breakdown";
import type { Trace } from "../types";
import { sessionResourceKey, type NetworkTieCases } from "../social-network-options";
import { Advanced } from "./ui";
import { endsText, oneOwnerLog, ownerCaseSlices, passedOnCases, passedOnSlices } from "../owner-cases";
import { TableExport } from "./TableExport";
import { handoverTable, resourceTable } from "../stat-tables";
import { LookalikeStepsNote, StepRenameAction } from "./StepRenameFields";
import type { LookalikeSteps } from "../step-names";
import type { MapWho } from "../work-on-map";
import { stepsOf } from "../steps-only";
import { type OnFilterSteps, StepsOnlyButton, StepsOnlyChoice } from "./StepsOnly";
import { withUnits } from "../unit-words";

// Role discovery, resource profiles, local diagnostics and the attribute
// network: every option exposed, so it starts folded below the overview.
function OrganizationalAnalysis({ data, available, mining }: { data: MineraExport; available: boolean; mining: boolean }) {
  return (
    <Advanced className="organizational-workspace" title="Roles, profiles and attribute networks" hint="Role discovery, resource profiles, group diagnostics and attribute networks with every setting">
      <div className="organizational-workspace-body"><OrganizationalWorkspace data={data} available={available} mining={mining} /></div>
    </Advanced>
  );
}

// The organizational perspective: who performs the work, and how cases are
// handed from one resource to the next (the handover-of-work social network).
const SHOWN = 15;

/** Round LM-C147: a step named by a whole sentence made each row a page high; the whole name is told on pointing at it. */
const shortName = (name: string) => cutName(name, 40);

export function Resources({ data, available = false, mining = false, fileBase, onMergeResources, onRenameResource, onKeepResource, onKeepHandover, keptHandovers, onKeepTie, onFilterGroup, onKeepCases, onShowOnMap, onShowOverTime, logSpan, onFilterCases, onCompareHands, onChooseColumns, onFilterSteps }: {
  data: MineraExport; available?: boolean; mining?: boolean; fileBase?: string;
  /** Round LM-C44: merge resources written in more than one way ("Huber", "huber"), as the filters' renames do. */
  onMergeResources?: (groups: LookalikeSteps[]) => void;
  /** Round LM-C44: give a resource another name, or another resource's name to merge the two ("Schulz" into "Anna Schulz"). */
  onRenameResource?: (name: string, to: string) => void;
  /** Round LM-C45: keep only the cases a resource worked on, or leave them out. */
  onKeepResource?: (name: string, keep: boolean) => void;
  /** Round LM-C46: keep only the cases where work went from one resource to the other, or leave them out. */
  onKeepHandover?: (from: string, to: string, keep: boolean) => void;
  /** Round LM-C46: the handovers whose cases are kept now, tagged on their rows. */
  keptHandovers?: readonly (readonly [string, string])[];
  /** Round LM-C47: keep only the cases a tie of the social network stands for, or leave them out. */
  onKeepTie?: (kind: NetworkTieCases, from: string, to: string, keep: boolean) => void;
  /** Round LM-C50: keep or leave out the cases a group (a column's value, "Assignment Group") worked on. */
  onFilterGroup?: (request: BreakdownFilterRequest) => void;
  /** Round LM-C50: keep or leave out the cases that pass a test (a handover between groups, a return), by id. */
  onKeepCases?: (test: (trace: Trace) => boolean, keep: boolean, text: string) => void;
  /** Round LM-C52: light a person's or group's steps on the Process map. */
  onShowOnMap?: (who: MapWho, value: string) => void;
  /** Round LM-C52: Work over time split by resource (or a group's column) with this one alone. */
  onShowOverTime?: (level: "event" | "resource", key: string, value: string) => void;
  /** Round LM-C112: the first and last time (ms) of the log as opened; the cases without a person kept, or set beside the others. */
  logSpan?: readonly [number, number] | null;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  onCompareHands?: (group: string) => void;
  /** Round LM-C137: a table's columns chosen again, where none was read as who did it. */
  onChooseColumns?: () => void;
  /** Round LM-C241: only the steps of a person, a team or the systems left out or kept, not whole cases. */
  onFilterSteps?: OnFilterSteps;
}) {
  const groups = <GroupWorkPanel data={data} mining={mining} fileBase={fileBase} onFilter={onFilterGroup} onKeepCases={onKeepCases} onShowOnMap={onShowOnMap} onShowOverTime={onShowOverTime} onFilterSteps={onFilterSteps} />;
  const network = data.resources;
  // Long lists hid the social network below them (receipt.xes: 48 people,
  // 286 handovers): the first rows show, the rest on demand. Work a person
  // passes to themselves is not a handover to anyone, so it is left out
  // unless asked for.
  const [withSelf, setWithSelf] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null), [stepsFor, setStepsFor] = useState<string | null>(null);
  // Round LM-C51: each person's cases, their typical time and main steps, read on the cases once they are here.
  const traces = loadedTraces(useTraces(data, Boolean(network?.resources.length)));
  const activityNames = useMemo(() => (data.activities ?? []).map((activity) => activity.name), [data]);
  // Round MM: in slices on a big log (the table shows its events first, these columns a moment later).
  const work = useSliced(() => traces.length ? resourceWorkSlices(traces, activityNames) : known(null), [traces, activityNames], !(data.event_count >= SLICED_EVENTS));
  const [marks] = useSystemMarks(shownLogName(data.dataset ?? ""));
  const { waits, week, itsDays, duration, measure } = useResourceWaits(data, traces, activityNames, logSpan?.[1] ?? null);
  // Round RB: the cases behind each of these sentences.
  const theirCases = useSliced(function* () {
    if (!waits || !waits.slow.length && !waits.next.length || !onFilterCases) return null;
    const { table } = yield* logCasesSlices(traces, activityNames, logSpan?.[1] ?? null), found = new Map<unknown, HandsCases>();
    for (const item of waits.slow) { const cases = yield* slowHandsCases(item, table); if (cases) found.set(item, cases); }
    for (const item of waits.next) { const cases = yield* handsNextCases(item, table); if (cases) found.set(item, cases); }
    return found;
  }, [waits, traces, activityNames, logSpan, !onFilterCases], !(data.event_count >= SLICED_EVENTS));
  // Round LM-C146: whose work itself takes longer, where the log says when steps start.
  const slowWork = useSliced(() => traces.length ? longerStepSlices({ traces, breakdowns: [], activities: activityNames, logSpan, measure }) : known(null), [traces, activityNames, logSpan, measure], !(data.event_count >= SLICED_EVENTS));
  // Round LM-C169: where one person has each case, how each one's cases end, and whose go wrong or take long.
  const oneOwner = useMemo(() => oneOwnerLog(network, traces), [network, traces]), owned = useSliced(() => oneOwner && traces.length ? ownerCaseSlices({ traces, activities: activityNames, logSpan, measure }, duration) : known(null), [oneOwner, traces, activityNames, logSpan, measure], !(data.event_count >= SLICED_EVENTS));
  const ends = owned?.ends ?? null;
  // Round OP: people take over from each other, with a step between them that names nobody.
  const passedOn = useMemo(() => network?.handovers?.every(({ source, target }) => source === target) ? passedOnCases(traces) : 0, [network, traces]);
  // Round OQ: and who takes over from whom, across that step.
  const across = useSliced(() => passedOn > 0 ? passedOnSlices(traces) : known(null), [passedOn, traces], !(data.event_count >= SLICED_EVENTS));
  const [order, setOrder] = useState<"events" | "cases" | "time" | "waits">("events");
  const byEvents = useMemo(() => (network?.resources ?? []).map((resource, id) => ({ ...resource, id })).sort((a, b) => b.event_count - a.event_count), [network]);
  const maxEvents = byEvents[0]?.event_count ?? 1;
  const waitOf = (name: string) => waits?.of.get(name.trim().toLowerCase());
  const resources = useMemo(() => {
    if (order === "events" || !work) return byEvents;
    const caseTime = (name: string) => work.get(name)?.caseTime ?? -1, waited = (name: string) => waits?.of.get(name.trim().toLowerCase())?.sum ?? -1;
    return [...byEvents].sort((a, b) => order === "waits" ? waited(b.name) - waited(a.name) : order === "cases" ? (work.get(b.name)?.cases ?? 0) - (work.get(a.name)?.cases ?? 0) : caseTime(b.name) - caseTime(a.name));
  }, [byEvents, order, work, waits]);
  const handovers = useMemo(() => (network?.handovers ?? []).map((h) => ({ from: network!.resources[h.source].name, to: network!.resources[h.target].name, self: h.source === h.target, count: h.count }))
    .sort((a, b) => b.count - a.count), [network]);
  const shownHandovers = useMemo(() => withSelf ? handovers : handovers.filter((h) => !h.self), [handovers, withSelf]);
  const resourceRows = useRowsShown(resources, SHOWN, { noun: "resources", text: (resource) => resource.name });
  const handoverRows = useRowsShown(shownHandovers, SHOWN, { noun: "handovers", text: (handover) => `${handover.from} → ${handover.to}` });
  // Where 2,000 agents take calls from one queue, whom a call comes to next is chance: no two of them more than twice.
  const tellsAcross = Boolean(across?.length && (across.length <= SHOWN || across[0].count > 2));
  const acrossRows = useRowsShown(across ?? [], SHOWN, { noun: "pairs of people", text: (pair) => `${pair.from} → ${pair.to}` });
  if (!network || network.resources.length === 0) {
    return (
      <div className="layout-resources"><section className="panel map-panel reveal resources-empty">
        <div className="model-empty">
          {onChooseColumns ? <>
            <p>No column of this table was read as who did each step. If one says it, choose it as the resource to see who does what and how work is handed over.</p>
            <button type="button" className="btn-ghost" onClick={onChooseColumns}>Choose the resource column</button>
          </> : <>This log does not say who did each step. With a resource on its events (<code>org:resource</code> in XES) this page shows who does what and how work is handed over.</>}
        </div>
      </section>{groups}
        {/* Round LM-C168: without a resource "Build network" can only fail, unless another field of the log is named. */}
        <Advanced title="Social network from another field" hint="Ties between the values of any field of the log">
          <SocialNetwork available={available} mining={mining} resourceKey={sessionResourceKey(data)} buildOnOpen={false} fileBase={fileBase} />
        </Advanced><OrganizationalAnalysis data={data} available={available} mining={mining} /></div>
    );
  }

  const actions = Boolean(onKeepResource || onShowOnMap || onShowOverTime);
  const columns = (actions ? 4 : 3) + (work ? 3 : 0) + (waits ? waits.worked ? 2 : 1 : 0);
  const sortHead = (key: "events" | "cases" | "time" | "waits", label: string, title: string) => (
    <th className="num" aria-sort={order === key ? "descending" : "none"}>
      <button type="button" className="btn-ghost resource-sort" title={`${title}; click to put the highest first`} aria-pressed={order === key} onClick={() => setOrder(key)}>{label}{order === key ? " ↓" : ""}</button>
    </th>
  );
  const longer = work ? byEvents.map((resource) => work.get(resource.name)).filter((row) => row?.versus && row.versus.median > row.versus.othersMedian
    // Round LM-C113: what is said of "a person on the slow cases" is said of the staff: a tenant's complaint or a mail server holds nobody up.
    && doerOf(row.name, marks) === "person")
    .sort((a, b) => (b!.versus!.median - b!.versus!.othersMedian) - (a!.versus!.median - a!.versus!.othersMedian)) : [];

  // Round LM-C114: whom the cases wait for, and at which steps one of several people takes longer than the others.
  const all = network.resources.map((resource) => resource.name), mostWaited = waits && longestWaitedSentence(waits, all, activityNames, duration, itsDays), worked = waits && workedSentence(waits, all, duration);
  const workLines = slowWorkers(slowWork ?? []).filter(({ step, reason }) => !waits?.slow.some((item) => item.work && item.step === step && item.people.some(({ name }) => name === reason.value.trim().toLowerCase())))
    .map((item): HandsTold => item.when ? { text: weekSentence(item.when, activityNames, duration), week: item.when } : { text: slowWorkSentence(item, activityNames, duration), work: item });
  const waitLines: (HandsTold & { next?: HandsNext })[] = waits || workLines.length || owned?.lines.length ? [...(owned?.lines ?? []).map((text) => ({ text })), ...(worked ? [{ text: worked }] : []), ...(mostWaited && !oneOwner ? [{ text: mostWaited }] : []), ...slowHandsTold(waits?.slow ?? [], week, all, activityNames, duration, slowWork ?? []), ...(waits?.larger ?? []).map((item) => ({ text: largerJobsSentence(item, all, activityNames, duration) })), ...workLines, ...(waits?.next ?? []).map((next) => ({ text: handsNextSentence(next, all, activityNames), next }))] : [];
  /** What the button beside a line keeps. */
  const casesOf = ({ slow, next, work: longer, week: when }: (typeof waitLines)[number]): { ids: () => string[]; count: number; words: string } | null => {
    if (longer) return longer.reason.ids.length < traces.length ? { ids: () => [...longer.reason.ids], count: longer.reason.ids.length, words: `cases with ${longer.reason.label}` } : null;
    const found = when ? { places: when.ids, words: weekCasesWords(when, activityNames) } : slow ? casesTogether(slow.map((item) => theirCases?.get(item)), traces.length) : next ? theirCases?.get(next) : null;
    return found?.places.length ? { ids: () => Array.from(found.places, (index) => traces[index].case_id), count: found.places.length, words: found.words } : null;
  };

  const selfCount = handovers.filter((h) => h.self).reduce((sum, h) => sum + h.count, 0);
  const maxHandover = shownHandovers[0]?.count ?? 1;

  return (
    <div className="layout-resources">
      <BookedHours data={data} traces={traces} fileBase={fileBase} sheet />
      <section className={`panel activities-panel reveal${work ? " resources-wide" : ""}`}>
        <div className="panel-head">
          <h2>Resources</h2>
          <span className="panel-meta">
            {numberFormat.format(resources.length)} distinct
          </span>
          {fileBase !== undefined && <TableExport file={`${fileBase} - resources`} label={`every resource with its events${work ? `, cases, typical case time and ${ends ? "how they end" : "main steps"}` : ""} (the workbook also lists the handovers)`} tables={() => [resourceTable(data, work, waits, ends), handoverTable(data, withSelf)]} />}
        </div>
        <LookalikeStepsNote kind="resource" activities={resources.map((resource) => ({ name: resource.name, count: resource.event_count }))} onMerge={onMergeResources} busy={mining}
          where="This table and the handovers below" />
        {waitLines.length > 0 && <ul className="compare-sentences resource-waits">{waitLines.map((line, index) => { const theirs = onFilterCases ? casesOf(line) : null; return <li key={index}>{line.text.map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}
          {theirs && <>{" "}<button type="button" className="link-button in-short-keep" disabled={mining} title={`Filter the log to the ${theirs.words}, on every view. Undo brings the others back.`} onClick={() => onFilterCases!(theirs.ids(), true, theirs.words)}>{theirs.count === 1 ? "Keep only that one" : `Keep only those ${numberFormat.format(theirs.count)}`}</button></>}</li>; })}</ul>}
        {waits && waits.slow.length > 0 && <p className="filters-hint">Counted from the {waits.worked > 0 ? "end of the step before to the start of theirs" : "step before to theirs"}. Whoever takes longer may have more on their desk, or the harder cases.</p>}
        {waits && waits.next.length > 0 && <p className="filters-hint">What comes next is compared among cases of the same kind, by each column of the log.</p>}
        {longer.length > 0 && !waitLines.length && <p className="filters-hint resource-longer">
          The cases {longer.slice(0, 3).map((row, index) => <Fragment key={row!.name}>{index > 0 ? (index === Math.min(longer.length, 3) - 1 ? " and " : ", ") : ""}<strong>{row!.name}</strong> ({durationCell(row!.versus!.median)} against {durationCell(row!.versus!.othersMedian)})</Fragment>)} worked
          on typically take longer than the cases they did not{longer.length > 3 ? <>, and so do those of {numberFormat.format(longer.length - 3)} more (tagged “longer”)</> : null}.
          A person on the slow cases may hold them up, or simply be the one the hard cases go to.
        </p>}
        {resourceRows.find}
        <div className="activity-table-scroll"><table className="activity-table resource-table">
          <thead>
            <tr>
              <th>Resource</th>
              {work ? sortHead("events", "Events", "Steps the resource did") : <th className="num">Events</th>}
              {work && sortHead("cases", "Cases", "Cases with at least one step the resource did")}
              {work && sortHead("time", "Typical case", "Typical (median) time of the cases the resource worked on, first step to last")}
              {waits && sortHead("waits", "Waited for", "Share of the time of the finished cases that goes by before a step of the resource, and the typical wait each time")}
              {waits && waits.worked > 0 && <th className="num" title="Share of the time of the finished cases in which the resource works on them, and how long that typically takes each time">Works on them</th>}
              {work && (ends ? <th title="The steps the resource's cases end with most, those still running not counted">How their cases end</th> : <th title="The steps the resource did most">Main steps</th>)}
              <th className="bar-col"></th>
              {actions && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {resourceRows.shown.map((resource) => { const row = work?.get(resource.name); return (
              <Fragment key={resource.name}><tr>
                <td>{resource.name}{onRenameResource && <button type="button" className="btn-ghost timing-rename-toggle" disabled={mining} aria-expanded={renaming === resource.name}
                  aria-label={`Rename or merge “${resource.name}”`} title="Give the resource another name, or another resource's name to merge the two (every view and download then uses it)"
                  onClick={() => setRenaming(renaming === resource.name ? null : resource.name)}>Rename…</button>}</td>
                <td className="num" data-label="Events">{numberFormat.format(resource.event_count)}</td>
                {work && <td className="num" data-label="Cases">{row ? numberFormat.format(row.cases) : "—"}</td>}
                {work && <td className="num" data-label="Typical case">{durationCell(row?.caseTime)}{row?.versus && <span className="tag" title={`Cases ${resource.name} worked on typically take ${durationCell(row.versus.median)}, the other cases ${durationCell(row.versus.othersMedian)}`}>{row.versus.median > row.versus.othersMedian ? "longer" : "shorter"}</span>}</td>}
                {waits && (() => { const wait = waitOf(resource.name); return <td className="num" data-label="Waited for" title={wait?.steps.slice(0, 5).map((item) => `Before “${activityNames[item.step]}”: typically ${duration(item.typical)} (${numberFormat.format(item.times)} times)`).join("\n")}>{wait?.sum ? <>{shareText(wait.sum, waits.total)}<span className="resource-wait">{duration(wait.typical)}</span></> : "–"}</td>; })()}
                {waits && waits.worked > 0 && (() => { const own = waitOf(resource.name)?.work; return <td className="num" data-label="Works on them">{own ? <>{shareText(own.sum, waits.total)}<span className="resource-wait">{duration(own.typical)}</span></> : "–"}</td>; })()}
                {work && ends ? <td className="resource-steps" title={ends.get(resource.name)?.last.map(({ step, cases }) => `${activityNames[step]}: ${numberFormat.format(cases)}`).join("\n")}>{ends.has(resource.name) ? endsText(ends.get(resource.name)!, activityNames, 2, shortName) : "—"}</td> : work && <td className="resource-steps" title={row?.steps.map((step) => `${step.name}: ${numberFormat.format(step.events)}`).join("\n")}>{row?.steps.map((step) => shortName(step.name)).join(" · ") ?? "—"}</td>}
                <td className="bar-col">
                  <div className="freq-bar">
                    <i
                      style={{
                        width: `${((resource.event_count / maxEvents) * 100).toFixed(1)}%`,
                      }}
                    />
                  </div>
                </td>
                {actions && <td className="attribute-breakdown-actions">
                  {onShowOnMap && <button type="button" className="btn-ghost" title={`Light the steps “${resource.name}” did on the Process map, with the wait before work handed to them`}
                    aria-label={`Show the work of “${resource.name}” on the Process map`} onClick={() => onShowOnMap({ kind: "resource" }, resource.name)}>Map</button>}
                  {onShowOverTime && resources.length > 1 && <button type="button" className="btn-ghost" title={`Work over time with the events of “${resource.name}” alone (their workload per week or month)`}
                    aria-label={`Show the work of “${resource.name}” over time`} onClick={() => onShowOverTime("resource", "", resource.name)}>Over time</button>}
                  {onKeepResource && <><button type="button" className="btn-ghost" disabled={mining || resources.length < 2} title={`Keep only the cases “${resource.name}” worked on`}
                    aria-label={`Keep the cases “${resource.name}” worked on`} onClick={() => onKeepResource(resource.name, true)}>Keep</button>
                  <button type="button" className="btn-ghost" disabled={mining || resources.length < 2} title={`Leave out the cases “${resource.name}” worked on`}
                    aria-label={`Leave out the cases “${resource.name}” worked on`} onClick={() => onKeepResource(resource.name, false)}>Leave out</button></>}
                  {onFilterSteps && traces.length > 0 && resources.length > 1 && <StepsOnlyButton of={`of “${resource.name}”`} open={stepsFor === resource.name} busy={mining} onToggle={() => setStepsFor(stepsFor === resource.name ? null : resource.name)} />}
                </td>}
              </tr>
              {onRenameResource && renaming === resource.name && <tr className="timing-rename-row"><td colSpan={columns}><StepRenameAction name={resource.name} names={resources.map((other) => other.name)} busy={mining} startOpen
                onCancel={() => setRenaming(null)} onRename={(to) => { setRenaming(null); onRenameResource(resource.name, to); }} /></td></tr>}
              {onFilterSteps && stepsFor === resource.name && <tr className="timing-rename-row"><td colSpan={columns}><StepsOnlyChoice of={`of “${resource.name}”`} steps={stepsOf("org:resource", [resource.name])} traces={traces} activities={activityNames} busy={mining}
                onFilterSteps={onFilterSteps} onCancel={() => setStepsFor(null)} /></td></tr>}
              </Fragment>
            ); })}
          </tbody>
        </table></div>
        {resourceRows.more}
      </section>

      <BookedHours data={data} traces={traces} fileBase={fileBase} />
      <SystemWorkPanel data={data} logSpan={logSpan} busy={mining} fileBase={fileBase} onFilterCases={onFilterCases} onCompare={onCompareHands} onFilterSteps={onFilterSteps} />
      <section className={`panel activities-panel reveal${work ? " resources-wide" : ""}`}>
        <div className="panel-head">
          <h2>Handovers of work</h2>
          <span className="panel-meta">
            {numberFormat.format(network.total_handovers - selfCount)} to others{selfCount > 0 ? ` · ${numberFormat.format(selfCount)} to themselves` : ""}
          </span>
          {fileBase !== undefined && shownHandovers.length > 0 && <TableExport file={`${fileBase} - handovers`} label={`every handover${withSelf ? "" : " to others"}`} tables={() => [handoverTable(data, withSelf)]} />}
        </div>
        {selfCount > 0 && <label className="query-check"><input type="checkbox" checked={withSelf} onChange={(event) => setWithSelf(event.target.checked)} /> Include work a resource passes to itself</label>}
        {handoverRows.find}
        {shownHandovers.length === 0 && across && tellsAcross ? <>
          <p className="query-intro">{numberFormat.format(passedOn)} {passedOn === 1 ? "case has" : "cases have"} more than one person, but always with a step in between that names nobody. Who goes on with a case after whom:</p>
          {acrossRows.find}
          <div className="activity-table-scroll"><table className="activity-table passed-on">
            <thead><tr><th>From → To</th><th className="num">Count</th><th className="bar-col"></th></tr></thead>
            <tbody>{acrossRows.shown.map(({ from, to, count }) => <tr key={`${from}>${to}`}>
              <td>{from} <span className="trail-sep">→</span> {to}</td><td className="num">{numberFormat.format(count)}</td>
              <td className="bar-col"><div className="freq-bar"><i style={{ width: `${((count / across[0].count) * 100).toFixed(1)}%` }} /></div></td>
            </tr>)}</tbody>
          </table></div>
          {acrossRows.more}
        </> : shownHandovers.length === 0 ? (
          <div className="model-empty">
            {oneOwner ? "Each case stays with one person from start to end, so nothing is handed over."
              : passedOn > 0 ? `${numberFormat.format(passedOn)} ${passedOn === 1 ? "case has" : "cases have"} more than one person, but always with a step in between that names nobody. Only steps that follow each other directly count as a handover.` : "No handovers — every case stays with a single resource."}
          </div>
        ) : (
          <div className="activity-table-scroll"><table className="activity-table">
            <thead>
              <tr>
                <th>From → To</th>
                <th className="num">Count</th>
                <th className="bar-col"></th>
                {onKeepHandover && <th aria-label="Filter" />}
              </tr>
            </thead>
            <tbody>
              {handoverRows.shown.map((handover) => (
                <tr key={`${handover.from}>${handover.to}`}>
                  <td>
                    {handover.from} <span className="trail-sep">→</span>{" "}
                    {handover.to}
                    {handover.self && <span className="tag">self</span>}
                    {keptHandovers?.some(([from, to]) => from === handover.from && to === handover.to) && <span className="tag" title="Only the cases with this handover are shown (Filters)">kept</span>}
                  </td>
                  <td className="num">{numberFormat.format(handover.count)}</td>
                  <td className="bar-col">
                    <div className="freq-bar">
                      <i
                        style={{
                          width: `${((handover.count / maxHandover) * 100).toFixed(1)}%`,
                        }}
                      />
                    </div>
                  </td>
                  {onKeepHandover && <td className="attribute-breakdown-actions">
                    <button type="button" className="btn-ghost" disabled={mining} title={handover.self ? `Keep only the cases where “${handover.from}” did two steps in a row` : `Keep only the cases where work went from “${handover.from}” to “${handover.to}”`}
                      aria-label={`Keep the cases where work went from “${handover.from}” to “${handover.to}”`} onClick={() => onKeepHandover(handover.from, handover.to, true)}>Keep</button>
                    <button type="button" className="btn-ghost" disabled={mining} title={handover.self ? `Leave out the cases where “${handover.from}” did two steps in a row` : `Leave out the cases where work went from “${handover.from}” to “${handover.to}”`}
                      aria-label={`Leave out the cases where work went from “${handover.from}” to “${handover.to}”`} onClick={() => onKeepHandover(handover.from, handover.to, false)}>Leave out</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {handoverRows.more}
      </section>
      {groups}
      {/* Round LM-C169: a network of people tied to themselves alone says nothing; another field of the log may. */}
      {oneOwner ? <Advanced title="Social network from another field" hint="Ties between the values of any field of the log">
        <SocialNetwork available={available} mining={mining} resourceKey={sessionResourceKey(data)} buildOnOpen={false} fileBase={fileBase} />
      </Advanced> : <SocialNetwork available={available} mining={mining} resourceKey={sessionResourceKey(data)} fileBase={fileBase}
        knownResources={network.resources.map((resource) => resource.name)} onKeepResource={onKeepResource} onKeepTie={onKeepTie} />}
      <OrganizationalAnalysis data={data} available={available} mining={mining} />
    </div>
  );
}
