import { useMemo } from "react";
import { useCaseRules } from "../case-rules";
import { useCaseTargets } from "../case-target";
import { useCompareChoice } from "../compare-choice";
import { wholeFlatCases } from "../flat-cases";
import { shownLogName } from "../opened-log-file";
import type { ReportFindings } from "../report";
import { reportFindingSlices, type ReportRequest } from "../report-findings";
import type { ReportPicture } from "../report-pictures";
import { known } from "../slices";
import { useSystemMarks } from "../system-work";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours } from "../working-hours";
import { useAmountPicks } from "./AmountSelect";
import { useComparison } from "./useComparison";
import { useSliced } from "./useSliced";

/**
 * Everything the report says of the cases shown, for the report and (round LM-C135) for the few lines the Event log
 * opens with; `findings` is null until `ready` and worked out.
 */
export function useReportFindings({ data, traces, ready, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map, mapNote, small }: {
  data: MineraExport; traces: readonly Trace[]; ready: boolean; logSpan?: readonly [number, number] | null; filters: readonly string[]; allCases: number | null;
  stoppedFiltered: boolean; filtered: boolean; wholeId?: string; map: ReportPicture | null; mapNote: string | null; small: boolean;
}): { request: ReportRequest; findings: ReportFindings | null } {
  const [working] = useWorkingHours();
  const name = shownLogName(data.dataset), [targets] = useCaseTargets(name), [rules] = useCaseRules(name), [systemMarks] = useSystemMarks(name);
  const allAmounts = filtered ? wholeFlatCases(wholeId)?.amounts : undefined, amountPicks = useAmountPicks();
  const request: ReportRequest = { data, traces, working, logSpan, filters, allCases, stoppedFiltered, map, mapNote, targets, rules, systemMarks, allAmounts };
  const worked = useSliced(() => ready ? reportFindingSlices(request) : known(null),
    [ready, data, traces, working, logSpan?.[0], logSpan?.[1], filters.join("\n"), allCases, stoppedFiltered, map, mapNote, targets, rules, systemMarks, allAmounts, amountPicks], small);
  // Round LM-C66: the filtered cases beside the rest, or what the Compare view was set to.
  const choice = useCompareChoice();
  const { result, overview, pending } = useComparison({ data, traces, ready, filtered, wholeId, choice, lazy: true });
  const findings = useMemo(() => worked && !pending ? { ...worked, comparison: result, overview } : null, [worked, pending, result, overview]);
  return { request, findings };
}
