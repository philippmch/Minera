import { Fragment, useMemo, useState, type ReactNode } from "react";
import { amountText, type ChosenAmount } from "../case-amounts";
import { breaches, brokenMostOften, brokenOverTimeSlices, brokenSentences, ruleColumns, ruleTables, smallShare } from "../broken-rules";
import { brokenWords, byAmount, byItem, listedItems, MOST_RULES, RULE_KINDS, ruleKey, ruleReady, ruleResultSlices, ruleWords, sameRule, TWO_STEPS, useCaseRules, type CaseRule, type RuleKind, type RuleResult, type RuleTest } from "../case-rules";
import { caseTargets, columnLabel, countTarget, OPEN, useCaseTargets } from "../case-target";
import { targetSentence } from "../group-overview";
import { useWorkingHours, workingSchedule } from "../working-hours";
import { calendarSeconds } from "../calendar-seconds";
import type { FlatCases } from "../flat-cases";
import { dataClock, sentenceTime, type LogClock } from "../log-clock";
import { attributeBreakdownSlices, logDateOnly } from "../attribute-breakdown";
import { loadedTraces, useTraces } from "../mine-traces";
import { caseEndingSlices } from "../open-cases";
import { shownLogName } from "../opened-log-file";
import { logCasesSlices, targetsOfLogSlices, type LogCases } from "../over-time";
import { outcomeSlices } from "../log-findings";
import { outcomeShares } from "../outcomes";
import { alwaysKeptSlices, newSuggestions, suggestedRuleSlices, turnedRuleSlices } from "../rule-suggestions";
import { seenWholeSlices } from "../seen-whole";
import { extraStepCases, skippedStepSentence, skippedStepSlices } from "../skipped-steps";
import { casePeriodSlices } from "../log-parts";
import { known, SLICED_EVENTS } from "../slices";
import { dayDuration, longDuration } from "../timing-overview";
import type { MineraExport, Trace } from "../types";
import { useChosenAmount } from "./AmountSelect";
import { CaseLink } from "./CaseLink";
import { NewerLink } from "./NewerEvents";
import { TableExport } from "./TableExport";
import { TraceLoadNote } from "./TraceLoadNote";
import { useSliced } from "./useSliced";
import { ChangeBars } from "./WhatChanged";
import { firstStepsUnknownSlices } from "../under-way";
import { inCaseWords, spoken } from "../spoken";

const count = (value: number) => value.toLocaleString("en-US");
const cases = (value: number) => inCaseWords(`${count(value)} ${value === 1 ? "case" : "cases"}`);
const SHOWN = 10, MORE = 40;

/** The kinds as they are picked: the sentence each starts. */
const KIND_WORDS: Record<RuleKind, string> = {
  before: "A step only after another", people: "Two steps by different people", unlike: "Nothing twice", has: "A step in every case",
  after: "A step after another", never: "Never both of two steps", once: "A step at most once",
  model: "",
};
const KIND_ORDER: readonly RuleKind[] = ["before", "people", "unlike", "has", "after", "never", "once"];
const TEST_WORDS: Record<RuleTest, string> = { is: "is", not: "is not", from: "is at least", below: "is below", holds: "holds", lacks: "does not hold" };
const NEW_RULE: CaseRule = { kind: "before", a: "", b: "" };

type Runs = readonly (string | { b: string })[];
const said = (line: Runs) => line.map((run, index) => typeof run === "string" ? spoken(run) : <strong key={index}>{spoken(run.b)}</strong>);

