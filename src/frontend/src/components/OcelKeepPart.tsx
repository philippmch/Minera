import { useState } from "react";
import type { OcelFilterForm } from "../ocel-preparation";

interface Counted { name: string; count: number }
const STEPS_SHOWN = 14, count = (n: number) => n.toLocaleString("en-US");
const namesIn = (json: string): string[] => { try { const names: unknown = JSON.parse(json); return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : []; } catch { return []; } };
const HOW_FAR = [["own", "Also what belongs to them"], ["1", "Only these"], ["2", "Also what they share a step with"], ["3", "Also what those share a step with"], ["32", "Everything connected to them"]] as const;

/**
 * Round RH: the parts of a log people ask for, to tick: kinds of objects, steps, some days, some orders. The page asked for JSON lists of
 * names and for timestamps to be typed.
 */
export function OcelKeepPart({ filter, kinds, steps, aside, onChange }: { filter: OcelFilterForm; kinds: readonly Counted[]; steps: readonly Counted[]; /** Kinds that take part in the events of many others; undefined where the kinds are not known. */ aside?: readonly string[]; onChange: (change: Partial<OcelFilterForm>) => void }) {
  const [search, setSearch] = useState(""), [typed, setTyped] = useState(() => namesIn(filter.names).join("\n"));
  const ticked = namesIn(filter.names), { variant } = filter;
  const tick = (name: string, on: boolean) => { const others = ticked.filter((other) => other !== name); onChange({ names: JSON.stringify(on ? [...others, name] : others) }); };
  const boxes = (what: string, listed: readonly Counted[], many: string) => <fieldset className="ocel-type-choice"><legend>{what}</legend>{listed.map(({ name, count: n }) => <label key={name}><input type="checkbox" checked={ticked.includes(name)} onChange={(event) => tick(name, event.target.checked)} />{name}{n > 0 && ` · ${count(n)} ${n === 1 ? many.slice(0, -1) : many}`}</label>)}</fieldset>;
  const withThem = filter.positive && <label className="filters-field"><span>What to keep with them</span><select value={filter.level} onChange={(event) => onChange({ level: event.target.value })}>{HOW_FAR.filter(([level]) => level !== "own" || variant === "objects" && aside).map(([level, label]) => <option key={level} value={level}>{label}</option>)}</select></label>;
  if (variant === "object_types" && kinds.length) return <>{boxes("Kinds of objects", kinds, "objects")}{withThem}</>;
  if (variant === "steps") {
    const found = steps.filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase())), shown = search ? found : found.filter(({ name }, place) => place < STEPS_SHOWN || ticked.includes(name));
    return <>{steps.length > STEPS_SHOWN && <label className="filters-field"><span>Find a step</span><input value={search} onChange={(event) => setSearch(event.target.value)} /></label>}
      {boxes("Steps", shown, "times")}
      {found.length > shown.length && <p>The {shown.length} most frequent of {found.length} steps.</p>}{!found.length && <p>No step contains “{search}”.</p>}</>;
  }
  if (variant === "days") return <><div className="query-options">
    <label className="filters-field"><span>From (empty: the beginning of the log)</span><input type="date" value={filter.from} max={filter.to || undefined} onChange={(event) => onChange({ from: event.target.value })} /></label>
    <label className="filters-field"><span>To and including (empty: its end)</span><input type="date" value={filter.to} min={filter.from || undefined} onChange={(event) => onChange({ to: event.target.value })} /></label></div>
    <p>Of objects that were under way before or after these days, only the steps within them are kept.</p></>;
  if (variant !== "objects" && variant !== "object_types") return null;
  return <><label className="query-text"><span>{variant === "objects" ? "Their ids" : "Kinds of objects"}, one per line</span><textarea rows={4} spellCheck={false} value={typed} onChange={(event) => { setTyped(event.target.value); onChange({ names: JSON.stringify([...new Set(event.target.value.split("\n").map((line) => line.trim()).filter(Boolean))]) }); }} /></label>
    {withThem}
    {filter.positive && filter.level === "own" && aside && aside.length > 0 && <p>Without {aside.join(", ")}: they take part in the events of many others.</p>}</>;
}
