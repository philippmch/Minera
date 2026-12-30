// Round QI: an Inductive model of the common paths only, in one click.
//
// The model of every path must allow whatever a single case ever did: that of 1,434 permits has 27 steps, 21 of which nearly
// every case leaves out. IMf's threshold cuts rare turns at every level of the tree, and what is left ran through only 713 of these
// cases. The paths that most cases take make a model of six steps, and 87% of the cases run through it. The cases' paths and how
// many took each are in the answer that is on screen, so this needs no look at the log again.
import { runInductiveInput, defaultInductiveInputForm, type InductiveNativeTree, type InductiveNativeTreeNode } from "./inductive-input-workbench";
import { ofMainSteps } from "./main-steps";
import type { ModelPaths } from "./model-paths";
import type { PetriNetModel, ProcessTreeNode, ProcessTreeOperator } from "./types";
import { workflowTables, type WorkflowDiscovery, type WorkflowRun } from "./workflow-discovery";

const OPERATORS: Partial<Record<InductiveNativeTreeNode["op"], ProcessTreeOperator>> = { TAU: "tau", SEQUENCE: "sequence", EXCLUSIVE: "exclusive", INCLUSIVE_CHOICE: "inclusive_or", PARALLEL: "parallel", INTERLEAVING: "interleaving", LOOP: "loop" };

/** Mines the model of these paths, by the names of their steps. */
async function modelOf(names: readonly string[], paths: ModelPaths, signal?: AbortSignal) {
  const form = { ...defaultInductiveInputForm(), shape: "variants" as const, format: "variants_json" as const };
  const file = new File([JSON.stringify(paths.variants.map(({ activities, count }) => ({ activities: activities.map((id) => names[id]), count })))], "common-paths.json", { type: "application/json" });
  const run = await runInductiveInput(file, form, signal);
  if (!run.value.computed || !run.value.native_tree || !run.value.native_net) throw new Error(run.value.error?.message ?? run.value.conversion_context.error ?? "No model was found for these paths.");
  return { ...run, tree: run.value.native_tree, net: run.value.native_net };
}
const fileOf = ({ label }: ModelPaths) => `minera-inductive-${label.toLowerCase().replaceAll(" ", "-")}`;

/** The model's tree with its steps by their numbers in the log. */
function treeOf({ activities, root }: InductiveNativeTree, names: readonly string[]): { tree: ProcessTreeNode; idOf: (name: string) => number } {
  const ids = new Map(names.map((name, id) => [name, id])), idOf = (name: string) => {
    const id = ids.get(name);
    if (id === undefined) throw new Error("The model of these paths has a step that the log has not.");
    return id;
  };
  const node = ({ op, activity, children }: InductiveNativeTreeNode): ProcessTreeNode => {
    if (op === "ACTIVITY") return { operator: "activity", activity: idOf(activities[activity]) };
    const operator = OPERATORS[op];
    if (!operator) throw new Error("The model of these paths cannot be shown.");
    return children.length ? { operator, children: children.map(node) } : { operator };
  };
  return { tree: node(root), idOf };
}

/** Round QJ: the model of some of a log's paths as a file, to hold every case against. Round QK: and as a tree, to be drawn. */
export async function pathsModel(names: readonly string[], paths: ModelPaths, signal?: AbortSignal): Promise<{ file: File; tree: ProcessTreeNode }> {
  const { value, tree } = await modelOf(names, paths, signal);
  if (!value.pnml) throw new Error(value.pnml_error ?? "The model of these paths cannot be checked.");
  return { file: new File([value.pnml], `${fileOf(paths)}.pnml`, { type: "application/xml" }), tree: treeOf(tree, names).tree };
}
export const pathsModelFile = async (names: readonly string[], paths: ModelPaths): Promise<File> => (await pathsModel(names, paths)).file;

/** The model of some of a log's paths, as a run on that log: its steps are the log's, so everything about it is told of all cases. */
export async function commonPathsRun(base: WorkflowRun, paths: ModelPaths, signal?: AbortSignal): Promise<WorkflowRun> {
  // Round QN: a model of the main steps is held against what the cases do between them.
  const result = ofMainSteps(paths) ? { ...base.value.result, variants: paths.between } : base.value.result, names = result.activities.map(({ name }) => name);
  const { value: found, raw, fields, tree: native, net: own } = await modelOf(names, paths, signal), { tree, idOf } = treeOf(native, names);
  const { place_count, source, sink, transitions } = own as unknown as Omit<PetriNetModel, "transitions"> & { transitions: (PetriNetModel["transitions"][number] & { activity_name: string | null })[] };
  const net: PetriNetModel = { place_count, source, sink, transitions: transitions.map(({ activity_name, inputs, outputs }) => ({ activity: activity_name === null ? null : idOf(activity_name), inputs, outputs, reset_inputs: [], inhibitor_inputs: [] })) };
  const value: WorkflowDiscovery = {
    ...base.value, variant: "log", result: { ...result, process_tree: tree, inductive_petri_net: net },
    pnml: found.pnml, pnml_error: found.pnml_error, bpmn: found.bpmn, bpmn_error: found.bpmn_error, ptml: found.ptml, ptml_error: found.ptml_error,
    source_xes: null, playout_xes: null, playout_error: null,
  };
  const configuration: [string, string][] = [...fields, ["paths_kept", String(paths.variants.length)], ...(ofMainSteps(paths) ? [["steps_kept", JSON.stringify(paths.steps)] as [string, string]] : [["least_cases_per_path", String(paths.least)] as [string, string]])];
  const tables = workflowTables(value);
  tables.configuration = { columns: ["parameter", "value"], count: configuration.length, rowAt: (i) => configuration[i] };
  return {
    value, raw, tables, fileName: fileOf(paths),
    ...(base.replayActivityKey === undefined ? {} : { replayActivityKey: base.replayActivityKey }),
    report: `{"family":"WORKFLOW_DISCOVERY_REPORT","request":${JSON.stringify({ parameters: Object.fromEntries(configuration) })},"response":${raw}}`,
  };
}
