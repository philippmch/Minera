import { createContext, useContext, type ReactNode } from "react";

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

/** A case id that opens its case in the Event log; plain text where nothing can open it. */
export function CaseLink({ id, from, children }: { id: string; from: string; children?: ReactNode }) {
  const open = useOpenCase();
  const text = children ?? (id || "(empty ID)");
  if (!open || !id) return <>{text}</>;
  return (
    <button type="button" className="case-link" onClick={() => open(id, from)} title={`Open case ${id} in the Event log`}>
      {text}
    </button>
  );
}

/** Round LM-C49: a case asked to open in the Event log, numbered so asking for the same case again opens it again. */
export interface CaseRequest { id: string; from: string; serial: number; }
