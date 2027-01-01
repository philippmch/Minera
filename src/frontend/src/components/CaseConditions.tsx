// Round LM-C233: conditions on whole cases put together in the Filters panel: every line must be true of a case, and in
// a line "or" adds another condition that is enough. Each says how many cases meet it by itself.
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { FilterOptions, MinerOptions } from "../api";
import { BESIDE_MOMENTS } from "../case-conditions";
import { aboutColumn, columnOf, draftAbout, draftCondition, isAdded, isBeside, isColumnRelation, isLong, isTimeRelation, newDraft, relationsFor, thanStep, type ColumnKind, type ConditionDraft, type ConditionRelation, type DraftSchedule } from "../condition-drafts";
import { DURATION_UNITS, isWorkingUnit, type DurationUnit } from "../duration-units";
import type { FilterCount } from "../filter-count";
import { phaseSteps } from "../phase-conditions";
import type { Phase } from "../phases";
import type { FilterColumn } from "./ColumnValueFilter";

type Counted = { whole: FilterCount | null; conditions: number[]; steps?: number[] };
type Counter = (options: FilterOptions & MinerOptions, signal: AbortSignal) => Promise<Counted | null>;

/** Typing goes on for as long as this before the cases are counted. */
const PAUSE_MS = 300;

/** What the filters asked for would keep; null while that is not known (not asked, being counted anew, or not countable). */
export function useFilterCount(count: Counter | undefined, options: (FilterOptions & MinerOptions) | null): Counted | null {
  const key = count && options ? JSON.stringify(options) : null;
  const [known, setKnown] = useState<{ key: string; counted: Counted | null } | null>(null);
  const latest = useRef({ count, options });
  latest.current = { count, options };
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const { count: ask, options: asked } = latest.current;
      if (!ask || !asked) return;
      // Whatever cannot be counted is told by Apply, with its reason.
      ask(asked, controller.signal).catch(() => null).then((counted) => { if (!controller.signal.aborted) setKnown({ key, counted }); });
    }, PAUSE_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key]);
  return key !== null && known?.key === key ? known.counted : null;
}

/** Up to this many values are a list to pick from; more are typed, with suggestions. */
const LISTED = 200;

/** Picks one or more names: those picked, each with a button to take it out, and a list (or a field) for another. */
function Picks({ names, complete, picked, label, onChange }: { names: readonly string[]; complete: boolean; picked: readonly string[]; label: string; onChange: (picked: string[]) => void }) {
  const [typed, setTyped] = useState(""), list = useId(), left = names.filter((name) => !picked.includes(name));
  const add = (name: string) => { if (name && !picked.includes(name)) onChange([...picked, name]); setTyped(""); };
  return <>
    {picked.map((name, at) => <Fragment key={name}>{at > 0 && <span className="case-condition-word">or</span>}
      <span className="case-condition-value">{name}<button type="button" aria-label={`Take out ${name}`} onClick={() => onChange(picked.filter((other) => other !== name))}>×</button></span></Fragment>)}
    {complete && names.length <= LISTED ? left.length > 0 && <select aria-label={label} value="" onChange={(event) => add(event.target.value)}>
      <option value="">{picked.length ? "or…" : "pick…"}</option>
      {left.map((name) => <option key={name} value={name}>{name}</option>)}
    </select> : <>
      <input type="text" list={list} aria-label={label} placeholder={picked.length ? "or…" : "type or pick a value"} value={typed}
        onChange={(event) => left.includes(event.target.value) && !left.some((name) => name !== event.target.value && name.startsWith(event.target.value)) ? add(event.target.value) : setTyped(event.target.value)}
        onBlur={() => add(typed.trim())} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); add(typed.trim()); } }} />
      <datalist id={list}>{(typed.trim() ? left.filter((name) => name.toLowerCase().includes(typed.trim().toLowerCase())) : left).slice(0, 1000).map((name) => <option key={name} value={name} />)}</datalist>
    </>}
  </>;
}

const GENERAL: readonly [string, string][] = [["step", "A step"], ["follows", "A step after another"], ["first", "The first step"], ["last", "The last step"], ["duration", "How long the case takes"], ["span", "Time from one step to another"], ["moment", "When a step is done"], ["start", "When the case starts"], ["end", "When the case ends"]];

