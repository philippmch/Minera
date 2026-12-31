import { FoldingNote } from "./FoldingNote";
import { NameOptions, NamePicker } from "./NamePicker";
import { WHOLE_LIST } from "./useRowsShown";
import { useId, useMemo, useState } from "react";
import { lookalikeSteps, renamedSteps, resourceSpelling, type LookalikeSteps } from "../step-names";
import { codedSteps } from "../sap-codes";
import { listedGroups, namesFromList, stepsAreCodes, withListedNames } from "../step-name-list";
import type { StepWords } from "../step-words";
import { numberFormat } from "../types";
import type { AttributeCondition } from "../api";
import { conditionPhrases } from "../filter-summary";
import { cutName } from "../display-label";
import type { OtherWords } from "../other-words";
import type { RenamedStep } from "../renamed-midway";

/** Round LM-C44: what the rows and notes call the names they rename: steps, or the resources doing them. */
export type RenamedKind = "step" | "resource";
/** Round LM-C45: the lookalike note also on another column's values (Cases by attribute). */
export type LookalikeKind = RenamedKind | "value";
const WORDS: Record<RenamedKind, { label: string; hint: string; pick: string; choose: string; placeholder: string; add: string }> = {
  step: {
    label: "Rename or merge steps", hint: "give two steps one name to merge them; every filter, view and download then uses the new names",
    pick: "Step to rename", choose: "Choose a step", placeholder: "New name, or another step's name", add: "+ Rename a step",
  },
  resource: {
    label: "Rename or merge resources", hint: "give two spellings of one person one name to merge them; every filter, view and download then uses the new names",
    pick: "Resource to rename", choose: "Choose a resource", placeholder: "New name, or another resource's name", add: "+ Rename a resource",
  },
};

/**
 * Round LM-C43: the Filters form's "Rename or merge steps": a step of the log, the name it takes. Two steps given one
 * name merge ("Reminder 1" and "Reminder 2" as "Reminder"); a name another step has joins it ("Pruefung" as
 * "Prüfung"). The new names apply before every other filter, so the chips and lists above offer them.
 */
export function StepRenameFields({ base, renames, onChange, kind = "step" }: {
  /** The log's step (or resource) names before any rename. */
  base: readonly string[];
  renames: [string, string][];
  onChange: (renames: [string, string][]) => void;
  kind?: RenamedKind;
}) {
  const listId = useId(), [listing, setListing] = useState(false);
  const words = WORDS[kind];
  if (!base.length) return null;
  const taken = new Set(renames.map(([from]) => from));
  const free = base.filter(name => !taken.has(name));
  // Round OM: thousands of names are typed, not picked from a list of them all.
  const shown = renamedSteps(base, renames), long = base.length > WHOLE_LIST;
  // The other steps that end up under this row's new name.
  const mergesWith = (index: number) => {
    const [from, to] = renames[index], name = to.trim();
    if (!from || !name || name === from) return [];
    const mates = renames.filter(([other, target], at) => at !== index && other && target.trim() === name).map(([other]) => other);
    return [...(base.includes(name) && !taken.has(name) ? [name] : []), ...mates];
  };
  // Round RV: thirty steps read as one were thirty rows of the form.
  const together = manyAsOne(renames);
  const set = (index: number, pair: [string, string]) => onChange(renames.map((current, at) => at === index ? pair : current));
  return <div className={`filters-activities step-renames ${kind}-renames`} data-place={`${kind}-names`}>
    <span className="filters-field-label">{words.label} <small>({words.hint})</small></span>
    {!long && <NameOptions id={listId} names={shown} typed="" />}
    {[...together].map(([to, own]) => <MergedRow key={own[0]} from={own.map((index) => renames[index][0])} to={to} kind={kind} listId={long ? undefined : listId}
      onName={(name) => onChange(renames.map(([from, other]) => [from, other === to ? name : other]))} onApart={() => onChange(renames.filter(([, other]) => other !== to))} />)}
    {renames.map(([from, to], index) => together.has(to) ? null : <div className="step-rename-row" key={index}>
      {long ? <span className="step-rename-from">{from}</span> : <select aria-label={`${words.pick} (${index + 1})`} value={from} onChange={event => set(index, [event.target.value, to])}>
        {!base.includes(from) && <option value={from}>{from || words.choose}</option>}
        {base.filter(name => name === from || !taken.has(name)).map(name => <option key={name} value={name}>{name}</option>)}
      </select>}
      <span aria-hidden="true">→</span>
      {long && <NameOptions id={`${listId}-${index}`} names={shown} typed={to} />}
      <input type="text" list={long ? `${listId}-${index}` : listId} aria-label={`New name of ${from || `the ${kind}`}`} value={to} placeholder={words.placeholder}
        onChange={event => set(index, [from, event.target.value])} />
      <button type="button" className="btn-ghost" aria-label={`Keep the name ${from}`} title="Keep its own name" onClick={() => onChange(renames.filter((_, at) => at !== index))}>×</button>
      {mergesWith(index).length > 0 && <small className="filters-chip-note">merges with {mergesWith(index).map(name => `“${name}”`).join(", ")}</small>}
    </div>)}
    <div className="step-rename-row">{long ? <NamePicker names={free} label={words.pick} action={words.add.replace("+ ", "")} onPick={(name) => onChange([...renames, [name, ""]])} />
      : free.length > 0 && <button type="button" className="btn-ghost" onClick={() => onChange([...renames, [free[0], ""]])}>{words.add}</button>}
      {base.length > 2 && !listing && <button type="button" className="btn-ghost" title={`Where a sheet or a manual says what each ${kind} is called`} onClick={() => setListing(true)}>Take the names from a list…</button>}</div>
    {listing && <NameListForm steps={base} kind={kind} action="Use these names" onNames={(named) => { onChange(withListedNames(renames, named)); setListing(false); }} onCancel={() => setListing(false)} />}
  </div>;
}

