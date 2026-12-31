// Round ON: a log of more different steps than a model is made of (a column of free texts, 1,500 kinds of work) was told
// "filter the log to the steps that matter", which meant finding them among 1,500 in a panel. The most common ones are
// one click away; the filter stands above the page as any other and can be undone.
import { createContext, useContext } from "react";
import type { LookalikeSteps } from "../step-names";
import type { MineraExport } from "../types";

/** How many steps the offer keeps: as many as a model or map can be read with. */
export const COMMON_STEPS = 50;

/** Keeps the log's `count` most common steps; null where the log cannot be filtered. */
export const KeepCommonStepsContext = createContext<{ keep: (count: number) => void; /** Round QN: leaves these steps out. */ drop?: (names: readonly string[]) => void; /** Round RV: reads steps as one, says which a step was made of, and takes it apart. */ merge?: (groups: LookalikeSteps[], /** Round RW: the steps made so that count once where they come in batches. */ once?: readonly string[]) => void; madeOf?: (name: string) => readonly string[]; apart?: (name: string) => void; /** Round RW: the steps counted once in a batch, and the way to count one so, or each time again. */ once?: readonly string[]; countOnce?: (name: string, once: boolean) => void; /** The log's name. */ log?: string; busy: boolean } | null>(null);

/** What the most common steps make of the log, in words: "46% of the events". */
export function commonStepsShare(data: Pick<MineraExport, "activities">, count = COMMON_STEPS): string {
  const counts = data.activities.map((activity) => activity.count).sort((a, b) => b - a), all = counts.reduce((sum, own) => sum + own, 0);
  const share = all ? counts.slice(0, count).reduce((sum, own) => sum + own, 0) / all * 100 : 0;
  return `${share > 0 && share < 1 ? "less than 1" : Math.min(99, Math.round(share))}% of the events`;
}

export function CommonStepsOffer({ data }: { data: MineraExport }) {
  const offer = useContext(KeepCommonStepsContext);
  if (!offer || data.activities.length <= COMMON_STEPS) return null;
  return (
    <div className="query-actions">
      <button type="button" className="btn-open" disabled={offer.busy} onClick={() => offer.keep(COMMON_STEPS)}>Keep the {COMMON_STEPS} most common steps</button>
      <span className="panel-meta">{commonStepsShare(data)}; the cases go straight past the other steps</span>
    </div>
  );
}