/** Round LM-C109: rules the cases should keep, those that break them, and rules this log's cases nearly all keep. */
export function RulesView({ data, logSpan, busy, onFilterCases, fileBase, onCompare }: {
  data: MineraExport;
  /** The first and last time (ms) of the log as opened. */
  logSpan?: readonly [number, number] | null;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  fileBase: string;
  /** Round LM-C110: the cases that break a rule beside those that keep it, on Compare. */
  onCompare?: (rule: CaseRule) => void;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready" && traces.length > 0, small = !(data.event_count >= SLICED_EVENTS);
  const names = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]), dateOnly = useMemo(() => ready && logDateOnly(traces, clock), [ready, traces, clock]);
  const duration = dateOnly ? dayDuration : longDuration;
  const [rules, setRules] = useCaseRules(shownLogName(data.dataset));
  const log = useSliced(() => ready ? logCasesSlices(traces, names, logSpan?.[1] ?? null) : known(null), [ready, traces, names, logSpan?.[1]], small);
  // The cases already under way when the log starts: a step they lack may have been done before.
  const cut = useSliced(function* () { return log ? yield* firstStepsUnknownSlices(log.table, (yield* caseEndingSlices(traces, names, logSpan)).open?.start?.ids) : null; }, [log, traces, names, logSpan?.[0], logSpan?.[1]], small);
  const results = useSliced(() => log && cut ? ruleResultSlices(traces, log.table, log.running, rules, cut) : known(null), [log, traces, rules, cut], small);
  const suggested = useSliced(() => log && cut ? suggestedRuleSlices(traces, log.table, log.running, cut) : known(null), [log, traces, cut], small);
  const amount = useChosenAmount(log?.table.amounts);
  // Round LM-C249: a step that is left out now and then, and what comes of it, which "In short" tells and links here.
  const lacking = useSliced(function* () {
    if (!log || !cut) return null;
    const every = yield* skippedStepSlices(yield* seenWholeSlices(log), yield* casePeriodSlices(log.table, clock, calendarSeconds, log.later)), found = every.filter(({ extra }) => !extra);
    const kept = yield* ruleResultSlices(traces, log.table, log.running, found.map(({ step, to }): CaseRule => ({ kind: "before", a: names[step], b: names[to] })), cut);
    return { found: found.map((item, at) => ({ item, result: kept[at] })), extra: every.filter(({ extra }) => extra) };
  }, [log, traces, names, cut, clock], small, "next");
  const without = useMemo(() => lacking && results ? lacking.found.filter(({ result }) => !results.some(({ rule }) => sameRule(rule, result.rule))) : null, [lacking, results]);
  const offered = useMemo(() => suggested && results ? newSuggestions(suggested, results).filter(({ rule }) => !without?.some(({ result }) => sameRule(result.rule, rule))) : null, [suggested, results, without]);
  // Round LM-C192: the order of two steps that the cases with one value take the other way round, which "In short" tells and links here.
  const turned = useSliced(function* () {
    return log && cut ? yield* turnedRuleSlices(traces, log.table, log.running, cut, yield* outcomeSlices({ traces, activities: names, logSpan, breakdowns: yield* attributeBreakdownSlices(traces) })) : null;
  }, [log, traces, names, cut, logSpan?.[0], logSpan?.[1]], small, "next");
  const others = useMemo(() => { const left = turned && offered && results && new Set(newSuggestions(turned.map(({ result }) => result), [...results, ...offered])); return left ? turned.filter(({ result }) => left.has(result)) : null; }, [turned, offered, results]);
  // Round RF: and what no case breaks: that is worth a line, and a rule for the next export.
  const unbroken = useSliced(() => log && cut ? alwaysKeptSlices(traces, log.table, log.running, cut) : known(null), [log, traces, cut], small, "next");
  const always = useMemo(() => unbroken && results ? unbroken.filter(({ rule }) => !results.some((other) => sameRule(other.rule, rule))) : null, [unbroken, results]);
  const [open, setOpen] = useState<string | null>(null);
  // The rule being written, and the one it takes the place of.
  const [draft, setDraft] = useState<{ rule: CaseRule; edits: string | null }>({ rule: NEW_RULE, edits: null });
  const add = (...added: CaseRule[]) => setRules([...rules, ...added.filter((rule) => !rules.some((other) => sameRule(other, rule)))].slice(0, MOST_RULES));
  if (load.status !== "ready") return <section className="panel"><TraceLoadNote load={load} cases={data.trace_count} /></section>;
  if (!log || !cut || !results) return <section className="panel"><p className="empty-note" role="status">Reading the cases…</p></section>;
  const details = (result: RuleResult) => <BrokenCases onCompare={result.kept.met && rules.some((rule) => sameRule(rule, result.rule)) ? onCompare : undefined} key={ruleKey(result.rule)} result={result} traces={traces} table={log.table} clock={clock} dateOnly={dateOnly} duration={duration} amount={amount} busy={busy} small={small} onFilterCases={onFilterCases} fileBase={fileBase} />;
  const toggle = (rule: CaseRule) => { const key = ruleKey(rule); setOpen(open === key ? null : key); };
  const offer = (result: RuleResult, how: ReactNode, broken = true) => { const key = ruleKey(result.rule); return <li key={key}>
    <div className="rule-row">
      <p><strong>{ruleWords(result.rule)}</strong><span>{how}</span></p>
      <span className="rule-actions">
        {broken && <button type="button" className="btn-ghost" aria-expanded={open === key} onClick={() => toggle(result.rule)}>{open === key ? "Hide the cases" : "Show the cases"}</button>}
        <button type="button" className="btn-ghost" disabled={rules.length >= MOST_RULES} aria-label={`Set as a rule: ${ruleWords(result.rule)}`} onClick={() => add(result.rule)}>Set as a rule</button>
      </span>
    </div>
    {open === key && details(result)}
  </li>; };
  // Round QM: an empty form stood above what was found in the log, for somebody who has no rule yet.
  const finds = rules.length === 0 && ((offered?.length ?? 0) > 0 || (others?.length ?? 0) > 0 || (without?.length ?? 0) > 0 || (always?.length ?? 0) > 0);
  const own = <section key="own" className="panel rules-panel reveal" aria-label="Rules of this log">
      <div className="panel-head"><h2>{finds ? "A rule of your own" : "Rules cases should keep"}</h2>
        {results.length > 0 && <TableExport copy={false} file={`${fileBase} - rules`} label="the rules and every case that breaks one" tables={() => ruleTables(results, traces, log.table, clock, duration, amount)} />}</div>
      {results.length === 0 && <p className="empty-note">No rules are set yet. {finds ? "Take over what most cases keep already, above, or write one." : "Write one: a step that must come before another, two steps by different people, nothing twice."} The report then says how many cases keep each rule.</p>}
      {results.length > 0 && <ul className="rule-list">{results.map((result) => {
        const { rule, kept, met, missing, cut: begun } = result, all = kept.met + kept.missed, key = ruleKey(rule), running = met.reduce((sum, did) => sum + Number(did === OPEN), 0);
        return <li key={key} className={missing !== null || !all ? "rule-idle" : kept.missed ? "rule-broken" : "rule-kept"}>
          <div className="rule-row">
            <p><strong>{ruleWords(rule)}</strong>
              <span>{missing !== null ? `${missing} is not among the cases shown.` : !all ? running ? `The ${cases(running)} it is for ${running === 1 ? "is" : "are"} still running.` : "None of the cases shown is one it is for."
                : <>{kept.missed ? <><em>{cases(kept.missed)} {kept.missed === 1 ? "breaks" : "break"} it</em>, {smallShare(kept.missed, all)} of the {count(all)} it is for</> : all === 1 ? "Kept by the one case it is for" : `Kept by all ${cases(all)} it is for`}{running > 0 && `; ${count(running)} still running ${running === 1 ? "is" : "are"} not counted`}{begun > 0 && `; ${count(begun)} already under way when the log starts ${begun === 1 ? "is" : "are"} not counted`}.</>}</span></p>
            <span className="rule-actions">
              {kept.missed > 0 && <button type="button" className="btn-ghost" aria-expanded={open === key} onClick={() => toggle(rule)}>{open === key ? "Hide the cases" : "Show the cases"}</button>}
              <button type="button" className="link-button" aria-label={`Change the rule ${ruleWords(rule)}`} onClick={() => { setDraft({ rule, edits: key }); document.getElementById("rule-kind")?.focus(); }}>Change</button>
              <button type="button" className="link-button" aria-label={`Remove the rule ${ruleWords(rule)}`} onClick={() => { setRules(rules.filter((other) => !sameRule(other, rule))); if (draft.edits === key) setDraft({ rule: NEW_RULE, edits: null }); }}>Remove</button>
            </span>
          </div>
          {open === key && kept.missed > 0 && details(result)}
        </li>;
      })}</ul>}
      {results.length > 0 && <p className="filters-hint">Is there a later export? <NewerLink>Hold its cases to {results.length === 1 ? "this rule" : "these rules"}</NewerLink>.</p>}
      {rules.length < MOST_RULES || draft.edits !== null ? <RuleEditor key={draft.edits ?? "new"} rule={draft.rule} edits={draft.edits !== null} traces={traces} table={log.table} running={log.running} cut={cut} names={names} small={small}
        onChange={(rule) => setDraft({ ...draft, rule })} onCancel={() => setDraft({ rule: NEW_RULE, edits: null })}
        known={rules.filter((other) => ruleKey(other) !== draft.edits)}
        onDone={(rule) => { if (draft.edits === null) add(rule); else setRules(rules.map((other) => ruleKey(other) === draft.edits ? rule : other)); setDraft({ rule: { ...NEW_RULE, kind: rule.kind }, edits: null }); }} />
        : <p className="filters-hint">A log can have {MOST_RULES} rules: remove one to set another.</p>}
      <TargetsBeside log={log} dataset={data.dataset} clock={clock} small={small} />
    </section>;
  const comes = <Fragment key="comes">
    {without !== null && without.length > 0 && <section className="panel rules-panel reveal" aria-label="What comes of leaving a step out">
      <div className="panel-head"><h2>What comes of leaving a step out</h2></div>
      <p className="filters-hint">Cases without the step go on otherwise than those of the same kind that have it:</p>
      <ul className="rule-list">{without.map(({ item, result }) => offer(result, said(skippedStepSentence(item, names))))}</ul>
    </section>}
    {/* Round LM-C263: a step only some cases take, and what it leads to: nothing the others left out, so no rule comes of it. */}
    {lacking !== null && lacking.extra.length > 0 && <section className="panel rules-panel reveal" aria-label="What steps on the way lead to">
      <div className="panel-head"><h2>What steps on the way lead to</h2></div>
      <p className="filters-hint">Cases with a step that only some take go on otherwise than those of the same kind without it:</p>
      <ul className="rule-list">{lacking.extra.map((item) => { const words = extraStepCases(item, names); return <li key={`${item.step} ${item.to} ${item.then}`}><div className="rule-row">
        <p><span>{said(skippedStepSentence(item, names))}</span></p>
        {onFilterCases && item.ids.length < traces.length && <span className="rule-actions"><button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${words}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => traces[index].case_id), true, words)}>Keep only those {count(item.ids.length)}</button></span>}
      </div></li>; })}</ul>
    </section>}
  </Fragment>;
  const keeps = <section key="kept" className="panel rules-panel reveal" aria-label="Rules most cases keep">
      <div className="panel-head"><h2>What most cases keep already</h2>
        {offered && offered.length > 1 && rules.length + offered.length <= MOST_RULES && <button type="button" className="btn-ghost" onClick={() => add(...offered.map(({ rule }) => rule))}>Set all {offered.length} as rules</button>}</div>
      {!offered || !offered.length && !others ? <p className="empty-note" role="status">Looking for rules…</p>
        : !offered.length && !others?.length ? <p className="empty-note">{suggested!.length || turned!.length ? "All that stood out are among the rules above." : always?.length ? "Nothing that a few cases break: what stands below is kept by every one." : "Nothing stands out: no order of steps, approval or document number that nearly all cases keep to and a few do not."}</p>
        : <>
          {offered.length > 0 && <><p className="filters-hint">Found in this log: nearly every case keeps to these, a few do not. Set those that are meant as rules.</p>
            <ul className="rule-list">{offered.map((result) => { const { kept } = result; return offer(result, <><em>{cases(kept.missed)} {kept.missed === 1 ? "does" : "do"} not</em>, {smallShare(kept.missed, kept.met + kept.missed)} of {count(kept.met + kept.missed)}.</>); })}</ul></>}
          {others !== null && others.length > 0 && <><p className="filters-hint">{offered.length ? "And kept" : "Kept"} by most cases, but often not by those of one kind:</p>
            <ul className="rule-list">{others.map(({ result, item }) => { const { kept } = result, [own, rest] = outcomeShares(item, true); return offer(result, <><em>{cases(kept.missed)} do not</em>, {smallShare(kept.missed, kept.met + kept.missed)} of {count(kept.met + kept.missed)}: {own.toLowerCase()} of those with {item.label}, {rest} of the others.</>); })}</ul></>}
        </>}
    </section>;
  const unbrokenOnes = always !== null && always.length > 0 && <section key="always" className="panel rules-panel reveal" aria-label="Rules every case keeps">
      <div className="panel-head"><h2>What every case keeps</h2>
        {always.length > 1 && rules.length + always.length <= MOST_RULES && <button type="button" className="btn-ghost" onClick={() => add(...always.map(({ rule }) => rule))}>Set all {always.length} as rules</button>}</div>
      <p className="filters-hint">No case breaks these. Set those that matter: the report then says that they are kept, and a later export is held to them.</p>
      <ul className="rule-list">{always.map((result) => offer(result, `Kept by all ${cases(result.kept.met)} it is for.`, false))}</ul>
    </section>;
  return <>{finds ? [keeps, unbrokenOnes, comes, own] : [own, comes, keeps, unbrokenOnes]}</>;
}

