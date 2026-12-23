// Round LM-C107: entries after the end.
//
// A patient has left, and the last vital signs are written down ten minutes later. Read by its last step alone such a
// case never got to an end: it was counted as stuck for months, among the unfinished ones. A case that has been through
// the end of its process and then does only what usually comes before that end is finished. One that is opened again is
// not: "Reopened" comes after an end by its nature, and most cases that go on that way come back to one.
import { inChunks, type Slices } from "./slices";

/** A step that comes after an end no more often than this belongs before it: behind one it is a late entry. */
const LATE = 0.2;

export interface CaseSteps { cases: number; steps: number; length: (index: number) => number; step: (index: number, at: number) => number; }

/**
 * Moves the last step of each case with late entries (`last`) to the end it had reached, and the counts of cases that
 * end with a step (`ending`) along with it. `withStep`: the cases with each step.
 */
export function* lateEntrySlices({ cases, steps, length, step }: CaseSteps, last: Int32Array, ending: { [step: number]: number }, withStep: ArrayLike<number>): Slices<void> {
  const usual = new Uint8Array(steps), known = (own: number) => own >= 0 && own < steps;
  for (let own = 0; own < steps; own++) if (ending[own] && 2 * ending[own] >= withStep[own]) usual[own] = 1;
  if (!usual.includes(1)) return;
  // How often each step comes before and after a first end; and of each end, the cases that went on after it and those that came to one again.
  const ahead = new Uint32Array(steps), behind = new Uint32Array(steps), wentOn = new Uint32Array(steps), cameBack = new Uint32Array(steps), late: number[] = [];
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    const size = length(index);
    let reached = -1;
    for (let at = 0; at < size; at++) {
      const own = step(index, at);
      if (!known(own)) continue;
      if (reached < 0) { ahead[own]++; if (usual[own]) reached = at; } else behind[own]++;
    }
    if (reached < 0 || reached === size - 1 || !known(last[index])) continue;
    wentOn[step(index, reached)]++;
    if (usual[last[index]]) cameBack[step(index, reached)]++; else late.push(index);
  } });
  for (const index of late) {
    let at = length(index) - 1, own = true;
    for (; at >= 0 && !(known(step(index, at)) && usual[step(index, at)]); at--) { const after = step(index, at); if (known(after) && behind[after] > LATE * (ahead[after] + behind[after])) own = false; }
    if (!own || at < 0 || 2 * cameBack[step(index, at)] >= wentOn[step(index, at)]) continue;
    ending[last[index]]--; ending[step(index, at)]++;
    last[index] = step(index, at);
  }
}
