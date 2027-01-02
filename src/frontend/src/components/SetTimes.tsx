import { endsWithPeriod, PERIOD_PART, waitingPeriodCases, waitingPeriodSentence, type WaitingPeriod } from "../waiting-period";
import { withUnits } from "../unit-words";
import { LeaveOutPeriod } from "./LeaveOutPeriod";

const count = (value: number) => value.toLocaleString("en-US");
/** Round SY: the set times that must go by before a step, and how often cases wait for nothing else. */
export function SetTimes({ items, ids, names, duration, busy, onFilterCases }: {
  items: readonly WaitingPeriod[]; ids: readonly string[]; names: readonly string[];
  duration: (seconds: number) => string; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
}) {
  return <div className="what-changed set-times">
    <div className="timing-table-head"><h3>{PERIOD_PART}</h3></div>
    {items.map((item) => { const words = waitingPeriodCases(item, names); return <p key={`${item.from}-${item.to}`}>{waitingPeriodSentence(item, names, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
      {onFilterCases && <> <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${words}, on every view`} aria-label={`Keep only the ${count(item.idle)} ${words}`} onClick={() => onFilterCases(Array.from(item.ids, (index) => ids[index]), true, words)}>Keep</button></>}{endsWithPeriod(item) && <> <LeaveOutPeriod step={names[item.to]} before={names[item.from]} days={item.days} /></>}</p>; })}
  </div>;
}
