import { useMemo } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { idSpellings, type IdSpellings } from "../csv-id-spellings";
import { eventsIn } from "../lean-cases";
import { sharedOnce } from "../slices";

const spellingsOf = sharedOnce<object, IdSpellings | null>();

/** Round LM-C79: "ORD-1000" and "ord-1000 " are one order; as two cases, one starts in the middle and one ends early. */
export function IdSpellingsNotice({ data, onApply }: { data: MineraExport; onApply: (spellings: IdSpellings) => void }) {
  const traces = loadedTraces(useTraces(data, true));
  const found = useMemo(() => spellingsOf(traces, [], () => idSpellings(traces.map((trace) => trace.case_id), traces.map(eventsIn))), [traces]);
  if (!found) return null;
  const [kept, other] = found.example;
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>{found.cases === 1 ? "1 case seems" : `${found.cases.toLocaleString("en-US")} cases seem`} to be written in more than one way,</strong> such as “{kept}” and “{other}”.
        Each spelling counts as a case of its own, which starts in the middle or ends early.
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={() => onApply(found)}>Read each as one case</button>
    </div>
  );
}
