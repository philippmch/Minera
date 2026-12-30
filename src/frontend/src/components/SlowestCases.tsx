import { useState } from "react";
import { longerWords, slowWhereSlices } from "../case-beside";
import { caseSpanSlices } from "../case-groups";
import type { LogCases } from "../over-time";
import { sentence } from "./CaseBeside";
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
