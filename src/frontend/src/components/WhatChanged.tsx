import type { ReactNode } from "react";
import type { CaseGroup } from "../case-groups";
import { doerCasesWords } from "../change-doers";
import type { ComparisonText, Told } from "../compare";
import type { GroupOverview } from "../group-overview";
import { anyChange, furtherTimes, limitMoves, passedShares, passedSpells, toldShares, wholeChangeTold, type LogChanges, type PassedSpell } from "../log-changes";
import { partChangeTold } from "../part-changes";
import { shareChangeCases, shareChangeTold, type ShareChange } from "../share-changes";
import { shareText } from "../share-words";
import { valueChangeTold, valueText, type ValueChange } from "../value-changes";
import { withUnits } from "../unit-words";

const count = (value: number) => value.toLocaleString("en-US");
const BAR = 9, GAP = 2, HEIGHT = 34;

/** A finding's periods as small bars, those since the change in colour; what each stands for shows when pointed at. */
export function ChangeBars({ values, since }: { values: readonly { label: string; value: number; counted: boolean }[]; since: number | ((at: number) => boolean) }) {
  const most = Math.max(...values.map(({ value }) => value || 0)) || 1, width = values.length * (BAR + GAP) - GAP;
  return <svg className="change-bars" viewBox={`0 0 ${width} ${HEIGHT}`} width={width} height={HEIGHT} role="img" aria-label={values.map(({ label }) => label).join("; ")}>
    {values.map(({ label, value, counted }, at) => { const height = Math.max(1, (HEIGHT * (value || 0)) / most); return <g key={at} className={`${(typeof since === "number" ? at >= since : since(at)) ? "change-since" : "change-before"}${counted ? "" : " period-unfinished"}`}>
      <rect x={at * (BAR + GAP)} width={BAR} y={HEIGHT - height} height={height} /><rect className="change-hit" x={at * (BAR + GAP)} width={BAR + GAP} y={0} height={HEIGHT}><title>{label}</title></rect></g>; })}
  </svg>;
}

