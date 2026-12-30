// Round QM: the groups of similar cases Clustering showed last, for coming back to it, and for the report, which tells of the same ones.
//
// Whoever asked for five groups by their steps alone and went to look at the map found three groups by whatever the columns say on
// coming back; and the report, which says all else that is found out about a log, had none of them.
import { isMissingNumberError, suggestedClusterCount } from "./cluster-overview";
import { DEFAULT_PROFILE, profileOptions, requestClusterAnalysis, type ClusterAnalysis, type ProfileForm } from "./clustering-workspace";
import { requestLogQuerySchema } from "./log-query";
import type { MineraExport } from "./types";

export interface KeptGroups { analysis: ClusterAnalysis; form: ProfileForm; /** Numbers with gaps were left out of it. */ fallback: boolean; }
const groupsOf = new WeakMap<MineraExport, KeptGroups & { run: string | undefined }>();

export function keptGroups(data: MineraExport): KeptGroups | null {
  const held = groupsOf.get(data);
  return held && held.run === data.source_id ? held : null;
}
export const keepGroups = (data: MineraExport, groups: KeptGroups): void => { groupsOf.set(data, { run: data.source_id, analysis: groups.analysis, form: groups.form, fallback: groups.fallback }); };

/** What the cases are grouped by where nobody chose anything. */
export const firstForm = (cases: number): ProfileForm => ({ ...DEFAULT_PROFILE, clusters: String(suggestedClusterCount(cases)) });

/**
 * Groups the cases by their profiles. A numeric attribute with gaps stops scikit-learn's k-means: the activities and their order are
 * taken then, instead of failing the whole view.
 */
export async function groupCases(sourceId: string, form: ProfileForm, signal: AbortSignal): Promise<KeptGroups> {
  try {
    return { analysis: await requestClusterAnalysis("profiles", sourceId, profileOptions(form), signal), form, fallback: false };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (!isMissingNumberError(message) || form.eventStrings.trim() || form.traceStrings.trim() || form.eventNumbers.trim() || form.traceNumbers.trim()) throw cause;
    return { analysis: await requestClusterAnalysis("profiles", sourceId, profileOptions({ ...form, eventStrings: form.activity }), signal), form, fallback: true };
  }
}

/** The groups Clustering shows of these cases: those it showed last, or the ones it would open with. */
export async function groupsToTell(data: MineraExport, signal: AbortSignal): Promise<KeptGroups> {
  const kept = keptGroups(data);
  if (kept) return kept;
  const { source_id } = await requestLogQuerySchema(signal), groups = await groupCases(source_id, firstForm(data.trace_count), signal);
  signal.throwIfAborted();
  keepGroups(data, groups);
  return groups;
}
