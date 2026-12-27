import { chosenAmount } from "../case-amounts";
import { caseSpanSlices, type CaseSpans, type Grouping } from "../case-groups";
import { stepFigureSlices, stepSideSlices, type StepSides } from "../cross-steps";
import { besideEachOther, crossTableSlices, figureSlices, figuresOf, tableDimensionSlices, type CrossTable, type Dimension, type TableFacts, type TableSpec } from "../cross-table";
import { tableKey } from "../own-tables";
import { known, sharedSlices, type Slices } from "../slices";
import type { MineraExport, Trace } from "../types";
import { useGroupings } from "./useGroupings";
import { useSliced } from "./useSliced";

interface Sides { groupings: readonly Grouping[]; dimensions: Dimension[]; spans: CaseSpans; }
const sidesOf = sharedSlices<Sides>(), stepSidesOf = sharedSlices<StepSides>();

/** Round LM-C230: what the tables of one's own are made of, for their view and for the report; worked out once `needed`. Round LM-C231: `steps`: also what those of the steps are made of. */
export function useTables({ data, traces, ready, filtered, wholeId, needed, steps = false }: { data: MineraExport; traces: readonly Trace[]; ready: boolean; filtered: boolean; wholeId?: string; needed: boolean; steps?: boolean }) {
  const state = useGroupings({ data, traces, ready, filtered, wholeId, needed: needed && ready, since: null });
  const { flat, measure, groupings, running, clock, small, schedule, results, ruleResults, amountPicks } = state;
  const sides = useSliced(() => flat && groupings && running ? sidesOf(flat, [groupings, measure, running, clock], function* () {
    const spans = yield* caseSpanSlices(flat, measure);
    return { groupings, spans, dimensions: yield* tableDimensionSlices(groupings, spans, running, clock) };
  }) : known(null), [flat, groupings, measure, running, clock], small);
  const stepSides = useSliced(() => steps && flat && groupings ? stepSidesOf(flat, [groupings, clock], () => stepSideSlices(flat, groupings, clock)) : known(null), [steps, flat, groupings, clock], small);
  const amount = flat ? chosenAmount(flat.amounts, amountPicks) : null;
  const facts: TableFacts | null = sides && flat && running && results && ruleResults ? { table: flat, spans: sides.spans, running, measure, working: schedule !== null, targets: results, rules: ruleResults, amount } : null;
  return { ...state, dimensions: sides?.dimensions ?? null, stepSides, facts, amount };
}
export type TablesState = ReturnType<typeof useTables>;

/** A table worked out, or none where the cases shown have nothing for it. `alike`: what they are all alike by, so the table goes without it. */
export interface TableAnswer { spec: TableSpec; cross: CrossTable | null; alike: string[]; }

type Made = Pick<TablesState, "facts" | "dimensions"> & { stepSides?: StepSides | null };

function* tableSlices(facts: TableFacts, dimensions: readonly Dimension[], steps: StepSides | null, spec: TableSpec, most?: readonly [number, number]): Slices<TableAnswer> {
  const [rows, columns] = [spec.rows, spec.columns].map((id) => dimensions.find((dimension) => dimension.id === id)), alike = [spec.rows, ...spec.columns === null ? [] : [spec.columns]].filter((id) => !dimensions.some((dimension) => dimension.id === id));
  const down = rows ?? columns, tables: CrossTable[] = [];
  for (const asked of figuresOf(spec)) {
    const figure = yield* steps ? stepFigureSlices(facts, steps, asked) : figureSlices(facts, asked);
    if (figure && down) tables.push(yield* crossTableSlices(facts, down, rows && columns ? columns : null, figure, most, steps?.caseOf));
  }
  return { spec, alike, cross: tables.length ? besideEachOther(tables) : null };
}

/** Longest list of rows and columns on a page of the report. */
const PAGE = [30, 6] as const;
/** On a page the periods go down: twenty-four months across would not fit it. */
function forPage(spec: TableSpec, dimensions: readonly Dimension[]): TableSpec {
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
  return useSliced(() => answerSlices({ facts, dimensions, stepSides }, specs, page), [facts?.table, facts?.spans, dimensions, stepSides, measure, results, ruleResults, running, amount?.values, amount?.label, page, specs.map(tableKey).join("\n")], small);
}