/** Rows that give one name from this many on are one row. */
const ONE_ROW = 5;
/** The names that many are merged as, with their places among the renames. */
function manyAsOne(renames: readonly [string, string][]): Map<string, number[]> {
  const rows = new Map<string, number[]>();
  renames.forEach(([from, to], index) => { if (from) rows.set(to, [...(rows.get(to) ?? []), index]); });
  return new Map([...rows].filter(([, own]) => own.length >= ONE_ROW));
}

/** Round RV: many steps under one name: the name can be changed, the steps read, and all of them taken apart. */
function MergedRow({ from, to, kind, listId, onName, onApart }: { from: readonly string[]; to: string; kind: RenamedKind; listId?: string; onName: (name: string) => void; onApart: () => void }) {
  return <div className="step-rename-row step-rename-many">
    <details><summary>{numberFormat.format(from.length)} {kind}s</summary><small>{from.map((name) => cutName(name)).join(", ")}</small></details>
    <span aria-hidden="true">→</span>
    <input type="text" list={listId} aria-label={`New name of ${from.length} ${kind}s`} value={to} placeholder={WORDS[kind].placeholder} onChange={(event) => onName(event.target.value)} />
    <button type="button" className="btn-ghost" title="Each keeps its own name" onClick={onApart}>Take apart</button>
  </div>;
}

/** Round LM-C134: names for many steps at once, from a list pasted as it is; says what it found before anything changes. */
function NameListForm({ steps, kind, action, busy = false, onNames, onCancel }: {
  steps: readonly string[]; kind: RenamedKind; action: string; busy?: boolean;
  onNames: (named: [string, string][]) => void; onCancel: () => void;
}) {
  const [text, setText] = useState(""), found = useMemo(() => text.trim() ? namesFromList(text, steps) : null, [text, steps]);
  const some = (names: readonly string[], most: number) => `${names.slice(0, most).join(", ")}${names.length > most ? ` and ${numberFormat.format(names.length - most)} more` : ""}`;
  return <div className="name-list" role="group" aria-label={`Names of the ${kind}s from a list`}>
    <textarea aria-label={`List of ${kind}s and their names`} rows={5} value={text} autoFocus placeholder={`Paste two columns from a sheet, or a line each:\n${steps[0]} = Its name\n${steps[1]} = Its name`} onChange={(event) => setText(event.target.value)} />
    <p role="status">{!text.trim() ? `More columns and more codes than this log has do no harm.`
      : !found?.named.length ? `No line of it names a ${kind} of this log (${some(steps, 4)}).`
      : <><strong>{found.named.length === steps.length ? `All ${numberFormat.format(steps.length)} ${kind}s are named` : `${numberFormat.format(found.named.length)} of ${numberFormat.format(steps.length)} ${kind}s are named`}</strong>: {some(found.named.map(([step, name]) => `“${step}” is “${name}”`), 4)}.
        {found.missing.length > 0 && ` Not in the list, and kept as they are: ${some(found.missing, 6)}.`}</>}</p>
    <span className="carried-filters-actions">
      <button type="button" className="lifecycle-steps-action" disabled={busy || !found?.named.length} onClick={() => onNames(found!.named)}>{action}</button>
      <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
    </span>
  </div>;
}

