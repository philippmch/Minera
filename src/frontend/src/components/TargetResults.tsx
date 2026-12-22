import type { CaseColumns } from "../case-columns";
import { countTarget, MISSED, OPEN, targetByValue, targetCasesWords, targetLateness, type CaseTarget, type TargetResult } from "../case-target";
import { targetSentence } from "../group-overview";
import { shareText } from "../share-words";

const count = (value: number) => value.toLocaleString("en-US");

/** Round LM-C69: how many cases keep each target set on Timing, for each value where it differs by a column, and the late ones to keep. */
export function TargetResults({ results, columns, duration, busy, onKeepLate }: {
  results: readonly TargetResult[]; columns: CaseColumns | undefined;
  duration: (seconds: number) => string;
  busy?: boolean;
  /** Filters the log to the cases late for a target; none when nothing can be filtered. */
  onKeepLate?: (target: CaseTarget, late: number[]) => void;
}) {
  return <>{results.map((result) => {
    const { target, met } = result, kept = countTarget(result), lateness = targetLateness(result), sentence = targetSentence(kept, target, lateness > 0 ? duration(lateness) : undefined), values = targetByValue(result, columns);
    const running = met.reduce((sum, did) => sum + (did === OPEN ? 1 : 0), 0);
    const late = () => { const ids: number[] = []; met.forEach((did, index) => { if (did === MISSED) ids.push(index); }); return ids; };
    if (!sentence && target.due) return <p key={target.id} className="timing-target" role="status">{running ? `The ${count(running)} cases with a ${target.due.label} are all still running within it.` : `No case shown ${target.due.step ? `with a ${target.due.label} gets to “${target.due.step}”` : `has a ${target.due.label}`}.`}</p>;
    if (!sentence) return <p key={target.id} className="timing-target" role="status">{running ? `The ${count(running)} cases this target is for are all still running within it.` : target.span ? `No case shown goes from “${target.span[0]}” to “${target.span[1]}”.` : "No case shown has a time to hold to the target."}</p>;
    return <div key={target.id} className="timing-target-block">
      <p className="timing-target" role="status">{sentence.map((run, index) => typeof run === "string" ? run : <strong key={index}>{run.b}</strong>)}{running > 0 && ` ${count(running)} still running within it ${running === 1 ? "is" : "are"} not counted.`}
        {onKeepLate && kept.missed > 0 && kept.missed < met.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${targetCasesWords(target, false)}`}
          onClick={() => onKeepLate(target, late())}>Keep only {kept.missed === 1 ? "that one" : `those ${count(kept.missed)}`}</button>}</p>
      {values.length > 0 && <div className="query-table-wrap"><table className="activity-table target-values"><thead><tr><th>{target.by!.label}</th><th>Target</th><th>Cases</th><th>In time</th><th>Late</th><th>Half take at most</th></tr></thead>
        <tbody>{values.map(({ value, words, kept: own, median }) => <tr key={value}><td>{value}</td><td>{words}</td><td>{count(own.met + own.missed)}</td>
          <td>{shareText(own.met, own.met + own.missed)}</td><td>{count(own.missed)}</td><td>{duration(median)}</td></tr>)}</tbody></table></div>}
    </div>;
  })}</>;
}