/** Round LM-C103: what is not as it was, and since when: how long the cases take, or a part of them, which steps they go through, how many keep their target, where they wait and what they are worth. */
export function WhatChanged({ periods, changes, names, ids, duration, busy, onFilterCases, onShowMonths, onCompareSince }: {
  periods: GroupOverview | null; changes: LogChanges | null;
  names: readonly string[]; ids: readonly string[];
  duration: (seconds: number) => string;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  onShowMonths?: () => void;
  /** Compares the cases started from a day on with those before it. */
  onCompareSince?: (day: string) => void;
}) {
  if (!anyChange(periods, changes)) return null;
  const whole = wholeChangeTold(periods, changes, names, duration), still = (counted: boolean, odd?: true) => odd ? ", unusual for all cases and left out of the figures" : counted ? "" : ", too recent to be counted";
  const runs = (line: readonly ComparisonText[]) => line.map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>);
  // Round LM-C136: the change first, and what else there is to it under it, smaller: three lines of one weight had to be read to the end.
  const item = (key: string, { head, rest }: Told, bars: ReactNode, buttons: ReactNode) => <li key={key}>{bars}<div><p>{runs(head)}{!rest.length && buttons}</p>{rest.length > 0 && <p className="change-more">{runs(rest)}{buttons}</p>}</div></li>;
  const compare = (from: string) => onCompareSince && from && <button type="button" className="btn-ghost" title="The cases started since then beside those before, on Compare: their times, steps and paths" onClick={() => onCompareSince(from)}>Compare with before</button>;
  // Round LM-C104: the time between two steps, and what a case is worth.
  const value = (key: string, change: ValueChange) => { const { group } = change; return item(key, valueChangeTold(change, names, duration), <ChangeBars since={change.at} values={change.periods.map((row) => ({ label: `${row.name}: ${row.cases ? `typically ${valueText(change, row.median, duration)}` : "none"} (${count(row.cases)} cases${still(row.usable, row.odd)})`, value: row.median, counted: row.usable || row.odd === true }))} />,
    <>{group ? keepPart(group) : !change.started && compare(change.from)}{change.doer && keepPlaces(change.doer.ids, doerCasesWords(change.doer, change.since, names))}</>); };
  /** The cases at some places of the log. */
  const keepPlaces = (places: Int32Array, words: string) => onFilterCases && places.length > 0 && places.length < ids.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${words}, on every view`} onClick={() => onFilterCases(Array.from(places, (index) => ids[index]), true, words)}>{places.length === 1 ? "Keep only that one" : `Keep only those ${count(places.length)}`}</button>;
  const keepPart = (group: CaseGroup) => onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title="Filter the log to these cases, on every view, to see where their time goes" onClick={() => onFilterCases(ids.filter((_, index) => group.holds(index)), true, group.name.words)}>Keep only these</button>;
  const shared = (key: string, share: ShareChange) => item(key, shareChangeTold(share, names, duration), <ChangeBars since={share.at} values={share.periods.map((row) => ({ label: `${row.name}: ${shareText(row.held, row.cases)} (${count(row.held)} of ${count(row.cases)} cases${still(row.usable, row.odd)})`, value: row.cases ? row.held / row.cases : 0, counted: row.usable || row.odd === true }))} />,
    <>
      {!share.group && share.reached === undefined && compare(share.from)}
      {onFilterCases && share.behind.length > 0 && share.behind.length < ids.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${shareChangeCases(share, names)}, on every view`} onClick={() => onFilterCases(Array.from(share.behind, (index) => ids[index]), true, shareChangeCases(share, names))}>{share.behind.length === 1 ? "Keep only that one" : `Keep only those ${count(share.behind.length)}`}</button>}
    </>);
  const spells = (found: readonly PassedSpell[], key: string) => found.map((spell, place) => item(`${key}:${place}`, spell.told, <ChangeBars since={(at) => spell.periods[at].within} values={spell.periods.map((row) => ({ value: row.value, counted: row.usable, label: `${row.name}: ${
        spell.figure === "cases" ? `${count(row.cases)} cases started` : spell.figure === "share" ? `${shareText(row.held!, row.cases)} (${count(row.held!)} of ${count(row.cases)} cases${still(row.usable)})` : `${row.cases ? `${duration(row.value)} on average` : "none"} (${count(row.cases)} cases${still(row.usable)})`}` }))} />,
        onFilterCases && spell.behind.length > 0 && spell.behind.length < ids.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${spell.cases}, on every view`} onClick={() => onFilterCases(Array.from(spell.behind, (index) => ids[index]), true, spell.cases)}>{spell.behind.length === 1 ? "Keep only that one" : `Keep only those ${count(spell.behind.length)}`}</button>));
  return <div className="what-changed">
    <h3>What changed</h3>
    <ul>
      {periods?.change && whole && item("whole", whole, <ChangeBars since={periods.change.row} values={periods.rows.map((row, at) => ({ label: `${row.name.short}: ${row.timed ? `${duration(row.mean)} on average` : "no times"} (${count(row.cases)} cases${still(!row.unfinished, periods.change!.odd?.includes(at) || undefined)})`, value: row.mean, counted: !row.unfinished }))} />,
        onShowMonths && <button type="button" className="btn-ghost" title="The cases by when they started, side by side on Compare: how long they take and where that time goes" onClick={onShowMonths}>Show how it changed</button>)}
      {changes && limitMoves(changes).map((share, place) => shared(`limit:${place}`, share))}
      {changes?.parts.map((part) => item(`part:${part.group.name.words}`, partChangeTold(part, duration, names), <ChangeBars since={part.at} values={part.periods.map((row) => ({ label: `${row.name}: ${row.cases ? `${duration(row.mean)} on average` : "none"} (${count(row.cases)} cases${still(row.usable, row.odd)})`, value: row.mean, counted: row.usable || row.odd === true }))} />,
        keepPart(part.group)))}
      {changes && spells(passedSpells(changes, names, duration), "spell")}
      {changes && furtherTimes(periods, changes).map((change, place) => value(`time:${place}`, change))}
      {changes && toldShares(changes).map((share, place) => shared(`share:${place}`, share))}
      {changes?.amounts.map((change, place) => value(`amount:${place}`, change))}
      {changes && spells(passedShares(changes, names, duration), "passed")}
    </ul>
  </div>;
}
