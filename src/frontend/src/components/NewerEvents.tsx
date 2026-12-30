import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CsvOptions } from "../api";
import { ruleReady, useCaseRules } from "../case-rules";
import { caseTargets, useCaseTargets } from "../case-target";
import { downloadBlob } from "../download";
import { clockText, type LogClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { newerCaseSlices } from "../newer-case";
import { newerOdditySlices, newerTableCases, newerTables, newerTimesSlices, newerXesCases, oddityWords, type NewerCase, type NewerTable } from "../newer-events";
import { newerReasonWords, newerSlowSlices, slowCaseWords, slowNowTables, type NewerSlow } from "../newer-slow";
import { keepHeld } from "../held-beside";
import { columnsToKeep, keptTables, newerJoinedSlices, newerKeptSlices } from "../newer-kept";
import { KINDS, keptHead, keptSaid, kindSaid, LINES, longerSaid, newerReport, oddHead, partsOf, plainText, sharedSaid, slowHead, slowReasons, slowShared, thereSaid, unusualHead, unusualIn, type NewerAll, type NewerShares, type Said } from "../newer-report";
import { newerSharedSlices, sharedTables, withTelling, type NewerGroup, type NewerShare, type SharedLine } from "../newer-shared";
import { openableLogFile, shownLogName } from "../opened-log-file";
import { logCasesSlices } from "../over-time";
import { reportDocx } from "../report-docx";
import { pictureBytes } from "../report-pictures";
import { SLICED_EVENTS } from "../slices";
import type { MineraExport, Trace } from "../types";
import { CardRows } from "./CardRows";
import { sentence } from "./CaseBeside";
import { useCaseName, useOpenCase } from "./CaseLink";
import { useDurations } from "./CasesLike";
import { openAtPart } from "./PageSections";
import { useReportTemplates } from "./ReportTemplates";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { LOG_FILE_ACCEPT } from "./ui";
import { useSliced } from "./useSliced";

const number = (value: number) => value.toLocaleString("en-US");
const shortened = (text: string) => text.length > 60 ? `${text.slice(0, 57)}…` : text;
const NONE: readonly string[] = [], PAGE = 10, WAITING = 10, STEPS = 100, NO_SHARES: NewerShares = { odd: [], oddAll: [], slow: [], there: [], kept: [] };

/** Round QQ: what was read beside a log, for whoever opened one of its cases on the Event log and comes back. */
interface Read { file: File; newer: NewerCase[]; table: NewerTable | null; /** Round QR: the columns read beside the case, the step and its time. */ more: readonly string[] }
const readBeside = new WeakMap<MineraExport, Read>();
export const hasNewerEvents = (data: MineraExport): boolean => readBeside.has(data);
export const forgetNewerEvents = (data: MineraExport): void => { readBeside.delete(data); };

let asked = false;
/** Round QU: a file to hold against the log of this name as soon as that is open. */
let given: { file: File; against: string } | null = null;
/** Round QS: whether somebody came by NewerLink, or with a file to hold against this log; no longer once the page has opened on it. */
export const newerEventsAsked = (dataset: string): boolean => asked || given?.against === shownLogName(dataset);
export const newerEventsOpened = (): void => { asked = false; };
/** Round QU: the page opens with this file held against the log `against` names, which is open or is being opened. */
export const holdNewer = (file: File, against: string): void => { given = { file, against }; };
/** Round QS: from the rules and targets that are set to a later export held against them. */
export function NewerLink({ children }: { children: ReactNode }) {
  return <a href="#/view/transformation" title="Choose a later export: which of its cases go against what is set here, and which did already" onClick={(event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) asked = true; }}>{children}</a>;
}

/** A sentence of newer-report.ts. */
const Runs = ({ said }: { said: Said }) => <>{said.map((run, at) => typeof run === "string" ? run : <strong key={at}>{run.b}</strong>)}</>;

/** One row of a table of cases: its cells, the ID first, which shows the case step by step below. */
type CaseRow = (table: string, id: string, cells: readonly ReactNode[]) => ReactNode;

