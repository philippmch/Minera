import { useMemo } from "react";
import { brokenMostOften, brokenOverTimeSlices, brokenSentences, smallShare } from "../broken-rules";
import type { RuleResult } from "../case-rules";
import type { PickedCell } from "../compared-cell";
import type { FlatCases } from "../flat-cases";
import type { LogClock } from "../log-clock";
import type { Trace } from "../types";
import { withUnits } from "../unit-words";
import { unusualSoFar } from "../unusual-times";
import { useSliced } from "./useSliced";
import { ChangeBars } from "./WhatChanged";

const count = (value: number) => value.toLocaleString("en-US");

/** What can be done with cases a view found. */
export interface PickedLog {
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** The cases meant beside all others, on Compare. */
  onCompareCases?: (cases: PickedCell) => void;
}

/** Round QK (from Conformance's check): these cases beside all others, or by themselves; nothing where they are none or all of them. `from`: the view they were found on. */
export function PickActions({ words, cases, of, traces, from, log: { busy, onFilterCases, onCompareCases }, what }: { words: string; cases: readonly number[]; of: number; traces: readonly Trace[]; from: string; log: PickedLog; what: string }) {
  const ids = () => cases.map((index) => traces[index].case_id);
  if (!cases.length || cases.length >= of) return null;
  return <>
    {onCompareCases && <button type="button" className="btn-ghost" title={`The ${words} beside all others: what kind of cases they are, how long they take, how they end`} onClick={() => onCompareCases({ ids: ids(), words, by: [], from })}>Compare {what} with the others</button>}
    {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${words} and show it`} onClick={() => onFilterCases(ids(), true, words)}>Keep only {what}</button>}
  </>;
}

/** With which value the cases a rule's result counts as broken are most often, and since when there are more or fewer. `does`: what they do, of many and of one ("differ", "differs"). */
export function WhoseLines({ rule, traces, table, clock, small, does: [many, one], running }: { rule: RuleResult; /** Which cases still run, where the rule counts them as keeping to it though they may yet not. */ running?: Uint8Array; traces: readonly Trace[]; table: FlatCases; clock: LogClock; small: boolean; does: readonly [string, string] }) {
  const often = useMemo(() => brokenMostOften(rule, traces, table), [rule, traces, table]);
  const over = useSliced(() => brokenOverTimeSlices(running ? unusualSoFar(rule, running) : rule, table, clock), [rule, running, table, clock], small);
  const lines = rule.broken.length ? brokenSentences(rule, often, over) : [];
  if (!lines.length && over?.since == null) return null;
  return <div className="rule-why">
    {over && <ChangeBars since={over.since ?? over.periods.length} values={over.periods.map(({ name, cases: own, broken }) => ({ label: `${name}: ${broken ? `${count(broken)} of ${count(own)} cases ${many} (${smallShare(broken, own)})` : `none of ${count(own)} cases ${one}`}`, value: broken / own, counted: true }))} />}
    <ul className="compare-sentences">{lines.map((own, index) => <li key={index}>{own.map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>)}</li>)}</ul>
  </div>;
}
