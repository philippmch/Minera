import type { TimeLimit } from "../case-target";
import { lateCasesWords, lateOutcomeSentence, type LateOutcome } from "../late-outcomes";
import { withUnits } from "../unit-words";

/** Round LM-C118: after how long a wait the cases go on otherwise than the quicker ones, with the cases behind it and that time as a target. */
export function LateOutcomes({ items, names, ids, first, busy, onFilterCases, onTarget }: {
  items: readonly LateOutcome[]; names: readonly string[]; ids: readonly string[];
  /** The step nearly every case starts with, null without one: a target runs from step to step. */
  first: string | null;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** Sets the time as a target; undefined where there is one from step to step already. */
  onTarget?: (from: string, to: string, limit: TimeLimit) => (() => void) | undefined;
}) {
  if (!items.length) return null;
  return <div className="what-changed late-outcomes">
    <h3>What long waits lead to</h3>
    <ul>{items.map((item) => {
      const { from, to, then, cut, value } = item, since = from === null ? first : names[from], target = since !== null && since !== names[to] ? onTarget?.(since, names[to], { amount: cut.amount, unit: cut.unit }) : undefined;
      return <li key={`${from}:${to}:${then}:${value?.label ?? ""}`}><p>{lateOutcomeSentence(item, names).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
        {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${lateCasesWords(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => ids[index]), true, lateCasesWords(item, names))}>Keep only those {item.ids.length.toLocaleString("en-US")}</button>}
        {target && <button type="button" className="btn-ghost" title={`Hold the cases to ${cut.words} from “${since}” to “${names[to]}”: how many keep it, and which do not, then shows here, on Compare and in the report`} onClick={target}>Make {cut.words} a target</button>}
      </p></li>;
    })}</ul>
    <p className="query-intro">Compared with the quicker cases of the same kind, the same months and the same steps before. They go together; one need not cause the other.</p>
  </div>;
}
