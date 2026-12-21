import { useId, useState } from "react";
import { lookalikeSteps, renamedSteps, type LookalikeSteps } from "../step-names";
import { numberFormat, type ActivityStat } from "../types";

/**
 * Round LM-C43: the Filters form's "Rename or merge steps": a step of the log, the name it takes. Two steps given one
 * name merge ("Reminder 1" and "Reminder 2" as "Reminder"); a name another step has joins it ("Pruefung" as
 * "Prüfung"). The new names apply before every other filter, so the chips and lists above offer them.
 */
export function StepRenameFields({ base, renames, onChange }: {
  /** The log's step names before any rename. */
  base: readonly string[];
  renames: [string, string][];
  onChange: (renames: [string, string][]) => void;
}) {
  const listId = useId();
  if (!base.length) return null;
  const taken = new Set(renames.map(([from]) => from));
  const free = base.filter(name => !taken.has(name));
  const shown = renamedSteps(base, renames);
  // The other steps that end up under this row's new name.
  const mergesWith = (index: number) => {
    const [from, to] = renames[index], name = to.trim();
    if (!from || !name || name === from) return [];
    const mates = renames.filter(([other, target], at) => at !== index && other && target.trim() === name).map(([other]) => other);
    return [...(base.includes(name) && !taken.has(name) ? [name] : []), ...mates];
  };
  const set = (index: number, pair: [string, string]) => onChange(renames.map((current, at) => at === index ? pair : current));
  return <div className="filters-activities step-renames">
    <span className="filters-field-label">Rename or merge steps <small>(give two steps one name to merge them; every filter, view and download then uses the new names)</small></span>
    <datalist id={listId}>{shown.map(name => <option key={name} value={name} />)}</datalist>
    {renames.map(([from, to], index) => <div className="step-rename-row" key={index}>
      <select aria-label={`Step to rename (${index + 1})`} value={from} onChange={event => set(index, [event.target.value, to])}>
        {!base.includes(from) && <option value={from}>{from || "Choose a step"}</option>}
        {base.filter(name => name === from || !taken.has(name)).map(name => <option key={name} value={name}>{name}</option>)}
      </select>
      <span aria-hidden="true">→</span>
      <input type="text" list={listId} aria-label={`New name of ${from || "the step"}`} value={to} placeholder="New name, or another step's name"
        onChange={event => set(index, [from, event.target.value])} />
      <button type="button" className="btn-ghost" aria-label={`Keep the name ${from}`} title="Keep its own name" onClick={() => onChange(renames.filter((_, at) => at !== index))}>×</button>
      {mergesWith(index).length > 0 && <small className="filters-chip-note">merges with {mergesWith(index).map(name => `“${name}”`).join(", ")}</small>}
    </div>)}
    {free.length > 0 && <div><button type="button" className="btn-ghost" onClick={() => onChange([...renames, [free[0], ""]])}>+ Rename a step</button></div>}
  </div>;
}

/**
 * Round LM-C43: "Rename or merge…" on a step's card on the Process map: a new name, or another step's name to merge
 * the two ("Pruefung" into "Prüfung"); the log re-mines with it, as the Filters form's rename would.
 */
export function StepRenameAction({ name, names, busy, onRename }: { name: string; names: readonly string[]; busy?: boolean; onRename: (to: string) => void }) {
  const [open, setOpen] = useState(false), [to, setTo] = useState(name);
  const listId = useId();
  const target = to.trim();
  const merges = target !== name && names.includes(target);
  if (!open) return <div className="map-details-actions"><button className="btn-ghost" disabled={busy} onClick={() => setOpen(true)}>Rename or merge…</button></div>;
  return <form className="map-details-actions step-rename-row" onSubmit={(event) => { event.preventDefault(); if (target && target !== name) onRename(target); }}>
    <datalist id={listId}>{names.filter(other => other !== name).map(other => <option key={other} value={other} />)}</datalist>
    <input type="text" list={listId} aria-label={`New name of ${name}`} value={to} autoFocus onChange={(event) => setTo(event.target.value)} />
    <button type="submit" className="btn-ghost" disabled={busy || !target || target === name}>{merges ? `Merge into “${target}”` : "Rename"}</button>
    <button type="button" className="btn-ghost" onClick={() => { setOpen(false); setTo(name); }}>Cancel</button>
  </form>;
}

/**
 * Round LM-C43: steps that look like one step written differently ("Prüfung" 1,200 times, "Pruefung" 40): said on
 * the Event log with one click to merge them under the name used most, which the map, Timing and downloads then show.
 */
export function LookalikeStepsNote({ activities, onMerge, busy = false }: {
  activities: readonly ActivityStat[];
  onMerge?: (groups: LookalikeSteps[]) => void;
  busy?: boolean;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const groups = lookalikeSteps(activities.map(activity => ({ name: activity.name, count: activity.count })));
  const key = groups.map(group => group.names.join("\u0000")).join("\u0001");
  if (!groups.length || dismissed === key) return null;
  const counts = new Map(activities.map(activity => [activity.name, activity.count]));
  const shown = groups.slice(0, 4), more = groups.length - shown.length;
  const one = groups.length === 1;
  return <div className="lifecycle-steps-notice lookalike-steps-note reveal" role="note" aria-label="Steps written in more than one way">
    <p>
      <strong>{one ? "A step seems" : `${groups.length} steps seem`} to be written in more than one way</strong>:{" "}
      {shown.map((group, index) => <span key={group.target}>{index > 0 ? "; " : ""}{group.names.map(name => `“${name}” (${numberFormat.format(counts.get(name) ?? 0)})`).join(", ")}</span>)}
      {more > 0 ? ` and ${more} more` : ""}.
      {" "}The map and Timing count {one ? "them" : "each"} as separate steps; merged, {one ? "they take" : "each takes"} the name used most{one ? ` (“${groups[0].target}”)` : ""}.
    </p>
    <span className="carried-filters-actions">
      {onMerge && <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => onMerge(groups)}
        title="Merge them in the filters (Rename or merge steps), where the merge can be changed or removed">Merge {one ? "them" : "each"}</button>}
      <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
    </span>
  </div>;
}