/**
 * Round LM-C43: "Rename or merge…" on a step's card on the Process map: a new name, or another step's name to merge
 * the two ("Pruefung" into "Prüfung"); the log re-mines with it, as the Filters form's rename would.
 */
export function StepRenameAction({ name, names, busy, onRename, startOpen = false, onCancel }: {
  name: string; names: readonly string[]; busy?: boolean; onRename: (to: string) => void;
  /** Round LM-C44: open at once (Timing's step table opens it from its own "Rename…"), Cancel then calling onCancel. */
  startOpen?: boolean; onCancel?: () => void;
}) {
  const [open, setOpen] = useState(startOpen), [to, setTo] = useState(name);
  const listId = useId();
  const others = useMemo(() => names.filter(other => other !== name), [names, name]);
  const target = to.trim();
  const merges = target !== name && names.includes(target);
  if (!open) return <div className="map-details-actions"><button className="btn-ghost" disabled={busy} onClick={() => setOpen(true)}>Rename or merge…</button></div>;
  return <form className="map-details-actions step-rename-row" onSubmit={(event) => { event.preventDefault(); if (target && target !== name) onRename(target); }}>
    <NameOptions id={listId} names={others} typed={to === name ? "" : to} />
    <input type="text" list={listId} aria-label={`New name of ${name}`} value={to} autoFocus onChange={(event) => setTo(event.target.value)} />
    <button type="submit" className="btn-ghost" disabled={busy || !target || target === name}>{merges ? `Merge into “${target}”` : "Rename"}</button>
    <button type="button" className="btn-ghost" onClick={() => { setOpen(false); setTo(name); onCancel?.(); }}>Cancel</button>
  </form>;
}

/**
 * Round LM-C43: steps that look like one step written differently ("Prüfung" 1,200 times, "Pruefung" 40): said on
 * the Event log with one click to merge them under the name used most, which the map, Timing and downloads then show.
 * Round LM-C44: resources the same way ("Huber" 1,180 events, "huber" 40, "Huber, Anna" ...), on the Resources view
 * and the Event log; and on Timing, whose step and wait tables split such a step too.
 */
