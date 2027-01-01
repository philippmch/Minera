// Round LM-C235: a column of the reader's own put together (added-columns.ts), with what it comes to on the open log
// said below while it is.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { FilterOptions, MinerOptions } from "../api";
import { nameTaken, type AddedColumn, type TermSign, type WhichValue } from "../added-columns";
import { askAddedColumns, type AddedColumnStat } from "../added-column-stats";
import { BEFORE_WHAT, columnChoices, columnDraft, draftColumn, newColumnDraft, newTerm, suggestedName, type ColumnDraft, type BeforeWhat, type RuleDraft, type TermDraft } from "../column-drafts";
import { aboutColumn, columnOf, draftLines, newDraft, thanStep, type DraftSchedule } from "../condition-drafts";
import { DURATION_UNITS, isWorkingUnit, type DurationUnit } from "../duration-units";
import { BESIDE_MOMENTS } from "../case-conditions";
import { countFiltered } from "../filter-count";
import { withUnits } from "../unit-words";
import { useWorkingHours, workingFilterSchedule } from "../working-hours";
import type { Phase } from "../phases";
import { CaseConditions, useFilterCount } from "./CaseConditions";
import type { FilterColumn } from "./ColumnValueFilter";

const PEOPLE = "org:resource";
const SIGNS: readonly [TermSign, string][] = [["+", "plus"], ["-", "less"], ["*", "times"], ["/", "divided by"]];
const WHICH: readonly [WhichValue, string][] = [["last", "the last one"], ["first", "the first one"], ["sum", "all added up"], ["mean", "their average"], ["least", "the lowest"], ["largest", "the highest"]];
/** Round LM-C239: the same of a step, which can look at those beside it. */
const WHOSE: readonly [WhichValue, string][] = [["last", "of the step"], ["before", "at the step before"], ["after", "at the step after"]];
const PAUSE_MS = 300;

const count = (value: number) => value.toLocaleString("en-US");
const figure = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2 });

/** What a column comes to: "Yes 312 cases (22%) · No 1,078 (78%)", or the range of its numbers. */
export function addedColumnText({ steps, cases: held, filled, distinct, values, numbers }: AddedColumnStat): string {
  const cases = steps ?? held, one = steps === undefined ? "case" : "step";
  if (!filled) return `No ${one} would have a value in it.`;
  const part = (of: number) => { const share = of / cases * 100; return share > 0 && share < 1 ? "under 1%" : `${Math.round(share)}%`; };
  const without = cases - filled, rest = without ? ` ${count(without)} of ${count(cases)} ${one}s have none.` : "";
  if (numbers) return `From ${figure(numbers.min)} to ${figure(numbers.max)}, ${figure(numbers.median)} in the middle, ${figure(numbers.mean)} on average.${rest}`;
  const shown = values.slice(0, 6).map(([value, of], at) => `${value} ${count(of)}${at ? "" : of === 1 ? ` ${one}` : ` ${one}s`} (${part(of)})`);
  return `${shown.join(" · ")}${distinct > shown.length ? ` · and ${count(distinct - shown.length)} more` : ""}.${rest}`;
}

