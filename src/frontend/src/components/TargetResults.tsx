import type { CaseColumns } from "../case-columns";
import { lateLines, type LateBand, type LateCases, type LateWhy } from "../target-late";
import { countTarget, MISSED, OPEN, targetByValue, targetCasesWords, targetLateness, type CaseTarget, type TargetResult } from "../case-target";
import { targetSentence } from "../group-overview";
import { LATE_PART } from "../report";
import { CopyFindings } from "./CopyFindings";
import { shareText } from "../share-words";
import { inCaseWords, spoken } from "../spoken";

const count = (value: number) => value.toLocaleString("en-US");

/** Round LM-C69: how many cases keep each target set on Timing, for each value where it differs by a column, and the late ones to keep. */
export function TargetResults({ results, late: details, columns, duration, busy, onKeepLate, onKeepBand, onKeepThose, onCompareLate }: {
  results: readonly TargetResult[]; columns: CaseColumns | undefined;
  /** Round LM-C71: for each target, what its late cases have in common and how early or late the cases are; null while it is worked out. */
  late: readonly { why: LateWhy | null; bands: readonly LateBand[] }[] | null;
  duration: (seconds: number) => string;
  busy?: boolean;
  /** Filters the log to the cases late for a target; none when nothing can be filtered. */
  onKeepLate?: (target: CaseTarget, late: number[]) => void;
  /** Filters the log to the cases of a band of `late`. */
  onKeepBand?: (target: CaseTarget, band: LateBand) => void;
  /** Round QZ: filters the log to the late cases a sentence is about. */
  onKeepThose?: (result: TargetResult, those: LateCases) => void;
  /** Shows the late cases beside those in time on Compare. */
  onCompareLate?: (target: CaseTarget) => void;
}) {
  return <>{results.length > 0 && <h3>{LATE_PART}</h3>}{results.map((result, place) => {
    const why = details?.[place]?.why, bands = details?.[place]?.bands ?? [], told = why ? lateLines(why, result.target, duration) : [], most = Math.max(1, ...bands.map((band) => band.cases.length));
    const { target, met } = result, kept = countTarget(result), lateness = targetLateness(result), sentence = targetSentence(kept, target, lateness > 0 ? duration(lateness) : undefined), values = targetByValue(result, columns);
    const running = met.reduce((sum, did) => sum + (did === OPEN ? 1 : 0), 0);
    const late = () => { const ids: number[] = []; met.forEach((did, index) => { if (did === MISSED) ids.push(index); }); return ids; };
    if (!sentence && target.due) return <p key={target.id} className="timing-target" role="status">{running ? `The ${count(running)} cases with a ${target.due.label} are all still running within it.` : `No case shown ${target.due.step ? `with a ${target.due.label} gets to “${target.due.step}”` : `has a ${target.due.label}`}.`}</p>;
    if (!sentence) return <p key={target.id} className="timing-target" role="status">{running ? `The ${count(running)} cases this target is for are all still running within it.` : target.span ? `No case shown goes from “${target.span[0]}” to “${target.span[1]}”.` : "No case shown has a time to hold to the target."}</p>;
    return <div key={target.id} className="timing-target-block">
      <p className="timing-target" role="status">{sentence.map((run, index) => typeof run === "string" ? spoken(run) : <strong key={index}>{spoken(run.b)}</strong>)}{running > 0 && ` ${count(running)} still running within it ${running === 1 ? "is" : "are"} not counted.`}
        {onKeepLate && kept.missed > 0 && kept.missed < met.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${targetCasesWords(target, false)}`}
          onClick={() => onKeepLate(target, late())}>Keep only {kept.missed === 1 ? "that one" : `those ${count(kept.missed)}`}</button>}</p>
      {values.length > 0 && <div className="query-table-wrap"><table className="activity-table target-values"><thead><tr><th>{target.by!.label}</th><th>Target</th><th>Cases</th><th>In time</th><th>Late</th><th>Half take at most</th></tr></thead>
        <tbody>{values.map(({ value, words, kept: own, median }) => <tr key={value}><td>{value}</td><td>{words}</td><td>{count(own.met + own.missed)}</td>
          <td>{shareText(own.met, own.met + own.missed)}</td><td>{count(own.missed)}</td><td>{duration(median)}</td></tr>)}</tbody></table></div>}
      {bands.length > 1 && <div className="timing-buckets target-bands" role="list" aria-label={`Cases by how early or late they are for their ${target.due!.label}`}>{bands.map((band) => <div role="listitem" key={band.label} className={band.late ? "timing-bucket target-band-late" : "timing-bucket"}>
        <span className="timing-bucket-label">{band.label}</span><span className="timing-bucket-bar"><i style={{ width: `${Math.max(band.cases.length ? 1.5 : 0, 100 * band.cases.length / most)}%` }} /></span><span className="timing-bucket-count">{count(band.cases.length)}</span>
        {onKeepBand && band.cases.length > 0 && band.cases.length < met.length && <button type="button" className="btn-ghost timing-bucket-keep" disabled={busy} title={`Filter the log to these ${count(band.cases.length)} cases`} aria-label={`Keep the cases ${band.label}`} onClick={() => onKeepBand(target, band)}>Keep</button>}</div>)}</div>}
      {told.length > 0 && <div className="target-why"><ul className="compare-sentences">{told.map(({ text, cases }, index) => <li key={index}>{text.map((run, at) => typeof run === "string" ? spoken(run) : <strong key={at}>{spoken(run.b)}</strong>)}
          {onKeepThose && cases && <>{" "}<button type="button" className="link-button target-keep" disabled={busy} title={`Filter the log to the ${targetCasesWords(target, false)}, of them those ${cases.words}`} onClick={() => onKeepThose(result, cases)}>{cases.count === 1 ? "Keep only that one" : `Keep only those ${count(cases.count)}`}</button></>}</li>)}</ul>
        {onCompareLate && kept.met > 0 && <button type="button" className="link-button" title="Every time, step and path of the late cases beside those in time, on Compare" onClick={() => onCompareLate(target)}>Compare the late {inCaseWords("cases")} with those in time</button>}{" "}
        <CopyFindings title={`Why ${count(kept.missed)} case${kept.missed === 1 ? " is" : "s are"} late`} label="why they are late" parts={() => [{ lines: [sentence, ...told.map(({ text }) => text)] }]} /></div>}
    </div>;
  })}</>;
}
