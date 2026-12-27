import { useMemo, useState } from "react";
import { logDateOnly } from "../attribute-breakdown";
import { dataClock } from "../log-clock";
import { loadedTraces, useTraces } from "../mine-traces";
import { shownLogName } from "../opened-log-file";
import { logCasesSlices } from "../over-time";
import { shareText } from "../share-words";
import { SLICED_EVENTS } from "../slices";
import { type Doer, handWords, NO_PERSON, onlyGroup, OUTSIDE, outsideAmong, perhapsOutside, plainName, systemsAmong, systemSentences, systemWorkSlices, systemWorkTable, useSystemMarks, withMark } from "../system-work";
import { calendarSeconds, dayDuration, longDuration, workingDuration } from "../timing-overview";
import type { MineraExport } from "../types";
import { useWorkingHours, workingSchedule } from "../working-hours";
import { NamePicker } from "./NamePicker";
import { TableExport } from "./TableExport";
import { useResourceWaits } from "./useResourceWaits";
import { WHOLE_LIST } from "./useRowsShown";
import { useSliced } from "./useSliced";
import { ChangeBars } from "./WhatChanged";
import { withUnits } from "../unit-words";
import { stepsOf } from "../steps-only";
import type { OnFilterSteps } from "./StepsOnly";

const count = (value: number) => value.toLocaleString("en-US");
const SHOWN = 10, CHIPS = 12;

