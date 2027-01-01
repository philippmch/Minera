import { chosenAmount, openAmount } from "../case-amounts";
import { caseSpanSlices, type CaseSpans, type Grouping } from "../case-groups";
import { periodsIn, tableChange } from "../cross-change";
import { onlySlices, stepFigureSlices, stepMask, stepSideSlices, type StepSides } from "../cross-steps";
import { besideEachOther, crossTableSlices, figureSlices, figuresOf, tableDimensionSlices, type CrossTable, type Dimension, type TableFacts, type TableSpec } from "../cross-table";
import { flatSpan } from "../flat-cases";
import { tableKey } from "../own-tables";
import { usePhases } from "../phases";
import { known, sharedSlices, type Slices } from "../slices";
import type { MineraExport, Trace } from "../types";
import { useGroupings } from "./useGroupings";
import { useSliced } from "./useSliced";

interface Sides { groupings: readonly Grouping[]; dimensions: Dimension[]; spans: CaseSpans; }
const sidesOf = sharedSlices<Sides>(), stepSidesOf = sharedSlices<StepSides>();

/** Round LM-C230: what the tables of one's own are made of, for their view and for the report; worked out once `needed`. Round LM-C231: `steps`: also what those of the steps are made of. */
export function useTables({ data, traces, ready, filtered, wholeId, needed, steps = false }: { data: MineraExport; traces: readonly Trace[]; ready: boolean; filtered: boolean; wholeId?: string; needed: boolean; steps?: boolean }) {
  const state = useGroupings({ data, traces, ready, filtered, wholeId, needed: needed && ready, since: null });
  const { flat, measure, groupings, running, clock, small, schedule, results, ruleResults, amountPicks } = state, phases = usePhases(state.name);
  // As Timing has it: when the log as opened ends.
  const end = state.end ?? (flat && flatSpan(flat)?.[1]) ?? NaN;
  const sides = useSliced(() => flat && groupings && running ? sidesOf(flat, [groupings, measure, running, clock, end], function* () {
    const spans = yield* caseSpanSlices(flat, measure);
    return { groupings, spans, dimensions: yield* tableDimensionSlices(groupings, spans, running, clock, { table: flat, end }) };
  }) : known(null), [flat, groupings, measure, running, clock, end], small);
  const stepSides = useSliced(() => steps && flat && groupings ? stepSidesOf(flat, [groupings, clock], () => stepSideSlices(flat, groupings, clock)) : known(null), [steps, flat, groupings, clock], small);
  const amount = flat ? chosenAmount(flat.amounts, amountPicks) : null;
  const facts: TableFacts | null = sides && flat && running && results && ruleResults ? { table: flat, spans: sides.spans, running, measure, working: schedule !== null, targets: results, rules: ruleResults, amount, phases, end } : null;
  return { ...state, dimensions: sides?.dimensions ?? null, stepSides, facts, amount };
}
export type TablesState = ReturnType<typeof useTables>;

/** A table worked out, or none where the cases shown have nothing for it. `alike`: what they are all alike by, so the table goes without it. */
export interface TableAnswer { spec: TableSpec; cross: CrossTable | null; alike: string[]; }

type Made = Pick<TablesState, "facts" | "dimensions"> & { stepSides?: StepSides | null };

function* tableSlices(facts: TableFacts, dimensions: readonly Dimension[], steps: StepSides | null, spec: TableSpec, most?: readonly [number, number]): Slices<TableAnswer> {
  const asIs = (id: string | null | undefined) => dimensions.find((dimension) => dimension.id === id), alike = [spec.rows, spec.columns, spec.within].filter((id) => typeof id === "string" && !asIs(id)) as string[];
  const mask = steps && spec.only !== undefined ? stepMask(facts.table, spec.only) : null, tables: CrossTable[] = [];
  if (spec.only !== undefined && !mask) return { spec, alike, cross: null };
  const own = function* (id: string | null | undefined): Slices<Dimension | null> { const found = asIs(id); return found && mask ? yield* onlySlices(found, mask) : found ?? null; };
  const rows = yield* own(spec.rows), columns = yield* own(spec.columns), within = yield* own(spec.within);
  // Where the cases are all alike by the rows, what was within them or across takes their place.
  const down = rows ?? within ?? columns, across = down === columns ? null : columns, inside = rows && within && within !== rows && within !== columns ? within : null, periods = spec.change && periodsIn(down, inside, across);
  // Round LM-C362: of open cases alone what is left to pay, as on Timing, unless another amount was picked.
  const counted = !steps && [rows, columns, within].some((own) => own?.among) ? { ...facts, amount: openAmount(facts.table.amounts, facts.amount) } : facts;
  for (const asked of figuresOf(spec)) {
    const figure = yield* steps ? stepFigureSlices(facts, steps, asked) : figureSlices(counted, asked, dimensions);
    if (!figure || !down) continue;
    const cross = yield* crossTableSlices(counted, down, across, figure, most, steps?.caseOf, { within: inside, ...(mask ? { only: { name: spec.only!, mask } } : {}) }), change = periods && tableChange(cross, periods, spec.change!);
    tables.push(change ? { ...cross, change } : cross);
  }
  return { spec, alike, cross: tables.length ? besideEachOther(tables) : null };
}

/** Longest list of rows and columns on a page of the report. */
const PAGE = [30, 6] as const;
/** On a page the periods go down: twenty-four months across would not fit it. */
function forPage(spec: TableSpec, dimensions: readonly Dimension[]): TableSpec {
  // Of rows within rows the latest columns are shown (own-tables-report.ts).
  if (spec.within) return spec;
  const [rows, columns] = [spec.rows, spec.columns].map((id) => dimensions.find((dimension) => dimension.id === id));
  return !rows?.inOrder && columns?.inOrder && columns.groups.length > PAGE[1] ? { ...spec, rows: columns.id, columns: rows?.id ?? spec.rows, show: spec.show === "ofRow" ? "ofColumn" : spec.show === "ofColumn" ? "ofRow" : spec.show } : spec;
}

/** The tables `specs` name, one after the other; null while what they are made of is worked out. */
export function* answerSlices({ facts, dimensions, stepSides = null }: Made, specs: readonly TableSpec[], page = false): Slices<TableAnswer[] | null> {
  if (!facts || !dimensions || !stepSides && specs.some(({ count }) => count)) return null;
  const answers: TableAnswer[] = [];
  for (const spec of specs) {
    const steps = spec.count ? stepSides : null, sides = steps?.dimensions ?? dimensions;
    answers.push(yield* page ? tableSlices(facts, sides, steps, forPage(spec, sides), PAGE) : tableSlices(facts, sides, steps, spec));
  }
  return answers;
}

/** The tables `specs` name; null while they are worked out. With `page` as a page of the report shows them. */
export function useCrossTables({ facts, dimensions, stepSides, measure, small, results, ruleResults, running, amount }: TablesState, specs: readonly TableSpec[], page = false): TableAnswer[] | null {
  return useSliced(() => answerSlices({ facts, dimensions, stepSides }, specs, page), [facts?.table, facts?.spans, facts?.phases, facts?.end, dimensions, stepSides, measure, results, ruleResults, running, amount?.values, amount?.label, page, specs.map(tableKey).join("\n")], small);
}
