// When a tool rejects its input, the native error describes the parser's view
// ("XES document root is <pnml>", "PNML input contains no net"). Most such
// failures are a swapped or wrong file, so name what the file actually is and
// what the tool needs instead.

export type ExpectedInput = "log" | "pnml" | "model";

type Kind = "xes" | "pnml" | "bpmn" | "ptml" | "json" | "table" | "unknown";

const KIND_LABEL: Record<Exclude<Kind, "unknown">, string> = {
  xes: "an XES event log",
  pnml: "a PNML Petri net",
  bpmn: "a BPMN model",
  ptml: "a PTML process tree",
  json: "a JSON file",
  table: "a CSV event log",
};

export function sniffInputKind(name: string, head: string): Kind {
  if (/\.(?:gz|zip|xlsx?|parquet)$/i.test(name)) return "unknown";
  const text = head.replace(/^﻿/, "").trimStart();
  if (text.startsWith("{") || text.startsWith("[")) return "json";
  if (text.startsWith("<")) {
    const body = text.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<!DOCTYPE[^>]*>/gi, "").trimStart();
    const root = /^<\s*([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)/.exec(body)?.[2]?.toLowerCase();
    if (root === "log") return "xes";
    if (root === "pnml") return "pnml";
    if (root === "definitions") return "bpmn";
    if (root === "ptml") return "ptml";
    return "unknown";
  }
  return /\.(?:csv|tsv|txt)$/i.test(name) ? "table" : "unknown";
}

export function inputFileHint(name: string, head: string, expected: ExpectedInput): string | null {
  const kind = sniffInputKind(name, head);
  if (kind === "unknown") return null;
  const what = `"${name}" is ${KIND_LABEL[kind]}`;
  const isLog = kind === "xes" || kind === "table";
  if (expected === "log") {
    return kind === "pnml" || kind === "bpmn" || kind === "ptml" ? `${what}, not an event log. Choose it as the model, and an XES or CSV log as the log.` : null;
  }
  if (isLog) return `${what}, not a process model. Choose it as the log, and a ${expected === "pnml" ? "PNML Petri net" : "PNML, BPMN or PTML model"} as the model.`;
  if (expected === "pnml" && (kind === "bpmn" || kind === "ptml")) return `${what}; this tool needs a PNML Petri net. Convert it under Models › Model files first.`;
  return null;
}

/** The native message, led by a plain hint when an input is the wrong kind of file. */
export async function withInputHints(message: string, inputs: readonly (readonly [File | null | undefined, ExpectedInput])[]): Promise<string> {
  for (const [file, expected] of inputs) {
    if (!file) continue;
    let head = "";
    try { head = await file.slice(0, 4096).text(); } catch { continue; }
    const hint = inputFileHint(file.name, head, expected);
    if (hint) return `${hint} (${message})`;
  }
  return message;
}
