// Round LM-C85: keep (or leave out) the cases with a column's values, picked in the Filters panel. The panel could
// only drop values one by one: "Plant Cologne" meant a click on each of the other plants, and one column at a time.
import { useEffect, useState } from "react";
import type { AttributeCondition } from "../api";
import { withCondition } from "../attribute-breakdown";
import type { ColumnValues } from "../column-values";
import { rangeOf, withRange, type ConditionDraft } from "../condition-drafts";
import { CHIP_LIMIT, visibleChips } from "./FilterChips";
import { moreRowsText, PORTION, rowsShown } from "./useRowsShown";

export interface FilterColumn {
  /** As a condition names it: "case:" in front of a case's own attribute. */
  key: string;
  label: string;
  values: readonly string[];
  /** All its different values; `values` may hold the most frequent only. */
  distinct: number;
  /** Round SL: how many cases of the whole log have each value, once the column was asked for (column-values.ts). */
  cases?: ReadonlyMap<string, number>;
  /** Of a column of numbers the least and the largest. */
  numbers?: { min: number; max: number };
}

/** Round SL: the columns with all the values that are known of them by now. */
export const withAllValues = (columns: readonly FilterColumn[], known: ReadonlyMap<string, ColumnValues>): readonly FilterColumn[] => known.size ? columns.map((column) => {
  const all = known.get(column.key);
  return all?.values.length ? { ...column, values: all.values.map(([value]) => value), distinct: all.distinct, cases: new Map(all.values), ...(all.numbers ? { numbers: all.numbers } : {}) } : column;
}) : columns;

/** The columns to pick values of: who worked on a case, then the events' and the cases' own, each once. */
export function filterColumns(attributes: readonly { key: string; distinct_values: number; values: readonly { value: string }[] }[], caseAttributes: typeof attributes, resources: readonly string[]): FilterColumn[] {
  const own = new Set(attributes.map((column) => column.key));
  const listed = (key: string, label: string, column: (typeof attributes)[number]): FilterColumn => ({ key, label, values: column.values.map(({ value }) => value), distinct: column.distinct_values });
  return [
    ...resources.length ? [{ key: "org:resource", label: "Who worked on it", values: resources, distinct: resources.length }] : [],
    ...attributes.filter(({ key }) => key !== "concept:name" && key !== "org:resource" && key !== "lifecycle:transition").map((column) => listed(column.key, column.key, column)),
    ...caseAttributes.map((column) => listed(`case:${column.key}`, own.has(column.key) ? `${column.key} (of the case)` : column.key, column)),
  ];
}

/** `conditions` with a value of a column picked, or no longer. */
export function togglePicked(conditions: AttributeCondition[], key: string, value: string, keep: boolean): AttributeCondition[] {
  const at = conditions.findIndex((condition) => condition.key === key && !condition.activity), side = keep ? "keep" : "remove";
  if (at < 0 || !conditions[at][side]?.includes(value)) return withCondition({ attributeConditions: conditions }, { key }, [value], keep).attributeConditions ?? [];
  const next = { ...conditions[at], [side]: conditions[at][side]!.filter((other) => other !== value) };
  return next.keep?.length || next.remove?.length ? conditions.map((condition, index) => index === at ? next : condition) : conditions.filter((_, index) => index !== at);
}

/** As many columns stand side by side to be clicked; more are a list. */
const SIDE_BY_SIDE = 16;

/** From this many different numbers on a range is asked for beside them, and from CHIP_LIMIT on in their place. */
const RANGED = 6;
/** Values that match what is typed are picked at once up to this many. */
const PICKED_AT_ONCE = 500;
const count = (value: number) => value.toLocaleString("en-US");