/** Round LM-C238: what can be asked of one step alone. */
const OF_STEP: typeof GENERAL = [["first", "Which step it is"], ["start", "When it is done"], ["before", "The step before it"], ["after", "The step after it"], ["repeated", "Whether it was done before in the case"]];

const PEOPLE = "org:resource", NONE: ReadonlySet<string> = new Set();
/** Units of the calendar: a date is no matter of working hours. */
const CALENDAR_UNITS = DURATION_UNITS.filter((unit) => !isWorkingUnit(unit));

export interface CaseConditionsProps {
  lines: ConditionDraft[][];
  onChange: (lines: ConditionDraft[][]) => void;
  activities: readonly string[];
  columns: readonly FilterColumn[];
  /** The columns that hold numbers. */
  numeric: ReadonlySet<string>;
  /** Round LM-C234: and those that hold dates. */
  dated?: ReadonlySet<string>;
  /** Round LM-C293: the columns of the rows that say the same on every row of a case: asking on which step means nothing there. */
  perCase?: ReadonlySet<string>;
  /** Round LM-C237: the phases of the process, where some are set. */
  phases?: readonly Phase[];
  schedule: DraftSchedule;
  /** The cases that meet a condition by itself, by "line.place". */
  counts: Readonly<Record<string, number>>;
  /** The field of the working hours, shown where a condition counts them. */
  hours: ReactNode;
  /** What the lines mean, in words above them. */
  hint?: boolean;
  /** Round LM-C238: asked of each step by itself and not of a case. */
  each?: boolean;
}

