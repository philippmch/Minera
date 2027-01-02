import { useMemo } from "react";
import { flatSpan } from "../flat-cases";
import { withoutWas, type Remedy } from "../remedies";
import { proposedBefore, sinceSlices, type SinceTold } from "../remedy-since";
import { known } from "../slices";
import type { useGroupings } from "./useGroupings";
import type { Basis } from "./useRemedyEffects";
import { useSliced } from "./useSliced";

export type GroupingState = ReturnType<typeof useGroupings>;
/** When the log as opened ends: a filtered part of it may end sooner. */
export const logEndOf = ({ end, flat }: Pick<GroupingState, "end" | "flat">): number | null => end ?? (flat && flatSpan(flat)?.[1]) ?? null;

const NONE: readonly SinceTold[] = [];
/** Round LM-C377: what came of the changes proposed with earlier exports; none where there are none, null while it is worked out. */
export function useRemediesSince(state: Pick<GroupingState, "flat" | "end" | "running" | "schedule" | "small" | "clock">, basis: Basis | null, remedies: readonly Remedy[]): readonly SinceTold[] | null {
  const { running, schedule, small, clock } = state, end = logEndOf(state), before = useMemo(() => end === null ? [] : proposedBefore(remedies, end), [remedies, end]), any = before.length > 0;
  const told = useSliced(() => any && basis && running && end !== null ? sinceSlices({ ...basis, running, end, schedule }, before, clock) : known(null), [any, basis, running, end, schedule, clock, JSON.stringify([withoutWas(before), before.map(({ was }) => was)])], small);
  return any || !basis && remedies.length > 0 ? told : NONE;
}
