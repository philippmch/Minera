import { capital } from "../json-values";
import { hardlyAny } from "../least-gap";
import { handsTogether, handSteps } from "../who-did";
import { useMemo, useState, type ReactNode } from "react";
import { besideAtFirst, EVERY, everyGroup, LOGS, manyGroups, OTHERS, RULES, type CaseGroup, type CompareChoice, type Grouping } from "../case-groups";
import { combinedStandIn } from "../combined-log";
import { amountLines, HELD_BESIDE, comparisonLines, comparisonTables, durationFigures, eachTime, eachTimeWhy, mostlyOpen, timesEach, timeWords, type Comparison, type ComparisonText, type GroupName, type Pair } from "../compare";
import { numberRow } from "../numbers-by-value";
import { smallShare } from "../broken-rules";
import { ruleKey, ruleWords } from "../case-rules";
import { targetHead } from "../case-target";
import { setCompareChoice, useCompareChoice } from "../compare-choice";
import { laterExport } from "../exports-together";
import { keepLog } from "../flat-cases";
import { exportBaseName } from "../log-csv";
import { loadedTraces, useTraces } from "../mine-traces";
import { overviewTables } from "../group-overview";
import { comparedModel, leaveModelOut, stepsRule, useModelChanges, type ComparedModel } from "../model-rules";
import { likeliestFirst, sameStepQuestions, type StepQuestion } from "../same-steps";
import { shownLogName } from "../opened-log-file";
import { pathWords, shareCell, shareText } from "../report";
import { AGE_PART } from "../open-ages";
import { sinceAges, sinceAgesAbout, sinceTables } from "../since-export";
import { DUE_BY_DAY, DUE_SINCE_PART, dueSinceCells, dueSinceChoices, dueSinceHeads, dueSinceRows, dueSinceText, dueStillCases, type DueSince } from "../since-due";
import { FLOW_PART, flowCases, flowCells, flowChoices, flowHeads, flowParts, flowRowCells, flowRows, flowSentence, flowSign, type Flow } from "../since-flow";
import { UnsaidNote } from "./OpenCasesNote";
import { rowWords, oldCells, oldChoices, oldHeads, oldRows, oldTitle, type OldSince } from "../since-old";
import { changeText, STANDING_PART, STANDING_ROWS, standingHeads } from "../since-standing";
import { onlyOpen, saidStillOpen } from "../still-open";
import { sideCaseWords, type SideCases } from "../side-cases";
import { slowBesideIntro } from "../slow-where";
import type { MineraExport } from "../types";
import { useWorkingHours } from "../working-hours";
import { GroupOverviewPanel } from "./GroupOverviewPanel";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { LOG_FILE_ACCEPT } from "./ui";
import { useComparison, type SinceState } from "./useComparison";
import { AmountSelect, useChosenAmount } from "./AmountSelect";
import { TargetControl } from "./TargetControl";
import { WorkingHoursControl } from "./WorkingHoursControl";
import { HeadName } from "./HeadName";
import { PORTION, useRowsShown, WHOLE_LIST } from "./useRowsShown";
import { inCaseWords, spoken } from "../spoken";
import { CopyFindings } from "./CopyFindings";
import { kindsToKeep } from "../value-by-log";

const count = (value: number) => value.toLocaleString("en-US");
const counted = (value: number) => inCaseWords(`${count(value)} case${value === 1 ? "" : "s"}`);
/** Steps only the other log has that can be matched. */
const SAME_STEPS = 12;
/** Rows of a table before "Show all". */
const SHOWN = 8;

const Sentence = ({ text, children }: { text: readonly ComparisonText[]; children?: ReactNode }) => <li>{text.map((run, index) => typeof run === "string" ? spoken(run) : <strong key={index}>{spoken(run.b)}</strong>)}{children}</li>;

function Options({ groups, leaveOut }: { groups: readonly CaseGroup[]; leaveOut?: string }) {
  return <>{groups.filter((group) => group.id !== leaveOut).map((group) => <option key={group.id} value={group.id}>{group.name.short}{group.cases !== undefined ? ` (${counted(group.cases)})` : ""}</option>)}</>;
}

