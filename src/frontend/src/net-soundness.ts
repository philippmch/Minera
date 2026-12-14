import type { ExchangeNet } from "./model-exchange";
import { defaultOriginalPetriAnalysisForm, runOriginalPetriAnalysisWorkbench } from "./original-petri-analysis-workbench";
import { nativeStringBytes } from "./native-multipart";
import { originalEmbeddingFilterStringText } from "./original-embedding-filter-workbench";

const unit = { magnitude: 1, negative: false };

/**
 * A net read from a model file (PNML, BPMN, PTML) in the exact form the Petri
 * analysis route takes. Activities are the distinct visible labels; a silent
 * transition has no activity.
 */
export function exchangeNetExact(net: ExchangeNet): string {
  const activities: string[] = [], index = new Map<string, number>();
  const transitions = net.transitions.map((t) => {
    let activity: number | null = null;
    if (t.activity !== null) {
      activity = index.get(t.activity) ?? activities.length;
      if (activity === activities.length) { index.set(t.activity, activity); activities.push(t.activity); }
    }
    const weights = (count: number, given?: number[]) => given && given.length === count
      ? given.map((magnitude) => ({ magnitude: Math.abs(magnitude), negative: magnitude < 0 }))
      : Array.from({ length: count }, () => unit);
    return {
      activity, inputs: t.inputs, outputs: t.outputs, reset_inputs: t.reset_inputs, inhibitor_inputs: t.inhibitor_inputs,
      reset_weights: weights(t.reset_inputs.length), inhibitor_weights: weights(t.inhibitor_inputs.length),
      input_weights: weights(t.inputs.length, t.input_weights), output_weights: weights(t.outputs.length, t.output_weights),
    };
  });
  const hasSource = net.source >= 0, hasSink = net.sink >= 0;
  return JSON.stringify({
    place_count: net.place_count, source_storage: hasSource ? net.source : 0, sink_storage: hasSink ? net.sink : 0,
    has_source: hasSource, has_sink: hasSink, activities, transitions, discovery_markings: null, transition_names: null,
  });
}

/** Soundness options: the file's own markings when it names them, else the source and sink places. */
export function soundnessOptions(net: ExchangeNet): string {
  const marked = (marking: number[]) => marking.some((tokens) => tokens > 0);
  const options: Record<string, unknown> = { diagnostics: true, max_states: 200000 };
  if (marked(net.initial_marking) && marked(net.final_marking)) {
    options.initial_marking = net.initial_marking;
    options.final_marking = net.final_marking;
  }
  return JSON.stringify(options);
}

export interface SoundnessFacts {
  status: string;
  computed: boolean;
  exhausted: boolean;
  workflow: { valid: boolean; reason: string; offending_transitions: number[]; unreachable_transitions: number[]; unreachable_places: number[] };
  bounded: boolean;
  option_to_complete: boolean;
  proper_completion: boolean;
  dead_transitions: number[];
  deadlock_witnesses: number[][];
  improper_witnesses: number[][];
  unbounded_witness: number[];
  reachable_marking_count: number;
  error?: string;
}

export interface SoundnessVerdict {
  tone: "good" | "bad" | "unknown";
  headline: string;
  findings: string[];
}

/** A transition's name for people: its label, or "a silent step". */
export function transitionName(net: ExchangeNet, index: number): string {
  const label = net.transitions[index]?.activity;
  return label === null || label === undefined ? "a silent step" : `“${label}”`;
}

function steps(net: ExchangeNet, path: number[]): string {
  const visible = path.map((t) => net.transitions[t]?.activity).filter((label): label is string => !!label);
  if (!visible.length) return path.length ? "only silent steps" : "the start";
  const shown = visible.length > 8 ? [...visible.slice(0, 3), "…", ...visible.slice(-4)] : visible;
  return shown.join(" → ");
}

function names(net: ExchangeNet, transitions: number[]): string {
  const visible = [...new Set(transitions.map((t) => net.transitions[t]?.activity).filter((label): label is string => !!label))];
  const silent = transitions.filter((t) => net.transitions[t] && net.transitions[t].activity === null).length;
  const parts = visible.slice(0, 8).map((label) => `“${label}”`);
  if (visible.length > 8) parts.push(`${visible.length - 8} more`);
  if (silent) parts.push(silent === 1 ? "1 silent step" : `${silent} silent steps`);
  return parts.join(", ");
}

