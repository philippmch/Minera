// Round RE: which steps the picture on Timing begins with. It took the first three of the most common path: of visa applications that are
// submitted, paid and checked within days, while 43% of their time goes by between the booking of the interview and the interview.
import type { MineraExport } from "./types";
import { waitingSteps } from "./timing-overview";

/** The two steps cases lose most time between and the one after them, or before them, on the most common path that has them; without times the first steps of the most common path. */
export function stepsToDraw(data: Pick<MineraExport, "activities" | "variants" | "performance">): string[] {
  const paths = [...data.variants].sort((a, b) => b.count - a.count), nameOf = (id: number) => data.activities[id]?.name;
  // The steps are kept as one text with commas between them.
  const fits = (names: (string | undefined)[]): names is string[] => names.length >= 2 && names.every((name) => name !== undefined && name.trim() !== "" && !name.includes(","));
  for (const { from, to } of waitingSteps(data as MineraExport)) {
    if (from === to) continue;
    for (const { activities } of paths) {
      const at = activities.findIndex((id, place) => nameOf(id) === from && place + 1 < activities.length && nameOf(activities[place + 1]) === to);
      if (at < 0) continue;
      const own = activities.slice(at, at + 2), after = activities[at + 2], before = activities[at - 1];
      // A step that comes twice among them would be drawn from its first time on.
      const three = after !== undefined && !own.includes(after) ? [...own, after] : before !== undefined && !own.includes(before) ? [before, ...own] : own;
      const names = three.map(nameOf);
      if (fits(names)) return names;
      break;
    }
  }
  const first = (paths[0]?.activities ?? []).slice(0, 3).map(nameOf);
  return fits(first) ? first : [];
}
