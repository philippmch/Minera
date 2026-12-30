import { useEffect, useState } from "react";
import { PROFILE_CASE_LIMIT, plainClusteringError } from "./ClusteringWorkspace";
import { GROUPS_TITLE, groupsSlices } from "../groups-report";
import { groupsToTell, keptGroups, type KeptGroups } from "../kept-groups";
import { known } from "../slices";
import { readStored, writeStored } from "../storage";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours } from "../working-hours";
import { useSliced } from "./useSliced";
import type { AskedSection } from "./useUsualWay";

const ASKED_KEY = "minera.reportGroups";

/**
 * Round QM: the report's section on the groups of similar cases: the ones Clustering showed last, or those it would open with. The server
 * groups the cases for it (0.1 to 8 s), so it is there where Clustering was looked at, and for who asks for it: then in every later report too.
 */
export function useGroupsSection({ data, available, traces, ready, small }: { data: MineraExport; available: boolean; traces: readonly Trace[]; ready: boolean; small: boolean }): AskedSection {
  const title = available && data.trace_count > 1 && data.trace_count <= PROFILE_CASE_LIMIT ? GROUPS_TITLE : null, [working] = useWorkingHours();
  const [wanted, setWanted] = useState(() => { const asked = readStored(ASKED_KEY); return asked === "1" || asked !== "0" && keptGroups(data) !== null; });
  const [found, setFound] = useState<{ of: MineraExport; groups?: KeptGroups; error?: string } | null>(null), of = found?.of === data ? found : null, wants = wanted && title !== null && ready;
  useEffect(() => {
    if (!wants || of) return;
    const stopped = new AbortController();
    groupsToTell(data, stopped.signal).then((groups) => { if (!stopped.signal.aborted) setFound({ of: data, groups }); },
      (cause: unknown) => { if (!stopped.signal.aborted) setFound({ of: data, error: plainClusteringError(cause instanceof Error ? cause.message : String(cause), data.trace_count) }); });
    return () => stopped.abort();
  }, [wants, of, data]);
  const groups = wants ? of?.groups ?? null : null;
  const made = useSliced(() => groups ? groupsSlices(groups, { data, traces, working }) : known(null), [groups, data, traces, working.on && working], small);
  const error = !wants ? null : of?.error ?? (groups && made === null ? "All cases are in one group." : null);
  return {
    title, wanted: wanted && title !== null, waiting: wanted && title !== null && !made && !error, error, section: groups && made ? made.section : null, tables: groups && made ? made.tables : [],
    onWanted: (next) => { writeStored(ASKED_KEY, next ? "1" : "0"); setWanted(next); if (next && of?.error) setFound(null); },
  };
}