/** Round LM-C117: how long cases may take is set on Timing, as a target; who looks for it among the rules finds what is set and the way there. */
function TargetsBeside({ log, dataset, clock, small }: { log: LogCases; dataset: string; clock: LogClock; small: boolean }) {
  const [settings] = useCaseTargets(shownLogName(dataset)), [working] = useWorkingHours();
  const schedule = useMemo(() => workingSchedule(working, clock), [working, clock]), targets = useMemo(() => caseTargets(settings, schedule), [settings, schedule]);
  const results = useSliced(() => targetsOfLogSlices(log, targets, schedule?.measure ?? calendarSeconds), [log, targets, schedule], small);
  if (!targets.length) return <p className="filters-hint">How long a case, or the way from one step to another, may take is a target: <a href="#/view/timing">set one on Timing</a>.</p>;
  const said = (results ?? []).flatMap((result) => { const line = targetSentence(countTarget(result), result.target); return line ? [{ id: result.target.id, line }] : []; });
  return <div className="rule-targets"><p className="filters-hint">And in time, by the targets <a href="#/view/timing">set on Timing</a>:</p>
    {said.length > 0 && <ul className="compare-sentences">{said.map(({ id, line }) => <li key={id}>{line.map((run, index) => typeof run === "string" ? spoken(run) : <strong key={index}>{spoken(run.b)}</strong>)}</li>)}</ul>}</div>;
}