/** Round QT: a newer case step by step, with what the open log has of it and how long each step usually takes there. */
function CaseSteps({ one, columns, data, traces, measure, clock, words, own, until, small }: { one: NewerCase; columns: readonly string[]; data: MineraExport; traces: readonly Trace[]; measure: (start: number, end: number) => number; clock: LogClock; words: (seconds: number) => string; own: string; until: number; small: boolean }) {
  const [shown, setShown] = useState(STEPS), found = useSliced(() => newerCaseSlices(one, columns, data, traces, measure, until), [one, columns, data, traces, measure, until], small), open = useOpenCase();
  if (!found) return <p role="status">Reading the case…</p>;
  const { steps, before, longest, stays } = found, people = steps.some(({ who }) => who), wait = (seconds: number) => Number.isNaN(seconds) ? "" : seconds <= 0 ? "at once" : words(seconds);
  return <div className="newer-steps">
    <p>{before === 0 ? `No step of it is in ${own}.` : before >= steps.length ? `All its steps are in ${own}.` : `${before === 1 ? "The first step is" : `The first ${number(before)} steps are`} in ${own}, ${steps.length - before === 1 ? "one is" : `${number(steps.length - before)} are`} new.`} {before > 0 && open && <button type="button" className="case-link" onClick={() => open(one.id, "the newer events")}>Show it on the Event log</button>}</p>
    <table className="case-events-table"><thead><tr><th aria-label="Number" /><th>Step</th>{people && <th>Who</th>}<th className="case-event-time">Time</th><th className="case-event-gap" title={`How long after the step before, and how long it typically is in ${own}`}>After</th></tr></thead>
      <tbody>{steps.slice(0, shown).map(({ step, at, who, after, usual }, place) => <tr key={place} className={place < before ? "newer-known" : undefined}><td className="num">{place + 1}</td><td>{step}</td>{people && <td className="case-event-resource">{who ?? "—"}</td>}
        <td className="case-event-time">{Number.isNaN(at) ? "" : clockText(clock, at, "minute")}</td><td className={place === longest ? "case-event-gap case-event-longest" : "case-event-gap"}>{wait(after)}{!Number.isNaN(usual) && <span className="newer-usual">usually {wait(usual)}</span>}</td></tr>)}</tbody></table>
    {steps.length > shown && <button type="button" className="btn-ghost case-more" onClick={() => setShown(shown + STEPS)}>Show more steps</button>}
    {stays && <p>At “{steps[steps.length - 1].step}” for <strong>{words(stays.seconds)}</strong> when the newer file ends; the cases of {own} typically go on after {wait(stays.usual).replace("at once", "no time")}.</p>}
  </div>;
}

/** Round QT: the newer cases that take far longer than nearly all of the open log did, and what made them slow. */
function SlowNow({ found, shares, own, words, shown, onMore, caseRow }: { found: NewerSlow; shares: NewerShares; own: string; words: (seconds: number) => string; shown: number; onMore: () => void; caseRow: CaseRow }) {
  const { cases } = found, all = { slow: found, own, words, shares }, lines = slowReasons(all), shared = slowShared(all);
  return <>
    <h3>{partsOf(own).slow}</h3>
    <p role="status"><Runs said={slowHead(found, own, words)} /></p>
    {lines.length > 0 && <ul className="split-steps">{lines.map((line) => <li key={plainText(line)}><Runs said={line} /></li>)}</ul>}
    {shared.length > 0 && <p><Runs said={shared} /></p>}
    {cases.length > 0 && <CardRows><table className="activity-table"><thead><tr><th>Case</th><th>Duration</th><th>What made it slow</th><th>Last step</th></tr></thead><tbody>
      {cases.slice(0, shown).map((each) => caseRow("slow", each.id, [`${words(each.seconds)}${each.open ? " so far" : ""}`, sentence(slowCaseWords(each, found, words)), each.last]))}
    </tbody></table></CardRows>}
    {cases.length > shown && <div className="query-actions"><button type="button" className="btn-ghost" onClick={onMore}>Show more</button></div>}
  </>;
}