export function CaseConditions({ lines, onChange, activities, columns, numeric, dated = NONE, perCase = NONE, phases = [], schedule, counts, hours, hint = true, each = false }: CaseConditionsProps) {
  const kindOf = (key: string | null): ColumnKind => key === null ? { each } : { each, numeric: numeric.has(key), dated: dated.has(key), others: against(key).length > 0 };
  /** The columns another can be held against: numbers against numbers, texts against texts. */
  const against = (key: string) => columns.filter((other) => other.key !== key && other.key !== PEOPLE && !dated.has(other.key) && numeric.has(other.key) === numeric.has(key));
  const phased = phases.length > 0 || lines.some((line) => line.some(({ about }) => about === "phase"));
  const general = each ? OF_STEP : [...GENERAL, ...(columns.some(({ key }) => key === PEOPLE) ? [["people", "Who did two of the steps"] as const] : []), ...(phased ? [["phase", "A phase of the process"] as const] : [])];
  const put = (at: number, place: number, draft: ConditionDraft | null) => onChange(lines.flatMap((line, index) => {
    if (index !== at) return [line];
    const next = draft ? line.map((other, spot) => spot === place ? draft : other) : line.filter((_, spot) => spot !== place);
    return next.length ? [next] : [];
  }));
  const stepPick = (label: string, value: string, set: (step: string) => void, none = "pick a step…") => <select aria-label={label} value={value} onChange={(event) => set(event.target.value)}>
    <option value="">{none}</option>
    {value && !activities.includes(value) && <option value={value}>{value}</option>}
    {activities.map((name) => <option key={name} value={name}>{name}</option>)}
  </select>;
  const working = lines.some((line) => line.some((draft) => isLong(draft.about) && isWorkingUnit(draft.unit)));
  return <div className="case-conditions">
    {hint && each && <small className="filters-hint">{lines.length ? "A step stays when every line is true of it; the others are taken out of their cases. In a line with “or”, one of its conditions is enough."
      : "Take steps out of the cases: those a robot did, those done a second time, those of another team, bookings under an amount."}</small>}
    {hint && !each && <small className="filters-hint">{lines.length ? "A case is kept when every line is true of it. In a line with “or”, one of its conditions is enough."
      : "Ask for several things at once, with “and” and “or”: a step done twice, an amount over a limit, more than three days from one step to another, delivered after the promised date."}</small>}
    {lines.map((line, at) => <div key={at} className="case-condition-line" data-place={`${each ? "steps" : "conditions"}-${at}`} role="group" aria-label={`Line ${at + 1} of the conditions`}>
      {at > 0 && <span className="case-condition-and">and</span>}
      {line.map((draft, place) => {
        const set = (change: Partial<ConditionDraft>) => put(at, place, { ...draft, ...change }), key = columnOf(draft.about);
        const column = key === null ? undefined : columns.find((candidate) => candidate.key === key), kind = kindOf(key);
        // What was asked of another log's column stays readable though this one holds something else in it.
        const known = relationsFor(draft.about, kind), relations = known.some(([relation]) => relation === draft.relation) ? known : [...known, ...relationsFor(draft.about, isTimeRelation(draft.relation) ? { dated: true } : { numeric: true, others: true }).filter(([relation]) => relation === draft.relation)];
        const timed = isTimeRelation(draft.relation), apart = draft.relation === "later by" || draft.relation === "earlier by", compared = key !== null && isColumnRelation(draft.relation), several = draft.relation === "many" || draft.relation === "few", people = draft.about === "people";
        const bounds = ["more", "less", "least", "most", "between", "exactly"].includes(draft.relation), times = draft.about === "step", long = isLong(draft.about) && (draft.about !== "phase" || bounds);
        const read = draftCondition(draft, schedule), met = counts[`${at}.${place}`];
        const number = (side: "min" | "max", label: string) => <input type="number" step={times || several ? 1 : "any"} min={key === null || apart || several ? 0 : undefined} aria-label={label} value={draft[side]} onChange={(event) => set({ [side]: event.target.value })} />;
        return <div key={place} className="case-condition">
          {place > 0 && <span className="case-condition-word">or</span>}
          <select aria-label="What the condition is about" value={draft.about} onChange={(event) => { const about = event.target.value, own = columnOf(about); put(at, place, draftAbout(draft, about, kindOf(own))); }}>
            <option value="">choose…</option>
            <optgroup label="Steps and time">{general.map(([about, text]) => <option key={about} value={about}>{text}</option>)}</optgroup>
            {(columns.length > 0 || key !== null) && <optgroup label="Columns">
              {columns.map((candidate) => <option key={candidate.key} value={aboutColumn(candidate.key)}>{each && candidate.key === PEOPLE ? "Who did it" : candidate.label}</option>)}
              {key !== null && !column && <option value={draft.about}>{key.replace(/^case:(?=.)/, "")}</option>}
            </optgroup>}
          </select>
          {(times || people || draft.about === "moment" || draft.about === "follows" || draft.about === "span") && stepPick(times || draft.about === "moment" ? "Step" : "First of the two steps", draft.step, (step) => set({ step }))}
          {draft.about === "span" && <><span className="case-condition-word">to</span>{stepPick("Second of the two steps", draft.other, (other) => set({ other }))}<span className="case-condition-word">takes</span></>}
          {people && <><span className="case-condition-word">and</span>{stepPick("Second of the two steps", draft.other, (other) => set({ other }))}</>}
          {draft.about === "phase" && <select aria-label="Phase" value={draft.phase?.name ?? ""} onChange={(event) => set({ phase: phaseSteps(phases, event.target.value) ?? (event.target.value ? draft.phase : undefined) })}>
            <option value="">pick a phase…</option>
            {draft.phase && !phases.some(({ name }) => name === draft.phase!.name) && <option value={draft.phase.name}>{draft.phase.name}</option>}
            {phases.map(({ name, steps }) => <option key={name} value={name} title={steps.join(", ")}>{name}</option>)}
          </select>}
          {draft.about && <select aria-label="How it is compared" value={draft.not ? "" : draft.relation} onChange={(event) => set({ relation: (event.target.value || draft.relation) as ConditionRelation, not: undefined })}>
            {draft.not && <option value="">{relations.find(([relation]) => relation === draft.relation)?.[1].replace(/^(is )?/, "$1not ")}</option>}
            {relations.map(([relation, text]) => <option key={relation} value={relation}>{text}</option>)}
          </select>}
          {draft.about === "follows" && stepPick("Second of the two steps", draft.other, (other) => set({ other }))}
          {apart && <>{number("min", "How much")}<select aria-label="Counted in" value={isWorkingUnit(draft.unit) ? "days" : draft.unit} onChange={(event) => set({ unit: event.target.value as DurationUnit })}>{CALENDAR_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select><span className="case-condition-word">than</span></>}
          {timed && <>
            <select aria-label="Compared with" value={draft.than} onChange={(event) => set({ than: event.target.value })}>
              <option value="">a date…</option>
              {columns.some((other) => dated.has(other.key) && other.key !== key) && <optgroup label="A date of the case">{columns.filter((other) => dated.has(other.key) && other.key !== key).map((other) => <option key={other.key} value={aboutColumn(other.key)}>{other.label}</option>)}</optgroup>}
              {columnOf(draft.than) !== null && !columns.some((other) => dated.has(other.key) && aboutColumn(other.key) === draft.than) && <option value={draft.than}>{columnOf(draft.than)!.replace(/^case:(?=.)/, "")}</option>}
              {key !== null && each && <option value="start">when the step is done</option>}
              {each && <optgroup label="The steps beside it">{Object.entries(BESIDE_MOMENTS).map(([kind, text]) => <option key={kind} value={kind}>{text}</option>)}</optgroup>}
              {key !== null && !each && <optgroup label="The case">{draft.about !== "start" && <option value="start">its start</option>}<option value="end">its end</option></optgroup>}
              {key !== null && !each && <optgroup label="When a step is done">{activities.map((name) => <option key={name} value={thanStep(name)}>{name}</option>)}</optgroup>}
              {draft.than.startsWith("step:") && (key === null || !activities.some((name) => thanStep(name) === draft.than)) && <option value={draft.than}>{draft.than.slice(5)}</option>}
            </select>
            {draft.than === "" && <input type="date" aria-label="Date" value={draft.date} onChange={(event) => set({ date: event.target.value })} />}
          </>}
          {compared && <select aria-label="Compared with" value={draft.than} onChange={(event) => set({ than: event.target.value })}>
            <option value="">pick a column…</option>
            {against(key).map((other) => <option key={other.key} value={aboutColumn(other.key)}>{other.label}</option>)}
            {draft.than && !against(key).some((other) => aboutColumn(other.key) === draft.than) && <option value={draft.than}>{(columnOf(draft.than) ?? draft.than).replace(/^case:(?=.)/, "")}</option>}
          </select>}
          {several && <>{number("min", "Number")}<span className="case-condition-word">{key === PEOPLE ? draft.min === "1" ? "person" : "people" : draft.min === "1" ? "different value" : "different values"}</span></>}
          {(isAdded(draft.relation) || bounds && draft.relation !== "most") && number("min", "Number")}
          {draft.relation === "between" && <span className="case-condition-word">and</span>}
          {(draft.relation === "most" || draft.relation === "between") && number("max", draft.relation === "between" ? "Second number" : "Number")}
          {times && bounds && <span className="case-condition-word">times</span>}
          {long && <select aria-label="Counted in" value={draft.unit} onChange={(event) => set({ unit: event.target.value as DurationUnit })}>{DURATION_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>}
          {(draft.about === "first" || draft.about === "last" || isBeside(draft.about) && (draft.relation === "is" || draft.relation === "not")) && <Picks names={activities} complete picked={draft.values} label="Step" onChange={(values) => set({ values })} />}
          {key !== null && (draft.relation === "is" || draft.relation === "not") && <Picks key={key} names={column?.values ?? []} complete={Boolean(column && column.distinct <= column.values.length)} picked={draft.values} label={`Value of ${column?.label ?? key}`} onChange={(values) => set({ values })} />}
          {key !== null && (draft.relation === "contains" || draft.relation === "not contains") && <input type="text" aria-label="Text" value={draft.text} onChange={(event) => set({ text: event.target.value })} />}
          {key !== null && !each && !key.startsWith("case:") && (!perCase.has(key) || draft.step !== "") && !timed && !compared && stepPick("On which step", draft.step, (step) => set({ step }), "on any step")}
          <span className="case-condition-met" role="status">{"lacks" in read ? draft.about ? `Left out until complete: ${read.lacks}` : "" : met === undefined ? "" : `${met.toLocaleString("en-US")} ${each ? "event" : "case"}${met === 1 ? "" : "s"}`}</span>
          <button type="button" className="case-condition-off" aria-label="Remove this condition" title="Remove this condition" onClick={() => put(at, place, null)}>×</button>
        </div>;
      })}
      <button type="button" className="link-button case-condition-or" onClick={() => onChange(lines.map((other, index) => index === at ? [...other, newDraft()] : other))}>or…</button>
    </div>)}
    {working && <div className="filters-row"><label className="filters-field"><span>Working hours</span>{hours}</label></div>}
    <button type="button" className="btn-ghost case-condition-add" onClick={() => onChange([...lines, [newDraft()]])}>{lines.length ? "And another condition" : "Add a condition"}</button>
  </div>;
}