export function LookalikeStepsNote({ activities, onMerge, busy = false, kind = "step", where, column, unit: unitWord, mergeTitle }: {
  activities: readonly { name: string; count: number }[];
  onMerge?: (groups: LookalikeSteps[]) => void;
  busy?: boolean;
  kind?: LookalikeKind;
  /** What counts them apart now ("The map and Timing"), said before "count them as separate steps". */
  where?: string;
  /** Round LM-C45: the column whose values these are ("A value of Region seems ..."). */
  column?: string;
  /** Round LM-C46: what the first count counts (" events" on the Filters form's event attribute chips). */
  unit?: string;
  /** Round LM-C46: the Merge button's title where the merge lands somewhere else (the Filters form, on Apply). */
  mergeTitle?: string;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const groups = lookalikeSteps(activities.map(activity => ({ name: activity.name, count: activity.count })), kind === "resource" ? resourceSpelling : undefined);
  const key = `${column ?? ""}\u0002${groups.map(group => group.names.join("\u0000")).join("\u0001")}`;
  if (!groups.length || dismissed === key) return null;
  const counts = new Map(activities.map(activity => [activity.name, activity.count]));
  const shown = groups.slice(0, 4), more = groups.length - shown.length;
  const one = groups.length === 1;
  const noun = kind === "resource" ? "resource" : kind === "value" ? "value" : "step";
  const of = kind === "value" && column ? ` of ${column}` : "";
  const counter = where ?? (kind === "resource" ? "The Resources view and the handover network" : kind === "value" ? "This table, Keep and Leave out" : "The map and Timing");
  const unit = unitWord ?? (kind === "value" ? " cases" : "");
  const head = <strong>{one ? `A ${noun}${of} seems` : `${groups.length} ${noun}s${of} seem`} to be written in more than one way</strong>, [first] = groups;
  return <FoldingNote className={`lookalike-steps-note lookalike-${kind}s-note reveal`} label={`${kind === "resource" ? "Resources" : kind === "value" ? "Values" : "Steps"} written in more than one way`}
    short={<>{head}: {first.names.slice(0, 3).map((name) => `“${name}”`).join(", ")}{first.names.length > 3 || !one ? " …" : ""}</>}
    actions={<>
      {onMerge && <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => onMerge(groups)}
        title={mergeTitle ?? (kind === "value" ? "Merge them in the filters (Values renamed or merged), where the merge can be removed" : `Merge them in the filters (Rename or merge ${noun}s), where the merge can be changed or removed`)}>Merge {one ? "them" : "each"}</button>}
      <button type="button" className="btn-ghost" onClick={() => setDismissed(key)}>Not now</button>
    </>}>
      {head}:{" "}
      {shown.map((group, index) => <span key={group.target}>{index > 0 ? "; " : ""}{group.names.map((name, at) => `“${name}” (${numberFormat.format(counts.get(name) ?? 0)}${at === 0 ? unit : ""})`).join(", ")}</span>)}
      {more > 0 ? ` and ${more} more` : ""}.
      {" "}{counter} count {one ? "them" : "each"} as separate {noun}s; merged, {one ? "they take" : "each takes"} the name used most{one ? ` (“${groups[0].target}”)` : ""}.
  </FoldingNote>;
}

/** Round LM-C152: a step that got another name while the log goes on: "Payment ordered" until March, "Payout initiated" from April on. */
export function RenamedStepsNote({ renamed, names, day, onMerge, busy = false }: {
  renamed: readonly RenamedStep[]; names: readonly string[];
  /** A time as a day in words. */ day: (time: number) => string;
  onMerge?: (groups: LookalikeSteps[]) => void; busy?: boolean;
}) {
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  if (!onMerge) return null;
  return <>{renamed.map(({ from, to, until, since, times }) => {
    const old = names[from], name = names[to], key = `${old}\u0000${name}`;
    return dismissed.includes(key) ? null : <div key={key} className="lifecycle-steps-notice lookalike-steps-note reveal" role="note" aria-label="A step that seems to have been renamed">
      <p><strong>“{cutName(old)}” seems to be called “{cutName(name)}” now</strong>: the one was done until {day(until)} ({numberFormat.format(times[0])} times), the other from {day(since)} on ({numberFormat.format(times[1])} times), at the same place and never both in a case.
        Read as one step, it stands once on the map and in every table.</p>
      <span className="carried-filters-actions">
        <button type="button" className="lifecycle-steps-action" disabled={busy} title={`Merge them in the filters (Rename or merge steps) as “${name}”, where the merge can be changed or removed`} onClick={() => onMerge([{ names: [name, old], target: name, others: times[0] }])}>Read them as one step</button>
        <button type="button" className="btn-ghost" onClick={() => setDismissed([...dismissed, key])}>They are two</button>
      </span>
    </div>;
  })}</>;
}