/** Round LM-C66: two groups of cases side by side: how long they take, where the difference comes from, what each does. */
export function CompareView({ data, filtered, part = filtered, filterWords, wholeId, busy = false, onFilterCases, onShowReport, onOpenOther, onTogether, onHold }: {
  data: MineraExport;
  /** The cases shown are a filtered part of the log. */
  filtered: boolean;
  /** Round OC: false where the filters leave nothing out and only give other names. */
  part?: boolean;
  /** By which filters, in words. */
  filterWords?: readonly string[];
  wholeId?: string;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  onShowReport?: () => void;
  /** Round LM-C67: opens another log in place of this one and comes back here with the two compared. */
  onOpenOther?: (file: File) => void;
  /** Round LM-C153: opens this log and the others of these names as one, or undefined where that cannot be done. */
  onTogether?: (names: readonly string[]) => (() => void) | undefined;
  /** Round QV: holds the later of this log and the one of that name against the earlier: which of its cases are unusual; undefined where that cannot be done. */
  onHold?: (name: string, later: "open" | "other") => { later: string; earlier: string; go: () => void } | undefined;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const given = useCompareChoice(), [working, setWorking] = useWorkingHours();
  const state = useComparison({ data, traces, ready, filtered: part, wholeId, choice: given }), choice = given.by === "filter" && given.before && !state.canFilter ? given.before : given;
  const { groupings, picked, result, overview, joined, together, logs, byFilter, canFilter, duration } = state, byLog = picked?.grouping.id === LOGS;
  const amount = useChosenAmount(state.flat?.amounts);
  const modelChanges = useModelChanges(), model = useMemo(() => state.flat ? comparedModel(state.flat.names) : null, [state.flat, modelChanges]);
  // Round QV: of two exports of one process: the later one's cases held against the earlier one.
  const other = byLog && picked && !picked.every && picked.b ? [picked.a, picked.b].find(({ id }) => id !== "this") : byLog && picked?.every && picked.grouping.groups.length === 2 ? picked.grouping.groups.find(({ id }) => id !== "this") : undefined, besideName = onHold && (picked?.a.id === "this" || picked?.b?.id === "this" || picked?.every) ? other?.name.short : undefined;
  const later = useMemo(() => besideName ? laterExport(besideName, wholeId) : null, [besideName, wholeId, state.flat]);
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;
  const choose = (next: Partial<CompareChoice>) => setCompareChoice({ ...choice, ...next });
  // Several values are first shown side by side; one of them is then compared with the others.
  const pickBy = (by: string) => { const item = by === LOGS ? logs : groupings?.find((entry) => entry.id === by); const first = by === RULES ? item?.groups[0]?.id : undefined;
    setCompareChoice({ by, a: first ?? (item && manyGroups(item) && (item.column || by === "resource" || by === "end" || by === LOGS) ? EVERY : null), b: first ? besideAtFirst(first) : OTHERS, since: choice.since }); };
  const openOther = (files: File[]) => {
    if (!files.length || !onOpenOther) return;
    // The cases shown are what the other log is compared with; the whole of this one is kept by itself.
    if (state.flat && wholeId) keepLog({ id: wholeId, name: shownLogName(data.dataset), table: state.flat, clock: state.clock, filtered, stillOpen: saidStillOpen() });
    onOpenOther(files.length > 1 ? combinedStandIn(files) : files[0]);
  };
  // Round LM-C163: of two groups that are all the cases the other one is "All other cases": offered once, by its name.
  const theRest = picked && !byLog && !picked.every && picked.grouping.id !== RULES && picked.grouping.groups.length === 2 && picked.grouping.groups.reduce((sum, group) => sum + (group.cases ?? NaN), 0) === traces.length ? picked.grouping.groups.find((group) => group !== picked.a) : undefined;
  const now: CompareChoice = { by: byFilter ? "filter" : picked?.grouping.id ?? null, a: picked?.every ? EVERY : picked?.a.id ?? null, b: picked?.b?.id ?? OTHERS, since: choice.since, same: choice.same };
  // Round LM-C124: a group clicked where all stood side by side, and the way back there.
  const pickFrom = (next: Partial<CompareChoice>) => choose({ ...now, b: OTHERS, back: picked?.grouping.id, ...next });
  const backTo = !picked?.every && choice.back ? choice.back === LOGS ? logs : groupings?.find(({ id }) => id === choice.back) : null;
  const compared = !byLog || !picked ? [] : picked.every ? everyGroup(picked.grouping) : picked.b ? [picked.a, picked.b] : [], openTogether = compared.some(({ id }) => id === "this") ? onTogether?.(compared.filter(({ id }) => id !== "this").map(({ name }) => name.short)) : undefined;
  const held = later && besideName ? onHold?.(besideName, later) : undefined;
  const own = groupings?.filter((item) => !item.column) ?? [], columns = groupings?.filter((item) => item.column) ?? [];
  const since = picked?.grouping.id === "start" && !picked.every && (picked.a.id === "since" || picked.a.id === "before") ? picked.a.name.words : null;
  // Round QY: from a line on a kind of cases that takes longer in the open log to those cases.
  const byKind = result?.compared.byLog ?? (overview?.value.kinds ? { ...overview.value.kinds, follow: overview.value.inOrder } : undefined), kindsHere = byLog && byKind && state.flat && onFilterCases ? kindsToKeep(byKind, picked?.grouping.groups.find(({ id }) => id === "this")?.name.short, state.flat) : [];
  const keepKinds = kindsHere.length > 0 && onFilterCases && <div className="query-actions">{kindsHere.map(({ words, ids }) => <button key={words} type="button" className="btn-ghost compare-part" disabled={busy} title={`Filter this log to the ${words}, on every view`} onClick={() => onFilterCases(ids(), true, words)}>Keep the {words}</button>)}</div>;
  // Round RA: the cases a sentence is about; of two logs only those of the open one can be kept.
  const keepCases = onFilterCases && ((ids: string[], text: string) => { if (!byFilter && !byLog) { const { before: _, ...before } = now; setCompareChoice({ ...before, by: "filter", before }); } onFilterCases(ids, true, text); });
  const inGroup = byFilter || byLog ? null : result?.names[0].words ?? null;
  const keepThose = result && onFilterCases && (!byLog || picked?.a.id === "this") ? { words: (cases: SideCases) => sideCaseWords(cases, inGroup), go: (cases: SideCases) => keepCases!(result.those(cases), sideCaseWords(cases, inGroup)) } : undefined;
  const optionOf = (item: Grouping) => <option key={item.id} value={item.id}>{item.label}</option>;
  return (
    <>
      <section className="panel compare-controls reveal" aria-label="What to compare">
        <div className="compare-pick">
          <label className="filters-field"><span className="filters-label">Tell the cases apart by</span>
            <select value={now.by ?? ""} disabled={!groupings && !canFilter} onChange={(event) => pickBy(event.target.value)}>
              {now.by === null && <option value="">…</option>}
              {canFilter && <option value="filter">The filters (cases shown and left out)</option>}
              {logs && optionOf(logs)}
              {own.map(optionOf)}
              {columns.length > 0 && <optgroup label="Columns of the log">{columns.map(optionOf)}</optgroup>}
            </select></label>
          {picked && <>
            <label className="filters-field"><span className="filters-label">Compare</span>
              <select value={picked.every ? EVERY : picked.a.id} onChange={(event) => choose({ ...now, a: event.target.value, b: picked.grouping.id === RULES ? besideAtFirst(event.target.value) : event.target.value === now.b ? byLog ? picked.a.id : OTHERS : now.b })}>
                {manyGroups(picked.grouping) && <option value={EVERY}>{picked.grouping.id === "start" ? "Every period" : byLog ? "Every log" : "Every one"}, side by side ({count(everyGroup(picked.grouping).length)})</option>}<Options groups={picked.grouping.groups.includes(picked.a) ? picked.grouping.groups : [picked.a, ...picked.grouping.groups]} /></select></label>
            {!picked.every && <label className="filters-field"><span className="filters-label">With</span>
              <select value={theRest ? OTHERS : picked.b?.id ?? OTHERS} onChange={(event) => choose({ ...now, b: event.target.value })}>
                {!byLog && <option value={OTHERS}>{theRest?.name.short ?? "All other cases"} ({count(traces.length - (picked.a.cases ?? 0))})</option>}{!theRest && <Options groups={picked.grouping.groups} leaveOut={picked.a.id} />}</select></label>}
            {since !== null && <label className="filters-field"><span className="filters-label">{picked?.a.from?.includes("T") ? "Time" : "Day"} that parts them</span>
              <input type={picked?.a.from?.includes("T") ? "datetime-local" : "date"} value={picked?.a.from ?? ""} onChange={(event) => { if (event.target.value) choose({ ...now, since: event.target.value }); }} /></label>}
          </>}
        </div>
        {backTo && manyGroups(backTo) && <button type="button" className="link-button compare-back" onClick={() => setCompareChoice({ ...now, by: backTo.id, a: EVERY, b: OTHERS })}>Back to all of “{backTo.label}” side by side</button>}
        {part && !canFilter && <p className="filters-hint">The filters leave out no whole case, or the log was opened with them already set. To compare the cases shown with those left out, clear the filters and set them again.</p>}
        {part && !byFilter && !byLog && picked && <p className="filters-hint">Among the {counted(traces.length)} the filters keep.</p>}
        {part && byLog && <p className="filters-hint">The filters apply to this log only: {counted(traces.length)} of it are compared.</p>}
        <div className="view-settings">
          <WorkingHoursControl working={working} setWorking={setWorking} schedule={state.schedule} clock={state.clock} />
          <TargetControl settings={state.targetSettings} onChange={state.setTargets} working={state.schedule !== null} steps={data.activities} columns={state.flat?.columns} table={state.flat ?? undefined} />
          <AmountSelect amounts={state.flat?.amounts} amount={amount} />
        </div>
        {model && <ModelNote model={model} unknown={byLog && !model.out && (result !== null || overview !== null) && !(result?.compared.rules.map(({ rule }) => rule) ?? overview?.value.rules ?? []).some((rule) => rule.a === stepsRule(model.own).a)} />}
        {(result || overview || onOpenOther) && <div className="query-actions">
          {result && !byFilter && !byLog && onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to ${result.names[0].words}, on every view`}
            onClick={() => keepCases!(result.ids(), result.names[0].words.replace(/^the (?=(?:slowest|fastest))/, ""))}>Keep only {result.names[0].words.startsWith("the ") ? result.names[0].short.toLowerCase() : `“${result.names[0].short}”`}</button>}
          {(result || overview) && onShowReport && <button type="button" className="btn-ghost" title="The report holds this comparison as a section, to print or open in Word" onClick={() => { setCompareChoice(now); onShowReport(); }}>Show in the report</button>}
          {(result || overview) && <TableExport copy={false} label="the comparison" file={`${exportBaseName(data.dataset, false)} - comparison`}
            shows={result ? `${capital(result.names[0].words)} beside ${result.names[1].words}.` : `Every group side by side, told apart by “${overview!.label}”.`}
            tables={() => [...(result ? comparisonTables(result.compared, result.names, state.schedule !== null) : overviewTables(overview!.value, overview!.label, state.schedule !== null)), ...(state.since ? sinceTables(state.since.rows, state.since.table, state.since) : [])]} />}
          {held && <button type="button" className="btn-ghost" disabled={busy} title={`Which cases of ${held.later} do what no case of ${held.earlier} does, take far longer, or go against the rules and targets set on it`} onClick={held.go}>What is unusual in {later === "open" ? "this one" : held.later}?</button>}
          {openTogether && <button type="button" className="btn-ghost" disabled={busy} title="Put these logs together in one, to see the process over all of their time. A case that is in several is read once, as the latest one has it" onClick={openTogether}>Open them as one log</button>}
          {onOpenOther && <label className={busy ? "btn-ghost compare-other disabled" : "btn-ghost compare-other"} title="Pick another log, such as last year's export of the same process. It opens in place of this one, and the two are compared here">
            Compare with another log…<input type="file" className="visually-hidden" accept={LOG_FILE_ACCEPT} multiple disabled={busy} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; openOther(files); }} /></label>}
        </div>}
      </section>
      {joined && picked?.b && <JoinedNote running={result !== null && !result.begunBefore && !result.compared.soon && result.compared.ends.running.some(Boolean)} names={[picked.a.name.short, picked.b.name.short]} joined={joined} renamed={state.renamed} same={choice.same ?? []} onSame={(same) => choose({ ...now, same })} />}
      {together && <section className="panel compare-logs reveal" aria-label="The logs">
        <ul>{together.map((log, index) => <li key={index}><strong>{log.name}</strong>{log.span ? `: ${log.span}` : ""}{log.only.length ? `. Only here: ${listed(log.only)}` : ""}{log.begunBefore > 0 ? `. ${counted(log.begunBefore)} of it began in an earlier one of these and ${log.begunBefore === 1 ? "is" : "are"} read on from there` : ""}</li>)}</ul>
        <SameSteps asked={sameStepQuestions(together)} renamed={state.renamed} same={choice.same ?? []} onSame={(same) => choose({ ...now, same })} />
      </section>}
      {state.since && <SincePanel since={state.since} busy={busy} onFilterCases={onFilterCases} />}
      {overview ? <GroupOverviewPanel overview={overview.value} label={overview.label} byStart={picked?.grouping.id === "start"} byEnd={picked?.grouping.id === "end"} changes={state.stepChanges}
          duration={duration} working={state.schedule !== null} actions={keepKinds} onPick={(id) => pickFrom({ a: id })} onPickOf={(by, id) => pickFrom({ by, a: id })} onPart={(day) => pickFrom({ by: "start", a: "since", b: "before", since: day })} />
        : result ? <Findings keptBy={byFilter ? filterWords : undefined} compared={result.compared} rulesLeft={state.rulesLeft} names={result.names} both={result.both} given={result.given} byDuration={result.byDuration} byEnd={result.byEnd} byStart={picked?.grouping.id === "start"} begunBefore={result.begunBefore} duration={duration} working={state.schedule !== null} actions={keepKinds} busy={busy} onKeep={keepThose} />
        : state.pending ? <p className="empty-note" role="status">Comparing the cases…</p>
        : <p className="empty-note" role="status">{picked ? "One of the two groups has no case of its own. Pick another." : "There is nothing in this log to tell its cases apart by."}</p>}
    </>
  );
}

const listed = (steps: readonly string[]) => `${steps.slice(0, 6).map((step) => `“${step}”`).join(", ")}${steps.length > 6 ? ` and ${count(steps.length - 6)} more` : ""}`;

/** Steps only one log has, each with the steps of the others it may be, and those already read as one. */
function SameSteps({ asked: every, renamed, same, onSame }: { asked: readonly StepQuestion[]; /** Pairs that seem to be one step, by when each name is used. */ renamed: readonly (readonly [string, string])[]; same: readonly (readonly [string, string])[]; onSame: (same: readonly (readonly [string, string])[]) => void }) {
  const asked = every.filter(({ step }) => !renamed.some((pair) => pair.includes(step)));
  return <>
    {renamed.map((pair) => <p key={pair.join("\u0000")} className="filters-hint">“{pair[0]}” seems to be called “{pair[1]}” later on: the one stops where the other begins, at the same place. <button type="button" className="link-button" onClick={() => onSame([...same, pair])}>Read them as one step</button></p>)}
    {asked.length > 0 && <>
      <p className="filters-hint">A step under another name in one of the logs counts as another step. Say which are the same:</p>
      <div className="compare-same">{asked.slice(0, SAME_STEPS).map(({ step, log, others }) => <label key={step}><span title={`Only in ${log}`}>“{step}” is</span>
        <select value="" aria-label={`“${step}” of ${log} is the same step as`} onChange={(event) => { if (event.target.value) onSame([...same, [event.target.value, step]]); }}>
          <option value="">a step of its own</option>{others.map((other) => <option key={other} value={other}>the same as “{other}”</option>)}</select></label>)}</div>
    </>}
    {same.length > 0 && <p className="compare-same-done">Read as one step: {same.map((pair, index) => <span key={index}>“{pair[0]}” and “{pair[1]}” <button type="button" className="link-button" aria-label={`Read “${pair[0]}” and “${pair[1]}” as two steps again`} onClick={() => onSame(same.filter((_, at) => at !== index))}>Undo</button></span>)}</p>}
  </>;
}

/** Round RL: the drawing the log was checked against is among what the cases are compared by. `unknown`: not of every log which steps of it its cases take. */
function ModelNote({ model: { own, out }, unknown }: { model: ComparedModel; unknown: boolean }) {
  return <p className="filters-hint compare-model">{out ? <>The cases are not held against <strong>{own.name}</strong>. </> : <>The cases are held against <strong>{own.name}</strong> too, as checked on Conformance. {unknown && "Which of them take its steps is told once each log was checked there. "}</>}
    <button type="button" className="link-button" onClick={() => leaveModelOut(own, !out)}>{out ? "Hold them against it" : "Leave it out"}</button></p>;
}

/** Rows before "Show all". */
const OLD_SHOWN = 12;
/** Round LM-C361: whose open cases are past their day, or old, when either export ends. */
function OldThenAndNow({ since: { table, day, later, shown, amount = null }, old, busy, onFilterCases }: { since: SinceState; old: OldSince; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void }) {
  const [by, setBy] = useState<string | null>(null), [every, setEvery] = useState(false), choices = useMemo(() => oldChoices(table, old), [table, old]), own = choices.find(({ id }) => id === by) ?? choices[0];
  const found = useMemo(() => own ? oldRows(table, old, own.id, amount) : null, [table, old, own?.id, amount]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!own || !found) return null;
  const { rows, all } = found, told = every || rows.length <= OLD_SHOWN + 2 ? rows : rows.slice(0, OLD_SHOWN), keeps = shown && onFilterCases;
  return <>
    <h3>{oldTitle(old)}</h3>
    <div className="open-ages-pick"><label>A row for each{" "}<select value={own.id} onChange={(event) => { setBy(event.target.value); setEvery(false); }}>{choices.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label></div>
    <div className="activity-table-scroll"><table className="activity-table" aria-label={oldTitle(old)}><thead><tr>{oldHeads(own.label, day, later, amount).map((head, at) => <th key={at} className={at ? "num" : undefined}>{head}</th>)}{keeps && <th aria-label="Keep" />}</tr></thead>
      <tbody>{[...told, ...(rows.length > 1 ? [all] : [])].map((row) => <tr key={row === all ? "\u0000all" : row.name} className={row === all ? "compare-total" : undefined}>{oldCells(row).map((cell, at) => <td key={at} className={at ? "num" : "compare-label"}>{cell}</td>)}
        {keeps && <td className="num">{row.cases.length > 0 && row.cases.length < table.ids.length && (() => { const words = `open cases${row === all ? "" : rowWords(row, own)} ${old.words}`; return <button type="button" className="link-button" disabled={busy} title={`Filter the log to the ${counted(row.cases.length)} ${words}, on every view`} onClick={() => onFilterCases!(row.cases.map((index) => table.ids[index]), true, words)}>Keep</button>; })()}</td>}</tr>)}</tbody></table></div>
    {told.length < rows.length && <button type="button" className="link-button" onClick={() => setEvery(true)}>Show all {count(rows.length)} rows</button>}
  </>;
}

/** Round LM-C363: what was paid, or done, of what was due by the later export's day. */
function DueThenSince({ since: { table, day, later, shown, amount = null }, due, busy, onFilterCases }: { since: SinceState; due: DueSince; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void }) {
  const [by, setBy] = useState<string>(DUE_BY_DAY), [every, setEvery] = useState(false), choices = useMemo(() => dueSinceChoices(table, due), [table, due]), own = choices.find(({ id }) => id === by) ?? choices[0];
  const { rows, all } = useMemo(() => dueSinceRows(table, due, own.id, day, amount), [table, due, own.id, day, amount]), told = every || rows.length <= OLD_SHOWN + 2 ? rows : rows.slice(0, OLD_SHOWN), keeps = shown && onFilterCases && all.still.length > 0;
  return <>
    <h3>{DUE_SINCE_PART}</h3>
    <p className="filters-hint">{dueSinceText(due, day, amount).map((run, at) => typeof run === "string" ? run : <strong key={at}>{run.b}</strong>)}</p>
    {choices.length > 1 && <div className="open-ages-pick"><label>A row for each{" "}<select value={own.id} onChange={(event) => { setBy(event.target.value); setEvery(false); }}>{choices.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>{own.id !== DUE_BY_DAY && <span>of those due before {later}</span>}</div>}
    <div className="activity-table-scroll"><table className="activity-table" aria-label={DUE_SINCE_PART}><thead><tr>{dueSinceHeads(all, own.id === DUE_BY_DAY ? "Due" : own.label, day, later, amount).map((head, at) => <th key={at} className={at ? "num" : undefined}>{head}</th>)}{keeps && <th aria-label="Keep" />}</tr></thead>
      <tbody>{[...told, ...(rows.length > 1 ? [all] : [])].map((row) => <tr key={row === all ? "\u0000all" : row.name} className={row === all ? "compare-total" : undefined}>{dueSinceCells(row, all, amount).map((cell, at) => <td key={at} className={at ? "num" : "compare-label"}>{cell}</td>)}
        {keeps && <td className="num" style={{ whiteSpace: "nowrap" }}>{row.still.length > 0 && row.still.length < table.ids.length && (() => { const words = dueStillCases(row, own, due, [day, later], row === all); return <button type="button" className="link-button" disabled={busy} title={`Filter the log to the ${count(row.still.length)} ${words}, on every view`} onClick={() => onFilterCases!(row.still.map((index) => table.ids[index]), true, words)}>Keep those open</button>; })()}</td>}</tr>)}</tbody></table></div>
    {told.length < rows.length && <button type="button" className="link-button" onClick={() => setEvery(true)}>Show all {count(rows.length)} rows</button>}
  </>;
}

const FLOW_ALL = "";
/** Round LM-C364: from what the open cases came to then to what they do now: what came in, was closed and changed. */
function WorthThenSince({ since: { table, day, later, shown, amount = null }, flow, busy, onFilterCases }: { since: SinceState; flow: Flow; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void }) {
  const [by, setBy] = useState(FLOW_ALL), [every, setEvery] = useState(false), parts = useMemo(() => flowParts(table, flow, day, later, amount), [table, flow, day, later, amount]), choices = useMemo(() => parts ? flowChoices(table, flow) : [], [table, flow, parts]), own = choices.find(({ id }) => id === by);
  const found = useMemo(() => parts && own ? flowRows(table, flow, own.id, parts, amount!) : null, [table, flow, own?.id, parts, amount]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!parts) return null;
  // Each line begins where the one above it ends.
  let sum = 0;
  const spans = parts.map(({ kind, amount: worth }) => { const sign = flowSign(kind), from = sign ? sum : 0; sum = sign ? sum + sign * worth : worth; return [Math.min(from, sum), Math.max(from, sum)] as const; }), least = Math.min(0, ...spans.map(([from]) => from)), wide = Math.max(...spans.map(([, to]) => to)) - least || 1;
  const told = found && (every || found.rows.length <= OLD_SHOWN + 2 ? found.rows : found.rows.slice(0, OLD_SHOWN));
  return <>
    <h3>{FLOW_PART}</h3>
    <p className="filters-hint">{flowSentence(parts, amount!).map((run, at) => typeof run === "string" ? run : <strong key={at}>{run.b}</strong>)}</p>
    {choices.length > 0 && <div className="open-ages-pick"><label>A row for each{" "}<select value={own?.id ?? FLOW_ALL} onChange={(event) => { setBy(event.target.value); setEvery(false); }}><option value={FLOW_ALL}>thing that happened</option>{choices.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>{own && <span>in “{amount!.label}”</span>}</div>}
    <div className="activity-table-scroll">{found && told ? <table className="activity-table" aria-label={FLOW_PART}><thead><tr><th>{own!.label}</th>{found.heads.map((head) => <th key={head} className="num">{head}</th>)}</tr></thead>
      <tbody>{[...told, ...(found.rows.length > 1 ? [found.all] : [])].map((row) => <tr key={row === found.all ? "\u0000all" : row.name} className={row === found.all ? "compare-total" : undefined}>{flowRowCells(row).map((cell, at) => <td key={at} className={at ? "num" : "compare-label"}>{cell}</td>)}</tr>)}</tbody></table>
      : <table className="activity-table" aria-label={FLOW_PART}><thead><tr>{flowHeads(amount!).map((head, at) => <th key={at} className={at ? "num" : undefined} aria-label={head || "What happened"}>{head}</th>)}<th aria-hidden="true" />{shown && onFilterCases && <th aria-label="Keep" />}</tr></thead>
        <tbody>{parts.map((part, at) => <tr key={at} className={flowSign(part.kind) ? undefined : at ? "compare-total" : "flow-first"}>{flowCells(part).map((cell, place) => <td key={place} className={place ? "num" : "compare-label"}>{cell}</td>)}
          <td className="flow-cell" aria-hidden="true"><span className={`flow-bar ${["flow-less", "flow-sum", "flow-more"][flowSign(part.kind) + 1]}`} style={{ marginLeft: `${(spans[at][0] - least) / wide * 100}%`, width: `${(spans[at][1] - spans[at][0]) / wide * 100}%` }} /></td>
          {shown && onFilterCases && <td className="num">{part.kind !== "then" && part.held.length > 0 && part.held.length < table.ids.length && <button type="button" className="link-button" disabled={busy} title={`Filter the log to the ${count(part.held.length)} ${flowCases(part, amount!, day)}, on every view`} onClick={() => onFilterCases(part.held.map((index) => table.ids[index]), true, flowCases(part, amount!, day))}>Keep</button>}</td>}</tr>)}</tbody></table>}</div>
    {found && told!.length < found.rows.length && <button type="button" className="link-button" onClick={() => setEvery(true)}>Show all {count(found.rows.length)} rows</button>}
  </>;
}

/** Round LM-C152: the later export holds the cases of the earlier one again: what became of them, and what is new. */
function SincePanel({ since, busy, onFilterCases }: { since: SinceState; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void }) {
  const { rows, head, names, day, shown, table, at: standing, lines, later, listed, older } = since, aged = sinceAges(since);
  return (
    <section className="panel compare-since reveal" aria-label="Since the earlier export">
      <div className="panel-head"><h2>Since {day}</h2><span className="panel-meta">{head}</span></div>
      <p className="filters-hint"><strong>{names[1]}</strong> goes on from <strong>{names[0]}</strong>, which ends on {day}. {listed ? `${listed === "both" ? "Both hold" : "The later one holds"} open cases only, so one that is no longer in it is closed.` : "A case is open while its last step is one most cases go on from."}</p>
      {since.unsaid && <UnsaidNote unsaid={since.unsaid} both />}
      <div className="activity-table-scroll"><table className="activity-table"><thead><tr><th>What the cases did</th><th className="num">Cases</th><th className="num">Of those open then</th><th aria-label="More" /><th aria-label="Keep" /></tr></thead>
        <tbody>{rows.map(({ what, cases, of, more, keep }) => <tr key={what}><td className="compare-label">{what}</td><td className="num">{count(cases.length)}</td><td className="num">{of ? shareCell(cases.length, of) : ""}</td><td className="compare-since-more">{more}</td>
          <td className="num">{shown && keep && onFilterCases && <button type="button" className="link-button" disabled={busy} title={`Filter the log to the ${counted(cases.length)} ${keep}, on every view`} onClick={() => onFilterCases(cases.map((index) => table.ids[index]), true, `cases ${keep}`)}>Keep</button>}</td></tr>)}</tbody></table></div>
      {since.flow && <WorthThenSince since={since} flow={since.flow} busy={busy} onFilterCases={onFilterCases} />}
      {since.ages?.due && <DueThenSince since={since} due={since.ages.due} busy={busy} onFilterCases={onFilterCases} />}
      {standing.length > 1 && <>
        <h3>{STANDING_PART}</h3>
        {lines.length > 0 && <ul className="compare-since-lines">{lines.map(({ text, still, keep }) => <li key={text}>{text}{shown && still && still.length > 0 && onFilterCases && <>{" "}<button type="button" className="link-button" disabled={busy} title={`Filter the log to the ${counted(still.length)} ${keep}, on every view`} onClick={() => onFilterCases(still.map((index) => table.ids[index]), true, `cases ${keep}`)}>Keep {still.length === 1 ? "it" : "these"}</button></>}</li>)}</ul>}
        <div className="activity-table-scroll"><table className="activity-table" aria-label={STANDING_PART}><thead><tr>{standingHeads([...(older ?? []).map((other) => other.day), day, later], since.by).map((head, at) => <th key={head} className={at ? "num" : undefined}>{head}</th>)}</tr></thead>
          <tbody>{standing.slice(0, STANDING_ROWS).map((at, row) => <tr key={at.step}><td className="compare-label">{at.name}</td>{older?.map((other) => <td key={other.day} className="num">{count(other.at[row])}</td>)}<td className="num">{count(at.then)}</td><td className="num">{count(at.now)}</td><td className="num">{changeText(at)}</td><td className="num">{count(at.came)}</td><td className="num">{count(at.left)}</td></tr>)}</tbody></table></div>
        {standing.length > STANDING_ROWS && <p className="filters-hint">The {STANDING_ROWS} steps most open cases stand at, of {count(standing.length)}; the download has them all.</p>}
      </>}
      {aged && <>
        <h3>{AGE_PART}</h3>
        <p className="filters-hint">{sinceAgesAbout(since)}</p>
        <div className="activity-table-scroll"><table className="activity-table" aria-label={AGE_PART}><thead><tr>{aged.heads.map((head, at) => <th key={head} className={at ? "num" : undefined}>{head}</th>)}</tr></thead>
          <tbody>{aged.rows.map(({ name, cases, change }) => <tr key={name}><td className="compare-label">{name.charAt(0).toUpperCase() + name.slice(1)}</td>{cases.map((own, at) => <td key={at} className="num">{count(own)}</td>)}<td className="num">{change}</td></tr>)}</tbody></table></div>
        {since.ages?.old && <OldThenAndNow since={since} old={since.ages.old} busy={busy} onFilterCases={onFilterCases} />}
      </>}
    </section>
  );
}

/** Round LM-C67: the time each log covers, and what does not match between them. */
function JoinedNote({ names, joined, running, renamed, same, onSame }: {
  /** Round QW: cases that still run are among those compared, as it makes no difference. */ running: boolean;
  names: Pair<string>; joined: NonNullable<ReturnType<typeof useComparison>["joined"]>;
  renamed: readonly (readonly [string, string])[];
  /** Steps read as one under two names, and to change them. */
  same: readonly (readonly [string, string])[]; onSame: (same: readonly (readonly [string, string])[]) => void;
}) {
  const { spans, only, shared, startsLeftOut, begunBefore } = joined, late = begunBefore[1] ? 1 : 0;
  return (
    <section className="panel compare-logs reveal" aria-label="The two logs">
      <ul>
        {names.map((name, side) => <li key={side}><strong>{name}</strong>{spans[side] ? `: ${spans[side]}` : ""}{only[side].length ? `. Only here: ${listed(only[side])}` : ""}</li>)}
      </ul>
      <SameSteps asked={only[0].length ? only[1].map((step) => ({ step, log: names[1], others: likeliestFirst(step, only[0]) })) : []} renamed={renamed} same={same} onSame={onSame} />
      {shared > 0 && <p className="filters-hint">{counted(shared)} {shared === 1 ? "has its id" : "have their ids"} in both logs{joined.moved ? "." : `, and ${shared === 1 ? "counts" : "count"} in each.`}{begunBefore[late] > 0 && ` ${begunBefore[late] === shared ? shared === 1 ? "It" : "They" : count(begunBefore[late])} began in ${names[1 - late]} and ${begunBefore[late] === 1 ? "is" : "are"} read on from there, with the steps ${names[late]} lacks.`}</p>}
      {startsLeftOut !== null && <p className="filters-hint">Only “{names[startsLeftOut]}” knows when steps started, so both are read by when steps ended.</p>}
      {running && !onlyOpen() && <p className="filters-hint">Cases still running where an export ends read shorter than they will be.</p>}
    </section>
  );
}

function Findings({ compared, keptBy, rulesLeft, names, both, given, byDuration, byEnd, byStart, begunBefore, duration, working, actions, busy, onKeep }: {
  compared: Comparison; keptBy?: readonly string[]; /** Some rules of the log are not told of these cases. */ rulesLeft: boolean; names: Pair<GroupName>; both: number; given: number | null; byDuration: boolean; byEnd: boolean; byStart: boolean; begunBefore?: string; duration: (seconds: number) => string; working: boolean; /** What can be done about the sentences. */ actions?: ReactNode; busy: boolean; /** Round RA: filters the log to the cases a sentence is about; `words`: which these are. */ onKeep?: { words: (cases: SideCases) => string; go: (cases: SideCases) => void };
}) {
  const [a, b] = compared.groups, steps = compared.names, { ends, far } = compared;
  const sentences = useMemo(() => comparisonLines(compared, names, { duration, share: shareText, given, byDuration, byEnd, keptBy }), [compared, names, duration, given, byDuration, byEnd, keptBy]);
  const time = (seconds: number) => Number.isNaN(seconds) ? "–" : duration(seconds), typical = Math.max(compared.groups[0].median, compared.groups[1].median), spent = (seconds: number) => hardlyAny(seconds, typical) ? "0" : duration(seconds);
  const timed = a.timed > 0 && b.timed > 0 && (a.max > 0 || b.max > 0);
  const figures: [string, string, string][] = [
    ...(compared.all ? [["Cases", count(compared.all[0]), count(compared.all[1])]] as [string, string, string][] : []),
    [compared.all ? HELD_BESIDE : "Cases", count(a.cases), count(b.cases)],
    ...(timed ? durationFigures(compared, time) : []),
    ["Steps per case", oneDecimal(a.steps), oneDecimal(b.steps)],
    ["Do a step more than once", shareCell(a.repeating, a.cases), shareCell(b.repeating, b.cases)],
    ["Different paths", count(a.paths), count(b.paths)],
    ...(ends.running[0] + ends.running[1] ? [[compared.soon?.asFar ? "Still running by then" : "Probably still running", shareCell(ends.running[0], a.cases), shareCell(ends.running[1], b.cases)]] as [string, string, string][] : []),
    ...compared.targets.map(({ target, kept }) => [targetHead(target), ...kept.map(({ met, missed }) => met + missed ? shareCell(met, met + missed) : "–")] as [string, string, string]),
    ...(compared.amount ? amountLines(compared.amount) : []),
  ];
  const widest = Math.max(0, ...compared.times.map((item) => Math.abs(item.perCase[0] - item.perCase[1]))) || 1;
  const heads = <><th className="num compare-a"><HeadName name={names[0].short} /></th><th className="num"><HeadName name={names[1].short} /></th></>;
  return (
    <>
      <section className="panel compare-short reveal" aria-label="In short">
        <div className="panel-head"><h2>In short</h2><span className="panel-meta">{inCaseWords(`${count((compared.all ?? [a.cases])[0])} against ${count(compared.all?.[1] ?? b.cases)} cases`)}</span></div>
        <ul className="compare-sentences">{sentences.map(({ text, cases }, index) => <Sentence key={index} text={text}>
          {onKeep && cases && <>{" "}<button type="button" className="link-button target-keep" disabled={busy} title={`Filter the log to the ${onKeep.words(cases)}, on every view`} onClick={() => onKeep.go(cases)}>{cases.count === 1 ? "Keep only that one" : `Keep only those ${count(cases.count)}`}</button></>}</Sentence>)}</ul>
        {sentences.length > 0 && <p className="in-short-more"><CopyFindings title={`${names[0].short} beside ${names[1].short}`} label="these sentences" parts={() => [{ lines: sentences.map(({ text }) => text) }]} /></p>}
        {actions}
        {both > 0 && <p className="filters-hint">{counted(both)} belong to both; they count as {inCaseWords(names[0].words)}.</p>}
        {begunBefore && <p className="filters-hint">{inCaseWords(begunBefore)}</p>}
        {byStart && <p className="filters-hint">{inCaseWords("Cases started late in the log may not have finished yet, so they read shorter than they will be.")}</p>}
        <p className="filters-hint">{inCaseWords("Differences go together with what the cases are told apart by; they need not be caused by it.")}</p>
        <div className="activity-table-scroll"><table className="activity-table compare-figures"><thead><tr><th aria-label="Figure" />{heads}</tr></thead>
          <tbody>{figures.map(([label, one, two]) => <tr key={label}><td>{inCaseWords(label)}</td><td className="num compare-a">{one}</td><td className="num">{two}</td></tr>)}</tbody></table></div>
      </section>
      {/* Round LM-C165: how far each gets, where cases leave off all along the way. */}
      {far && <section className="panel compare-table reveal" aria-label="How far they get">
        <div className="panel-head"><h2>How far they get</h2><span className="panel-meta">{inCaseWords("share of the cases that come to each step")}</span></div>
        <p className="filters-hint">In the order cases take the steps. Those that leave off at a step are counted among the cases that come to it.</p>
        <div className="activity-table-scroll"><table className="activity-table compare-far"><thead><tr><th rowSpan={2}>Step</th><th colSpan={2} className="num">Get there</th><th rowSpan={2} aria-label="Shares as bars" /><th colSpan={2} className="num">Leave off there</th></tr><tr>{heads}{heads}</tr></thead>
          <tbody>{far.steps.map((step, at) => <tr key={step}><td className="compare-label">{steps[step]}</td>
            {far.groups.map(({ came, of }, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${count(came[at])} of ${counted(of[at])}`}>{shareCell(came[at], of[at])}</td>)}
            <td className="compare-shares">{far.groups.map(({ came, of }, side) => <i key={side} style={{ width: `${100 * came[at] / Math.max(1, of[at])}%` }} />)}</td>
            {far.groups.map(({ left, past }, side) => <td key={`left${side}`} className={side ? "num" : "num compare-a"} title={`${count(left[at])} of the ${count(past[at])} that come to it go no further${far.apart.left[at] ? "" : ": no more apart than chance would have them"}`}>{!left[at] ? "–" : far.apart.left[at] ? <strong>{shareCell(left[at], past[at])}</strong> : shareCell(left[at], past[at])}</td>)}</tr>)}</tbody></table></div>
      </section>}
      {/* Round LM-C159: of cases that mostly still run an average one says nothing: the longest wait is the one they are in. */}
      {timed && eachTime(compared, given) && <More title="How long each step is waited for" meta="each time, where it is over" rows={timesEach(compared)}
        intro={`${eachTimeWhy(compared, names, given)}What each time typically took${working ? ", in working hours" : ""}, the widest difference first.${mostlyOpen(compared) ? " What the cases still running wait for now is not in it." : ""}`}
        head={<tr><th>Time</th>{heads}</tr>}
        row={(item) => <tr key={`${item.from}:${item.to}`}><td className="compare-label">{upper(timeWords(item, steps))}</td>{item.median.map((typical, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${count(item.times[side])} times`}>{spent(typical)}</td>)}</tr>} />}
      {timed && !eachTime(compared, given) && compared.times.length > 0 && <More title="Where the difference comes from" meta="time of an average case" rows={compared.times}
        intro={`What an average case spends ${compared.started ? "waiting between steps and working on them" : "between each two steps"}${working ? ", in working hours" : ""}, the largest difference first${compared.overlapping ? ". Steps that go on side by side are counted from the step each waits for, so these times overlap" : "; the differences add up to that of the average durations"}.`}
        head={<tr><th>Time</th>{heads}<th className="num">Difference</th><th aria-label="Difference as a bar" /><th className="num" title={`Each time, typically: ${names[0].short}`}>Typical, <HeadName name={names[0].short} /></th><th className="num" title={`Each time, typically: ${names[1].short}`}>Typical, <HeadName name={names[1].short} /></th></tr>}
        row={(item) => {
          const gap = item.perCase[0] - item.perCase[1];
          return <tr key={`${item.from}:${item.to}`} className={item.notable ? undefined : "compare-chance"} title={item.notable ? undefined : "No more than chance would have it"}>
            <td className="compare-label">{upper(timeWords(item, steps))}</td><td className="num compare-a">{spent(item.perCase[0])}</td><td className="num">{spent(item.perCase[1])}</td>
            <td className="num">{hardlyAny(gap, typical) ? "0" : `${gap > 0 ? "+" : "−"}${duration(Math.abs(gap))}`}</td>
            <td className="compare-gap"><i className={gap > 0 ? "more" : "less"} style={{ width: `${50 * Math.abs(gap) / widest}%` }} /></td>
            <td className="num">{time(item.median[0])}</td><td className="num">{time(item.median[1])}</td></tr>;
        }} />}
      {/* Round LM-C237: the same by the phases of the process. */}
      {timed && compared.phases && (() => {
        const open = mostlyOpen(compared), back = compared.phases.some(({ again }) => again[0] + again[1]), far = Math.max(1, ...compared.phases.map(({ perCase }) => Math.abs(perCase[0] - perCase[1])));
        return <More title="How long they are in each phase" meta={open ? "each time, where it is over" : "time of an average case"} rows={compared.phases}
          intro={`From the first step of a phase until the first of another one${working ? ", in working hours" : ""}.${open ? " Most of these cases still run: what they have spent so far does not compare." : " A case that never comes to a phase spends no time there."}`}
          head={<tr><th>Phase</th>{!open && <>{heads}<th className="num">Difference</th><th aria-label="Difference as a bar" /></>}<th className="num">Typical, <HeadName name={names[0].short} /></th><th className="num">Typical, <HeadName name={names[1].short} /></th>{back && <><th className="num">Come back, <HeadName name={names[0].short} /></th><th className="num">Come back, <HeadName name={names[1].short} /></th></>}</tr>}
          row={({ name, perCase, median, cases, again, notable, notableAgain }) => { const gap = perCase[0] - perCase[1]; return <tr key={name} className={open || notable || notableAgain ? undefined : "compare-chance"} title={open || notable || notableAgain ? undefined : "No more than chance would have it"}>
            <td className="compare-label">{name}</td>{!open && <><td className="num compare-a">{spent(perCase[0])}</td><td className="num">{spent(perCase[1])}</td><td className="num">{hardlyAny(gap, typical) ? "0" : `${gap > 0 ? "+" : "−"}${duration(Math.abs(gap))}`}</td>
              <td className="compare-gap"><i className={gap > 0 ? "more" : "less"} style={{ width: `${50 * Math.abs(gap) / far}%` }} /></td></>}
            {median.map((own, side) => <td key={side} className="num" title={`${count(cases[side])} of ${counted(side ? b.cases : a.cases)} come to it`}>{time(own)}</td>)}
            {back && again.map((own, side) => <td key={`back${side}`} className="num" title={`${count(own)} of the ${count(cases[side])} that come to it`}>{own ? shareCell(own, cases[side]) : "–"}</td>)}</tr>; }} />;
      })()}
      {/* Round QR: an average hides that the slow cases of each may be slow for another reason. */}
      {compared.slow && <More title="Why their slowest cases take so long" meta="share of the slow cases of each" rows={compared.slow.rows} apart={(item) => item.notable} intro={slowBesideIntro(compared.slow, names, duration)}
        head={<tr><th>What made them slow</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={({ words, cases, notable }) => { const { slow } = compared.slow!; return <tr key={words} className={notable ? undefined : "compare-chance"} title={notable ? undefined : "No more apart than chance would have them"}>
          <td className="compare-label">{words}</td>{cases.map((own, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${count(own)} of ${counted(slow[side])}`}>{shareCell(own, slow[side])}</td>)}
          <td className="compare-shares">{cases.map((own, side) => <i key={side} style={{ width: `${100 * own / slow[side]}%` }} />)}</td></tr>; }} />}
      {/* Round LM-C110: which of the two keeps to the rules set. */}
      <More title="How they keep the rules" meta="share of the cases that break each" rows={compared.rules}
        intro={`Of the cases each rule is for.${rulesLeft ? " Rules about the same values twice are left out here: they need the documents of every case, which are not kept beside the log shown." : ""}`}
        head={<tr><th>Rule</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={({ rule, kept, notable }) => { const widest = Math.max(...kept.map(({ met, missed }) => missed / (met + missed))) || 1; return <tr key={ruleKey(rule)} className={notable ? undefined : "compare-chance"} title={notable ? undefined : "No more apart than chance would have them"}>
          <td className="compare-label">{ruleWords(rule)}</td>{kept.map(({ met, missed }, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${count(missed)} of ${counted(met + missed)}`}>{smallShare(missed, met + missed)}</td>)}
          <td className="compare-shares">{kept.map(({ met, missed }, side) => <i key={side} style={{ width: `${100 * missed / (met + missed) / widest}%` }} />)}</td></tr>; }} />
      {/* Round LM-C105: two thirds of the slowest loans came from brokers, and only their steps and times were shown. */}
      <More title="What kind of cases they are" meta="share of the cases with the value" rows={compared.kinds} apart={(item) => item.notable}
        intro="By the columns that tell cases apart, the values the two differ most in first."
        head={<tr><th>Column</th><th>Value</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={(item) => <tr key={`${item.id}\u0000${item.value}`} className={item.notable ? undefined : "compare-chance"} title={item.notable ? undefined : "No more apart than chance would have them"}>
          <td>{item.label}</td><td className="compare-label">{item.value}</td><td className="num compare-a">{shareCell(item.cases[0], item.of[0])}</td><td className="num">{shareCell(item.cases[1], item.of[1])}</td>
          <td className="compare-shares"><i style={{ width: `${100 * item.cases[0] / item.of[0]}%` }} /><i style={{ width: `${100 * item.cases[1] / item.of[1]}%` }} /></td></tr>} />
      {/* Round LM-C201: that the batches of one line lose twice as much was told only once "Waste" was picked under "Add up". */}
      <More title="What they typically have" meta="a typical case of each" rows={compared.numbers ?? []}
        intro="The numbers of the log, those that come of the work first: the middle one of all cases that have one, or their average where the numbers are few and small."
        head={<tr><th>Number</th>{heads}<th aria-label="Figures as bars" /></tr>}
        row={(item) => { const [name, ...said] = numberRow(item), most = Math.max(...item.figures.map(Math.abs)) || 1; return <tr key={item.id} className={item.notable ? undefined : "compare-chance"} title={item.notable ? undefined : "Too close to tell from chance"}>
          <td className="compare-label">{name}</td>{said.map((text, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${item.mean ? "Average" : "Median"} of ${counted(item.cases[side])}`}>{text}</td>)}
          <td className="compare-shares">{item.figures.map((own, side) => <i key={side} style={{ width: `${100 * Math.abs(own) / most}%` }} />)}</td></tr>; }} />
      {/* Round LM-C136: in whose hands the cases of each are. */}
      <More title="Who does the steps" meta="share of the cases with the step" rows={handsTogether(compared.hands)} apart={(item) => item.notable}
        intro="Of the cases in which somebody is named for the step, those in which it is this one, the widest difference first. Whoever has more of the slow cases may hold them up, or be the one the hard cases go to."
        head={<tr><th>Step</th><th>Who</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={({ step, steps: own, who, cases, of, notable }) => <tr key={`${step}\u0000${who}`} className={notable ? undefined : "compare-chance"} title={notable ? undefined : "No more apart than chance would have them"}>
          <td title={own.length > 1 ? own.map((each) => steps[each]).join(", ") : undefined}>{handSteps(own, steps)}</td><td className="compare-label">{who}</td>{cases.map((own, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${count(own)} of ${counted(of[side])}`}>{shareCell(own, of[side])}</td>)}
          <td className="compare-shares">{cases.map((own, side) => <i key={side} style={{ width: `${100 * own / of[side]}%` }} />)}</td></tr>} />
      {/* Round LM-C121: what comes of the cases of each. */}
      {ends.steps.length > 1 && ends.over[0] > 0 && ends.over[1] > 0 && <More title="How they end" meta="share of the cases that are over" rows={ends.steps}
        intro={`The step cases end with, the widest difference first.${ends.running[0] + ends.running[1] ? " Cases that probably still run are not counted." : ""}${ends.early ? ` More of ${ends.running[0] / a.cases > ends.running[1] / b.cases ? names[0].words : names[1].words} still run: what ends quickly came first there, so the shares may change.` : ""}`}
        head={<tr><th>Ends with</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={({ step, cases, notable }) => <tr key={step} className={notable ? undefined : "compare-chance"} title={notable ? undefined : ends.early ? "Too many of one group still run to tell" : "No more apart than chance would have them"}>
          <td className="compare-label">{steps[step]}</td>{cases.map((own, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${count(own)} of ${counted(ends.over[side])}`}>{shareCell(own, ends.over[side])}</td>)}
          <td className="compare-shares">{cases.map((own, side) => <i key={side} style={{ width: `${100 * own / ends.over[side]}%` }} />)}</td></tr>} />}
      <More title="What each does" meta="share of the cases with the step" rows={compared.steps.filter((item) => item.step !== given)}
        intro="The steps the two take most differently first."
        head={<tr><th>Step</th>{heads}<th aria-label="Shares as bars" /><th className="num">More than once, <HeadName name={names[0].short} /></th><th className="num">More than once, <HeadName name={names[1].short} /></th></tr>}
        row={(item) => <tr key={item.step} className={item.notable || item.notableAgain ? undefined : "compare-chance"} title={item.notable || item.notableAgain ? undefined : "No more apart than chance would have them"}>
          <td className="compare-label">{steps[item.step]}</td><td className="num compare-a">{shareCell(item.cases[0], a.cases)}</td><td className="num">{shareCell(item.cases[1], b.cases)}</td>
          <td className="compare-shares"><i style={{ width: `${100 * item.cases[0] / a.cases}%` }} /><i style={{ width: `${100 * item.cases[1] / b.cases}%` }} /></td>
          <td className="num">{shareCell(item.again[0], a.cases)}</td><td className="num">{shareCell(item.again[1], b.cases)}</td></tr>} />
      {/* Round LM-C111: how the cases that come to a step go on from it. */}
      <More title="What comes next" meta="share of the cases that come to the step" rows={compared.next} apart={(item) => item.notable}
        intro="Where a step can be followed by several others: of the cases that come to it, how many go on to each, the widest difference first. Cases that still wait at a step are not counted there."
        head={<tr><th>From</th><th>On to</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={({ from, to, cases, of, notable }) => <tr key={`${from}:${to}`} className={notable ? undefined : "compare-chance"} title={notable ? undefined : "No more apart than chance would have them"}>
          <td>{steps[from]}</td><td className="compare-label">{steps[to]}</td>{cases.map((own, side) => <td key={side} className={side ? "num" : "num compare-a"} title={`${count(own)} of ${counted(of[side])}`}>{shareCell(own, of[side])}</td>)}
          <td className="compare-shares">{cases.map((own, side) => <i key={side} style={{ width: `${100 * own / of[side]}%` }} />)}</td></tr>} />
      {compared.paths.length > 0 && <More title="Common paths" meta="share of the cases taking the whole path" rows={compared.paths}
        head={<tr><th>Path</th>{heads}<th aria-label="Shares as bars" /></tr>}
        row={(item) => <tr key={item.steps.join(",")}><td className="compare-label">{pathWords(item.steps.map((step) => steps[step]))}</td><td className="num compare-a">{shareCell(item.cases[0], a.cases)}</td><td className="num">{shareCell(item.cases[1], b.cases)}</td>
          <td className="compare-shares"><i style={{ width: `${100 * item.cases[0] / a.cases}%` }} /><i style={{ width: `${100 * item.cases[1] / b.cases}%` }} /></td></tr>} />}
    </>
  );
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const oneDecimal = (value: number) => (Math.round(value * 10) / 10).toLocaleString("en-US");

/**
 * A table of the first rows, with the rest on demand. Round LM-C217: with `apart`, only the rows the two groups differ in more
 * than chance would have it are shown at first: a page of people with 34% and 36% of the cases hid the one with 45% and 13%.
 */
function More<T>({ title, meta, intro, head, rows, row, apart }: { title: string; meta: string; intro?: string; head: React.ReactNode; rows: readonly T[]; row: (item: T) => React.ReactNode; apart?: (item: T) => boolean }) {
  const [all, setAll] = useState(false);
  const telling = apart ? rows.filter(apart) : rows, first = telling.slice(0, SHOWN), alike = rows.length - telling.length, long = rows.length > WHOLE_LIST;
  const back = `Show the ${alike ? "clear differences" : `first ${SHOWN}`}`, whole = useRowsShown(rows, PORTION, { fewer: null }), shown = all ? whole.shown : first;
  if (!rows.length) return null;
  return (
    <section className="panel compare-table reveal" aria-label={title}>
      <div className="panel-head"><h2>{title}</h2><span className="panel-meta">{inCaseWords(meta)}</span></div>
      {intro && shown.length > 0 && <p className="filters-hint">{inCaseWords(intro)}</p>}
      {shown.length > 0 ? <div className="activity-table-scroll"><table className="activity-table"><thead>{head}</thead><tbody>{shown.map(row)}</tbody></table></div>
        : <p className="filters-hint">No clear difference: the two are no more apart here than chance would have them.</p>}
      {all && long && whole.more}
      {rows.length > first.length && <button type="button" className="link-button" onClick={() => setAll(!all)}>{all ? first.length ? back : "Hide" : `Show ${long ? `${PORTION} of` : "all"} ${count(rows.length)}${alike && first.length ? ` (${count(alike)} no more apart than chance would have them)` : ""}`}</button>}
    </section>
  );
}
