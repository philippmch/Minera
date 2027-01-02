import { useEffect, useMemo, useState } from "react";
import { caseExample, exampleRows, shownSteps } from "../case-example";
import { nounOf } from "../case-noun";
import { longDuration } from "../timing-overview";

/** Round LM-C381: one case of the table from its first step to its last, as the columns chosen above read it. */
export function OneCaseRead({ file, delimiter, caseColumn, activityColumn, timeColumns }: { file: File; delimiter: string; caseColumn: string; activityColumn: string; timeColumns: readonly string[] }) {
  const [table, setTable] = useState<Awaited<ReturnType<typeof exampleRows>> | null>(null), times = timeColumns.join("\n");
  useEffect(() => {
    let live = true;
    setTable(null);
    exampleRows(file, delimiter).then((read) => { if (live) setTable(read); }, () => undefined);
    return () => { live = false; };
  }, [file, delimiter]);
  const example = useMemo(() => table && caseExample(table, { caseColumn, activityColumn, timeColumns: times.split("\n") }), [table, caseColumn, activityColumn, times]);
  if (!example) return null;
  const noun = nounOf(caseColumn)?.one ?? "case", { before, left, after } = shownSteps(example.steps);
  if (example.alone) return <p className="filters-hint one-case-read" role="status">Read this way, every {noun} has one step only (“{example.id}”: {example.steps[0]}). If several rows belong together, choose the column they share as the case.</p>;
  return (
    <div className="one-case-read" role="status">
      <p>One {noun} read this way, <strong>{example.id}</strong>{example.took !== null && example.took > 0 && <>, {longDuration(example.took / 1000)} from its first step to its last</>}:</p>
      <ol>{before.map((step, at) => <li key={at}><span title={step}>{step}</span></li>)}{left > 0 && <li className="left-out"><span>{left} more</span></li>}{after.map((step) => <li key="last"><span title={step}>{step}</span></li>)}</ol>
    </div>
  );
}
