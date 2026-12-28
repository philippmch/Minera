// The order the steps of a process map stand in, from its start to its end: which paths go on and which go back to an earlier step.

export interface MapPath { source: number; target: number; count: number }

/** What moving a step must gain: more paths going on, by this share of the log's cases. A few cases that go another way are no reason to draw the map longer. */
export const MOVE_WORTH = 0.02;
/** The passes over all steps; a map of 23 steps settles in two or three. */
const PASSES = 20;

/**
 * Round LM-C258: a step's mean place in its cases puts it too late where many cases are short. Of a bank's 13,087 loan applications a
 * quarter are declined as their third step, so "partly submitted", the second step of all of them, stood in the middle on average, below
 * "pre-accepted", which only long cases have: a quarter of all work was drawn upwards or along a row, and the start was beside it. Each
 * step of `order` moves to where the most `paths` go on from it and to it, while that gains at least `worth` of them.
 *
 * A step no path goes on to is drawn beside the start as if cases began with it. Where one leads back to it, and cases do not start
 * there (`starts`), it stands below that step instead, unless more would be lost by it than comes to the step at all: a loan's "concept"
 * comes after "complete application" as often as before it.
 */
export function settledOrder(order: readonly number[], paths: readonly MapPath[], worth: number, starts: (id: number) => boolean = () => true): number[] {
  const n = order.length, place = new Map(order.map((id, at) => [id, at])), net = new Float64Array(n * n), into: { from: number; count: number }[][] = order.map(() => []);
  for (const { source, target, count } of paths) {
    const from = place.get(source), to = place.get(target);
    if (from === undefined || to === undefined || from === to) continue;
    net[from * n + to] += count;
    net[to * n + from] -= count;
    into[to].push({ from, count });
  }
  const line = order.map((_, at) => at);
  for (let pass = 0, moved = true; moved && pass < PASSES; pass += 1) {
    moved = false;
    for (let own = 0; own < n; own += 1) {
      const here = line.indexOf(own);
      let best = here, most = worth;
      const weigh = (at: number, gain: number) => { if (gain > most) { most = gain; best = at; } };
      for (let at = here - 1, gain = 0; at >= 0; at -= 1) weigh(at, gain += net[own * n + line[at]]);
      for (let at = here + 1, gain = 0; at < n; at += 1) weigh(at, gain += net[line[at] * n + own]);
      if (best === here) continue;
      line.splice(here, 1);
      line.splice(best, 0, own);
      moved = true;
    }
  }
  const lowered = new Set<number>();
  for (let at = 0; at < n; at += 1) {
    const own = line[at], sources = into[own];
    if (starts(order[own]) || lowered.has(own) || !sources.length || sources.some(({ from }) => line.indexOf(from) < at)) continue;
    let below = line.indexOf(sources.reduce((most, next) => next.count > most.count ? next : most).from);
    let lost = 0, comes = 0;
    for (let next = at + 1; next <= below; next += 1) lost += net[own * n + line[next]];
    for (const { count } of sources) comes += count;
    if (comes < worth || lost >= comes) continue;
    // Two that leave the same step stay in their own order.
    while (lowered.has(line[below + 1]) && net[line[below + 1] * n + own] > 0) below += 1;
    line.splice(at, 1);
    line.splice(below, 0, own);
    lowered.add(own);
    at = -1; // What went on from it may have lost its way in.
  }
  return line.map((at) => order[at]);
}