export function ColumnValueFilter({ columns, conditions, onChange, look, onLook, numeric, lines = [], onLines }: {
  columns: readonly FilterColumn[]; conditions: AttributeCondition[]; onChange: (conditions: AttributeCondition[]) => void;
  /** Round LM-C294: a column to open, anew with each serial. */ look?: { key: string; serial: number } | null;
  /** Round SL: told which column is open, so that all its values are asked for. */ onLook?: (key: string) => void;
  /** The columns that hold numbers, and the lines of "Conditions combined", where a range of them is kept. */
  numeric?: ReadonlySet<string>; lines?: ConditionDraft[][]; onLines?: (lines: ConditionDraft[][]) => void;
}) {
  const held = conditions.find((condition) => !condition.activity && columns.some((column) => column.key === condition.key));
  const [picked, setPicked] = useState<string | null>(null), key = picked ?? held?.key ?? "";
  const [asked, setAsked] = useState<"keep" | "remove" | null>(null);
  const [query, setQuery] = useState(""), [most, setMost] = useState(0);
  const pick = (next: string) => { setPicked(next); setAsked(null); setQuery(""); setMost(0); };
  useEffect(() => { if (look && columns.some((candidate) => candidate.key === look.key)) pick(look.key); }, [look?.serial]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onLook?.(key); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!columns.length) return null;
  const column = columns.find((candidate) => candidate.key === key), condition = conditions.find((candidate) => candidate.key === key && !candidate.activity);
  // The side its values are on; with values on both, the one looked at.
  const side = asked ?? (condition?.remove?.length && !condition.keep?.length ? "remove" : "keep"), chosen = new Set(condition?.[side] ?? []);
  const turn = (next: "keep" | "remove") => {
    setAsked(next);
    // What was picked moves along: "keep Cologne" becomes "leave out Cologne".
    if (condition?.[side]?.length && next !== side) onChange(conditions.map((other) => other === condition ? { key, [next]: [...new Set([...condition[next] ?? [], ...condition[side]!])] } : other));
  };
  const listed = new Set(column?.values), names = column ? [...column.values, ...[...chosen].filter((value) => !listed.has(value))] : [];
  const long = column ? names.length > CHIP_LIMIT || column.distinct > column.values.length : false, typed = query.trim();
  // Round SL: nobody looks for one of 90,000 amounts: those are asked for by a range, and one of them only when it is typed.
  const ranged = column && numeric?.has(key) && onLines && column.distinct >= RANGED ? rangeOf(lines, key) ?? { from: "", to: "" } : null, amounts = ranged !== null && column!.distinct > CHIP_LIMIT && !typed;
  const matches = typed ? names.filter((name) => name.toLowerCase().includes(typed.toLowerCase())) : names;
  const shown = amounts ? [...chosen] : visibleChips(names, (name) => chosen.has(name), query, false, rowsShown(matches.length, CHIP_LIMIT, most)), more = amounts ? null : moreRowsText(matches.length, shown.length);
  const notYet = typed ? matches.filter((name) => !chosen.has(name)) : [];
  const has = (candidate: FilterColumn) => conditions.some((other) => other.key === candidate.key && !other.activity) || rangeOf(lines, candidate.key) !== null, few = columns.length <= SIDE_BY_SIDE;
  const bound = (end: "from" | "to", label: string, hint: number | undefined) => <label className="filters-field"><span>{label}</span>
    <input type="number" step="any" value={ranged![end]} placeholder={hint === undefined ? "any" : String(hint)} onChange={(event) => onLines!(withRange(lines, key, end === "from" ? event.target.value : ranged!.from, end === "to" ? event.target.value : ranged!.to))} /></label>;
  return <div className="filters-values" data-place="values">
    {/* Round LM-C173: behind a list that read "choose a column…" nobody could tell that "Priority High" is picked here. */}
    {few && <div className="filters-columns" role="group" aria-label="Columns to pick values of">
      {columns.map((candidate) => <button type="button" key={candidate.key} className={candidate.key === key ? "filters-column open" : "filters-column"} aria-expanded={candidate.key === key} onClick={() => pick(candidate.key === key ? "" : candidate.key)}>{candidate.label}{has(candidate) ? " ✓" : ""}</button>)}
    </div>}
    {(!few || column) && <div className="filters-row">
      {!few && <label className="filters-field">
        <span>Column</span>
        <select value={key} onChange={(event) => pick(event.target.value)}>
          <option value="">choose a column…</option>
          {columns.map((candidate) => <option key={candidate.key} value={candidate.key}>{candidate.label}{has(candidate) ? " ✓" : ""}</option>)}
        </select>
      </label>}
      {ranged && <>{bound("from", `${column!.label} from`, column!.numbers?.min)}{bound("to", "to", column!.numbers?.max)}</>}
      {column && (!amounts || chosen.size > 0) && <label className="filters-field">
        <span>Cases with the values picked below</span>
        <select value={side} onChange={(event) => turn(event.target.value as "keep" | "remove")}>
          <option value="keep">keep only these</option>
          <option value="remove">leave them out</option>
        </select>
      </label>}
    </div>}
    {column && <div className="filters-activities">
      {long && <input className="filters-chip-search" type="search" value={query} placeholder={amounts ? `Or pick one of ${count(column.distinct)} values` : `Find among ${count(column.distinct)} values`} aria-label={`Find values of ${column.label}`} onChange={(event) => { setQuery(event.target.value); setMost(0); }} />}
      <div className="filters-chips" role="group" aria-label={`Values of ${column.label}`}>
        {shown.map((name) => { const cases = column.cases?.get(name); return <button type="button" key={name} className={chosen.has(name) ? "filters-chip picked" : "filters-chip unpicked"} aria-pressed={chosen.has(name)} title={cases === undefined ? undefined : `${count(cases)} ${cases === 1 ? "case has" : "cases have"} it`}
          onClick={() => onChange(togglePicked(conditions, key, name, side === "keep"))}>{name}{cases !== undefined && <span className="filters-chip-count">{count(cases)}</span>}</button>; })}
        {more && <button type="button" className="btn-ghost filters-chip-more" onClick={() => setMost(shown.length + PORTION)}>{more}</button>}
        {notYet.length > 1 && matches.length <= PICKED_AT_ONCE && <button type="button" className="btn-ghost filters-chip-more" onClick={() => onChange(notYet.reduce((all, name) => togglePicked(all, key, name, side === "keep"), conditions))}>Pick all {count(matches.length)} with “{typed}”</button>}
        {column.distinct > column.values.length && typed && !listed.has(typed) && !chosen.has(typed) && <button type="button" className="btn-ghost filters-chip-more" onClick={() => { onChange(togglePicked(conditions, key, typed, side === "keep")); setQuery(""); }}>Pick “{typed}”</button>}
        {typed && !matches.length && column.distinct === column.values.length && <span className="filters-chip-none">No value holds “{typed}”.</span>}
      </div>
      {!amounts && column.distinct > column.values.length && <small className="filters-hint">The {count(column.values.length)} most frequent of {count(column.distinct)} values are listed; type another one in full to pick it.</small>}
    </div>}
  </div>;
}
