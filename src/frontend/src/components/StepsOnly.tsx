// Round LM-C241: beside a row's "Keep" and "Leave out", which act on whole cases: only its steps, the other steps of
// the same cases left as they are.
import { useMemo } from "react";
import { SLICED_EVENTS } from "../slices";
import { stepsFoundSlices, type StepsWith } from "../steps-only";
import type { Trace } from "../types";
import { eventsOf } from "../lean-cases";
import { useSliced } from "./useSliced";

export type OnFilterSteps = (steps: StepsWith, keep: boolean) => void;

const count = (value: number) => value.toLocaleString("en-US"), some = (value: number, noun: string) => `${count(value)} ${noun}${value === 1 ? "" : "s"}`;

/** The button of a row that opens `StepsOnlyChoice` below it. */
export function StepsOnlyButton({ of, open, busy, onToggle }: { /** "of “Bot”", "with Team “North”". */ of: string; open: boolean; busy?: boolean; onToggle: () => void }) {
  return <button type="button" className="btn-ghost" disabled={busy} aria-expanded={open} aria-label={`Only the steps ${of}…`} title={`Leave out or keep only the steps ${of}, not the whole cases`} onClick={onToggle}>Steps…</button>;
}

/** Leaves out these steps, or everything but them, and says first what is left. */
export function StepsOnlyChoice({ of, steps, traces, activities, busy, onFilterSteps, onCancel }: {
  of: string; steps: StepsWith; traces: readonly Trace[]; activities: readonly string[]; busy?: boolean; onFilterSteps: OnFilterSteps; onCancel: () => void;
}) {
  const key = JSON.stringify(steps), small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const found = useSliced(() => stepsFoundSlices(traces, steps, activities), [traces, key, activities], small);
  const pick = (keep: boolean) => { onCancel(); onFilterSteps(steps, keep); }, whole = found !== null && found.events === found.all;
  return <div className="map-details-actions steps-only" role="group" aria-label={`Only the steps ${of}`}>
    <span className="filters-hint">{found === null ? "Counting the steps…"
      : whole ? `Every step is one ${of}.`
        : <>The {some(found.events, "event")} {of} alone; the other steps of their {some(found.cases, "case")} stay.{found.only > 0 && ` ${some(found.only, "case")} ${found.only === 1 ? "has" : "have"} no other step and would go with them.`}</>}</span>
    <button type="button" className="btn-ghost" disabled={busy || !found || whole} onClick={() => pick(false)}>Leave out these steps</button>
    <button type="button" className="btn-ghost" disabled={busy || !found || whole} title={found ? `Every other step goes: ${some(found.cases, "case")} with ${some(found.events, "event")} are left` : undefined} onClick={() => pick(true)}>Keep only these steps</button>
    <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
  </div>;
}
