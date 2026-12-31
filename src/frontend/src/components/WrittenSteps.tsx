import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { isStep, mayLack } from "../bpmn-file";
import { bpmnDrawing, type StepFigure } from "../bpmn-picture";
import { downloadText } from "../download";
import { namedColumns, type NamedColumn } from "../for-whom";
import { loadedTraces, useTraces } from "../mine-traces";
import { logCasesSlices, type LogCases } from "../over-time";
import { known, SLICED_EVENTS } from "../slices";
import type { MineraExport } from "../types";
import { useSliced } from "./useSliced";
import { DrawingError, drawingAsBpmn } from "../drawing-file";
import { isMermaid } from "../mermaid-file";
import { onlyInLog } from "../model-steps";
import { drawnModel, matchedStepsOf } from "../own-model";
import { shareText } from "../share-words";
import { writeStored } from "../storage";
import { ANY_TIME_LINE } from "../any-time";
import { notInEvery, pathSteps, withSomeCases } from "../not-every-case";
import { onlyWords, ruleLine, saidRuleWords } from "../said-rules";
import { withText, WRITTEN_KEY, writtenProcess } from "../written-process";
import { BpmnPanel } from "./OwnModel";

const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(", ");
const count = (value: number) => value.toLocaleString("en-US");
const CHIPS = 12;
const HOW: readonly [string, string][] = [
  ["Second approval (if needed)", "a step not every case has"],
  ["If Amount over 25,000: Second approval", "only for some; “Otherwise: …” on the next line for the others"],
  ["Laptop ordered (not for interns)", "not for these; also “(only for …)” or “except …”, as the log's columns name them"],
  ["Goods ordered?\n  yes: Goods receipt\n  no: go on", "a question with its answers, a little further in"],
  ["In any order:\n  Check credit\n  Value the house", "steps side by side"],
  ["Approve invoice (max. 5 days)", "a time to hold the cases to"],
  ["rejected: back to Register invoice", "the way back; “end” where the process is over"],
  ["Purchasing: Post goods receipt", "who does it"],
  ["At any time: Customer calls", "a step with no place in the order"],
  ["Whoever registers an invoice must not approve it", "a rule to hold the cases to; also “Payment only after approval”, “never pay twice”"],
];
/** A whole model in the text: what an assistant or a wiki gives (Mermaid), or a file opened in an editor. */
const isModel = (text: string) => isMermaid(text) || /^\s*(?:<\?xml|<(?:[\w.-]+:)?(?:definitions|mxfile|mxGraphModel)\b)/.test(text);

const NONE: readonly NamedColumn[] = [];
/** Round RS: what the log's cases are told by, once its cases are there. */
function useNamedColumns(data: MineraExport, names: readonly string[]): readonly NamedColumn[] {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready" && traces.length > 0;
  const read = useSliced<LogCases | null>(() => ready ? logCasesSlices(traces, names, null) : known(null), [ready, traces, names], !(data.event_count >= SLICED_EVENTS));
  return useMemo(() => read ? namedColumns(read.table) : NONE, [read]);
}

