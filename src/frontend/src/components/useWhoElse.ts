import { useMemo } from "react";
import type { WhoElse } from "../finding-help";
import { shownLogName } from "../opened-log-file";
import { useSystemMarks, whoElse } from "../system-work";
import type { MineraExport } from "../types";

/** Round PD: who of a log's resources is no member of the staff, by name or by mark, for its helper threads (useAskAhead). */
export function useWhoElse(data: MineraExport): WhoElse | null {
  const [marks] = useSystemMarks(shownLogName(data.dataset ?? ""));
  return useMemo(() => whoElse((data.resources?.resources ?? []).map((resource) => resource.name), marks), [data.resources, marks]);
}
