// Round LM-C85: keep (or leave out) the cases with a column's values, picked in the Filters panel. The panel could
// only drop values one by one: "Plant Cologne" meant a click on each of the other plants, and one column at a time.
import { useEffect, useState } from "react";
import type { AttributeCondition } from "../api";
import { withCondition } from "../attribute-breakdown";
import { CHIP_LIMIT, visibleChips } from "./FilterChips";

export interface FilterColumn {
  /** As a condition names it: "case:" in front of a case's own attribute. */
  key: string;
  label: string;
  values: readonly string[];
  /** All its different values; `values` may hold the most frequent only. */
  distinct: number;
}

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

export function ColumnValueFilter({ columns, conditions, onChange, look }: { columns: readonly FilterColumn[]; conditions: AttributeCondition[]; onChange: (conditions: AttributeCondition[]) => void; /** Round LM-C294: a column to open, anew with each serial. */ look?: { key: string; serial: number } | null }) {
  const held = conditions.find((condition) => !condition.activity && columns.some((column) => column.key === condition.key));
  const [picked, setPicked] = useState<string | null>(null), key = picked ?? held?.key ?? "";
  const [asked, setAsked] = useState<"keep" | "remove" | null>(null);
  const [query, setQuery] = useState(""), [showAll, setShowAll] = useState(false);
  const pick = (next: string) => { setPicked(next); setAsked(null); setQuery(""); setShowAll(false); };
  useEffect(() => { if (look && columns.some((candidate) => candidate.key === look.key)) pick(look.key); }, [look?.serial]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!columns.length) return null;
  const column = columns.find((candidate) => candidate.key === key), condition = conditions.find((candidate) => candidate.key === key && !candidate.activity);
  // The side its values are on; with values on both, the one looked at.
  const side = asked ?? (condition?.remove?.length && !condition.keep?.length ? "remove" : "keep"), chosen = new Set(condition?.[side] ?? []);
  const turn = (next: "keep" | "remove") => {
    setAsked(next);
    // What was picked moves along: "keep Cologne" becomes "leave out Cologne".
    if (condition?.[side]?.length && next !== side) onChange(conditions.map((other) => other === condition ? { key, [next]: [...new Set([...condition[next] ?? [], ...condition[side]!])] } : other));
  };
  const names = column ? [...column.values, ...[...chosen].filter((value) => !column.values.includes(value))] : [];
  const long = column ? names.length > CHIP_LIMIT || column.distinct > column.values.length : false;
  const shown = visibleChips(names, (name) => chosen.has(name), query, showAll), typed = query.trim();
  const matching = typed ? names.filter((name) => name.toLowerCase().includes(typed.toLowerCase())).length : names.length;
  const has = (candidate: FilterColumn) => conditions.some((other) => other.key === candidate.key && !other.activity), few = columns.length <= SIDE_BY_SIDE;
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
      {column && <label className="filters-field">
        <span>Cases with the values picked below</span>
        <select value={side} onChange={(event) => turn(event.target.value as "keep" | "remove")}>
          <option value="keep">keep only these</option>
          <option value="remove">leave them out</option>
        </select>
      </label>}
    </div>}
    {column && <div className="filters-activities">
      {long && <input className="filters-chip-search" type="search" value={query} placeholder={`Find among ${column.distinct.toLocaleString("en-US")} values`} aria-label={`Find values of ${column.label}`} onChange={(event) => setQuery(event.target.value)} />}
      <div className="filters-chips" role="group" aria-label={`Values of ${column.label}`}>
        {shown.map((name) => <button type="button" key={name} className={chosen.has(name) ? "filters-chip picked" : "filters-chip unpicked"} aria-pressed={chosen.has(name)} onClick={() => onChange(togglePicked(conditions, key, name, side === "keep"))}>{name}</button>)}
        {matching > shown.length && <button type="button" className="btn-ghost filters-chip-more" onClick={() => setShowAll(true)}>Show all {matching.toLocaleString("en-US")}</button>}
        {column.distinct > column.values.length && typed && !names.includes(typed) && <button type="button" className="btn-ghost filters-chip-more" onClick={() => { onChange(togglePicked(conditions, key, typed, side === "keep")); setQuery(""); }}>Pick “{typed}”</button>}
      </div>
      {column.distinct > column.values.length && <small className="filters-hint">The {column.values.length.toLocaleString("en-US")} most frequent of {column.distinct.toLocaleString("en-US")} values are listed; type another one in full to pick it.</small>}
    </div>}
  </div>;
}
