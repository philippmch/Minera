// Round RD: the ways the discovery tools can find a model, said by what they are good for, and the miner of the
// Process models view each one stands for.
import type { ToolWay } from "./components/ToolShortcut";

export const WORKFLOW_WAYS: readonly ToolWay[] = [
  { id: "heuristic", label: "Main ways, rare ones left out", hint: "Heuristic Miner. Keeps what happens often enough to be meant. The right one for most logs." },
  { id: "heuristic-times", label: "Main ways, with start and end times", hint: "Heuristics++. For logs in which steps have a start and an end: steps that overlap are shown side by side." },
  { id: "alpha", label: "Every way, as a Petri net", hint: "Alpha Miner. For small, clean logs: a few odd cases make its model a tangle." },
  { id: "alpha-plus", label: "Every way, with steps done again", hint: "Alpha+. Like the Alpha Miner, and it also finds steps that repeat right away." },
];
export const INDUCTIVE_WAYS: readonly ToolWay[] = [
  { id: "infrequent", label: "Main ways, rare ones left out", hint: "IMf. The model is simpler, and not every case fits it." },
  { id: "all", label: "Every case fits", hint: "IM. Rare ways are in it too, so the model of a varied log allows a lot." },
  { id: "fast", label: "Fast, for very large logs", hint: "IMd. Works on counts instead of cases, and the model is looser." },
];
export const DISCOVERY_WAYS: Record<string, { group: string; variant: string }> = {
  heuristic: { group: "heuristic", variant: "classic" },
  "heuristic-times": { group: "heuristic", variant: "plusplus" },
  alpha: { group: "alpha", variant: "classic" },
  "alpha-plus": { group: "alpha", variant: "plus" },
  infrequent: { group: "inductive", variant: "imf" },
  all: { group: "inductive", variant: "basic" },
  fast: { group: "inductive", variant: "dfg" },
};
