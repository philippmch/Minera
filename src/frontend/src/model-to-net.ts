// Round RD: what a model file is, and the Petri net it stands for. The simulation, the playout and the conversion of
// models each take whatever a modeler saves, not only the PNML their requests are made of.
import { drawingAsFile } from "./drawing-file";
import { defaultModelExchange, requestModelExchange, type ModelFormat } from "./model-exchange";

export type ModelKind = "pnml" | "bpmn" | "ptml" | "dfg" | "powl";

const without = (name: string): string => name.replace(/\.[^.]+$/, "");

/** What kind of model a file holds, by its name or by how it begins. */
export async function modelKind(model: File): Promise<ModelKind | null> {
  const suffix = model.name.split(".").at(-1)?.toLowerCase() ?? "";
  const head = await model.slice(0, 4096).text().catch(() => "");
  if (suffix === "bpmn" || /<(\w+:)?definitions\b/.test(head)) return "bpmn";
  if (suffix === "ptml" || /<ptml\b/.test(head)) return "ptml";
  if (suffix === "pnml" || /<(\w+:)?pnml\b/.test(head)) return "pnml";
  if (suffix === "powl" || /^\s*(PO|X|\*)\s*=?\s*\(/.test(head)) return "powl";
  return suffix === "dfg" ? "dfg" : null;
}

/** The model as PNML; a PNML file, and one that is not known, is used as it is. */
export async function modelNet(model: File, signal?: AbortSignal, purpose = "simulate"): Promise<File> {
  // Round RM: a drawing from draw.io, Visio, PowerPoint or Mermaid is read as BPMN first.
  model = await drawingAsFile(model);
  const kind = await modelKind(model);
  if (kind !== "bpmn" && kind !== "ptml" && kind !== "dfg") return model;
  const run = await requestModelExchange(model, { ...defaultModelExchange(), format: kind as ModelFormat, output: "inspect" }, signal);
  if (!run.result.pnml) throw new Error(`Minera could not turn ${model.name} into a Petri net to ${purpose}.`);
  return new File([run.result.pnml], `${without(model.name)}.pnml`, { type: "application/xml" });
}
