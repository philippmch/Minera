import { useContext, useMemo, useState } from "react";
import { useCaseRules } from "../case-rules";
import { useCaseTargets } from "../case-target";
import { useCompareChoice } from "../compare-choice";
import { wholeFlatCases } from "../flat-cases";
import { tooManySteps } from "../finding-help";
import { shownLogName } from "../opened-log-file";
import { overdueOf, type OverdueRows } from "../overdue-rows";
import { usePhases } from "../phases";
import type { ReportFindings } from "../report";
import { firstFindingSlices, phaseFindingSlices, reportFindingSlices, soonFindingSlices, type ReportRequest } from "../report-findings";
import type { ReportPicture } from "../report-pictures";
import { known } from "../slices";
import { useSystemMarks } from "../system-work";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours } from "../working-hours";
import { LogShownContext } from "./LogShown";
import { useAmountPicks } from "./AmountSelect";
import { useComparison } from "./useComparison";
import { sameList, useSliced } from "./useSliced";

/**
 * Everything the report says of the cases shown, for the report and (round LM-C135) for the few lines the Event log
 * opens with; `findings` is null until `ready` and worked out. Round ND: with `begins`, `first` holds what is known at
 * once (firstSections) before that, and from round NF on what further sections say as they are complete.
 * Round NG: `quietly` after everything else the page works out.
 * Round PC: with `lines`, `each` holds what is found so far after every single finding, for "In short".
 * Round PE: `compares` begins with what sets filtered cases apart before the rest is asked for: `beside` holds that, undefined until it is known.
 */
export function useReportFindings({ data, traces, ready, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map, mapNote, small, begins = false, lines = false, compares = ready, quietly = false, rowsOverdue }: {
  data: MineraExport; traces: readonly Trace[]; ready: boolean; logSpan?: readonly [number, number] | null; filters: readonly string[]; allCases: number | null;
  stoppedFiltered: boolean; filtered: boolean; wholeId?: string; map: ReportPicture | null; mapNote: string | null; small: boolean; begins?: boolean; lines?: boolean; compares?: boolean; quietly?: boolean; rowsOverdue?: OverdueRows | null;
}): { request: ReportRequest; first: ReportFindings | null; each: ReportFindings | null; beside: Pick<ReportFindings, "comparison" | "duration"> | null | undefined; findings: ReportFindings | null } {
  const [working] = useWorkingHours();
  const name = shownLogName(data.dataset), [targets] = useCaseTargets(name), [rules] = useCaseRules(name), [systemMarks] = useSystemMarks(name);
  const whole = filtered ? wholeFlatCases(wholeId) : null, allAmounts = whole?.amounts, byTime = useContext(LogShownContext)?.byTime, amountPicks = useAmountPicks();
  const request: ReportRequest = { data, traces, working, logSpan, filters, allCases, stoppedFiltered, byTime, map, mapNote, targets, rules, systemMarks, allAmounts, whole };
  // Round ND: the hours a log's cases keep are found a few seconds after it opens; where they do not count the work was begun again.
  const asked = [ready, data, traces, working.on && working, logSpan?.[0], logSpan?.[1], filters.join("\n"), allCases, stoppedFiltered, byTime, map, mapNote, targets, rules, systemMarks, allAmounts, whole, amountPicks];
  // Round OP: with too many different steps what is known at once is all there is.
  const many = tooManySteps(data);
  const first = useSliced(() => ready && begins && !many ? firstFindingSlices(request) : known(null), [begins, ...asked], small);
  const [soFar, setSoFar] = useState<{ asked: readonly unknown[]; findings: ReportFindings } | null>(null), [each, setEach] = useState<typeof soFar>(null);
  const worked = useSliced(() => !ready ? known(null) : many ? soonFindingSlices(request) : reportFindingSlices(request, begins ? (findings) => setSoFar({ asked, findings }) : undefined, lines ? (findings) => setEach({ asked, findings }) : undefined), asked, small, quietly);
  // Round LM-C66: the filtered cases beside the rest, or what the Compare view was set to.
  const choice = useCompareChoice();
  const { result, overview, since, pending, byFilter, duration } = useComparison({ data, traces, ready: compares && !many, filtered, wholeId, choice, lazy: true });
  const phases = usePhases(name), phased = useSliced(() => ready && !many && phases.length ? phaseFindingSlices(request, phases) : known(null), [ready, data, traces, working.on && working, logSpan?.[1], phases], small, quietly);
  // Round LM-C298: of the cases shown alone.
  const leftOut = useMemo(() => ready && rowsOverdue ? overdueOf(rowsOverdue, filtered ? new Set(traces.map(({ case_id }) => case_id)) : undefined) : null, [ready, rowsOverdue, filtered, traces]);
  const findings = useMemo(() => worked && !pending && (phased || many || !phases.length) ? { ...worked, comparison: result, overview, since, phases: phased, leftOut } : null, [worked, pending, result, overview, since, phased, phases, many, leftOut]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `duration` goes by the hours and the log
  const beside = useMemo(() => !byFilter ? null : pending ? undefined : { comparison: result, duration }, [byFilter, pending, result, working.on && working]);
  return { request, beside, first: soFar && sameList(soFar.asked, asked) ? soFar.findings : first, each: each && sameList(each.asked, asked) ? each.findings : null, findings };
}
