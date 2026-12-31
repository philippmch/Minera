import { useState } from "react";
import { longerWords, slowWhereSlices } from "../case-beside";
import { caseSpanSlices } from "../case-groups";
import type { LogCases } from "../over-time";
import { shareText } from "../share-words";
import { afterWords, inAll, reasonWords, slowIntro, slowSharedWords, type SlowCases, type SlowShared } from "../slow-where";
import { sentence } from "./CaseBeside";
import { CardRows } from "./CardRows";
import { CaseLink } from "./CaseLink";
import { withUnits } from "../unit-words";
import { useSliced } from "./useSliced";

/** The slowest cases, and (round QP) where each of them lost its time beside those that went as it did; asked for once the list is opened. */
export function SlowestCases({ slowest, cases, measure, words }: { slowest: readonly { caseId: string; seconds: number; events: number }[]; cases: LogCases | null; measure: (start: number, end: number) => number; words: (seconds: number) => string }) {
  const [open, setOpen] = useState(false), ids = slowest.map(({ caseId }) => caseId);
  const where = useSliced(function* () { return open && cases ? yield* slowWhereSlices(cases, (yield* caseSpanSlices(cases.table, measure)).seconds, ids, measure) : null; }, [open, cases, measure, ids.join("\u0000")], false);
  const told = where && [...where.of.values()].some((own) => own !== null), common = where?.common;
  return <details className="timing-slowest" onToggle={(event) => setOpen(event.currentTarget.open)}><summary>{slowest.length === 1 ? "The slowest case" : `Slowest ${slowest.length} cases`}</summary>
    {common && <p>{common.cases === slowest.length ? `All ${common.cases}` : `${common.cases} of the ${slowest.length}`} lost most of their time {common.after === common.step ? `until “${common.step}” was done again` : `between “${common.after}” and “${common.step}”`}.</p>}
    <div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Duration</th><th>Events</th>{told && <th>Beside cases that went the same way</th>}</tr></thead><tbody>{slowest.map((one) => { const own = where?.of.get(one.caseId); return <tr key={one.caseId}>
      <td><CaseLink id={one.caseId} from="Timing's slowest cases" /></td><td title={`${Math.round(one.seconds)} s`}>{words(one.seconds)}</td><td>{one.events.toLocaleString("en-US")}</td>{told && <td>{own ? sentence(longerWords(own, words)) : ""}</td>}</tr>; })}</tbody></table></div>
    {open && !where && <p className="empty-note" role="status">Looking where they lost their time…</p>}
  </details>;
}

/** Round QQ: what made the slowest tenth of the cases slow. Round QR: and what those with each reason share (null while it is looked for). */
export function SlowWhere({ found, shared, cases, names, words, busy, onFilterCases }: { found: SlowCases; shared?: readonly (SlowShared | null)[] | null; cases: LogCases; names: readonly string[]; words: (seconds: number) => string; busy?: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void }) {
  const told = found.reasons.map((reason, place) => slowSharedWords(reason, shared?.[place])), common = told.some((lines) => lines.length > 0), worked = found.reasons.some((reason) => reason.kind === "wait" && reason.work);
  return <>
    <h3>Why the slowest cases take so long</h3>
    <p className="query-intro">{slowIntro(found, words)}{found.reasons.some((reason) => inAll(reason) !== null) && " Each is counted under what held it up most; “in all” counts every slow case with that reason."}</p>
    <CardRows><table className="activity-table timing-slow-where"><thead><tr><th>What made them slow</th><th>Slow cases</th>{worked ? <><th title="Half of these cases took longer than this there">It took them</th><th title="Half of all cases take longer than this there">Usually</th></> : <><th title="Half of these cases waited longer than this">Their wait</th><th title="Half of all cases wait longer than this">Usual wait</th></>}{common && <th title="What many of these cases have in common, and how many of the other cases that got as far do">What many of them share</th>}{onFilterCases && <th><span className="visually-hidden">Keep these cases</span></th>}</tr></thead><tbody>
      {found.reasons.map((reason, place) => { const why = reasonWords(reason, names), wait = reason.kind === "wait" ? reason : null; return <tr key={why}><td>{why}{wait && !wait.work && <span className="timing-slow-after">after {afterWords(wait, names)}</span>}</td><td>{reason.cases.length.toLocaleString("en-US")} ({shareText(reason.cases.length, found.slow.length)}){inAll(reason) !== null && <span className="timing-slow-after" title="With the slow cases that have this reason beside the one they are counted under">in all {inAll(reason)!.toLocaleString("en-US")} ({shareText(inAll(reason)!, found.slow.length)})</span>}</td>
        <td title={wait ? `${Math.round(wait.here)} s` : undefined}>{wait && words(wait.here)}</td><td title={wait ? `${Math.round(wait.usual)} s` : undefined}>{wait && words(wait.usual)}</td>{common && <td>{told[place].map((line) => <span key={line} className="timing-slow-shared">{withUnits(sentence(line))}</span>)}</td>}
        {onFilterCases && <td><button type="button" className="btn-ghost" disabled={busy} title="Keep only these cases" aria-label={`Keep only the slowest cases with: ${why}`} onClick={() => onFilterCases(reason.cases.map((index) => cases.table.ids[index]), true, `slowest cases: ${why.charAt(0).toLowerCase() + why.slice(1)}`)}>Keep</button></td>}</tr>; })}
    </tbody></table></CardRows>
  </>;
}
