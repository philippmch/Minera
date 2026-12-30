import { useState } from "react";
import { longerWords, slowWhereSlices } from "../case-beside";
import { caseSpanSlices } from "../case-groups";
import type { LogCases } from "../over-time";
import { shareText } from "../share-words";
import { afterWords, reasonWords, slowIntro, slowWhoWords, type SlowCases } from "../slow-where";
import { sentence } from "./CaseBeside";
import { CardRows } from "./CardRows";
import { CaseLink } from "./CaseLink";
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

/** Round QQ: what made the slowest tenth of the cases slow. */
export function SlowWhere({ found, cases, names, words, busy, onFilterCases }: { found: SlowCases; cases: LogCases; names: readonly string[]; words: (seconds: number) => string; busy?: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void }) {
  const who = found.reasons.some((reason) => slowWhoWords(reason));
  return <>
    <h3>Why the slowest cases take so long</h3>
    <p className="query-intro">{slowIntro(found, words)}</p>
    <CardRows><table className="activity-table timing-slow-where"><thead><tr><th>What made them slow</th><th>Slow cases</th><th title="Half of these cases waited longer than this">Their wait</th><th title="Half of all cases wait longer than this">Usual wait</th>{who && <th>Waiting above all for</th>}{onFilterCases && <th><span className="visually-hidden">Keep these cases</span></th>}</tr></thead><tbody>
      {found.reasons.map((reason) => { const why = reasonWords(reason, names), wait = reason.kind === "wait" ? reason : null; return <tr key={why}><td>{why}{wait && <span className="timing-slow-after">after {afterWords(wait, names)}</span>}</td><td>{reason.cases.length.toLocaleString("en-US")} ({shareText(reason.cases.length, found.slow.length)})</td>
        <td title={wait ? `${Math.round(wait.here)} s` : undefined}>{wait && words(wait.here)}</td><td title={wait ? `${Math.round(wait.usual)} s` : undefined}>{wait && words(wait.usual)}</td>{who && <td>{slowWhoWords(reason)}</td>}
        {onFilterCases && <td><button type="button" className="btn-ghost" disabled={busy} title="Keep only these cases" aria-label={`Keep only the slowest cases with: ${why}`} onClick={() => onFilterCases(reason.cases.map((index) => cases.table.ids[index]), true, `slowest cases: ${why.charAt(0).toLowerCase() + why.slice(1)}`)}>Keep</button></td>}</tr>; })}
    </tbody></table></CardRows>
  </>;
}
