import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CsvOptions } from "../api";
import { ruleReady, useCaseRules } from "../case-rules";
import { caseTargets, useCaseTargets } from "../case-target";
import { clockText, type LogClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { newerCaseSlices } from "../newer-case";
import { newerOdditySlices, newerTableCases, newerTables, newerTimesSlices, newerXesCases, oddityWords, type NewerCase, type NewerTable } from "../newer-events";
import { newerReasonWords, newerSlowSlices, oftenerFar, slowCaseWords, slowNowTables, type NewerSlow } from "../newer-slow";
import { columnsToKeep, keptTables, newerJoinedSlices, newerKeptSlices, type KeptNow } from "../newer-kept";
import { newerSharedSlices, sharedTables, shareRest, withTelling, type NewerGroup, type NewerShare, type SharedLine } from "../newer-shared";
import { openableLogFile, shownLogName } from "../opened-log-file";
import { shareText } from "../share-words";
import { SLICED_EVENTS } from "../slices";
import type { MineraExport, Trace } from "../types";
import { CardRows } from "./CardRows";
import { sentence } from "./CaseBeside";
import { useCaseName, useOpenCase } from "./CaseLink";
import { useDurations } from "./CasesLike";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { LOG_FILE_ACCEPT } from "./ui";
import { useSliced } from "./useSliced";

const number = (value: number) => value.toLocaleString("en-US");
const shortened = (text: string) => text.length > 60 ? `${text.slice(0, 57)}…` : text;
const NONE: readonly string[] = [], PAGE = 10, WAITING = 10, LINES = 6, STEPS = 100, KINDS = 8;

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

/** Round QU: what many of the cases a line speaks of have in common, behind it. */
const Shared = ({ share, step, beside }: { share: NewerShare | null | undefined; step?: string; beside?: string }) => share ? <> <strong>{sentence(share.words)}</strong>{shareRest(share, step, beside)}.</> : null;

/** Round QR: how the newer cases do by one rule or target, and how the open log's did. */
function KeptLine({ kept: { words, rule, toStep, waiting, now, before, missing }, own, share }: { kept: KeptNow; own: string; share?: NewerShare | null }) {
  const told = now.met + now.missed, there = before.met + before.missed, which = rule ? "it is about" : toStep ? "that got there" : "that are done", one = now.missed === 1;
  const beside = there > 0 && (before.missed ? `in ${own} ${shareText(before.missed, there)}` : `none in ${own}`);
  if (missing !== null) return <li>{words}: neither {own} nor the newer file has {missing}.</li>;
  return <li>{words}: {!told ? waiting ? "" : `no newer case ${rule ? "it is about" : toStep ? "got there" : "is done"} yet.`
    : now.missed ? <>{now.met ? <><strong>{number(now.missed)}</strong> of the {number(told)} cases</> : one ? "the one case" : <>all <strong>{number(told)}</strong> cases</>} {now.met || !one ? which : which.replace("that are", "that is")} {rule ? one ? "breaks it" : "break it" : one ? "was late" : "were late"} ({shareText(now.missed, told)}{beside && `, ${beside}`}){waiting ? ", and " : "."}</>
      : <>{told === 1 ? `the one case ${which.replace("that are", "that is")} ${rule ? "keeps it" : "was in time"}` : `all ${number(told)} cases ${which} ${rule ? "keep it" : "were in time"}`}{before.missed > 0 && ` (${beside} ${rule ? "broke it" : "were late"})`}{waiting ? ", but " : "."}</>}
    {waiting > 0 && <><strong>{number(waiting)}</strong> {told > 0 && now.missed ? "more " : waiting === 1 ? "case " : "cases "}{waiting === 1 ? "is" : "are"} not there yet and over the time.</>}<Shared share={share} beside={rule ? "those that keep it" : "those in time"} /></li>;
}
/** "break a rule or miss a target". */
const against = (each: readonly KeptNow[], one: boolean) => [...each.some(({ rule }) => rule) ? [one ? "breaks a rule" : "break a rule"] : [], ...each.some(({ rule }) => !rule) ? [one ? "misses a target" : "miss a target"] : []].join(" or ");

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
function SlowNow({ found, shares, own, words, shown, onMore, caseRow }: { found: NewerSlow; /** Of each reason in turn, and of all of them. */ shares: readonly (NewerShare | null)[]; own: string; words: (seconds: number) => string; shown: number; onMore: () => void; caseRow: CaseRow }) {
  const { cases, reasons, names, open, already, limit, median, now, before } = found, one = cases.length === 1;
  return <>
    <h3>Whole cases</h3>
    <p role="status">{cases.length ? <><strong>{number(cases.length)}</strong> {one ? "case takes" : "cases take"} far longer than nearly all of {own} did: over {words(limit)}, where half were over within {words(median)}.</> : `No case takes far longer than those of ${own} did (over ${words(limit)}).`}
      {open > 0 && ` ${open === cases.length ? one ? "It is" : "None of them is" : `${number(open)} of them ${open === 1 ? "is" : "are"}`} ${open === cases.length && !one ? "over yet" : "not over yet"}.`}
      {oftenerFar(found) && ` Of the cases that are over now, ${shareText(now.far, now.over)} took that long, in ${own} ${before.far ? shareText(before.far, before.over) : "none"}.`}
      {already > 0 && ` ${number(already)} ${cases.length ? "more " : ""}had taken that long there already.`}</p>
    {cases.length > 1 && reasons.length > 0 && <ul className="split-steps">{reasons.slice(0, LINES).map((reason, at) => { const line = newerReasonWords(reason, names, own, words); return <li key={line}><strong>{number(reason.cases.length)}</strong> {line}.<Shared share={shares[at]} /></li>; })}</ul>}
    {!reasons.slice(0, LINES).some((_, at) => shares[at]) && shares[reasons.length] && <p><Shared share={shares[reasons.length]} /></p>}
    {cases.length > 0 && <CardRows><table className="activity-table"><thead><tr><th>Case</th><th>Duration</th><th>What made it slow</th><th>Last step</th></tr></thead><tbody>
      {cases.slice(0, shown).map((each) => caseRow("slow", each.id, [`${words(each.seconds)}${each.open ? " so far" : ""}`, sentence(slowCaseWords(each, found, words)), each.last]))}
    </tbody></table></CardRows>}
    {cases.length > shown && <div className="query-actions"><button type="button" className="btn-ghost" onClick={onMore}>Show more</button></div>}
  </>;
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
    return { odd: found.kinds.slice(0, KINDS).map(({ oddity, ids }): NewerGroup => ({ ids, deed: oddity })), oddAll: [all(found.odd.map(({ id }) => id))],
      slow: [...reasons.map((reason) => all(cases.filter(({ why }) => why === reason).map(({ id }) => id))), all(cases.map(({ id }) => id))],
      there: [all(times.there.map(({ id }) => id))], kept: (kept?.each ?? []).map(({ broke, held }): NewerGroup => ({ ids: broke, beside: held })) };
  }, [found, times, slow, kept, set]);
  const shares = useSliced(function* () {
    if (!lists || !newer) return null;
    const joined = yield* newerJoinedSlices(newer, has, data, traces, clock), out: Partial<Record<keyof typeof lists, (NewerShare | null)[]>> = {};
    for (const list of Object.keys(lists) as (keyof typeof lists)[]) out[list] = yield* newerSharedSlices(joined, lists[list]);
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
  const held = found && found.cases > 0 && !found.strange && <section key="kept" className="panel">
    <div className="panel-head"><h2>The rules and targets of {own}</h2>{set && working && <span className="panel-meta">In working hours</span>}</div>
    <div className="another-file">
      {!set ? <p>None are set. Say <a href="#/view/rules">on Rules</a> what every case should keep, or <a href="#/view/timing">on Timing</a> how long it may take, and the newer cases are held to it here.</p> : !kept ? <p role="status">Holding the cases against them…</p> : <>
        <p role="status">{kept.broken.length ? <><strong>{number(kept.broken.length)}</strong> of {number(found.cases)} cases {against(kept.each, kept.broken.length === 1)} now and did not in {own}.</> : `None of ${number(found.cases)} cases ${against(kept.each, true)} that did not in ${own} already.`}{kept.already > 0 && ` ${number(kept.already)} did so there already.`}</p>
        <ul className="split-steps">{kept.each.map((each, at) => <KeptLine key={each.words} kept={each} own={own} share={shares?.kept?.[at]} />)}</ul>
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
        <p>Choose a later export of the same process. Its cases are held against what the cases of {own} do: steps it does not have, steps that never follow each other there, cases and steps that take longer than they did, and the rules and targets set on it. Cases that had begun before go on where {own} left them.</p>
        <div className="query-actions"><label className={file ? "btn-ghost stream-file" : "btn-open stream-file"}><input type="file" accept={LOG_FILE_ACCEPT} aria-label="A file of newer events" disabled={busy} onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ""; if (next) void read(next); }} />Choose a file</label>{file && <span>{file.name}</span>}</div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {file && !newer && !error && <p role="status">Reading {file.name}…</p>}
        {newer && !ready && <TraceLoadNote load={load} cases={data.trace_count} />}
      </div>
    </section>
    {found && <section className="panel">
      <div className="panel-head"><h2>What {own} never does</h2><span className="panel-meta">{number(found.cases)} cases · {number(found.events)} events</span></div>
      <div className="another-file">
        {found.strange ? <><p className="error-banner" role="note">None of the steps in {file?.name} is a step of {own}{found.kinds.length > 0 && `: it has ${found.kinds.slice(0, 3).map(({ oddity }) => `“${shortened(oddity.step)}”`).join(", ")}`}. It may be of another process, or its steps are in another column.</p>{roles && <p>Read with case from “{shortened(roles.caseColumn ?? "")}” and step from “{shortened(roles.activityColumn ?? "")}”.</p>}</> : !found.cases ? <p className="error-banner" role="note">{table ? <>{file?.name} has no columns that could be the case and its step. Its header names {table.names.slice(0, 8).join(", ")}.</> : <>{file?.name} has no case with a step in it.</>}</p> : <>
          <p role="status">{found.odd.length ? <><strong>{number(found.odd.length)}</strong> of {number(found.cases)} cases {found.odd.length === 1 ? "does" : "do"} something no case of {own} does.</> : <>All {number(found.cases)} cases keep to what the cases of {own} do.</>}{found.known > 0 && ` ${number(found.known)} of them had begun there.`}</p>
          {roles && <p>Read with case from “{roles.caseColumn}”, step from “{roles.activityColumn}”{roles.timestampColumn && ` and time from “${roles.timestampColumn}”`}.</p>}
          {found.odd.length > 1 && <ul className="split-steps">{found.kinds.slice(0, KINDS).map(({ oddity, cases }, at) => <li key={oddityWords(oddity)}>{oddityWords(oddity)}: {number(cases)} {cases === 1 ? "case" : "cases"}{shares?.odd?.[at] && "."}<Shared share={shares?.odd?.[at]} step={oddity.step} /></li>)}{found.kinds.length > KINDS && <li>and {number(found.kinds.length - KINDS)} more</li>}</ul>}
          {!shares?.odd?.some(Boolean) && shares?.oddAll?.[0] && <p><Shared share={shares.oddAll[0]} /></p>}
          {found.odd.length > 0 && <CardRows><table className="activity-table"><thead><tr><th>Case</th><th>What is new about it</th><th>Last step</th></tr></thead><tbody>
            {found.odd.slice(0, shown).map(({ id, oddities, last }) => caseRow("odd", id, [oddities.slice(0, 3).map(oddityWords).join("; ") + (oddities.length > 3 ? ` and ${oddities.length - 3} more` : ""), last]))}
          </tbody></table></CardRows>}
          <div className="query-actions">
            {found.odd.length > shown && <button type="button" className="btn-ghost" onClick={() => setShown(shown + 100)}>Show more</button>}
            {file && times && slow && shares && (!set || kept) && (found.odd.length > 0 || (slow.found?.cases.length ?? 0) > 0 || times.there.length > 0 || (kept?.broken.length ?? 0) > 0) && <TableExport copy={false} names={{ excel: "These cases as Excel" }} file={`${file.name.replace(/\.[^.]+$/, "")} - new beside ${own.replace(/\.[^.]+$/, "")}`} label="the cases with something new, those that take far longer, those that break a rule or miss a target, and those at a step for unusually long" tables={() => newerTables(found, times.there, own, [...sharedTables(sharedLines()), ...slow.found ? slowNowTables(slow.found, own, words, working) : [], ...kept ? keptTables(kept, own) : []])} />}
            {onAdd && file && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onAdd([file])}>Open both as one log</button>}
            {onOpen && file && <button type="button" className="btn-ghost" disabled={busy} onClick={() => onOpen(file)} title={`${file.name} by itself, as another log`}>Open the newer file</button>}
          </div>
        </>}
      </div>
    </section>}
    {set && held}
    {found && found.cases > 0 && !found.strange && <section className="panel">
      <div className="panel-head"><h2>What takes longer than in {own}</h2>{working && <span className="panel-meta">In working hours</span>}</div>
      <div className="another-file">
        {!slow ? <p role="status">Looking for cases that take far longer than those of {own}…</p> : slow.found && <SlowNow found={slow.found} shares={shares?.slow ?? []} own={own} words={words} shown={longest} onMore={() => setLongest(longest + 100)} caseRow={caseRow} />}
        {!times ? <p role="status">Holding the times against those of {own}…</p> : <>
          {times.waits > 0 && <h3>From step to step</h3>}
          {times.longer.length ? <ul className="split-steps">{times.longer.slice(0, LINES).map(({ from, step, times: often, now, before }) => <li key={`${from}\u0000${step}`}>{from === step ? `“${step}” is done again` : `“${step}” comes`} typically <strong>{words(now)}</strong> after {from === step ? "the time before" : `“${from}”`}, in {own} {words(before)} ({number(often)} times).</li>)}{times.longer.length > LINES && <li>and {number(times.longer.length - LINES)} more steps</li>}</ul>
            : <p role="status">{times.waits ? `No step typically comes later after the one before it than in ${own}.` : newer?.some(({ at }) => at.some((time) => !Number.isNaN(time))) && times.until === -Infinity ? `Every event of ${file?.name} is in ${own} already.` : `${file?.name} has no times to hold against those of ${own}.`}</p>}
          {times.there.length > 0 && <>
            <p><strong>{number(times.there.length)}</strong> {times.there.length === 1 ? "case has" : "cases have"} been at a step for longer than 95% of the cases of {own} ever were before they went on, when the file ends:</p>
            {shares?.there?.[0] && <p><Shared share={shares.there[0]} /></p>}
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
