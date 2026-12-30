import { useMemo, useState } from "react";
import { kindsBesideSlices, kindsOf, longerWords, staysAt, whereLonger } from "../case-beside";
import { calendarSeconds } from "../calendar-seconds";
import { caseSpanSlices } from "../case-groups";
import { alikeFacts, alikeSlices, apartFrom, askedCase, endingWords, firstToAsk, LEAST_ALIKE } from "../like-case";
import { dataClock, timeLike } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { logCasesSlices } from "../over-time";
import { SLICED_EVENTS } from "../slices";
import { durationWords } from "../duration-words";
import { workingSchedule, useWorkingHours } from "../working-hours";
import type { MineraExport, Trace } from "../types";
import { CaseLink, useCaseName } from "./CaseLink";
import { TraceLoadNote } from "./TraceLoadNote";
import { useSliced } from "./useSliced";

const number = (value: number) => value.toLocaleString("en-US");
const PAGE = 10;
const named = (steps: readonly string[]) => steps.length > 3 ? `${steps.slice(0, 3).map((step) => `“${step}”`).join(", ")} and ${steps.length - 3} more` : steps.map((step) => `“${step}”`).join(", ");

/** The places of the kinds a case is compared within, as the button's state keeps them. */
const NONE: readonly string[] = [];

/** How the log's durations are counted (in working hours, where the switch is on) and said. */
export function useDurations(data: MineraExport, traces: readonly Trace[]) {
  const [working] = useWorkingHours(), clock = useMemo(() => dataClock(data, traces), [data, traces]);
  return useMemo(() => { const schedule = workingSchedule(working, clock); return { clock, schedule, working: schedule !== null, measure: schedule?.measure ?? calendarSeconds, words: durationWords(traces, clock, schedule) }; }, [working, clock, traces]);
}