/** What the soundness check found, in words. */
export function soundnessVerdict(net: ExchangeNet, result: SoundnessFacts): SoundnessVerdict {
  if (!result.workflow.valid) {
    const findings = [result.workflow.reason ? `${result.workflow.reason.charAt(0).toUpperCase()}${result.workflow.reason.slice(1)}.` : ""].filter(Boolean);
    const cut = [...result.workflow.offending_transitions, ...result.workflow.unreachable_transitions];
    if (cut.length) findings.push(`Not on a path from start to end: ${names(net, cut)}.`);
    return { tone: "bad", headline: "Not a workflow net: soundness needs one start place, one end place and every step on a path between them.", findings };
  }
  const findings: string[] = [];
  if (!result.bounded)
    findings.push(`Tokens can pile up without limit${result.unbounded_witness.length ? ` (for example after ${steps(net, result.unbounded_witness)})` : ""}.`);
  if (result.deadlock_witnesses.length)
    findings.push(`A case can get stuck before the end, for example after ${steps(net, result.deadlock_witnesses[0])}${result.deadlock_witnesses.length > 1 ? ` (${result.deadlock_witnesses.length} stuck states found)` : ""}.`);
  else if (!result.option_to_complete && result.bounded)
    findings.push("Some cases can never reach the end.");
  const stuckAfter = result.deadlock_witnesses.length ? steps(net, result.deadlock_witnesses[0]) : null;
  if (result.improper_witnesses.length && steps(net, result.improper_witnesses[0]) === stuckAfter)
    findings[findings.length - 1] = findings[findings.length - 1].replace(/\.$/, "; it then also leaves work behind at the end.");
  else if (result.improper_witnesses.length)
    findings.push(`A case can end with work left over, for example after ${steps(net, result.improper_witnesses[0])}.`);
  else if (!result.proper_completion && result.bounded)
    findings.push("A case can end with tokens left behind.");
  if (result.dead_transitions.length)
    findings.push(`Never possible: ${names(net, result.dead_transitions)}.`);
  if (result.status === "sound")
    return { tone: "good", headline: "Sound: every case can always reach the end, ends cleanly, and every step can occur.", findings: [`Checked ${result.reachable_marking_count.toLocaleString("en-US")} reachable states.`] };
  if (result.status === "unknown" || result.exhausted || !result.computed)
    return { tone: "unknown", headline: `Undecided: the model has more states than the check explores (${result.reachable_marking_count.toLocaleString("en-US")} looked at).`, findings };
  if (findings.length) return { tone: "bad", headline: "Not sound.", findings };
  // Behaviour is fine, but the Woflan check pm4py uses also asks for every
  // place to be covered by a place invariant (S-coverability).
  const resets = net.transitions.reduce((sum, t) => sum + t.reset_inputs.length, 0);
  return { tone: "bad", headline: "Not sound by the structural check, although every case can reach the end cleanly.", findings: [
    "Every step can occur and no case gets stuck or leaves work behind, but some places are not covered by place invariants, which the Woflan check (as in pm4py) requires.",
    ...(resets ? [`The model has ${resets} reset ${resets === 1 ? "arc" : "arcs"} from interrupting events; such nets often fail only this part of the check.`] : []),
  ] };
}

/** Runs the soundness check on a net from a model file. */
export async function checkNetSoundness(net: ExchangeNet, signal?: AbortSignal): Promise<{ result: SoundnessFacts | null; error: string | null; raw: string }> {
  const form = defaultOriginalPetriAnalysisForm("analyze_soundness");
  form.options = { supplied: true, text: soundnessOptions(net), file: null };
  const model = new File([nativeStringBytes(exchangeNetExact(net))], "model-net.json", { type: "application/json" });
  const run = await runOriginalPetriAnalysisWorkbench({ model }, form, signal);
  const value = run.value;
  if (value.error || !value.result) {
    const message = value.error ? originalEmbeddingFilterStringText(value.error.message) : "";
    return { result: null, error: message ? `The soundness check failed: ${message}.` : "The soundness check returned no result.", raw: run.raw };
  }
  const stored = ((value.result as { value?: unknown }).value ?? value.result) as Record<string, unknown>;
  const status = stored.status as { name?: string } | string;
  return { result: { ...(stored as unknown as SoundnessFacts), status: typeof status === "string" ? status : status?.name ?? "unknown" }, error: null, raw: run.raw };
}
