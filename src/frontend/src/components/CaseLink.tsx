import { createContext, useContext, useMemo, type ReactNode } from "react";
import { sharedLead, shortCase } from "../case-names";
import { useLoadedTraces } from "../mine-traces";
import type { MineraExport } from "../types";

/**
 * Round LM-C49: opens one case in the Event log, from wherever its id is shown (the dotted chart, Timing's slowest
 * cases, batches, waiting work). `from` names the place, so the Event log can say where the case was opened from.
 */
export type OpenCase = (id: string, from: string) => void;

export const OpenCaseContext = createContext<OpenCase | null>(null);

/** The opener, or null where the app has none (a saved analysis without its cases, a test). */
export function useOpenCase(): OpenCase | null {
  return useContext(OpenCaseContext);
}

/** Round LM-C148: what the addresses of all cases begin with ("https://claims.example.com/claims/"), left out where cases are listed. */
const CaseLeadContext = createContext("");

export function CaseLead({ data, children }: { data: MineraExport | null; children: ReactNode }) {
  const traces = useLoadedTraces(data);
  const lead = useMemo(() => sharedLead(function* () { for (const trace of traces) yield trace.case_id; }()), [traces]);
  return <CaseLeadContext.Provider value={lead}>{children}</CaseLeadContext.Provider>;
}

/** How a case is written where cases are listed: "…/2025003" of an address, any other id as it is. */
export function useCaseName(): (id: string) => string {
  const lead = useContext(CaseLeadContext);
  return (id) => shortCase(id, lead);
}

/** A case id that opens its case in the Event log; plain text where nothing can open it. */
export function CaseLink({ id, from, children }: { id: string; from: string; children?: ReactNode }) {
  const open = useOpenCase();
  const name = useCaseName(), text = children ?? (name(id) || "(empty ID)");
  if (!open || !id) return <>{text}</>;
  return (
    <button type="button" className="case-link" onClick={() => open(id, from)} title={`Open case ${id} in the Event log`}>
      {text}
    </button>
  );
}

/** Round LM-C49: a case asked to open in the Event log, numbered so asking for the same case again opens it again. */
export interface CaseRequest { id: string; from: string; serial: number; }

/**
 * Round LM-C50: marks one case on the dotted chart (its row and dots drawn over the others), from the Event log, so
 * where it sits among the other cases (early or late, long or short, beside a batch) can be seen.
 */
export type ShowCaseOnChart = (id: string) => void;

export const ShowCaseOnChartContext = createContext<ShowCaseOnChart | null>(null);

/** Round QO: shows the cases most like this one, how long they took and how they ended. */
export const CasesLikeContext = createContext<((id: string) => void) | null>(null);

/** Round LM-C50: a case asked to be marked on the dotted chart, numbered so asking again scrolls to it again. */
export interface ChartCaseRequest { id: string; serial: number; }