/** Round RN: the process written down step by step, drawn while it is written, and then checked like a drawing. */
export function WrittenSteps({ start, names, over, data, paths, busy, error, usual, onCheck, onClose }: { start: string; names: readonly string[]; /** Steps after which cases are over. */ over?: ReadonlySet<string>; /** The log, to know "standard changes" for some of its cases. */ data: MineraExport; /** The ways cases take, to see which steps not all have. */ paths?: readonly { activities: readonly number[]; count: number }[]; busy: boolean; error: string | null; /** The way most cases take, to start from. */ usual: string; onCheck: (file: File) => void; onClose: () => void }) {
  const [text, setText] = useState(start), later = useDeferredValue(text), [all, setAll] = useState(false), area = useRef<HTMLTextAreaElement>(null);
  const columns = useNamedColumns(data, names), written = useMemo(() => isModel(later) ? null : writtenProcess(later, names, over, columns), [later, names, over, columns]);
  // Mermaid and the like go the way a file goes.
  const [pasted, setPasted] = useState<{ of: string; bpmn: string | null; problem: string | null } | null>(null);
  useEffect(() => {
    if (written) { setPasted(null); return; }
    let live = true;
    const said = (bpmn: string | null, problem: string | null) => { if (live) setPasted({ of: later, bpmn, problem }); };
    drawingAsBpmn(new File([later], "The text")).then((bpmn) => said(bpmn === null ? later : isMermaid(later) ? withText(bpmn, later) : bpmn, null), (cause: unknown) => said(null, cause instanceof DrawingError ? cause.message : "The text could not be read."));
    return () => { live = false; };
  }, [written, later]);
  useEffect(() => { area.current?.focus({ preventScroll: true }); area.current?.closest("section")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, []);
  const bpmn = written ? written.bpmn : pasted?.bpmn ?? null, name = `${written?.title.replace(/[\\/:*?"<>|]/g, " ").trim() || "Steps as written"}.bpmn`;
  const own = useMemo(() => bpmn ? drawnModel(name, bpmn, names) : null, [bpmn, name, names]), drawing = useMemo(() => own?.bpmn ? bpmnDrawing(own.bpmn, own.process) : null, [own]);
  const found = useMemo(() => own ? matchedStepsOf(own, names) : new Set<string>(), [own, names]);
  const steps = own?.steps.filter(({ name: step, clock }) => !clock || own.match.get(step)?.length) ?? [], lacking = own ? steps.filter(({ name: step }) => !own.match.get(step)?.length).map(({ name: step }) => step) : [];
  const figures = useMemo(() => own?.bpmn ? new Map(own.bpmn.nodes.flatMap((node): [string, StepFigure][] => node.process === own.process && isStep(node, own.bpmn!) && !own.match.get(node.name)?.length && !mayLack(node) ? [[node.id, { figure: null, wrong: null, tint: 0, absent: true, title: `${node.name}\nNot found in the log` }]] : [])) : null, [own]);
  const left = useMemo(() => own ? onlyInLog(own.match, names).filter((step) => !own.any?.has(step)) : names.filter((step) => !written?.steps.includes(step)), [own, names, written]);
  const ways = useMemo(() => pathSteps(paths ?? []), [paths]), few = useMemo(() => own ? notInEvery(own, ways, names) : [], [own, ways, names]), rules = own?.rules ?? [];
  /** A step of the log goes in below the line the cursor stands in, as far in as that one. */
  const add = (step: string) => {
    const at = area.current && document.activeElement !== document.body && area.current.selectionEnd || text.length, end = text.indexOf("\n", at) < 0 ? text.length : text.indexOf("\n", at), line = text.slice(text.lastIndexOf("\n", end - 1) + 1, end), indent = /^\s*/.exec(line)![0], own_ = line.trim() || !text.trim() ? `${text.trim() ? "\n" : ""}${indent}${step}` : step, next = text.slice(0, end) + own_ + text.slice(end);
    setText(next);
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(end + own_.length, end + own_.length); });
  };
  const write = (next: string) => { setText(next); writeStored(WRITTEN_KEY, next); };
  const read = written?.read ?? [], problem = pasted?.problem;
  return <section className="panel conf-panel own-model written-steps" aria-label="The steps written down">
    <div className="panel-head"><h2>How the process should go</h2><span className="panel-meta">one step a line</span></div>
    <p>Write its steps as they should come, or paste a procedure, a table or a Mermaid chart. Whole sentences are read too, and steps may be named differently from the log's.</p>
    <div className="written-steps-both">
      <div>
        <textarea ref={area} aria-label="The steps, one a line" spellCheck={false} value={text} rows={Math.min(24, Math.max(12, text.split("\n").length + 2))} placeholder={"Register invoice\nIf Amount over 25,000: Second approval\nPayment run (max. 14 days)"} onChange={(change) => { setText(change.target.value); writeStored(WRITTEN_KEY, change.target.value); }}
          onKeyDown={(key) => { if (key.key === "Enter" && (key.ctrlKey || key.metaKey) && own && found.size) { key.preventDefault(); onCheck(new File([bpmn!], name, { type: "application/xml" })); } }} />
        {left.length > 0 && <div className="written-steps-left"><span>In the log and not written:</span>{(all ? left : left.slice(0, CHIPS)).map((step) => <button type="button" className="written-step" key={step} title="Add it below the line the cursor stands in" onClick={() => add(step)}>+ {step || "“ ”"}</button>)}{!all && left.length > CHIPS && <button type="button" className="link-button" onClick={() => setAll(true)}>{count(left.length - CHIPS)} more</button>}{own && <button type="button" className="link-button" title="Adds a line “At any time: …”: they have no place in the order, and count nowhere" onClick={() => write(`${text.trimEnd()}\n${ANY_TIME_LINE} ${left.join(left.some((step) => step.includes(",")) ? "; " : ", ")}`)}>{left.length > 1 ? "They may all" : "It may"} come at any time</button>}</div>}
        {few.length > 0 && <div className="written-steps-left written-steps-few"><span>{few.length === 1 ? "Every case is asked for this step, and not all have it. Is it" : "Every case is asked for these steps, and not all have them. Are they"} only needed for some?</span>{few.slice(0, CHIPS).map(({ step, have, of }) => <button type="button" className="written-step" key={step} title={`${count(have)} of the ${count(of)} cases that come further have it. Adds it to a line “Not in every case: …”: a case without it is then no difference`} onClick={() => write(withSomeCases(text, [step]))}>{step} <small>{shareText(have, of)} have it</small></button>)}{few.length > 1 && <button type="button" className="link-button" onClick={() => write(withSomeCases(text, few.map(({ step }) => step)))}>{few.length === 2 ? "Both" : "All of them"}</button>}</div>}
      </div>
      <details className="written-steps-how" open><summary>Choices, times and who does it</summary><dl>{HOW.map(([example, words]) => <div key={example}><dt><code>{example}</code></dt><dd>{words}</dd></div>)}</dl></details>
    </div>
    {(written?.problems ?? []).map((line) => <p className="written-steps-problem" key={line}>{line}</p>)}
    {(written?.aside ?? []).map((line) => <p className="written-steps-aside" key={line}>{line}</p>)}
    {rules.length > 0 && <p className="written-steps-aside">{rules.length === 1 ? "A rule is read from it, which" : `${count(rules.length)} rules are read from it, which`} the cases are held to: {rules.map((rule, at) => <span key={ruleLine(rule)}>{at > 0 && "; "}{saidRuleWords(rule)}{rule.only ? `, ${onlyWords(rule.only)}` : ""}</span>)}.</p>}
    {read.length > 0 && <details className="written-steps-read"><summary>{read.length === 1 ? "1 line was" : `${count(read.length)} lines were`} not read word for word</summary>
      <table className="activity-table"><thead><tr><th>As it is written</th><th>As it is read</th></tr></thead><tbody>{read.map(({ number, said, as }, at) => <tr key={`${number} ${at}`}><td>{said}</td><td>{as.map((one, place) => <code key={place}>{one}{"\n"}</code>)}</td></tr>)}</tbody></table>
      <p><button type="button" className="link-button" title="Puts the lines there as they are read, to go on from" onClick={() => write(written!.plain)}>Write them like that</button></p>
    </details>}
    {error && <p className="miner-card-error" role="alert">{error}</p>}
    {problem && <p className="miner-card-error" role="alert">{problem}</p>}
    {own && <p role="status">{lacking.length ? `${count(steps.length - lacking.length)} of ${count(steps.length)} steps are in the log. Not found: ${quoted(lacking.slice(0, 5))}${lacking.length > 5 ? ` and ${count(lacking.length - 5)} more` : ""}. No case is asked for ${lacking.length === 1 ? "it" : "them"}; which step of the log ${lacking.length === 1 ? "it is" : "each is"} can be chosen after the check.` : `All ${count(steps.length)} steps are in the log.`}</p>}
    <div className="query-actions">
      <button type="button" className="btn-open" disabled={busy || !own || text !== later} title="Ctrl+Enter" onClick={() => onCheck(new File([bpmn!], name, { type: "application/xml" }))}>{busy ? "Checking…" : "Check the cases"}</button>
      <button type="button" className="btn-ghost" disabled={!bpmn} title="The process as a BPMN file, for Camunda, Signavio, draw.io and others" onClick={() => downloadText(bpmn!, name, "application/xml")}>Download as BPMN</button>
      {usual && text.trim() !== usual && <button type="button" className="btn-ghost" disabled={busy} title="Replaces what is written with the steps most cases do" onClick={() => { setText(usual); writeStored(WRITTEN_KEY, usual); }}>Start from the main paths</button>}
      <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>Close</button>
    </div>
    {drawing && <BpmnPanel drawing={drawing} figures={figures} />}
  </section>;
}
