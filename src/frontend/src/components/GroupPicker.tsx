import { useState, type ReactNode } from "react";
import type { CaseGroup } from "../case-groups";
import type { NamedGroup } from "../named-groups";
import { CHIP_LIMIT, visibleChips } from "./FilterChips";
import { moreRowsText, PORTION, rowsShown } from "./useRowsShown";

const count = (value: number) => value.toLocaleString("en-US");
/** Groups that match what is typed are picked at once up to this many. */
const PICKED_AT_ONCE = 500;

/** Round SM: the groups that make up one side of Compare, clicked together. */
export function GroupPicker({ label, side, groups, chosen, named = [], naming, onChange, onDone }: {
  /** What is put together, such as "Vendor". */
  label: string; /** The side of the comparison they make up, as its box is labelled. */ side: "Compare" | "With"; groups: readonly CaseGroup[]; /** Their ids. */ chosen: readonly string[]; /** Round SN: those of one's own that have a name, which pick all of theirs; and the field that names these. */ named?: readonly NamedGroup[]; naming?: ReactNode; onChange: (ids: string[]) => void; onDone: () => void;
}) {
  const [query, setQuery] = useState(""), [most, setMost] = useState(0);
  const picked = new Set(chosen), byId = new Map(groups.map((group) => [group.id, group])), typed = query.trim().toLowerCase(), long = groups.length > CHIP_LIMIT;
  const matches = typed ? groups.filter(({ name }) => name.short.toLowerCase().includes(typed)) : groups, ids = matches.map(({ id }) => id);
  const shown = visibleChips(ids, (id) => picked.has(id), "", false, rowsShown(ids.length, CHIP_LIMIT, most)), more = moreRowsText(ids.length, shown.length), notYet = typed ? ids.filter((id) => !picked.has(id)) : [];
  return <div className="compare-gather" role="group" aria-label={`Put together: ${label}`}>
    <p className="filters-hint">Click all that belong together under “{side}”. Cases of any of them count as one group.</p>
    {named.length > 0 && <div className="filters-chips compare-own-groups"><span className="filters-label">Your groups</span>{named.map(({ name, values }) => { const own = groups.filter((group) => group.values?.some((value) => values.includes(value))).map(({ id }) => id); return own.length > 0 && <button type="button" key={name} className="btn-ghost filters-chip-more" onClick={() => onChange(own)}>{name} ({count(own.length)})</button>; })}</div>}
    {long && <input className="filters-chip-search" type="search" value={query} placeholder={`Find among ${count(groups.length)}`} aria-label={`Find ${label} to put together`} onChange={(event) => { setQuery(event.target.value); setMost(0); }} />}
    <div className="filters-chips">
      {shown.map((id) => { const { name, cases } = byId.get(id)!, on = picked.has(id); return <button type="button" key={id} className={on ? "filters-chip picked" : "filters-chip unpicked"} aria-pressed={on} onClick={() => onChange(on ? chosen.filter((other) => other !== id) : [...chosen, id])}>
        {name.short}{cases !== undefined && <span className="filters-chip-count">{count(cases)}</span>}</button>; })}
      {more && <button type="button" className="btn-ghost filters-chip-more" onClick={() => setMost(shown.length + PORTION)}>{more}</button>}
      {notYet.length > 1 && ids.length <= PICKED_AT_ONCE && <button type="button" className="btn-ghost filters-chip-more" onClick={() => onChange([...chosen, ...notYet])}>Pick all {count(ids.length)} with “{query.trim()}”</button>}
      {typed && !ids.length && <span className="filters-chip-none">None holds “{query.trim()}”.</span>}
    </div>
    <div className="query-actions"><button type="button" className="btn-ghost compare-part" onClick={onDone}>Done</button>{naming}</div>
  </div>;
}
