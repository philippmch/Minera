// Round LM-C233: conditions on whole cases put together in the Filters panel: every line must be true of a case, and in
// a line "or" adds another condition that is enough. Each says how many cases meet it by itself.
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { FilterOptions, MinerOptions } from "../api";
import { aboutColumn, columnOf, draftAbout, draftCondition, newDraft, relationsFor, type ConditionDraft, type ConditionRelation, type DraftSchedule } from "../condition-drafts";
import { DURATION_UNITS, isWorkingUnit, type DurationUnit } from "../duration-units";
import type { FilterCount } from "../filter-count";
import type { FilterColumn } from "./ColumnValueFilter";

type Counted = { whole: FilterCount | null; conditions: number[] };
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
      <datalist id={list}>{left.slice(0, 1000).map((name) => <option key={name} value={name} />)}</datalist>
    </>}
  </>;
}

const GENERAL: readonly [string, string][] = [["step", "A step"], ["follows", "A step after another"], ["first", "The first step"], ["last", "The last step"], ["duration", "How long the case takes"], ["span", "Time from one step to another"]];

export interface CaseConditionsProps {
  lines: ConditionDraft[][];
  onChange: (lines: ConditionDraft[][]) => void;
  activities: readonly string[];
  columns: readonly FilterColumn[];
  /** The columns that hold numbers. */
  numeric: ReadonlySet<string>;
  schedule: DraftSchedule;
  /** The cases that meet a condition by itself, by "line.place". */
  counts: Readonly<Record<string, number>>;
  /** The field of the working hours, shown where a condition counts them. */
  hours: ReactNode;
}

export function CaseConditions({ lines, onChange, activities, columns, numeric, schedule, counts, hours }: CaseConditionsProps) {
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
  const working = lines.some((line) => line.some((draft) => (draft.about === "duration" || draft.about === "span") && isWorkingUnit(draft.unit)));
  return <div className="case-conditions">
    <small className="filters-hint">{lines.length ? "A case is kept when every line is true of it. In a line with “or”, one of its conditions is enough."
      : "Ask for several things at once, with “and” and “or”: a step done twice, an amount over a limit or a certain customer, one step never followed by another."}</small>
    {lines.map((line, at) => <div key={at} className="case-condition-line" role="group" aria-label={`Line ${at + 1} of the conditions`}>
      {at > 0 && <span className="case-condition-and">and</span>}
      {line.map((draft, place) => {
        const set = (change: Partial<ConditionDraft>) => put(at, place, { ...draft, ...change }), key = columnOf(draft.about);
        const column = key === null ? undefined : columns.find((candidate) => candidate.key === key), isNumeric = key !== null && numeric.has(key);
        const known = relationsFor(draft.about, isNumeric), relations = known.some(([relation]) => relation === draft.relation) ? known : relationsFor(draft.about, true);
        const bounds = ["more", "less", "least", "most", "between", "exactly"].includes(draft.relation), times = draft.about === "step", long = draft.about === "duration" || draft.about === "span";
        const read = draftCondition(draft, schedule), met = counts[`${at}.${place}`];
        const number = (side: "min" | "max", label: string) => <input type="number" step={times ? 1 : "any"} min={key === null ? 0 : undefined} aria-label={label} value={draft[side]} onChange={(event) => set({ [side]: event.target.value })} />;
        return <div key={place} className="case-condition">
          {place > 0 && <span className="case-condition-word">or</span>}
          <select aria-label="What the condition is about" value={draft.about} onChange={(event) => { const about = event.target.value, own = columnOf(about); put(at, place, draftAbout(draft, about, own !== null && numeric.has(own))); }}>
            <option value="">choose…</option>
            <optgroup label="Steps and time">{GENERAL.map(([about, text]) => <option key={about} value={about}>{text}</option>)}</optgroup>
            {(columns.length > 0 || key !== null) && <optgroup label="Columns">
              {columns.map((candidate) => <option key={candidate.key} value={aboutColumn(candidate.key)}>{candidate.label}</option>)}
              {key !== null && !column && <option value={draft.about}>{key.replace(/^case:(?=.)/, "")}</option>}
            </optgroup>}
          </select>
          {(times || draft.about === "follows" || draft.about === "span") && stepPick(draft.about === "step" ? "Step" : "First of the two steps", draft.step, (step) => set({ step }))}
          {draft.about === "span" && <><span className="case-condition-word">to</span>{stepPick("Second of the two steps", draft.other, (other) => set({ other }))}<span className="case-condition-word">takes</span></>}
          {draft.about && <select aria-label="How it is compared" value={draft.not ? "" : draft.relation} onChange={(event) => set({ relation: (event.target.value || draft.relation) as ConditionRelation, not: undefined })}>
            {draft.not && <option value="">{relations.find(([relation]) => relation === draft.relation)?.[1].replace(/^(is )?/, "$1not ")}</option>}
            {relations.map(([relation, text]) => <option key={relation} value={relation}>{text}</option>)}
          </select>}
          {draft.about === "follows" && stepPick("Second of the two steps", draft.other, (other) => set({ other }))}
          {bounds && draft.relation !== "most" && number("min", "Number")}
          {draft.relation === "between" && <span className="case-condition-word">and</span>}
          {(draft.relation === "most" || draft.relation === "between") && number("max", draft.relation === "between" ? "Second number" : "Number")}
          {times && bounds && <span className="case-condition-word">times</span>}
          {long && <select aria-label="Counted in" value={draft.unit} onChange={(event) => set({ unit: event.target.value as DurationUnit })}>{DURATION_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>}
          {(draft.about === "first" || draft.about === "last") && <Picks names={activities} complete picked={draft.values} label="Step" onChange={(values) => set({ values })} />}
          {key !== null && (draft.relation === "is" || draft.relation === "not") && <Picks key={key} names={column?.values ?? []} complete={Boolean(column && column.distinct <= column.values.length)} picked={draft.values} label={`Value of ${column?.label ?? key}`} onChange={(values) => set({ values })} />}
          {key !== null && (draft.relation === "contains" || draft.relation === "not contains") && <input type="text" aria-label="Text" value={draft.text} onChange={(event) => set({ text: event.target.value })} />}
          {key !== null && !key.startsWith("case:") && stepPick("On which step", draft.step, (step) => set({ step }), "on any step")}
          <span className="case-condition-met" role="status">{"lacks" in read ? draft.about ? `Left out until complete: ${read.lacks}` : "" : met === undefined ? "" : `${met.toLocaleString("en-US")} case${met === 1 ? "" : "s"}`}</span>
          <button type="button" className="case-condition-off" aria-label="Remove this condition" title="Remove this condition" onClick={() => put(at, place, null)}>×</button>
        </div>;
      })}
      <button type="button" className="link-button case-condition-or" onClick={() => onChange(lines.map((other, index) => index === at ? [...other, newDraft()] : other))}>or…</button>
    </div>)}
    {working && <div className="filters-row"><label className="filters-field"><span>Working hours</span>{hours}</label></div>}
    <button type="button" className="btn-ghost case-condition-add" onClick={() => onChange([...lines, [newDraft()]])}>{lines.length ? "And another condition" : "Add a condition"}</button>
  </div>;
}
