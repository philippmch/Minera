// Round RV: a log whose steps say which test, medicine or image it was is read by what is done with one click (detail-steps.ts),
// and a step made of several says so on the map, where it can be taken apart again.
import { useContext, useId, useMemo, useState } from "react";
import { comesInBatches, ONCE_WITHIN } from "../once-steps";
import { asMerges, detailIn, detailStepSlices, laterDetails, stepsBecome, type DetailGroup } from "../detail-steps";
import { cutName } from "../display-label";
import { loadedTraces, useTraces } from "../mine-traces";
import { known, SLICED_EVENTS } from "../slices";
import { numberFormat, type MineraExport } from "../types";
import { KeepCommonStepsContext } from "./CommonStepsOffer";
import { FoldingNote } from "./FoldingNote";
import { plainDuration } from "../filter-summary";
import { useSliced } from "./useSliced";

const count = (value: number) => numberFormat.format(value);
/** Steps of a group named in the list of what would be read as one. */
const NAMED = 5;
/** The groups of a log answered with "Not now", or left out where others were taken, for as long as the page is open: the note stands on several views. */
const declined = new Set<string>();

const kinds = (groups: readonly DetailGroup[]) => groups.map(({ name, steps }) => `“${cutName(name)}” (${count(steps.length)})`);
const inARow = (parts: readonly string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** Offers to read steps written in detail as the few steps they are; nothing where the log has none, or cannot be filtered. */
export function DetailStepsNote({ data }: { data: MineraExport }) {
  const offer = useContext(KeepCommonStepsContext), merge = offer?.merge, load = useTraces(data), traces = loadedTraces(load), id = useId();
  const names = useMemo(() => data.activities.map(({ name }) => name), [data]), keys = useMemo(() => (data.event_attributes ?? []).map(({ key }) => key), [data.event_attributes]);
  const found = useSliced(() => merge && load.status === "ready" ? detailStepSlices(traces, names, keys) : known(null), [!merge, load.status, traces, names, keys], data.event_count < SLICED_EVENTS);
  const [left, setLeft] = useState<readonly string[]>([]), [each, setEach] = useState(false), [, setDeclined] = useState(0);
  const keyOf = ({ name }: DetailGroup) => `${data.dataset}\u0000${name}`, groups = found?.groups.filter((group) => !declined.has(keyOf(group))) ?? [];
  const later = useMemo(() => offer?.madeOf ? laterDetails(names, offer.madeOf) : [], [names, offer?.madeOf]).filter((group) => !declined.has(keyOf(group)));
  if (merge && later.length) return <LaterDetails groups={later} busy={offer!.busy} onMerge={() => merge(asMerges(later))} onDecline={() => { for (const group of later) declined.add(keyOf(group)); setDeclined((times) => times + 1); }} />;
  if (!found || !merge || !groups.length) return null;
  const { steps, column } = found, taken = groups.filter(({ name }) => !left.includes(name)), detailed = groups.reduce((sum, group) => sum + group.steps.length, 0);
  // Round RW: what is read as one step comes eight times in a row for one sample, and is counted once then.
  const batches = taken.filter(comesInBatches), before = batches.reduce((sum, { events }) => sum + events, 0), after = batches.reduce((sum, { events, again = 0 }) => sum + events - again, 0);
  const listed = kinds(groups), shown = listed.length > 5 ? [...listed.slice(0, 4), `${count(listed.length - 4)} more`] : listed;
  return <FoldingNote className="detail-steps-note reveal" label="Steps written in detail"
    short={<><strong>{count(detailed)} of the {count(steps)} steps are {groups.length === 1 ? "one step" : `${count(groups.length)} steps`} in detail</strong>: {inARow(shown)}</>}
    actions={<>
      <button type="button" className="lifecycle-steps-action" disabled={offer!.busy || !taken.length} onClick={() => { for (const group of groups) if (!taken.includes(group)) declined.add(keyOf(group)); merge(asMerges(taken), each ? [] : batches.map(({ name }) => name)); }}
        title="On every view. Undo brings the details back.">{groups.length === 1 ? "Read them as one" : `Read them as ${taken.length === 1 ? "one" : count(taken.length)}`}</button>
      <button type="button" className="btn-ghost" onClick={() => { for (const group of groups) declined.add(keyOf(group)); setDeclined((times) => times + 1); }}>Not now</button>
    </>}
    further={(groups.length > 1 || batches.length > 0) && <span className="detail-steps-groups" role="group" aria-label="Read as one step">{groups.length > 1 && groups.map((group) => <label key={group.name} htmlFor={`${id}-${group.name}`}>
      <input id={`${id}-${group.name}`} type="checkbox" checked={!left.includes(group.name)} onChange={() => setLeft(left.includes(group.name) ? left.filter((name) => name !== group.name) : [...left, group.name])} />
      <span><strong>{cutName(group.name)}</strong> <small>{count(group.steps.length)} steps, done {count(group.events)} times: {ofGroup(group)}</small></span>
    </label>)}{batches.length > 0 && <label htmlFor={`${id}-once`}>
      <input id={`${id}-once`} type="checkbox" checked={!each} onChange={() => setEach(!each)} />
      <span><strong>Count a batch once</strong> <small>{inARow(batches.map(({ name }) => `“${cutName(name)}”`))} again within {plainDuration(ONCE_WITHIN)} {batches.length === 1 ? "is" : "are"} the same step still: {count(after)} instead of {count(before)}</small></span>
    </label>}</span>}>
    <strong>{count(detailed)} of the {count(steps)} steps are {groups.length === 1 ? "one step" : `${count(groups.length)} steps`} in detail</strong>{column ? <>, as the column “{cutName(column)}” says</> : null}{groups.length === 1 ? <>: “{cutName(groups[0].name)}” ({ofGroup(groups[0])})</> : null}. They come in no order of their own.
    {" "}Read as {taken.length === 1 ? "one step" : "one step each"}, the log has {count(stepsBecome(steps, taken))} steps, and the map, Timing and “In short” tell of “{cutName((taken[0] ?? groups[0]).name)}” instead of {`“${cutName(groups[0].steps[0])}”`} and the others. A step on the map can be taken apart again.
  </FoldingNote>;
}

/** Steps of a kind that is one step already, which the export before did not have. */
function LaterDetails({ groups, busy, onMerge, onDecline }: { groups: readonly DetailGroup[]; busy: boolean; onMerge: () => void; onDecline: () => void }) {
  const all = groups.reduce((sum, { steps }) => sum + steps.length, 0), as = groups.length === 1 ? `“${cutName(groups[0].name)}”` : "what they are";
  return <div className="lifecycle-steps-notice detail-steps-note reveal" role="note" aria-label="Steps written in detail">
    <p>{groups.map((group, at) => <span key={group.name}>{at ? "; " : ""}<strong>{group.steps.length === 1 ? "One more step is" : `${count(group.steps.length)} more steps are`} “{cutName(group.name)}” in detail</strong>: {ofGroup(group)}</span>)}.</p>
    <span className="carried-filters-actions">
      <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={onMerge} title="On every view. Undo brings them back.">Read {all === 1 ? "it" : "them"} as {as} too</button>
      <button type="button" className="btn-ghost" onClick={onDecline}>Not now</button>
    </span>
  </div>;
}

const ofGroup = ({ name, steps }: DetailGroup) => `${steps.slice(0, NAMED).map((step) => cutName(detailIn(step, name))).join(", ")}${steps.length > NAMED ? ` and ${count(steps.length - NAMED)} more` : ""}`;

/** On the card of a step that several were read as: which they are, and the way back. */
export function MadeOfSteps({ name }: { name: string }) {
  const offer = useContext(KeepCommonStepsContext), of = offer?.madeOf?.(name) ?? [];
  if (of.length < 2) return null;
  return <details className="made-of-steps">
    <summary>Made of {count(of.length)} steps</summary>
    <p>{of.map((step) => cutName(detailIn(step, name))).join(", ")}</p>
    <button type="button" className="btn-ghost" disabled={offer!.busy} title="Each has its own name again, on every view" onClick={() => { if (offer!.log) declined.add(`${offer!.log}\u0000${name}`); offer!.apart!(name); }}>Take apart</button>
  </details>;
}
