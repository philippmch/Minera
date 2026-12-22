import { useMemo, useState, type ReactNode } from "react";
import { RULES_STEP, shownRules } from "../rule-lists";

const n = (value: number) => value.toLocaleString("en-US");

/** A list of rules, the first fifty at once and more per click. */
export function RuleList<T>({ rules, className, weight, order = "The first", children }: {
  rules: readonly T[];
  className?: string;
  /** Rules shown first when the list is cut: the heaviest. */
  weight?: (rule: T) => number;
  /** What the rules shown first are, before their number. */
  order?: string;
  children: (rule: T, index: number) => ReactNode;
}) {
  const [limit, setLimit] = useState(RULES_STEP);
  const shown = useMemo(() => shownRules(rules, limit, weight), [rules, limit, weight]);
  const left = rules.length - shown.length;
  return <>
    <ul className={className}>{shown.map(children)}</ul>
    {left > 0 && <p className="rules-more">{order} {n(shown.length)} of {n(rules.length)}.{" "}
      <button type="button" className="btn-ghost" onClick={() => setLimit(shown.length + RULES_STEP)}>Show {n(Math.min(left, RULES_STEP))} more</button></p>}
  </>;
}

/** Narrows long rule lists to the ones about a step; shown when there are enough rules to look through. */
export function RuleSearch({ value, found, onChange }: { value: string; found: number | null; onChange: (value: string) => void }) {
  return <div className="rules-search">
    <label className="filters-field"><span>Rules about a step</span>
      <input type="search" value={value} placeholder="Part of its name" onChange={(event) => onChange(event.target.value)} /></label>
    {found !== null && <span className="muted" role="status">{found === 0 ? "No rule names such a step." : `${n(found)} ${found === 1 ? "rule" : "rules"}`}</span>}
  </div>;
}