/** Round LM-C222: groups of cases that go the same way under names of their own (each site's language), with one click to read the steps as the same ones. */
export function OtherWordsNote({ found, names, counts, onMerge, busy = false }: { found: OtherWords; names: readonly string[]; /** How often each step was done. */ counts: ReadonlyMap<string, number>; onMerge?: (groups: LookalikeSteps[]) => void; busy?: boolean }) {
  const [dismissed, setDismissed] = useState(false), [as, setAs] = useState(0);
  if (!onMerge || dismissed) return null;
  const { column, groups, steps } = found, own = (at: number) => steps[0]?.[at] === undefined ? "" : `“${cutName(names[steps[0][at]])}”, “${cutName(names[steps[1][at]])}” …`;
  const called = (at: number) => { const { values } = groups[at]; return values.length ? `${values.slice(0, 2).map((value) => `“${cutName(value)}”`).join(", ")}${values.length > 2 ? " …" : ""}` : own(at); };
  const merge = () => onMerge(steps.map((same) => { const target = names[same[as]], others = same.map((step) => names[step]).filter((name) => name !== target); return { names: [target, ...others], target, others: others.reduce((sum, name) => sum + (counts.get(name) ?? 0), 0) }; }));
  return <div className="lifecycle-steps-notice lookalike-steps-note reveal" role="note" aria-label="Steps that seem to be the same in other words">
    <p><strong>{column ? <>The cases of each “{cutName(column)}” have names of their own for their steps</> : <>There are {groups.length} groups of cases with names of their own for their steps</>}</strong>, and go the same way: {steps.map((same, at) => <span key={same[0]}>{at ? "; " : ""}{same.map((step) => `“${cutName(names[step])}”`).join(" = ")}</span>)}.
      If these are the same steps in other words or another language, read as one they can be compared and stand once on the map.</p>
    <span className="carried-filters-actions">
      <label className="other-words-as">Names as in <select aria-label="Names as in" value={as} onChange={(event) => setAs(Number(event.target.value))}>{groups.map((_, at) => <option key={at} value={at}>{called(at)}</option>)}</select></label>
      <button type="button" className="lifecycle-steps-action" disabled={busy} title="Merge them in the filters (Rename or merge steps), where the merge can be changed or removed" onClick={merge}>Read them as the same steps</button>
      <button type="button" className="btn-ghost" onClick={() => setDismissed(true)}>They are different</button>
    </span>
  </div>;
}

/** Round LM-C70: steps that are SAP's codes ("101", "ME21N"), with one click to call them by their words. */
export function CodedStepsNote({ activities, column, words = null, onName, busy = false }: {
  activities: readonly { name: string }[];
  /** What another column of the log says the codes are. */
  words?: StepWords | null;
  /** The column the steps came from ("BWART"). */
  column?: string;
  onName?: (groups: LookalikeSteps[]) => void; busy?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false), [listing, setListing] = useState(false);
  const steps = useMemo(() => activities.map((activity) => activity.name), [activities]), coded = codedSteps(steps, column);
  if (!onName || dismissed) return null;
  // Round LM-C134: codes nobody but their owner knows: the list that says what they mean can be pasted.
  // Round OS: or the log has them in another column.
  if (!coded && words) return <div className="lifecycle-steps-notice lookalike-steps-note reveal" role="note" aria-label="Steps written as codes">
    <p><strong>The steps are codes, and “{cutName(words.column)}” says what they are</strong>: {words.named.slice(0, 4).map(([step, name]) => `“${step}” would be “${cutName(name)}”`).join(", ")}{words.named.length > 4 ? ` and ${numberFormat.format(words.named.length - 4)} more` : ""}.
      {words.silent > 0 && ` ${words.silent === 1 ? "One step has" : `${numberFormat.format(words.silent)} steps have`} nothing there and keep${words.silent === 1 ? "s its code" : " their codes"}.`}</p>
    <span className="carried-filters-actions">
      <button type="button" className="lifecycle-steps-action" disabled={busy} title="Every view and download then uses the words; the filters hold them (Rename or merge steps), where each can be changed or removed" onClick={() => onName(listedGroups(words.named))}>Use the words</button>
      <button type="button" className="btn-ghost" onClick={() => setDismissed(true)}>Keep the codes</button>
    </span>
  </div>;
  if (!coded) return !stepsAreCodes(steps) ? null : <div className="lifecycle-steps-notice lookalike-steps-note reveal" role="note" aria-label="Steps written as codes">
    <p><strong>The steps are codes</strong> ({steps.slice(0, 4).map((step) => `“${step}”`).join(", ")}{steps.length > 4 ? " …" : ""}). With a list of what they stand for, every view, download and report uses the words.</p>
    {listing ? <NameListForm steps={steps} kind="step" action="Use these names" busy={busy} onNames={(named) => onName(listedGroups(named))} onCancel={() => setListing(false)} />
      : <span className="carried-filters-actions">
        <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => setListing(true)}>Paste the list…</button>
        <button type="button" className="btn-ghost" onClick={() => setDismissed(true)}>Keep the codes</button>
      </span>}
  </div>;
  const { what, groups, unknown } = coded, shown = groups.slice(0, 4), more = groups.length - shown.length;
  return <div className="lifecycle-steps-notice lookalike-steps-note reveal" role="note" aria-label="Steps written as codes">
    <p><strong>The steps are {what}</strong>: {shown.map((group) => `“${group.names[0]}” is “${group.target}”`).join(", ")}{more > 0 ? ` and ${numberFormat.format(more)} more` : ""}.
      {unknown.length > 0 && ` ${unknown.length === 1 ? `“${unknown[0]}” is not known here and keeps its code` : `${numberFormat.format(unknown.length)} others are not known here and keep their codes`}.`}</p>
    <span className="carried-filters-actions">
      <button type="button" className="lifecycle-steps-action" disabled={busy} title="Every view and download then uses the words; the filters hold them (Rename or merge steps), where each can be changed or removed" onClick={() => onName(groups)}>Use the words</button>
      <button type="button" className="btn-ghost" onClick={() => setDismissed(true)}>Keep the codes</button>
    </span>
  </div>;
}

