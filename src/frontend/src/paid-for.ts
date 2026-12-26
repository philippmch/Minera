// Round LM-C207: a cost that is what the steps of a case came to.
//
// "27% of the cases with Cost (EUR) of 220 or more go through “Second repair”, 9% of the others" has it the wrong way round:
// the second repair costs money. A column named "Bill" says so by its name (`saysBilled`). A "Cost" may as well be what
// something is going to cost, which decides who approves it. Those two differ in their numbers: what an approval hangs on is
// large first and has the step then, so that hardly any case has the second approval without the first, and doing something
// once more changes nothing. What the steps came to grows with each of several steps, whichever of the others were done.
import { caseValues, type AttributeBreakdown } from "./attribute-breakdown";
import { amountKind } from "./case-amounts";
import { saysBilled } from "./case-columns";
import { shareRanks } from "./sorted";
import type { Trace } from "./types";

const COST = /(?:^|[^\p{L}])(?:costs?|expenses?|\p{L}*kosten|aufwand|co[uû]ts?|costes?|costos?|custos?|costi|koszty?|kostnad(?:er)?|omkostning(?:er)?|náklady)(?:[^\p{L}]|$)/iu;
/** What it is thought to cost is known before the steps. */
const BEFOREHAND = /(?:^|[^\p{L}])(?:estimat\p{L}*|expected|planned|plan|budget\p{L}*|quoted?|quotation|approved|requested|target|initial|geplant\p{L}*|geschätzt\p{L}*|voraussichtlich\p{L}*|soll|prévus?|estimé\p{L}*|previst[oa]s?|estimad[oa]s?|stimat[oi]|geschat\p{L}*)(?:[^\p{L}]|$)/iu;
const spaced = (label: string) => label.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");

/** Cases read, spread over the log; those a side needs; the steps looked at. */
const SAMPLED = 3000, FEWEST = 10, STEPS = 12;
/** How much of the cost's ranks must follow from which steps a case has, and how far (in ranks) each of two steps must move it. */
const EXPLAINED = 0.6, MOVES = 0.08;

const read = new WeakMap<readonly Trace[], Map<string, boolean>>();
/** Whether a column's amounts follow from what was done in the case: charged for it by the column's name, or a cost that grows with the steps. */
export function paidForSteps(traces: readonly Trace[], { level, key }: Pick<AttributeBreakdown, "level" | "key">): boolean {
  if (saysBilled(key)) return true;
  if (amountKind(key) !== 2 || !COST.test(spaced(key)) || BEFOREHAND.test(spaced(key))) return false;
  let columns = read.get(traces);
  if (!columns) read.set(traces, columns = new Map());
  const id = `${level}:${key}`;
  let found = columns.get(id);
  if (found === undefined) columns.set(id, found = growsWithSteps(traces, caseValues(traces, { level, key })));
  return found;
}

function growsWithSteps(traces: readonly Trace[], valueOf: (index: number) => string | null | undefined): boolean {
  const every = Math.max(1, Math.ceil(traces.length / SAMPLED)), costs: number[] = [], done: ReadonlySet<number>[] = [];
  for (let index = 0; index < traces.length; index += every) {
    const text = valueOf(index)?.trim(), cost = text ? Number(text) : NaN;
    if (Number.isNaN(cost)) continue;
    // A step, and by a number below zero the same step done again.
    const steps = new Set<number>();
    for (const { activity, lifecycle } of traces[index].events) if (lifecycle !== "start") steps.add(steps.has(activity) ? -1 - activity : activity);
    costs.push(cost); done.push(steps);
  }
  if (costs.length < 4 * FEWEST) return false;
  const ranks = shareRanks(Float64Array.from(costs)), mean = (of: readonly number[]) => of.reduce((sum, at) => sum + ranks[at], 0) / of.length;
  const all = ranks.map((_, at) => at), had = new Map<number, number>();
  for (const steps of done) for (const step of steps) had.set(step, (had.get(step) ?? 0) + 1);
  // Those that move it the most, one of each two that go together.
  const moving: { step: number; with: Set<number>; by: number }[] = [];
  for (const [step, times] of had) {
    if (times < 2 * FEWEST || costs.length - times < 2 * FEWEST) continue;
    const held: number[] = [], others: number[] = [];
    done.forEach((steps, at) => (steps.has(step) ? held : others).push(at));
    const by = mean(held) - mean(others);
    if (by >= MOVES) moving.push({ step, with: new Set(held), by });
  }
  moving.sort((a, b) => b.by - a.by).splice(STEPS);
  const each = moving.some((one, at) => moving.slice(at + 1).some((other) => {
    const cells: number[][] = [[], [], [], []];
    for (let index = 0; index < costs.length; index++) cells[Number(one.with.has(index)) + 2 * Number(other.with.has(index))].push(index);
    if (cells.some((cell) => cell.length < FEWEST)) return false;
    const [neither, first, second, both] = cells.map(mean);
    return Math.min(first, second) - neither >= MOVES && both - Math.max(first, second) >= MOVES;
  }));
  if (!each) return false;
  const groups = new Map<string, number[]>();
  done.forEach((steps, at) => { const id = [...steps].sort((a, b) => a - b).join(), group = groups.get(id); if (group) group.push(at); else groups.set(id, [at]); });
  let around = 0, spread = 0, known = 0;
  const middle = mean([...all]);
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const own = mean(group);
    // As many are lost as groups are made: a log of cases that are each their own path explains everything by nothing.
    for (const at of group) { around += (ranks[at] - own) ** 2 * group.length / (group.length - 1); spread += (ranks[at] - middle) ** 2; known++; }
  }
  return 2 * known >= costs.length && spread > 0 && 1 - around / spread >= EXPLAINED;
}