/** The cases that break a rule: what they have in common, since when, and each of them. */
function BrokenCases({ onCompare, result, traces, table, clock, dateOnly, duration, amount, busy, small, onFilterCases, fileBase }: {
  onCompare?: (rule: CaseRule) => void; result: RuleResult; traces: readonly Trace[]; table: FlatCases; clock: LogClock; dateOnly: boolean; duration: (seconds: number) => string; amount: ChosenAmount | null; busy?: boolean; small: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void; fileBase: string;
}) {
  const { rule, broken } = result, words = ruleWords(rule);
  const often = useMemo(() => brokenMostOften(result, traces, table), [result, traces, table]);
  const over = useSliced(() => brokenOverTimeSlices(result, table, clock), [result, table, clock], small);
  const found = useMemo(() => breaches(result, traces, table, duration), [result, traces, table, duration]);
  const [largest, setLargest] = useState(false), [shown, setShown] = useState(SHOWN);
  const worth = amount ? broken.reduce((sum, index) => Number.isNaN(amount.values[index]) ? sum : sum + amount.values[index], 0) : 0, carried = amount !== null && broken.some((index) => !Number.isNaN(amount.values[index]));
  const order = useMemo(() => !largest || !amount ? found : [...found].sort((x, y) => (Number.isNaN(amount.values[y.index]) ? -Infinity : amount.values[y.index]) - (Number.isNaN(amount.values[x.index]) ? -Infinity : amount.values[x.index])), [found, largest, amount]);
  const lines = brokenSentences(result, often, over), people = rule.kind !== "people" && found.some(({ who }) => who), timed = found.some(({ at }) => !Number.isNaN(at));
  const ids = () => broken.map((index) => table.ids[index]);
  return <div className="rule-cases">
    {(lines.length > 0 || over) && <div className="rule-why">
      {over && <ChangeBars since={over.since ?? over.periods.length} values={over.periods.map(({ name, cases: all, broken }) => ({ label: `${name}: ${broken ? `${count(broken)} of ${cases(all)} (${smallShare(broken, all)})` : `none of ${cases(all)}`}`, value: broken / all, counted: true }))} />}
      {lines.length > 0 && <ul className="compare-sentences">{lines.map((line, index) => <li key={index}>{said(line)}</li>)}</ul>}
    </div>}
    {carried && <p className="filters-hint">{amount.label} of {inCaseWords("these cases")}: <strong>{amountText(worth)}</strong> in all.</p>}
    <div className="query-actions">
      {onFilterCases && broken.length < traces.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${brokenWords(rule)}, on every view`} onClick={() => onFilterCases(ids(), true, brokenWords(rule))}>Keep only {broken.length === 1 ? "this case" : `these ${count(broken.length)}`}</button>}
      {onFilterCases && broken.length < traces.length && <button type="button" className="btn-ghost" disabled={busy} title={`Leave out the ${brokenWords(rule)}, on every view`} onClick={() => onFilterCases(ids(), false, brokenWords(rule))}>Leave {broken.length === 1 ? "it" : "them"} out</button>}
      {onCompare && <button type="button" className="btn-ghost" title="These cases beside those that keep the rule: what kind of cases they are, how long they take, what each does" onClick={() => onCompare(rule)}>Compare with those that keep it</button>}
      {carried && broken.length > 1 && <button type="button" className="btn-ghost" aria-pressed={largest} onClick={() => setLargest(!largest)}>{largest ? "Latest first" : `Largest ${amount.label} first`}</button>}
      <TableExport file={`${fileBase} - ${brokenWords(rule).replace(/[“”]/gu, "").replace(/[\\/:*?"<>|]/gu, "_").slice(0, 100)}`} label={`the ${brokenWords(rule)}`} shows={`The ${brokenWords(rule)}.`} tables={() => ruleTables([result], traces, table, clock, duration, amount).slice(1)} />
    </div>
    <div className="query-table-wrap"><table className="activity-table" aria-label={`The cases that break the rule ${words}`}>
      <thead><tr><th>Case</th><th>What happened</th>{timed && <th>When</th>}{people && <th>Who</th>}{carried && <th className="rule-number">{amount.label}</th>}</tr></thead>
      <tbody>{order.slice(0, shown).map(({ index, what, at, who }) => <tr key={index}><td><CaseLink id={table.ids[index]} from={`the ${brokenWords(rule)}, on Rules`} /></td><td>{what}</td>
        {timed && <td>{Number.isNaN(at) ? "" : sentenceTime(clock, at, dateOnly)}</td>}{people && <td>{who}</td>}{carried && <td className="rule-number">{Number.isNaN(amount.values[index]) ? "–" : amountText(amount.values[index])}</td>}</tr>)}</tbody></table></div>
    {order.length > shown && <p className="filters-hint">and {count(order.length - shown)} more <button type="button" className="link-button" onClick={() => setShown(shown + MORE)}>Show more</button></p>}
  </div>;
}

/** A rule in the making, as a sentence with its steps, and how many cases would keep it. */
function RuleEditor({ rule, edits, traces, table, running, cut, names, small, known: others, onChange, onDone, onCancel }: {
  rule: CaseRule; edits: boolean; traces: readonly Trace[]; table: FlatCases; running: Uint8Array; cut: readonly string[]; names: readonly string[]; small: boolean; known: readonly CaseRule[];
  onChange: (rule: CaseRule) => void; onDone: (rule: CaseRule) => void; onCancel: () => void;
}) {
  const steps = useMemo(() => [...new Set(names)].sort((x, y) => x.localeCompare(y)), [names]), columns = useMemo(() => ruleColumns(traces), [traces]);
  const people = useMemo(() => traces.some((trace) => trace.events.some((event) => event.resource)), [traces]);
  const complete = ruleReady(rule), twice = complete && others.some((other) => sameRule(other, rule));
  const preview = useSliced(() => complete ? ruleResultSlices(traces, table, running, [rule], cut) : known(null), [complete ? ruleKey(rule) : "", traces, table, running, cut], small)?.[0];
  const step = (place: "a" | "b", label: string) => <select aria-label={label} className="target-step" value={rule[place]} onChange={(event) => onChange({ ...rule, [place]: event.target.value })}>
    <option value="">pick a step</option>{rule[place] && !steps.includes(rule[place]) && <option value={rule[place]}>{rule[place]} (not among these cases)</option>}{steps.map((name) => <option key={name} value={name}>{name}</option>)}</select>;
  const picked = rule.columns ?? [], left = columns.filter(({ id }) => !picked.includes(id));
  const columnSelect = (value: string, place: number, label: string) => <select key={place} aria-label={label} className="target-step" value={value} onChange={(event) => onChange({ ...rule, columns: event.target.value ? [...picked.slice(0, place), event.target.value, ...picked.slice(place + 1)] : picked.filter((_, at) => at !== place) })}>
    <option value="">{place ? "nothing else" : "pick a column"}</option>{value && <option value={value}>{columnLabel(value)}</option>}{left.map(({ id, label: name }) => <option key={id} value={id}>{name}</option>)}</select>;
  const { when } = rule, known20 = when && table.columns?.get(when.column), numbers = when && (table.amounts?.columns.some((column) => column.id === when.column) ?? false);
  const pickWhen = (column: string) => { const { when: _when, ...rest } = rule, few = table.columns?.get(column), number = table.amounts?.columns.some((item) => item.id === column), lists = column && !number ? listedItems(traces, column) : null;
    onChange(column ? { ...rest, when: lists ? { column, test: "holds", value: "", list: lists.list } : { column, test: number && !(few && few.values.length < 5) ? "from" : "is", value: "" } } : rest); };
  // Round LM-C193: "Labels is laptop" is only those with no other label: of lists one item is asked for.
  const listed = useMemo(() => when ? listedItems(traces, when.column) : null, [traces, when?.column]);
  const testWith = (test: RuleTest) => { const { list: _list, ...own } = when!; onChange({ ...rule, when: { ...own, test, ...(byItem(test) ? { list: when!.list ?? listed?.list } : {}) } }); };
  const offered = when && byItem(when.test) ? listed?.items ?? [] : when && !byAmount(when.test) ? known20?.values : undefined;
  const missed = preview?.kept.missed ?? 0, all = missed + (preview?.kept.met ?? 0);
  return <form className="rule-editor" aria-label={edits ? "Change the rule" : "Add a rule"} onSubmit={(event) => { event.preventDefault(); if (complete && !twice) onDone(rule); }}>
    <div className="timing-working-hours">
      <label htmlFor="rule-kind">{edits ? "Change the rule" : "Add a rule"}</label>
      <select id="rule-kind" value={rule.kind} onChange={(event) => { const kind = event.target.value as RuleKind; onChange({ kind, a: kind === "unlike" ? "" : rule.a, b: TWO_STEPS.has(kind) ? rule.b : "", ...(kind === "unlike" ? { columns: picked } : {}), ...(when ? { when } : {}) }); }}>
        {KIND_ORDER.filter((kind) => RULE_KINDS.includes(kind) && (kind !== "people" || people || rule.kind === kind) && (kind !== "unlike" || columns.length > 0 || rule.kind === kind)).map((kind) => <option key={kind} value={kind}>{KIND_WORDS[kind]}</option>)}</select>
    </div>
    <div className="timing-working-hours rule-sentence">
      {rule.kind === "before" && <>{step("b", "The step that has to wait")}<span>only after</span>{step("a", "The step that comes first")}</>}
      {rule.kind === "has" && <><span>Every case has</span>{step("a", "The step every case has")}</>}
      {rule.kind === "after" && <><span>After</span>{step("a", "The step that is followed")}<span>comes</span>{step("b", "The step that follows")}</>}
      {rule.kind === "people" && <>{step("a", "The first of the two steps")}<span>and</span>{step("b", "The other of the two steps")}<span>by different people</span></>}
      {rule.kind === "never" && <><span>Never both</span>{step("a", "The first of the two steps")}<span>and</span>{step("b", "The other of the two steps")}</>}
      {rule.kind === "once" && <>{step("a", "The step done at most once")}<span>at most once</span></>}
      {rule.kind === "unlike" && <><span>No two cases with the same</span>{[...picked, ...(picked.length < 4 && left.length ? [""] : [])].map((value, place) => <span key={place} className="rule-column">{place > 0 && "and "}{columnSelect(value, place, place ? `And the same, column ${place + 1}` : "The column that must differ")}</span>)}</>}
      {columns.length > 0 && <label>for{" "}<select aria-label="Which cases the rule is for" className="target-step" value={when?.column ?? ""} onChange={(event) => pickWhen(event.target.value)}>
        <option value="">all cases</option><optgroup label="Only the cases whose">{when && !columns.some(({ id }) => id === when.column) && <option value={when.column}>{columnLabel(when.column)}</option>}{columns.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</optgroup></select></label>}
      {when && <>
        <select aria-label={`How ${columnLabel(when.column)} is compared`} value={when.test} onChange={(event) => testWith(event.target.value as RuleTest)}>
          {([...(listed || byItem(when.test) ? ["holds", "lacks"] as const : []), "is", "not", ...(numbers || byAmount(when.test) ? ["from", "below"] as const : [])] as const).map((test) => <option key={test} value={test}>{TEST_WORDS[test]}</option>)}</select>
        {offered
          ? <select aria-label={`Value of ${columnLabel(when.column)}`} className="target-step" value={when.value} onChange={(event) => onChange({ ...rule, when: { ...when, value: event.target.value } })}>
            <option value="">pick a value</option>{when.value && !offered.includes(when.value) && <option value={when.value}>{when.value} (not among these cases)</option>}{offered.map((value) => <option key={value} value={value}>{value}</option>)}</select>
          : <input type="text" className="target-amount" aria-label={`Value of ${columnLabel(when.column)}`} inputMode={byAmount(when.test) ? "decimal" : undefined} value={when.value} placeholder={byAmount(when.test) ? "such as 10000" : "value"} onChange={(event) => onChange({ ...rule, when: { ...when, value: event.target.value } })} />}
      </>}
      <button type="submit" className="btn-ghost" disabled={!complete || twice}>{edits ? "Change it" : "Add"}</button>
      {edits && <button type="button" className="link-button" onClick={onCancel}>Leave it as it is</button>}
    </div>
    {twice ? <p className="filters-hint" role="status">This rule is set already.</p>
      : preview && <p className="filters-hint" role="status">{!all ? "None of the cases shown is one this rule is for." : missed ? `${cases(missed)} of the ${count(all)} it is for would break it (${smallShare(missed, all)}).` : all === 1 ? "The one case it is for keeps it." : `All ${cases(all)} it is for keep it.`}</p>}
  </form>;
}