/** The answer for `columns`, the last of them the one looked at; null while it is asked for. */
function useColumnStat(column: AddedColumn | null, filters: FilterOptions, start: (filters: FilterOptions & MinerOptions) => Promise<FilterOptions>): { stat: AddedColumnStat | null; error: string | null } {
  const asked = column ? { ...filters, addedColumns: [...filters.addedColumns ?? [], { ...column, name: column.name || "\u2026" }] } : null, key = asked && JSON.stringify(asked);
  const [known, setKnown] = useState<{ key: string; stat: AddedColumnStat | null; error: string | null } | null>(null);
  const latest = useRef({ asked, start });
  latest.current = { asked, start };
  useEffect(() => {
    if (!key) return;
    const stop = new AbortController(), timer = setTimeout(() => {
      latest.current.start(latest.current.asked!).then((ready) => askAddedColumns(ready, stop.signal))
        .then((stats) => { if (!stop.signal.aborted) setKnown({ key, stat: stats.at(-1) ?? null, error: null }); }, (error: Error) => { if (!stop.signal.aborted) setKnown({ key, stat: null, error: error.message }); });
    }, PAUSE_MS);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [key]);
  return key && known?.key === key ? known : { stat: null, error: null };
}

export interface AddColumnDialogProps {
  /** The column being changed; none: a new one. */
  column?: AddedColumn;
  /** Round LM-C347: what a new one opens with, where a finding asks for it. */
  suggested?: AddedColumn;
  /** The renames in force, and the columns that come before this one (it can be worked out from them). */
  filters: FilterOptions;
  /** All the reader's columns, whose names are taken. */
  columns: readonly AddedColumn[];
  activities: readonly string[];
  /** What the log holds, those before this one with it. */
  held: readonly FilterColumn[];
  numeric: ReadonlySet<string>;
  dated: ReadonlySet<string>;
  phases?: readonly Phase[];
  /** Adds the column each step's start is read from, where how long a case takes is asked (see start-durations.ts). */
  withStarts: (filters: FilterOptions & MinerOptions) => Promise<FilterOptions>;
  onDone: (column: AddedColumn) => void;
  onCancel: () => void;
}

export function AddColumnDialog({ column, suggested, filters, columns, activities, held, numeric, dated, phases, withStarts, onDone, onCancel }: AddColumnDialogProps) {
  const [draft, setDraft] = useState<ColumnDraft>(() => column ?? suggested ? columnDraft((column ?? suggested)!) : newColumnDraft());
  const [refused, setRefused] = useState(false);
  const box = useRef<HTMLDivElement | null>(null), title = useId(), choices = useId();
  const [setting, setSetting] = useWorkingHours();
  const working = workingFilterSchedule(setting), schedule: DraftSchedule = "error" in working ? working : { ...working, text: setting.text };
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.querySelector<HTMLElement>("input:checked")?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const set = (change: Partial<ColumnDraft>) => { setRefused(false); setDraft((current) => ({ ...current, ...change })); };

  const read = draftColumn(draft, schedule), whole = "column" in read ? read.column : null, suggestion = whole ? suggestedName(whole) : "";
  const name = draft.name.trim() || suggestion, taken = nameTaken(name, held.map(({ key }) => key).filter((key) => !filters.addedColumns?.some((other) => key === `case:${other.name}`)), columns, column?.name);
  const { stat, error } = useColumnStat(whole, filters, withStarts);
  // The cases each condition holds for by itself, over all the groups at once.
  const { each } = draft, drafts = !each && (draft.choice === "yes" || draft.choice === "groups") ? draft.rules : [], all = useMemo(() => drafts.flatMap(({ lines }) => lines), [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  const { lines, places } = draftLines(all, schedule);
  const counted = useFilterCount(countFiltered0, lines.length ? { ...filters, caseConditions: lines } : null);
  const met = new Map(places.map((place, at) => [place, counted?.conditions[at]]));

  const finish = () => {
    if (!whole || taken) { setRefused(true); return; }
    onDone({ ...whole, name });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); return; }
    if (event.key !== "Tab") return;
    const fields = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not([disabled]), select, input:not([type=radio]), input[type=radio]:checked") ?? []), first = fields[0], last = fields.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };

  const steps = (label: string, value: string, change: (step: string) => void, none: string) => <select aria-label={label} value={value} onChange={(event) => change(event.target.value)}>
    <option value="">{none}</option>
    {value && !activities.includes(value) && <option value={value}>{value}</option>}
    {activities.map((step) => <option key={step} value={step}>{step}</option>)}
  </select>;
  const missing = (key: string, among: readonly FilterColumn[]) => key && !among.some((other) => other.key === key) && <option value={key}>{key.replace(/^case:(?=.)/, "")}</option>;
  const numbers = held.filter(({ key }) => numeric.has(key)), dates = held.filter(({ key }) => dated.has(key)), stepwise = held.filter(({ key }) => !key.startsWith("case:"));
  const hours = <input type="text" aria-label="Working hours" value={setting.text} placeholder="Mon-Fri 09:00-17:00" onChange={(event) => setSetting({ ...setting, text: event.target.value })} />;

  const rule = (at: number, change: Partial<RuleDraft> | null) => set({ rules: draft.rules.flatMap((other, index) => index !== at ? [other] : change ? [{ ...other, ...change }] : []) });
  let before = 0;
  const conditions = ({ lines: own }: RuleDraft, at: number) => {
    const from = before;
    before += own.length;
    const counts = Object.fromEntries(own.flatMap((line, index) => line.flatMap((_, place) => { const cases = met.get(`${from + index}.${place}`); return cases === undefined ? [] : [[`${index}.${place}`, cases]]; })));
    return <CaseConditions lines={own} onChange={(next) => rule(at, { lines: next })} activities={activities} columns={held} numeric={numeric} dated={dated} phases={phases} schedule={schedule} counts={counts} hours={hours} hint={false} each={each} />;
  };

  const term = (at: number, change: Partial<TermDraft> | null) => set({ terms: draft.terms.flatMap((other, index) => index !== at ? [other] : change ? [{ ...other, ...change }] : []) });
  const moment = (label: string, value: string, change: (text: string) => void) => <select aria-label={label} value={value} onChange={(event) => change(event.target.value)}>
    <option value="">pick…</option>
    {each ? <><option value="start">the step</option>{Object.entries(BESIDE_MOMENTS).map(([kind, text]) => <option key={kind} value={kind}>{text}</option>)}</> : <optgroup label="The case"><option value="start">its start</option><option value="end">its end</option></optgroup>}
    {!each && <optgroup label="When a step is done">{activities.map((step) => <option key={step} value={thanStep(step)}>{step}</option>)}{value.startsWith("step:") && !activities.includes(value.slice(5)) && <option value={value}>{value.slice(5)}</option>}</optgroup>}
    {(dates.length > 0 || columnOf(value) !== null) && <optgroup label={each ? "A date" : "A date of the case"}>{dates.map((other) => <option key={other.key} value={aboutColumn(other.key)}>{other.label}</option>)}{columnOf(value) !== null && !dates.some(({ key }) => aboutColumn(key) === value) && <option value={value}>{columnOf(value)!.replace(/^case:(?=.)/, "")}</option>}</optgroup>}
  </select>;
  const time = (own: TermDraft, at: number) => {
    // Hours of work are counted between two steps: a date has no hour.
    const day = columnOf(own.from) !== null || columnOf(own.to) !== null;
    return <>
      {draft.choice === "time" && <span className="case-condition-word">The</span>}
      <select aria-label="Counted in" value={own.unit} onChange={(event) => term(at, { unit: event.target.value as DurationUnit })}>{DURATION_UNITS.filter((unit) => !day || !isWorkingUnit(unit) || unit === own.unit).map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>
      <span className="case-condition-word">from</span>{moment("From", own.from, (from) => term(at, { from }))}
      <span className="case-condition-word">to</span>{moment("To", own.to, (to) => term(at, { to }))}
    </>;
  };
  const termRow = (own: TermDraft, at: number) => {
    const key = columnOf(own.what), distinct = own.what.startsWith("distinct:") ? own.what.slice(9) : null, stepped = !each && (key !== null && !key.startsWith("case:") || own.what === "times" || distinct !== null);
    return <div key={at} className="case-condition" role="group" aria-label={`Part ${at + 1} of the calculation`}>
      {at > 0 && <select aria-label="What is done with it" value={own.sign} onChange={(event) => term(at, { sign: event.target.value as TermSign })}>{SIGNS.map(([sign, text]) => <option key={sign} value={sign}>{text}</option>)}</select>}
      <select aria-label="What to reckon with" value={own.what} onChange={(event) => term(at, { ...newTerm(own.sign, event.target.value) })}>
        <option value="">choose…</option>
        {(numbers.length > 0 || key !== null) && <optgroup label="Columns of numbers">{numbers.map((other) => <option key={other.key} value={aboutColumn(other.key)}>{other.label}</option>)}{key !== null && !numbers.some((other) => other.key === key) && <option value={own.what}>{key.replace(/^case:(?=.)/, "")}</option>}</optgroup>}
        <optgroup label={each ? "Others" : "Counts and times"}><option value="time">a time from … to …</option>{each ? <><option value="turn">how often the step was done so far</option><option value="place">its place among the steps of the case</option></> : <><option value="times">how often a step is done</option><option value="events">the number of events</option></>}{!each && held.some((other) => other.key === PEOPLE) && <option value={`distinct:${PEOPLE}`}>the number of people</option>}<option value="constant">a number</option></optgroup>
        {!each && stepwise.some((other) => other.key !== PEOPLE) && <optgroup label="How many different">{stepwise.filter((other) => other.key !== PEOPLE).map((other) => <option key={other.key} value={`distinct:${other.key}`}>different values of {other.label}</option>)}</optgroup>}
      </select>
      {own.what === "time" && time(own, at)}
      {own.what === "constant" && <input type="text" inputMode="decimal" className="add-column-number" aria-label="Number" value={own.number} onChange={(event) => term(at, { number: event.target.value })} />}
      {stepped && steps("On which step", own.step, (step) => term(at, { step }), own.what === "times" ? "pick a step…" : "on any step")}
      {key !== null && !key.startsWith("case:") && <select aria-label={each ? "Of which step" : "Which of a case's numbers"} value={own.which} onChange={(event) => term(at, { which: event.target.value as WhichValue })}>{(each ? WHOSE : WHICH).map(([which, text]) => <option key={which} value={which}>{text}</option>)}</select>}
      {draft.terms.length > 1 && <button type="button" className="case-condition-off" aria-label="Remove this part" title="Remove this part" onClick={() => term(at, null)}>×</button>}
    </div>;
  };
  const counting = draft.choice === "time" ? draft.terms.slice(0, 1) : draft.choice === "number" ? draft.terms : [];
  const lacks = "lacks" in read ? read.lacks : null, wrong = lacks ? `Not complete yet: ${lacks}.` : taken ? name ? `Pick another name: ${taken}.` : "Give the column a name." : null;

  return <div className="palette-veil add-column-veil">
    <div ref={box} className="confirm-dialog add-column" role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={onKeyDown}>
      <h2 id={title}>{column ? `Change the column “${column.name}”` : "Add a column"}</h2>
      {column ? <p className="filters-hint">Worked out for every {each ? "step" : "case"}.</p> : <fieldset className="add-column-level"><legend>Worked out for</legend>
        {[false, true].map((level) => <label key={String(level)}><input type="radio" name={`${choices}-level`} checked={each === level} onChange={() => setDraft((current) => current.each === level ? current : newColumnDraft(current.choice, current.name, level))} />{level ? "every step (such as the team of whoever did it)" : "every case"}</label>)}</fieldset>}
      <p className="filters-hint">From then on it is a column like any other: to filter and compare by, in tables, the report and the downloads. The file itself is not changed.</p>
      <fieldset className="add-column-choices"><legend className="sr-only">What it holds</legend>
        {columnChoices(each).map(([choice, label, example]) => <label key={choice} className={draft.choice === choice ? "picked" : undefined}>
          <input type="radio" name={choices} value={choice} checked={draft.choice === choice} onChange={() => setDraft((current) => current.choice === choice ? current : { ...newColumnDraft(choice, current.name, current.each),
            // Conditions already set stay between a yes or no and groups.
            ...(["yes", "groups"].includes(current.choice) && ["yes", "groups"].includes(choice) ? { rules: choice === "yes" ? [{ ...current.rules[0], value: current.rules[0]?.value || "Yes" }] : current.rules, otherwise: choice === "yes" ? current.otherwise || "No" : current.otherwise } : {}) })} />
          <strong>{label}</strong><span>{example}</span></label>)}
      </fieldset>
      {(draft.choice === "yes" || draft.choice === "groups") && <div className="add-column-rules">
        {draft.rules.map((own, at) => <div key={at} className="add-column-rule" role="group" aria-label={draft.choice === "yes" ? "When it is true" : `Group ${at + 1}`}>
          <div className="case-condition">
            <input type="text" aria-label={draft.choice === "yes" ? "What it says where it is true" : "Name of the group"} placeholder={draft.choice === "yes" ? "Yes" : "name of the group"} value={own.value} onChange={(event) => rule(at, { value: event.target.value })} />
            <span className="case-condition-word">{draft.choice === "yes" ? "where" : at ? "else where" : "where"}</span>
            {draft.choice === "groups" && draft.rules.length > 1 && <button type="button" className="case-condition-off" aria-label={`Remove the group ${own.value || at + 1}`} title="Remove this group" onClick={() => rule(at, null)}>×</button>}
          </div>
          {conditions(own, at)}
        </div>)}
        {draft.choice === "groups" && <button type="button" className="btn-ghost" onClick={() => set({ rules: [...draft.rules, { value: "", lines: [[newDraft()]] }] })}>Add a group</button>}
        <label className="case-condition"><span className="case-condition-word">{draft.choice === "yes" ? "and otherwise" : each ? "All other steps:" : "All other cases:"}</span>
          <input type="text" aria-label="What it says otherwise" value={draft.otherwise} placeholder="nothing" onChange={(event) => set({ otherwise: event.target.value })} /></label>
        <small className="filters-hint">{[draft.rules.some(({ lines: own }) => own.length > 1) && `Every line must be true of a ${each ? "step" : "case"}.`, draft.rules.some(({ lines: own }) => own.some((line) => line.length > 1)) && "In a line with “or”, one of its conditions is enough.", draft.choice === "groups" && draft.rules.length > 1 && `A ${each ? "step" : "case"} goes to the first group it fits.`].filter(Boolean).join(" ")}</small>
      </div>}
      {draft.choice === "bands" && <div className="case-condition">
        <span className="case-condition-word">Bands of</span>
        <select aria-label="Column of numbers" value={draft.bandsOf} onChange={(event) => set({ bandsOf: event.target.value })}><option value="">pick a column…</option>{numbers.map((other) => <option key={other.key} value={other.key}>{other.label}</option>)}{missing(draft.bandsOf, numbers)}</select>
        <span className="case-condition-word">with a new one from</span>
        <input type="text" aria-label="Limits of the bands" placeholder="1000; 5000; 10000" value={draft.limits} onChange={(event) => set({ limits: event.target.value })} />
        {!numbers.length && <small className="filters-hint">This log has no column of numbers. A time or a calculation added first can be put in bands.</small>}
      </div>}
      {draft.choice === "time" && <div className="case-condition">{time(draft.terms[0], 0)}</div>}
      {draft.choice === "number" && <div className="add-column-rules">
        {draft.terms.map(termRow)}
        <button type="button" className="btn-ghost" onClick={() => set({ terms: [...draft.terms, newTerm()] })}>Add a part</button>
        {draft.terms.length > 2 && <small className="filters-hint">Reckoned from top to bottom, each with the result so far.</small>}
      </div>}
      {counting.some((own) => own.what === "time" && isWorkingUnit(own.unit)) && <label className="case-condition"><span className="case-condition-word">Working hours</span>{hours}</label>}
      {draft.choice === "taken" && each && <div className="case-condition">
        <select aria-label="Column" value={draft.key} onChange={(event) => set({ key: event.target.value })}><option value="">pick what…</option><option value="concept:name">Which step it is</option>{stepwise.map((other) => <option key={other.key} value={other.key}>{other.key === PEOPLE ? "Who did it" : other.label}</option>)}{missing(draft.key === "concept:name" ? "" : draft.key, stepwise)}</select>
        <span className="case-condition-word">of</span>
        <select aria-label="Of which step" value={draft.beside} onChange={(event) => set({ beside: event.target.value as ColumnDraft["beside"] })}><option value="before">the step before</option><option value="after">the step after</option></select>
      </div>}
      {draft.choice === "taken" && !each && <div className="case-condition">
        <select aria-label="Which one, where there are several" value={draft.first ? "first" : "last"} onChange={(event) => set({ first: event.target.value === "first" })}><option value="last">The last</option><option value="first">The first</option></select>
        <select aria-label="Column" value={draft.key} onChange={(event) => set({ key: event.target.value })}><option value="">pick a column…</option>{stepwise.map((other) => <option key={other.key} value={other.key}>{other.key === PEOPLE ? "Who did it" : other.label}</option>)}{missing(draft.key, stepwise)}</select>
        <span className="case-condition-word">at</span>{steps("On which step", draft.step, (step) => set({ step }), "any step")}
      </div>}
      {draft.choice === "before" && !each && <div className="case-condition">
        <span className="case-condition-word">Of the cases with the same</span>
        <select aria-label="What they have in common" value={draft.key} onChange={(event) => set({ key: event.target.value })}><option value="">customer, machine…</option>{held.map((other) => <option key={other.key} value={other.key}>{other.key === PEOPLE ? "Who did the first step" : other.label}</option>)}{missing(draft.key, held)}</select>
        <span className="case-condition-word">that began before it:</span>
        <select className="add-column-before" aria-label="What is asked of them" value={draft.before} onChange={(event) => set({ before: event.target.value as BeforeWhat })}>{BEFORE_WHAT.map(([what, text]) => <option key={what} value={what}>{text}</option>)}</select>
        {(draft.before === "ended" || draft.before === "began" || draft.before === "took") && <><span className="case-condition-word">in</span>
          <select aria-label="Counted in" value={draft.beforeUnit} onChange={(event) => set({ beforeUnit: event.target.value as DurationUnit })}>{DURATION_UNITS.filter((unit) => !isWorkingUnit(unit)).map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select></>}
        {(draft.before === "step" || draft.before === "streak") && <>{steps("Which step", draft.step, (step) => set({ step }), "pick a step…")}</>}
        {draft.before === "value" && <select aria-label="Column of the last one" value={draft.beforeKey} onChange={(event) => set({ beforeKey: event.target.value })}><option value="">pick what…</option><option value="concept:name">The step it had come to</option>{held.map((other) => <option key={other.key} value={other.key}>{other.key === PEOPLE ? "Who did it last" : other.label}</option>)}{missing(draft.beforeKey === "concept:name" ? "" : draft.beforeKey, held)}</select>}
        <small className="filters-hint">{draft.before === "took" ? "None where it was still open when this one began, and for the first case of each." : draft.before === "streak" ? "0 where the last one had not when this one began; the first case of each has none." : draft.before === "step" ? "Yes or No, as far as the last one had come when this one began; the first case of each has none." : draft.before === "value" ? "As it was when this one began; the first case of each has none." : draft.before === "ended" ? "0 while an earlier one is still open; the first case of each has none." : draft.before === "began" ? "The first case of each has none." : "Counted in the whole log, before any filter."}</small>
      </div>}
      <label className="add-column-name"><span>Name of the column</span><input type="text" maxLength={80} value={draft.name} placeholder={suggestion || "such as Late"} onChange={(event) => set({ name: event.target.value })}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); finish(); } }} /></label>
      <p className="add-column-result" role="status">{whole ? error ?? (stat ? withUnits(addedColumnText(stat)) : "Working it out…") : "What it comes to on this log shows here."}</p>
      {refused && wrong && <p className="add-column-wrong" role="alert">{wrong}</p>}
      <div className="confirm-actions">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn-open" onClick={finish}>{column ? "Change the column" : "Add the column"}</button>
      </div>
    </div>
  </div>;
}

const countFiltered0 = (options: FilterOptions & MinerOptions, signal: AbortSignal) => countFiltered(options, signal);