/** Round QO: the cases most like one of them, how long they took and how they ended. */
export function CasesLike({ data, asked, logEnd, onFilterCases, busy }: {
  data: MineraExport;
  /** The case another view asks about. */ asked?: string | null;
  logEnd: number | null;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  busy?: boolean;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready", small = data.event_count < SLICED_EVENTS;
  const { clock, measure, words, working } = useDurations(data, traces);
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]), shownName = useCaseName();
  const [typed, setTyped] = useState(""), [chosen, setChosen] = useState<string | null>(asked ?? null), [shown, setShown] = useState(PAGE), [within, setWithin] = useState(NONE), [miss, setMiss] = useState<{ text: string; holding: string[] } | null>(null);
  const known = useSliced(function* () { if (!ready || !traces.length) return null; const cases = yield* logCasesSlices(traces, names, logEnd); return { cases, spans: yield* caseSpanSlices(cases.table, measure) }; }, [ready, traces, names, logEnd, measure], small);
  const own = useMemo(() => known ? Math.max(chosen === null ? -1 : known.cases.table.ids.indexOf(chosen), -1) : -1, [known, chosen]);
  const index = known && own < 0 && chosen === null ? firstToAsk(known.cases, known.spans.seconds) : own;
  // Round QP: of the cases that went the same way, those of the same region or about the same amount.
  const kinds = useMemo(() => known && index >= 0 ? kindsOf(known.cases.table, index) : [], [known, index]), narrowed = kinds.filter(({ id }) => within.includes(id));
  const answer = useSliced(function* () {
    if (!known || index < 0) return null;
    const { cases, spans: { seconds } } = known, found = yield* alikeSlices(cases, index, narrowed.length ? (each) => narrowed.every((kind) => kind.holds(each)) : undefined), facts = alikeFacts(cases, seconds, found);
    yield;
    return { found, facts, lost: whereLonger(cases, seconds, found, facts.median, measure), stays: staysAt(cases, found, measure), beside: yield* kindsBesideSlices(cases.table, seconds, found, kinds, within) };
  }, [known, index, within], small);
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;
  if (!known) return <p className="empty-note" role="status">Reading the cases…</p>;
  const { table } = known.cases;
  const choose = (id: string) => { setChosen(id); setTyped(""); setMiss(null); setShown(PAGE); setWithin(NONE); };
  const look = () => {
    if (!typed.trim()) return;
    const { index: at, holding } = askedCase(table.ids, typed);
    if (at >= 0) choose(table.ids[at]); else setMiss({ text: typed.trim(), holding });
  };
  const day = (at: number) => { const first = known.spans.first[at], like = traces[at]?.events[0]?.timestamp; return Number.isNaN(first) || !like ? "" : timeLike(first, like, clock).slice(0, 10); };
  const path = index < 0 ? "" : Array.from(table.steps.subarray(table.offsets[index], Math.min(table.offsets[index] + 12, table.offsets[index + 1])), (step) => names[step]).join(" → ");
  const more = index < 0 ? 0 : table.offsets[index + 1] - table.offsets[index] - 12, took = (at: number) => Number.isNaN(known.spans.seconds[at]) ? "–" : words(known.spans.seconds[at]);
  const { found, facts, lost, stays, beside } = answer ?? { found: null, facts: null, lost: [], stays: null, beside: [] }, telling = beside.filter(({ kind, apart }) => apart && !within.includes(kind.id));
  const turn = (id: string) => { setWithin(within.includes(id) ? within.filter((other) => other !== id) : [...within, id]); setShown(PAGE); };
  const many = found?.cases.length ?? 0, all = found && found.cases[many - 1]?.alike === 1;
  const kindChips = beside.length > 0 && <div className="cases-like-kinds" role="group" aria-label="Compare only with cases that share"><span>Only those that also share:</span>
    {beside.map(({ kind, cases }) => { const on = within.includes(kind.id); return <button key={kind.id} type="button" aria-pressed={on} className={on ? "filter-chip active" : "filter-chip"} disabled={!on && !cases} title={on ? "Compare with the others as well" : `${number(cases)} of the cases like it have the same`} onClick={() => turn(kind.id)}>{kind.label}: {kind.value}{!on && <> <small>{number(cases)}</small></>}</button>; })}</div>;
  return <div className="cases-like">
    <form className="cases-like-ask" onSubmit={(event) => { event.preventDefault(); look(); }}>
      <label className="filters-field"><span>Case</span><input value={typed} placeholder={index >= 0 ? table.ids[index] : "A case ID, or a part of it"} spellCheck={false} onChange={(event) => { setTyped(event.target.value); setMiss(null); }} /></label>
      <button type="submit" className="btn-open" disabled={!typed.trim()}>Find cases like it</button>
    </form>
    {miss && <p role="status">{miss.holding.length ? <>No case is called “{miss.text}”. Did you mean {miss.holding.map((id, at) => <span key={id}>{at > 0 && ", "}<button type="button" className="case-link" onClick={() => choose(id)}>{shownName(id)}</button></span>)}?</> : <>No case ID has “{miss.text}” in it.</>}</p>}
    {index >= 0 && <p className="cases-like-own"><strong><CaseLink id={table.ids[index]} from="Similar cases" /></strong>{chosen === null && ", the case that took longest"}: {path}{more > 0 && ` → … (${number(more)} more)`}{known.spans.seconds[index] > 0 && <> · {took(index)}{known.cases.running[index] === 1 && " so far"}{working && ", in working hours"}</>}</p>}
    {chosen !== null && index < 0 && <p role="status">The case {chosen} is not among the cases shown. A filter may have left it out.</p>}
    {index >= 0 && !facts && <p className="empty-note" role="status">Comparing it with every case…</p>}
    {found && facts && <>
      {many === 0 ? <>{kindChips}<p role="status">No other case went much like this one: none of the {number(found.over)} cases that are over has {Math.round(LEAST_ALIKE * 100)}% of the steps in common with it, in the same order.</p></> : <>
        <ul className="cases-like-facts">
          <li>{found.same ? <><strong>{number(found.same)}</strong> {found.same === 1 ? "case" : "cases"} went exactly the same way{found.running && " up to this point"}{found.same > many ? `. Here are the ${number(many)} of them nearest in time` : many > found.same ? `, ${number(many - found.same)} more nearly so` : ""}.</> : <>No case went exactly the same way{found.running && " up to this point"}. Here {many === 1 ? "is the one" : `are the ${number(many)}`} most like it.</>}</li>
          {found.running && facts.next.length > 0 && <li>Next came {endingWords(facts.next, "nothing more")}.</li>}
          {facts.median !== null && (found.running
            ? <li>From here on half of them were over within <strong>{words(facts.median)}</strong>{facts.most !== null && facts.most > facts.median && `, nine in ten within ${words(facts.most)}`}.</li>
            : <li>Half of them took less than <strong>{words(facts.median)}</strong>{facts.own !== null && <>; this one took {words(facts.own)}, {facts.quicker === facts.timed ? "longer than all of them" : facts.quicker === 0 ? "no longer than any of them" : `longer than ${number(facts.quicker)} of them`}</>}.</li>)}
          {lost.length > 0 && <li>{lost.length === 1 ? "What made it longer: " : "Where it took longer: "}{lost.map((one) => longerWords(one, words)).join("; ")}.</li>}
          {stays && <li>It has been at “{stays.step}” for <strong>{words(stays.seconds)}</strong>; the others typically went on after {words(stays.typical)}{stays.sooner === stays.of ? ", all of them sooner" : stays.sooner > 0.75 * stays.of ? `, ${number(stays.sooner)} of ${number(stays.of)} sooner` : ""}.</li>}
          {telling.map(({ kind, cases, apart }) => <li key={kind.id}>Those with {kind.label} “{kind.value}”, as this one, typically take <strong>{words(apart!.median)}</strong>, the others {words(apart!.others)} ({number(cases)} of {number(found.kin.length)}).</li>)}
          <li>{facts.ends.length === 1 ? `All ended with “${facts.ends[0].step}”.` : `They ended with ${endingWords(facts.ends)}.`}</li>
        </ul>
        {kindChips}
        <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Alike</th>{!all && <th>What is different</th>}<th>Started</th><th>Took</th><th>Ended with</th></tr></thead><tbody>
          {found.cases.slice(0, shown).map((each) => { const { without, also } = apartFrom(table, index, each), at = each.index; return <tr key={at}>
            <td><CaseLink id={table.ids[at]} from="Similar cases" /></td><td title="Steps both have, in the same order">{each.alike === 1 ? "the same way" : `${Math.min(99, Math.round(each.alike * 100))}%`}</td>
            {!all && <td>{[without.length ? `without ${named(without)}` : "", also.length ? `also ${named(also)}` : ""].filter(Boolean).join("; ") || (each.alike < 1 ? "the same steps, in another order or more often" : "")}</td>}
            <td>{day(at)}</td><td>{took(at)}</td><td>{names[table.steps[table.offsets[at + 1] - 1]]}</td>
          </tr>; })}
        </tbody></table></div>
        <div className="query-actions">
          {many > shown && <button type="button" className="btn-ghost" onClick={() => setShown(many)}>Show all {number(many)}</button>}
          {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title="Every view then shows these cases alone" onClick={() => onFilterCases([table.ids[index], ...found.cases.map((each) => table.ids[each.index])], true, `cases like ${table.ids[index]}`)}>Keep only {many === 1 ? "this case" : `these ${number(many)}`} and {table.ids[index]}</button>}
        </div>
      </>}
    </>}
  </div>;
}