/**
 * Round LM-C45: the values of other columns given another name (merged from Cases by attribute), listed in the
 * Filters form by column with × to keep a value's own name again.
 */
export function ValueRenameList({ renames, onChange }: {
  renames: [string, string, string][];
  onChange: (renames: [string, string, string][]) => void;
}) {
  if (!renames.length) return null;
  return <div className="filters-activities step-renames value-renames" data-place="value-names">
    <span className="filters-field-label">Values renamed or merged <small>(every filter, view and download uses the new values)</small></span>
    {renames.map(([key, from, to], index) => <div className="step-rename-row" key={`${key}\u0000${from}`}>
      <span className="value-rename-column">{key}:</span> <span>“{from}”</span>
      <span aria-hidden="true">→</span>
      <span>“{to}”</span>
      <button type="button" className="btn-ghost" aria-label={`Keep the value ${from} of ${key}`} title="Keep its own value" onClick={() => onChange(renames.filter((_, at) => at !== index))}>×</button>
    </div>)}
  </div>;
}

/**
 * Round LM-C46: the handovers of work whose cases are kept or left out (from the Resources view's handover rows),
 * listed in the Filters form with × to drop one.
 */
export function HandoverFilterList({ kept, left, onChange }: {
  kept: [string, string][];
  left: [string, string][];
  onChange: (kept: [string, string][], left: [string, string][]) => void;
}) {
  if (!kept.length && !left.length) return null;
  const row = ([from, to]: [string, string], index: number, keep: boolean) => <div className="step-rename-row" key={`${keep ? "k" : "l"}${index}`}>
    <span>{keep ? "only cases where" : "leave out cases where"}</span> <span>“{from}”</span>
    <span aria-hidden="true">→</span>
    <span>“{to}”</span>
    <button type="button" className="btn-ghost" aria-label={`Drop the handover filter ${from} to ${to}`} title="Drop this handover filter"
      onClick={() => keep ? onChange(kept.filter((_, at) => at !== index), left) : onChange(kept, left.filter((_, at) => at !== index))}>×</button>
  </div>;
  return <div className="filters-activities step-renames handover-filters" data-place="handovers">
    <span className="filters-field-label">Handovers of work <small>(from the Resources view: the cases where one resource's step is directly followed by the other's)</small></span>
    {kept.map((pair, index) => row(pair, index, true))}
    {kept.length > 1 && <small className="filters-chip-note">Cases with any of these handovers stay.</small>}
    {left.map((pair, index) => row(pair, index, false))}
  </div>;
}

/**
 * Round LM-C55: the further columns' values kept or left out on whole cases (from a search of two columns, or a second
 * column kept from Cases by attribute or the Resources view), each with × to drop it.
 */
export function ConditionFilterList({ conditions, onChange }: {
  conditions: AttributeCondition[];
  onChange: (conditions: AttributeCondition[]) => void;
}) {
  if (!conditions.length) return null;
  return <div className="filters-activities step-renames condition-filters" data-place="values-picked">
    <span className="filters-field-label">Picked <small>(every one must hold)</small></span>
    {conditions.map((condition, index) => {
      const text = conditionPhrases(condition).join(", ");
      return <div className="step-rename-row" key={index}>
        <span>{text}</span>
        <button type="button" className="btn-ghost" aria-label={`Drop the filter: ${text}`} title="Drop this filter"
          onClick={() => onChange(conditions.filter((_, at) => at !== index))}>×</button>
      </div>;
    })}
  </div>;
}