/** Round QV: the page as a Word document, in the template the reports are written in. */
function WordButton({ all, nameOf, file }: { all: NewerAll; nameOf: (id: string) => string; file: string }) {
  const [templates] = useReportTemplates(), [state, setState] = useState<"busy" | { error: string } | null>(null);
  const write = async () => {
    setState("busy");
    try {
      const written = `written on ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
      downloadBlob(await reportDocx(newerReport(all, written, nameOf), pictureBytes, templates.docx), `${file}.docx`);
      setState(null);
    } catch (cause) { setState({ error: cause instanceof Error ? cause.message : String(cause) }); }
  };
  return <><button type="button" className="btn-ghost" disabled={state === "busy"} onClick={() => void write()} title="What is unusual, in sentences and tables, to pass on">{state === "busy" ? "Writing…" : "Word document"}</button>{state && state !== "busy" && <span role="alert">Could not write the Word document: {state.error}</span>}</>;
}

/** Round QO: a later export held against the open log: which of its cases do what no case of the log does, and what that is. */
export function NewerEvents({ data, columns, busy, onAdd, onOpen }: { data: MineraExport; /** The columns the open log was read by. */ columns?: CsvOptions | null; busy: boolean; onAdd?: (files: File[]) => void; /** Opens the newer file by itself. */ onOpen?: (file: File) => void }) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const { measure, words, working, clock, schedule } = useDurations(data, traces), own = shownLogName(data.dataset), [newer, setNewer] = useState<NewerCase[] | null>(() => readBeside.get(data)?.newer ?? null);
  const [file, setFile] = useState<File | null>(() => readBeside.get(data)?.file ?? null), [table, setTable] = useState<NewerTable | null>(() => readBeside.get(data)?.table ?? null), [error, setError] = useState<string | null>(null), [shown, setShown] = useState(PAGE), [waiting, setWaiting] = useState(WAITING);
  const reading = useRef<AbortController | null>(null), [breaking, setBreaking] = useState(WAITING), [longest, setLongest] = useState(WAITING);
  // Round QR: what was set on the open log is asked of the newer cases too, by the columns it takes.
  const [allRules] = useCaseRules(own), [settings] = useCaseTargets(own), rules = useMemo(() => allRules.filter(ruleReady), [allRules]), targets = useMemo(() => caseTargets(settings, schedule), [settings, schedule]);
  const more = useMemo(() => ready ? withTelling(columnsToKeep(rules, targets, traces), traces) : [], [ready, rules, targets, traces]), set = rules.length + targets.length > 0;
  useEffect(() => () => reading.current?.abort(), []);
  const read = async (next: File) => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    forgetNewerEvents(data);
    setFile(next); setTable(null); setNewer(null); setError(null); setShown(PAGE); setWaiting(WAITING); setBreaking(WAITING); setLongest(WAITING); setOpened(null);
    try {
      // Round QP: a workbook, JSON or packed file as the start page reads it, and XES, as whoever opened one has the next one so.
      const opened = await openableLogFile(next, controller.signal);
      if (/\.xes(\.gz)?$/i.test(opened.name)) { const cases = await newerXesCases(opened, controller.signal, more); if (!controller.signal.aborted) { given = null; readBeside.set(data, { file: next, newer: cases, table: null, more }); setNewer(cases); } return; }
      const found = await newerTableCases(opened, columns, controller.signal, more);
      if (controller.signal.aborted) return;
      given = null;
      if (typeof found === "string") setError(`${next.name} ${found}.`); else { readBeside.set(data, { file: next, newer: found.cases, table: found, more }); setTable(found); setNewer(found.cases); }
    } catch (cause) { if (!controller.signal.aborted) { given = null; setError(`${next.name} cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`); } }
  };
  useEffect(() => { if (given?.against === own) void read(given.file); }, []);
  // A rule set since the file was read may ask for a column that was passed over.
  const has = newer ? readBeside.get(data)?.more ?? NONE : NONE, enough = more.every((id) => has.includes(id));
  useEffect(() => { if (newer && file && !enough) void read(file); }, [newer, file, enough]);
  const roles = table?.roles, few = data.event_count < SLICED_EVENTS && (newer?.length ?? 0) < SLICED_EVENTS / 4;
  const found = useSliced(function* () { return newer && ready ? yield* newerOdditySlices(newer, data, traces) : null; }, [newer, ready, data, traces], few);
  const times = useSliced(function* () { return newer && ready ? yield* newerTimesSlices(newer, data, traces, measure) : null; }, [newer, ready, data, traces, measure], few);
  // Round QT: which of them take far longer as a whole; `slow.found` is null where the open log cannot say what is long.
  const slow = useSliced(function* () { return newer && ready && enough ? { found: yield* newerSlowSlices(newer, has, data, traces, measure, clock) } : null; }, [newer, ready, enough, has, data, traces, measure, clock], few);
  const kept = useSliced(function* () { return newer && ready && set && enough ? yield* newerKeptSlices(newer, has, data, traces, { rules, targets, measure, clock, words }) : null; }, [newer, ready, set, enough, has, data, traces, rules, targets, measure, clock, words], few);
  // Round QU: what the cases of each list have in common, one list after another.
  const lists = useMemo(() => { if (!found || !times || !slow || set && !kept) return null;
    const { cases, reasons } = slow.found ?? { cases: [], reasons: [] }, all = (ids: Iterable<string>): NewerGroup => ({ ids });
    const there = slow.found?.there;
    return { odd: found.kinds.slice(0, KINDS).map(({ oddity, ids }): NewerGroup => ({ ids, deed: oddity })), oddAll: [all(found.odd.map(({ id }) => id))],
      slow: [...reasons.map((reason, at) => ({ ...all(cases.filter(({ why }) => why === reason).map(({ id }) => id)), there: there?.reasons[at] })), { ...all(cases.map(({ id }) => id)), there: there?.all }],
      there: [all(times.there.map(({ id }) => id))], kept: (kept?.each ?? []).map(({ broke, held, there: before, deed }): NewerGroup => ({ ids: broke, beside: held, there: before, deed: deed ?? undefined })) };
  }, [found, times, slow, kept, set]);
  const shares = useSliced(function* () {
    if (!lists || !newer) return null;
    const joined = yield* newerJoinedSlices(newer, has, data, traces, clock), out: NewerShares = { ...NO_SHARES }, names = data.activities.map(({ name }) => name);
    const open = function* () { return (yield* logCasesSlices(traces, names)).table; };
    for (const list of Object.keys(lists) as (keyof NewerShares)[]) out[list] = yield* newerSharedSlices(joined, lists[list], open);
    return out;
  }, [lists, newer, has, data, traces, clock], few);
  const [opened, setOpened] = useState<{ table: string; id: string } | null>(null), nameOf = useCaseName(), one = useMemo(() => opened && newer?.find(({ id }) => id === opened.id) || null, [opened, newer]);
  const caseRow: CaseRow = (table, id, cells) => { const open = opened?.table === table && opened.id === id; return <Fragment key={id}>
    <tr><td><button type="button" className="case-link" aria-expanded={open} title={open ? "Hide its steps" : `Show the steps of case ${id}`} onClick={() => setOpened(open ? null : { table, id })}>{nameOf(id) || "(empty ID)"}</button></td>{cells.map((cell, at) => <td key={at}>{cell}</td>)}</tr>
    {open && one && ready && <tr className="timing-why-row"><td colSpan={cells.length + 1}><CaseSteps key={id} one={one} columns={has} data={data} traces={traces} measure={measure} clock={clock} words={words} own={own} until={times?.until ?? NaN} small={few} /></td></tr>}
  </Fragment>; };
  const sharedLines = (): SharedLine[] => {
    const line = (what: string, cases: number, shared: NewerShare | null | undefined): SharedLine[] => shared ? [{ what, cases, shared }] : [], slowOnes = slow?.found, reasons = slowOnes?.reasons ?? [];
    return [...line("Take far longer", slowOnes?.cases.length ?? 0, shares?.slow?.[reasons.length]), ...reasons.flatMap((reason, at) => line(`Take far longer: ${newerReasonWords(reason, slowOnes!.names, own, words)}`, reason.cases.length, shares?.slow?.[at])),
      ...(kept?.each ?? []).flatMap(({ words: rule, broke }, at) => line(`Not kept: ${rule}`, broke.length, shares?.kept?.[at])),
      ...line("Something new about them", found?.odd.length ?? 0, shares?.oddAll?.[0]), ...(found?.kinds ?? []).flatMap(({ oddity, cases }, at) => line(`New: ${oddityWords(oddity)}`, cases, shares?.odd?.[at])),
      ...line("Long at a step", times?.there.length ?? 0, shares?.there?.[0])];
  };
  const parts = partsOf(own), told = shares ?? NO_SHARES;
  // Round QV: what is unusual stands first, once all of it is known, and can be passed on.
  const all: NewerAll | null = found && file && times && slow && shares && (!set || kept) ? { file: file.name, own, found, kept: set ? kept : null, slow: slow.found, times, shares, words } : null;
  // Round QW: and is known of the newer file when that is opened by itself.
  useEffect(() => { if (all) keepHeld(all, nameOf); }, [found, file, times, slow, shares, kept, set]); // eslint-disable-line react-hooks/exhaustive-deps
  const unusual = all && unusualIn(all), base = file ? `${file.name.replace(/\.[^.]+$/, "")} - new beside ${own.replace(/\.[^.]+$/, "")}` : "";
  const held = found && found.cases > 0 && !found.strange && <section key="kept" className="panel">
    <div className="panel-head"><h2>{parts.kept}</h2>{set && working && <span className="panel-meta">In working hours</span>}</div>
    <div className="another-file">
      {!set ? <p>None are set. Say <a href="#/view/rules">on Rules</a> what every case should keep, or <a href="#/view/timing">on Timing</a> how long it may take, and the newer cases are held to it here.</p> : !kept ? <p role="status">Holding the cases against them…</p> : <>
        <p role="status"><Runs said={keptHead(kept, found.cases, own)} /></p>
        <ul className="split-steps">{kept.each.map((each, at) => <li key={each.words}><Runs said={keptSaid(each, own, told.kept[at])} /></li>)}</ul>
        {kept.broken.length > 0 && <CardRows><table className="activity-table"><thead><tr><th>Case</th><th>What it does not keep</th><th>Last step</th></tr></thead><tbody>
          {kept.broken.slice(0, breaking).map(({ id, what, last }) => caseRow("kept", id, [what.map(({ words: rule, how }) => <span key={rule} className="newer-kept">{rule}: {how}</span>), last]))}
        </tbody></table></CardRows>}
        {kept.broken.length > breaking && <div className="query-actions"><button type="button" className="btn-ghost" onClick={() => setBreaking(breaking + 100)}>Show more</button></div>}
      </>}
    </div>
  </section>;
  return <>
    <section className="panel">
      <div className="panel-head"><h2>Newer events against this log</h2><span className="panel-meta">{own}</span></div>
      <div className="another-file">
        {!newer && <p>Choose a later export of the same process. Its cases are held against what the cases of {own} do: steps it does not have, steps that never follow each other there, cases and steps that take longer than they did, and the rules and targets set on it. Cases that had begun before go on where {own} left them.</p>}
        <div className="query-actions"><label className={file ? "btn-ghost stream-file" : "btn-open stream-file"}><input type="file" accept={LOG_FILE_ACCEPT} aria-label="A file of newer events" disabled={busy} onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ""; if (next) void read(next); }} />Choose a file</label>{file && <span>{file.name}{found && found.cases > 0 && `: ${number(found.cases)} cases, ${number(found.events)} events`}</span>}</div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {file && !newer && !error && <p role="status">Reading {file.name}…</p>}
        {newer && !ready && <TraceLoadNote load={load} cases={data.trace_count} />}
      </div>
    </section>
    {found && found.cases > 0 && !found.strange && <section className="panel newer-unusual">
      <div className="panel-head"><h2>What is unusual</h2></div>
      <div className="another-file">
        {!unusual || !all ? <p role="status">Holding {number(found.cases)} cases against those of {own}…</p> : <>
          <p role="status"><Runs said={unusualHead(unusual, found.cases, own)} /></p>
          {unusual.lines.length > 0 && <ul className="split-steps">{unusual.lines.map(({ part, said }) => <li key={plainText(said)}><Runs said={said} /> <button type="button" className="link-button" title={`To “${part}”`} onClick={() => openAtPart(part)}>Show</button></li>)}</ul>}
        </>}
        <div className="query-actions">
          {all && unusual && unusual.lines.length > 0 && <>
            <WordButton all={all} nameOf={nameOf} file={base} />
            {unusual.cases > 0 && <TableExport copy={false} names={{ excel: "These cases as Excel" }} file={base} label="the cases with something new, those that take far longer, those that break a rule or miss a target, and those at a step for unusually long" tables={() => newerTables(all.found, all.times.there, own, [...sharedTables(sharedLines(), own), ...all.slow ? slowNowTables(all.slow, own, words, working) : [], ...all.kept ? keptTables(all.kept, own) : []])} />}
          </>}
          {onAdd && file && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onAdd([file])}>Open both as one log</button>}
          {onOpen && file && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onOpen(file)} title={`${file.name} by itself, as another log`}>Open the newer file</button>}
        </div>
      </div>
    </section>}
    {found && <section className="panel">
      <div className="panel-head"><h2>{parts.odd}</h2></div>
      <div className="another-file">
        {found.strange ? <><p className="error-banner" role="note">None of the steps in {file?.name} is a step of {own}{found.kinds.length > 0 && `: it has ${found.kinds.slice(0, 3).map(({ oddity }) => `“${shortened(oddity.step)}”`).join(", ")}`}. It may be of another process, or its steps are in another column.</p>{roles && <p>Read with case from “{shortened(roles.caseColumn ?? "")}” and step from “{shortened(roles.activityColumn ?? "")}”.</p>}</> : !found.cases ? <p className="error-banner" role="note">{table ? <>{file?.name} has no columns that could be the case and its step. Its header names {table.names.slice(0, 8).join(", ")}.</> : <>{file?.name} has no case with a step in it.</>}</p> : <>
          <p role="status"><Runs said={oddHead(found, own)} /></p>
          {roles && <p>Read with case from “{roles.caseColumn}”, step from “{roles.activityColumn}”{roles.timestampColumn && ` and time from “${roles.timestampColumn}”`}.</p>}
          {found.odd.length > 1 && <ul className="split-steps">{found.kinds.slice(0, KINDS).map((kind, at) => <li key={oddityWords(kind.oddity)}><Runs said={kindSaid(kind, told.odd[at], own)} /></li>)}{found.kinds.length > KINDS && <li>and {number(found.kinds.length - KINDS)} more</li>}</ul>}
          {!told.odd.some(Boolean) && told.oddAll[0] && <p><Runs said={sharedSaid(told.oddAll[0], own)} /></p>}
          {found.odd.length > 0 && <CardRows><table className="activity-table"><thead><tr><th>Case</th><th>What is new about it</th><th>Last step</th></tr></thead><tbody>
            {found.odd.slice(0, shown).map(({ id, oddities, last }) => caseRow("odd", id, [oddities.slice(0, 3).map(oddityWords).join("; ") + (oddities.length > 3 ? ` and ${oddities.length - 3} more` : ""), last]))}
          </tbody></table></CardRows>}
          {found.odd.length > shown && <div className="query-actions"><button type="button" className="btn-ghost" onClick={() => setShown(shown + 100)}>Show more</button></div>}
        </>}
      </div>
    </section>}
    {set && held}
    {found && found.cases > 0 && !found.strange && <section className="panel">
      <div className="panel-head"><h2>{parts.longer}</h2>{working && <span className="panel-meta">In working hours</span>}</div>
      <div className="another-file">
        {!slow ? <p role="status">Looking for cases that take far longer than those of {own}…</p> : slow.found && <SlowNow found={slow.found} shares={told} own={own} words={words} shown={longest} onMore={() => setLongest(longest + 100)} caseRow={caseRow} />}
        {!times ? <p role="status">Holding the times against those of {own}…</p> : <>
          {times.waits > 0 && <h3>{parts.times}</h3>}
          {times.longer.length ? <ul className="split-steps">{times.longer.slice(0, LINES).map((one) => <li key={`${one.from}\u0000${one.step}`}><Runs said={longerSaid(one, own, words)} /></li>)}{times.longer.length > LINES && <li>and {number(times.longer.length - LINES)} more steps</li>}</ul>
            : <p role="status">{times.waits ? `No step typically comes later after the one before it than in ${own}.` : newer?.some(({ at }) => at.some((time) => !Number.isNaN(time))) && times.until === -Infinity ? `Every event of ${file?.name} is in ${own} already.` : `${file?.name} has no times to hold against those of ${own}.`}</p>}
          {times.there.length > 0 && <>
            <p><Runs said={thereSaid(times, own)} /></p>
            {told.there[0] && <p><Runs said={sharedSaid(told.there[0], own)} /></p>}
            <CardRows><table className="activity-table"><thead><tr><th>Case</th><th>Last step</th><th>There for</th><th>95% went on within</th></tr></thead><tbody>
              {times.there.slice(0, waiting).map(({ id, step, seconds, usual }) => caseRow("there", id, [step, words(seconds), words(usual)]))}
            </tbody></table></CardRows>
            {times.there.length > waiting && <div className="query-actions"><button type="button" className="btn-ghost" onClick={() => setWaiting(waiting + 100)}>Show more</button></div>}
          </>}
        </>}
      </div>
    </section>}
    {!set && held}
  </>;
}
