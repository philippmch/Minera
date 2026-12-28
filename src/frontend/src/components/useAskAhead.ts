import { useEffect } from "react";
import { useAmountPicks } from "../case-amounts";
import { useShownEndMarks } from "../end-marks";
import { askAhead, type HelpWanted } from "../finding-help";

/**
 * Round OB: lets a big log's helper threads begin with what stands out in it, and begin again as soon as something is said
 * of the log that it depends on: a step marked as an end, other working hours. They began once the page had worked
 * out its own part, 4 to 6 s after the click on 940,000 events, with nothing to do until then.
 */
export function useAskAhead(ready: boolean, { traces, activities, logSpan, measure, who }: HelpWanted): void {
  const ends = useShownEndMarks(), picks = useAmountPicks();
  useEffect(() => { if (ready) askAhead({ traces, activities, logSpan, measure, who }); }, [ready, traces, activities, logSpan, measure, ends, picks, who]);
}
