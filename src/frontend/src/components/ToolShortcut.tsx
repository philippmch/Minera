import { useState, type ReactNode } from "react";

type LogChoice = "open-log" | "log-file";

/** Round RD: one of several ways a tool can go about it, in words, and what stands for it in the view it opens. */
export interface ToolWay {
  id: string;
  label: string;
  hint: string;
}

/**
 * The everyday way into a tool whose page below is the reference API: pick
 * the log (the open one or another file) and, where it helps, a model, and
 * Minera opens the view that answers the question with them.
 */
export function ToolShortcut({ title, children, file, model = "none", without = "Minera discovers a model from the log", ways, action, onOpen }: {
  title: string;
  children: ReactNode;
  /** The open log's file, if one is open. */
  file: File | null;
  /** Whether the shortcut takes a model file: not at all, or optionally. */
  model?: "none" | "optional";
  /** Round RD: what is taken where no model is chosen. */
  without?: string;
  /** Round RD: ways to go about it, the first one taken unless another is picked. */
  ways?: readonly ToolWay[];
  /** The button's words, "Open in Behavior". */
  action: string;
  onOpen: (log: File | null, model: File | null, way?: string) => void;
}) {
  const [choice, setChoice] = useState<LogChoice>(file ? "open-log" : "log-file"), [logFile, setLogFile] = useState<File | null>(null), [modelFile, setModelFile] = useState<File | null>(null);
  const [wayId, setWayId] = useState(ways?.[0]?.id);
  const way = ways?.find(({ id }) => id === wayId) ?? ways?.[0];
  const useOpen = choice === "open-log" && !!file;
  const ready = useOpen || !!logFile;
  return <section className="panel tool-shortcut" aria-label={title}>
    <div className="panel-head"><h2>{title}</h2><span className="panel-meta">With your log</span></div>
    <p>{children}</p>
    <div className="query-options">
      {file && <label className="filters-field"><span>Log</span><select aria-label="Log for this tool" value={choice} onChange={(event) => setChoice(event.target.value as LogChoice)}>
        <option value="open-log">The open log ({file.name})</option>
        <option value="log-file">Another log file</option>
      </select></label>}
      {!useOpen && <label className="filters-field"><span>Log file</span><input type="file" accept=".csv,.tsv,.xes,.gz" aria-label="Log file for this tool" onChange={(event) => setLogFile(event.target.files?.[0] ?? null)} /><small>{logFile?.name ?? "CSV or XES"}</small></label>}
      {model === "optional" && <label className="filters-field"><span>Model (optional)</span><input type="file" accept=".pnml,.bpmn,.ptml,.xml" aria-label="Model file for this tool" onChange={(event) => setModelFile(event.target.files?.[0] ?? null)} /><small>{modelFile?.name ?? `PNML, BPMN or PTML; without one, ${without}`}</small></label>}
    </div>
    {ways && way && <fieldset className="tool-ways"><legend>How to find it</legend>
      {ways.map(({ id, label, hint }) => <label key={id} className="tool-way"><input type="radio" name={`way-${title}`} value={id} checked={id === way.id} onChange={() => setWayId(id)} /><span><strong>{label}</strong><small>{hint}</small></span></label>)}
    </fieldset>}
    <button className="btn-open" disabled={!ready} onClick={() => onOpen(useOpen ? null : logFile, modelFile, way?.id)}>{action}</button>
  </section>;
}
