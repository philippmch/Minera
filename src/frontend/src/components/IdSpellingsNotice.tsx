import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { idSpellingSlices, type IdSpellings } from "../csv-id-spellings";
import { eventsIn } from "../lean-cases";
import { sharedSlices, SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

const spellingsOf = sharedSlices<IdSpellings | null>();

/** Round LM-C79: "ORD-1000" and "ord-1000 " are one order; as two cases, one starts in the middle and one ends early. */
export function IdSpellingsNotice({ data, onApply }: { data: MineraExport; onApply: (spellings: IdSpellings) => void }) {
  const traces = loadedTraces(useTraces(data, true));
  const found = useSliced(() => spellingsOf(traces, [], () => idSpellingSlices(traces.map((trace) => trace.case_id), (index) => eventsIn(traces[index]))), [traces], data.event_count <= SLICED_EVENTS);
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
