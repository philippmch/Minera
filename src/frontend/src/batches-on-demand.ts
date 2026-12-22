// Round MJ: "Find batches" on the Timeline asks the backend for the batches of
// the log it holds, filters applied. It mined the whole log once more before
// (BPIC 2017: 22 s for an answer that takes 2 s to compute).
import { backendFetch } from "./backend-fetch";
import type { BatchDiscoveryExport, BatchEvent, MineraExport } from "./types";

const found = new WeakMap<MineraExport, BatchDiscoveryExport>();

/** The batches of the analysis on screen: those mined with it, or found since. */
export function batchesOf(data: MineraExport): BatchDiscoveryExport | undefined {
  return data.batch_discovery ?? found.get(data);
}

type ShortGroup = Omit<BatchDiscoveryExport["groups"][number], "activity" | "batches"> & {
  activity_label: string;
  batches: Array<Omit<BatchDiscoveryExport["groups"][number]["batches"][number], "events"> & { events: number[] }>;
};

/** The short answer (five numbers an event, cases and steps by name) as the analysis' own batch section. */
export function expandBatches(answer: Omit<BatchDiscoveryExport, "groups"> & { cases: string[]; groups: ShortGroup[] }, data: MineraExport): BatchDiscoveryExport {
  const { cases, groups, ...rest } = answer;
  const ids = new Map(data.activities.map((activity, id) => [activity.name, id]));
  return {
    ...rest,
    groups: groups.map((group) => ({
      ...group,
      activity: ids.get(group.activity_label) ?? null,
      batches: group.batches.map((batch) => {
        const events: BatchEvent[] = [];
        for (let at = 0; at + 4 < batch.events.length; at += 5)
          events.push({ start: batch.events[at], complete: batch.events[at + 1], case_id: cases[batch.events[at + 2]], trace_index: batch.events[at + 3], event_index: batch.events[at + 4] });
        return { ...batch, events };
      }),
    })),
  };
}

/** Shown where no event of a batch names a person. */
export const NO_PEOPLE = "Batches are work one person does for several cases in one go, and this log does not say who did what.";

/** Why no batches could be looked for, in words. */
export function batchError(message: string): string {
  if (/missing resource attribute|^KeyError: ['"](org:)?resource['"]$/.test(message))
    return NO_PEOPLE;
  if (/invalid completion timestamp|missing timestamp attribute/.test(message))
    return "Some events of this log have no readable time, so batches cannot be told apart.";
  return message;
}

/** Looks for the batches of the open log and keeps them with its analysis. */
export async function findBatches(data: MineraExport, sourceId: string, signal?: AbortSignal): Promise<void> {
  const query = new URLSearchParams({ family: "batches", source_id: sourceId, batches_only: "true", batch_time_order: "true" });
  const response = await backendFetch(`/api/discover-timing?${query}`, { method: "POST", signal });
  const answer = await response.json().catch(() => null) as { error?: string; batch_discovery?: Parameters<typeof expandBatches>[0] } | null;
  if (!response.ok || !answer?.batch_discovery) throw new Error(batchError(answer?.error ?? "The batches could not be read."));
  found.set(data, expandBatches(answer.batch_discovery, data));
}