/** Round LM-C112: what systems do and what people do, the cases that need nobody, and the steps that keep the others from it. Round LM-C113: beside what the customers do. */
export function SystemWorkPanel({ data, logSpan, busy, fileBase, onFilterCases, onCompare, onFilterSteps }: {
  data: MineraExport; logSpan?: readonly [number, number] | null; busy?: boolean; fileBase?: string;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** The cases of a group (system-work.ts) beside the others, on Compare. */
  onCompare?: (group: string) => void;
  /** Round LM-C241: the steps of the systems left out, all of them at once. */
  onFilterSteps?: OnFilterSteps;
}) {
  const resources = useMemo(() => [...(data.resources?.resources ?? [])].sort((a, b) => b.event_count - a.event_count).map((resource) => resource.name), [data.resources]);
  const traces = loadedTraces(useTraces(data, resources.length > 0)), names = useMemo(() => (data.activities ?? []).map((activity) => activity.name), [data.activities]), small = !(data.event_count >= SLICED_EVENTS);
  const [marks, setMarks] = useSystemMarks(shownLogName(data.dataset)), [working] = useWorkingHours();
  const systems = useMemo(() => systemsAmong(resources, marks), [resources, marks]), outsiders = useMemo(() => outsideAmong(resources, marks), [resources, marks]), nobodyIs = marks[""] === true;
  const clock = useMemo(() => dataClock(data, traces), [data, traces]), schedule = useMemo(() => workingSchedule(working, clock), [working, clock]), measure = schedule?.measure ?? calendarSeconds;
  const dateOnly = useMemo(() => traces.length > 0 && logDateOnly(traces, clock), [traces, clock]), duration = (seconds: number) => schedule ? workingDuration(seconds, schedule.dayHours) : dateOnly ? dayDuration(seconds) : longDuration(seconds);
  const work = useSliced(function* () { return traces.length && (systems.length || outsiders.length || nobodyIs) ? { value: yield* systemWorkSlices(yield* logCasesSlices(traces, names, logSpan?.[1] ?? null), systems, nobodyIs, clock, measure, outsiders) } : null; }, [traces, names, systems, outsiders, nobodyIs, clock, measure, logSpan?.[1]], small);
  const blank = useSliced(function* () { let steps = 0; for (const trace of traces) for (const event of trace.events) if (!event.resource?.trim()) steps++; return steps; }, [traces], small) ?? 0;
  const [all, setAll] = useState(false);
  const { waits } = useResourceWaits(data, traces, names, logSpan?.[1] ?? null), maybe = useMemo(() => waits ? perhapsOutside(waits, resources, marks) : [], [waits, resources, marks]);
  if (!resources.length) return null;
  const told = new Set([...systems, ...outsiders]), others = resources.filter((name) => !told.has(name));
  const mark = (label: string, as: Doer = "system") => {
    const what = as === "system" ? "A resource that is a system" : "A resource outside, such as the customer", nobody = as === "system" && blank > 0 && !nobodyIs, blanks = `steps that name nobody (${count(blank)})`;
    const noneIs = () => setMarks({ ...marks, "": true });
    if (others.length > WHOLE_LIST) return <span className="system-mark">{label}{" "}<NamePicker names={others} label={what} action="Mark" onPick={(name) => setMarks(withMark(marks, name, as))} />{nobody && <> <button type="button" className="btn-ghost" onClick={noneIs}>{blanks}</button></>}</span>;
    return <label className="system-mark">{label}{" "}<select aria-label={what} value="" onChange={(event) => { const name = event.target.value; if (name === " ") noneIs(); else if (name) setMarks(withMark(marks, name, as)); }}>
      <option value="">pick one…</option>{nobody && <option value=" ">{blanks}</option>}{others.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>;
  };
  const chips = (all: readonly string[], as: string) => <>{all.slice(0, CHIPS).map((name) => <span key={name} className="system-chip">{name}<button type="button" aria-label={`“${name}” is ${as}`} title="This is a person or a team of yours" onClick={() => setMarks(withMark(marks, name, "person"))}>×</button></span>)}{all.length > CHIPS && ` and ${count(all.length - CHIPS)} more `}</>;
  // Round LM-C115: a town hall or a grid operator is asked about where cases wait long for it.
  const asked = maybe.length > 0 && <p className="filters-hint system-asked">Cases wait long for {maybe.map(({ name, typical }, at) => <span key={name}>{at ? at === maybe.length - 1 ? " and " : ", " : ""}“{name}” ({at ? "" : "typically "}{duration(typical)})</span>)}, and nobody else does what {maybe.length === 1 ? "is done there" : "they do"}. {maybe.length === 1 ? "Is that" : "Are they"} outside your company?{" "}
    {maybe.map(({ name }) => <button key={name} type="button" className="btn-ghost" onClick={() => setMarks(withMark(marks, name, OUTSIDE))}>“{name}” is outside</button>)}
    <button type="button" className="btn-ghost" onClick={() => setMarks({ ...marks, ...Object.fromEntries(maybe.map(({ name }) => [plainName(name), false])) })}>{maybe.length === 1 ? "No, it is ours" : "No, they are ours"}</button></p>;
  if (!told.size && !nobodyIs) return <section className="panel reveal resources-wide system-work" aria-label="People and systems">
    <div className="panel-head"><h2>People and systems</h2></div>
    <p className="filters-hint">None of the resources is named like a system. If one is (a bot, a batch job, an interface), mark it to see how much runs without a person. {mark("A system is")} Steps the customer or a supplier does are told apart too. {mark("Someone outside is", OUTSIDE)}</p>
    {asked}
  </section>;
  const value = work?.value ?? null, groupIds = (holds: (index: number) => boolean) => traces.filter((_, index) => holds(index)).map((trace) => trace.case_id);
  const keep = (holds: (index: number) => boolean, text: string) => onFilterCases?.(groupIds(holds), true, text);
  const said = handWords(value ?? { outside: 0 }), parts = value ? value.cases - value.without : 0;
  // Steps that name nobody are the systems' there, but of no name the filter could go by.
  const bySystems = nobodyIs || !value ? 0 : value.system;
  return <section className="panel reveal resources-wide system-work" aria-label="People and systems">
    <div className="panel-head"><h2>People and systems</h2>
      {value && fileBase !== undefined && <TableExport file={`${fileBase} - people and systems`} label={`every step with how often ${said.people} and systems do it`} tables={() => [systemWorkTable(value, names)]} />}</div>
    {!work ? <p className="empty-note" role="status">Counting who did each step…</p> : !value ? <p className="empty-note">None of them did a step of the cases shown.</p> : <>
      <div className="rule-why">
        {value.periods && value.without > 0 && <ChangeBars since={value.change?.at ?? value.periods.length} values={value.periods.map(({ name, cases, held, usable }) => ({ label: `${name}: ${shareText(held, cases)} ${said.without} (${count(held)} of ${count(cases)} finished cases${usable ? "" : ", many still running and not counted"})`, value: cases ? held / cases : 0, counted: usable }))} />}
        <ul className="compare-sentences">{systemSentences(value, [...systems, ...(nobodyIs && systems.length ? ["steps that name nobody"] : [])], names, duration, outsiders).map((line, index) => <li key={index}>{line.map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}</li>)}</ul>
      </div>
      <div className="query-actions">
        {onFilterCases && value.without > 0 && parts > 0 && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${said.none}, on every view`} onClick={() => keep((index) => value.touched[index] === 0, said.none)}>Keep only the {count(value.without)} {said.without}</button>}
        {onFilterCases && value.without > 0 && parts > 0 && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${said.some}, on every view`} onClick={() => keep((index) => value.touched[index] > 0, said.some)}>Keep only the {count(parts)} {said.with}</button>}
        {onCompare && value.without > 0 && parts > 0 && <button type="button" className="btn-ghost" title="The two beside each other: what kind of cases they are, how long they take, what each does" onClick={() => onCompare(NO_PERSON)}>Compare the two</button>}
        {onFilterSteps && systems.length > 0 && bySystems > 0 && value.cases > 0 && others.length + outsiders.length > 0 && <button type="button" className="btn-ghost" disabled={busy} title="Every view then shows the cases without the steps of the systems; a case only systems worked on goes" onClick={() => onFilterSteps(stepsOf("org:resource", systems), false)}>Leave out the {count(bySystems)} {bySystems === 1 ? "step" : "steps"} of systems</button>}
      </div>
      <div className="activity-table-scroll"><table className="activity-table" aria-label="Who does each step">
        <thead><tr><th>Step</th><th className="num">By {said.people}</th><th className="num">By systems</th>{value.outside > 0 && <th className="num">By people outside</th>}{value.nobody > 0 && <th className="num">Names nobody</th>}<th className="num">Systems' share</th><th className="bar-col" /><th className="num" title={`Finished cases in which ${said.people} did this step and no other: with a system doing it, they would go through ${said.without}`}>Only this by {said.people}</th>{(onFilterCases || onCompare) && <th aria-label="Actions" />}</tr></thead>
        <tbody>{(all ? value.steps : value.steps.slice(0, SHOWN)).map(({ step, people, system, outside, nobody, only }) => { const done = people + system + outside + nobody; return <tr key={step}>
          <td>{names[step]}</td><td className="num">{count(people)}</td><td className="num">{count(system)}</td>{value.outside > 0 && <td className="num">{count(outside)}</td>}{value.nobody > 0 && <td className="num">{count(nobody)}</td>}
          <td className="num">{done > nobody ? shareText(system, done) : "–"}</td><td className="bar-col"><div className="freq-bar"><i style={{ width: `${(100 * system / done).toFixed(1)}%` }} /></div></td><td className="num">{only ? `${count(only)} ${only === 1 ? "case" : "cases"}` : "–"}</td>
          {(onFilterCases || onCompare) && <td className="attribute-breakdown-actions">{only > 0 && onFilterCases && <button type="button" className="btn-ghost" disabled={busy} aria-label={`Keep the ${said.only(names[step])}`} title={`Keep only the cases in which ${said.people} did “${names[step]}” and no other step`} onClick={() => keep((index) => value.onlyStep[index] === step, said.only(names[step]))}>Keep</button>}
            {only > 0 && value.without > 0 && onCompare && value.compared.includes(step) && <button type="button" className="btn-ghost" aria-label={`Compare the ${said.only(names[step])} with those ${said.without}`} title={`The cases in which ${said.people} did only “${names[step]}” beside those ${said.without}: why they needed someone`} onClick={() => onCompare(onlyGroup(names[step]))}>Compare</button>}</td>}
        </tr>; })}</tbody></table></div>
      {value.steps.length > SHOWN && <button type="button" className="btn-ghost" onClick={() => setAll(!all)}>{all ? `Show the first ${SHOWN}` : `Show all ${value.steps.length} steps`}</button>}
      {(value.running > 0 || value.unclear > 0) && <p className="filters-hint">Not counted among the cases: {[value.running > 0 && `${count(value.running)} still running`, value.unclear > 0 && `${count(value.unclear)} with steps that name nobody`].filter(Boolean).join(" and ")}.</p>}
    </>}
    {asked}
    <p className="filters-hint system-marks">{(systems.length > 0 || nobodyIs) && <>Counted as systems: </>}{chips(systems, "no system")}
      {nobodyIs && <span className="system-chip">steps that name nobody<button type="button" aria-label="Steps that name nobody are not a system's" onClick={() => { const { "": _, ...rest } = marks; setMarks(rest); }}>×</button></span>} {mark(systems.length || nobodyIs ? "Another is" : "A system is")}<br />
      {outsiders.length > 0 && <>Counted as outside, such as customers: </>}{chips(outsiders, "not outside")} {mark(outsiders.length ? "Another is" : "Outside, such as a customer or supplier, is", OUTSIDE)}
      {Object.keys(marks).some((name) => name !== "" && marks[name] === false && resources.some((resource) => plainName(resource) === name)) && <> <button type="button" className="link-button" onClick={() => setMarks({})}>Tell them by name again</button></>}</p>
  </section>;
}
