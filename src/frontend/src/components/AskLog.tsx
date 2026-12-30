import { useEffect, useMemo, useRef, useState } from "react";
import { casesNamed, caseText, columnsText, followsText, promptText, questionsToAsk, type Asked } from "../ask-log";
import { downloadBlob } from "../download";
import { tooManySteps } from "../finding-help";
import { eventsOf } from "../lean-cases";
import { exportBaseName, type LogColumnNames } from "../log-csv";
import { LLM_PROVIDERS, llmCompletionRequest, requestLlmCompletion, requestLlmStatus, type LlmProvider, type LlmRuntimeStatus } from "../llm";
import { loadedTraces, useTraces } from "../mine-traces";
import { namesSaid, withNames, withoutNames, type NameKey } from "../names-apart";
import { shownLogName } from "../opened-log-file";
import type { OverdueRows } from "../overdue-rows";
import { firstSections, reportAbout, reportSections } from "../report";
import { aboutText, sectionText } from "../report-text";
import { copyProfileSlices } from "../share-copy";
import { copiesLater, copyText, copyTextLater } from "../sheet-export";
import { inSlices, SLICED_EVENTS, SlicesStopped } from "../slices";
import { readStored, writeStored } from "../storage";
import { useSystemMarks } from "../system-work";
import type { MineraExport } from "../types";
import { TraceLoadNote } from "./TraceLoadNote";
import { useReportFindings } from "./useReportFindings";
import { useSliced } from "./useSliced";

/** Whether names of people go along: once said it holds for the next question and the next log. */
const NAMES_KEY = "minera.askWithNames";
const modelKey = (provider: LlmProvider) => `minera.askModel.${provider}`;
/** How long nothing is typed before the text is put together again (ms). */
const TYPED = 400;
const ANSWER_TOKENS = "8192";

interface Told { question: string; text: string; key: readonly NameKey[]; cases: number }

/** An answer as chats write them: headings, lists and bold words of Markdown, everything else as it stands. */
function Answer({ text }: { text: string }) {
  return <div className="ask-answer">{text.split("\n").map((line, index) => {
    const heading = /^#{1,6}\s+(.*)/.exec(line), item = /^(\s*)[-*]\s+(.*)/.exec(line), own = heading?.[1] ?? item?.[2] ?? line;
    const runs = own.split(/\*\*(.+?)\*\*/g).map((run, at) => at % 2 ? <strong key={at}>{run}</strong> : run);
    return <p key={index} className={heading ? "ask-answer-head" : item ? "ask-answer-item" : /^\s*\|/.test(line) ? "ask-answer-row" : undefined} style={item?.[1] ? { marginLeft: `${Math.min(4, item[1].length / 2) + 1.2}em` } : undefined}>{runs}</p>;
  })}</div>;
}

/**
 * Round RF: a question about the log, with what Minera found in it. The page asked for a prompt to be built, then copied, out of
 * counts of steps and paths without a single time; everything of it is still there below, for who wants to set it all.
 */
export function AskLog({ data, filters, allCases, filtered = false, wholeId, logSpan, stoppedFiltered = false, rowsOverdue, names, busy = false }: {
  data: MineraExport; filters: readonly string[]; allCases: number | null; filtered?: boolean; wholeId?: string; logSpan?: readonly [number, number] | null;
  stoppedFiltered?: boolean; rowsOverdue?: OverdueRows | null; names?: LogColumnNames | null; busy?: boolean;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const { findings } = useReportFindings({ data, traces, ready, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map: null, mapNote: null, small, rowsOverdue });
  const activities = useMemo(() => data.activities.map(({ name }) => name), [data.activities]);
  const profile = useSliced(function* () { return ready ? yield* copyProfileSlices(traces, activities, names) : null; }, [ready, traces, activities, names], small);
  const [marks] = useSystemMarks(shownLogName(data.dataset));

  const [question, setQuestion] = useState(""), [named, setNamed] = useState(() => readStored(NAMES_KEY) === "1");
  const [before, setBefore] = useState<readonly Asked[]>([]);
  /** What is known of the log, whatever is asked. */
  const known = useMemo(() => {
    if (!findings || !profile) return null;
    const sections = tooManySteps(data) ? firstSections(findings) : reportSections(findings);
    return { about: aboutText(reportAbout(findings, shownLogName(data.dataset), new Date())), parts: [...sections.map(sectionText), followsText(data), columnsText(profile)].filter((part) => part !== null) };
  }, [findings, profile, data]);

  const compose = async (asked: string, signal?: AbortSignal): Promise<Told> => {
    const { about, parts } = known!;
    return inSlices((function* () {
      const cases = yield* casesNamed(asked, traces), leave = new Set(named ? [] : profile!.columns.filter(({ kind }) => kind === "contact").map(({ key }) => key));
      const all = [...cases.map((place) => caseText(traces[place], activities, leave)), ...parts], write = (renamed: boolean) => promptText({ question: asked, about, parts: all, renamed, before });
      const plain = write(false);
      if (named) return { question: asked, text: plain, key: [], cases: cases.length };
      const key = yield* namesSaid([plain], traces, activities, profile!, marks);
      return { question: asked, text: withoutNames(write(key.length > 0), key), key, cases: cases.length };
    })(), signal);
  };
  const [told, setTold] = useState<Told | null>(null);
  useEffect(() => {
    if (!known) { setTold(null); return; }
    const stop = new AbortController(), timer = window.setTimeout(() => { compose(question, stop.signal).then(setTold, (cause: unknown) => { if (!(cause instanceof SlicesStopped)) throw cause; }); }, told ? TYPED : 0);
    return () => { window.clearTimeout(timer); stop.abort(); };
  }, [known, question, named, marks, before]); // eslint-disable-line react-hooks/exhaustive-deps

  const [status, setStatus] = useState<LlmRuntimeStatus | null>(null);
  useEffect(() => { const stop = new AbortController(); requestLlmStatus(stop.signal).then(setStatus, () => { if (!stop.signal.aborted) setStatus({ family: "LLM_RUNTIME", ready: false, providers: [] }); }); return () => stop.abort(); }, []);
  const connected = status?.ready ? LLM_PROVIDERS.filter(({ id }) => status.providers.some((item) => item.id === id && item.configured)) : [];
  const [picked, setPicked] = useState<LlmProvider | null>(null), provider = connected.find(({ id }) => id === picked) ?? connected[0];
  const [models, setModels] = useState<Partial<Record<LlmProvider, string>>>({}), model = provider ? models[provider.id] ?? readStored(modelKey(provider.id)) ?? "" : "";

  const [state, setState] = useState<{ copied?: true; error?: string } | null>(null), [waiting, setWaiting] = useState(false);
  const request = useRef<AbortController | null>(null), field = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const asked = question.trim(), can = Boolean(known && asked) && !busy;
  const current = () => told && told.question === question ? Promise.resolve(told) : compose(question);
  const type = (text: string) => { setQuestion(text); setState(null); };
  const copy = async () => {
    try {
      const text = current().then((own) => own.text);
      if (copiesLater()) await copyTextLater(text); else await copyText(await text);
      setState({ copied: true });
    } catch (cause) { setState({ error: `Could not copy it: ${cause instanceof Error ? cause.message : String(cause)} The text stands under “What goes along”.` }); }
  };
  const ask = async () => {
    const stop = new AbortController();
    request.current = stop; setWaiting(true); setState(null);
    try {
      const own = await current(), answer = await requestLlmCompletion(llmCompletionRequest(provider!.id, model, own.text, ANSWER_TOKENS, ""), stop.signal);
      const cut = ["length", "max_tokens", "max_output_tokens", "MAX_TOKENS"].includes(answer.finish_reason);
      setBefore((earlier) => [...earlier, { question: asked, answer: withNames(answer.text || (answer.finish_reason === "refusal" ? "The model declined to answer this." : "The model sent an empty answer."), own.key) + (cut ? "\n\n(The answer was cut off here: it reached its limit.)" : "") }]);
      setQuestion("");
    } catch (cause) { if (!stop.signal.aborted) setState({ error: cause instanceof Error ? cause.message : String(cause) }); }
    finally { if (request.current === stop) { request.current = null; setWaiting(false); } }
  };
  const people = (data.resources?.resources ?? []).length > 1, questions = questionsToAsk({ slow: Boolean(findings?.summary && findings.summary.max > 0), people, filtered });
  return (
    <section className="panel ask-log reveal" aria-label="Ask about this log">
      <div className="panel-head"><h2>Ask about this log</h2><span className="panel-meta">{shownLogName(data.dataset)}</span></div>
      <p className="query-intro">{provider
        ? `Your question goes to ${provider.label}, with what Minera found in the log: how long cases take, where they wait, what the slow ones have in common.`
        : "Copy your question together with what Minera found in the log (how long cases take, where they wait, what the slow ones have in common) and paste it into ChatGPT, Claude, Gemini or your company’s assistant."}</p>
      {before.length > 0 && <div className="ask-before">{before.map((own, index) => <article key={index}><h3>{own.question}</h3><Answer text={own.answer} /></article>)}
        <button type="button" className="btn-ghost" onClick={() => setBefore([])}>Begin anew</button></div>}
      <label className="ask-model-text"><span>{before.length ? "Ask on" : "Your question"}</span>
        <textarea ref={field} rows={3} value={question} disabled={waiting} placeholder="For example: Why do some cases take so much longer than others?" onChange={(event) => type(event.target.value)} /></label>
      <p className="filters-hint ask-often">Often asked: {questions.map((text) => <button key={text} type="button" className="link-button" disabled={waiting} onClick={() => { type(text); field.current?.focus(); }}>{text}</button>)}</p>
      {provider && <div className="ask-model-options">
        {connected.length > 1 && <label className="filters-field"><span>Ask</span><select value={provider.id} disabled={waiting} onChange={(event) => setPicked(event.target.value as LlmProvider)}>{connected.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>}
        <label className="filters-field ask-model-name"><span>Model</span><input value={model} disabled={waiting} placeholder={`The name ${provider.label} gives it`} onChange={(event) => { setModels({ ...models, [provider.id]: event.target.value }); writeStored(modelKey(provider.id), event.target.value.trim()); }} /></label>
      </div>}
      <div className="query-actions">
        {provider && <button type="button" className="btn-open" disabled={!can || waiting || !model.trim()} onClick={() => void ask()}>{waiting ? "Waiting for the answer…" : "Ask"}</button>}
        {waiting && <button type="button" className="btn-ghost" onClick={() => request.current?.abort()}>Cancel</button>}
        <button type="button" className={provider ? "btn-ghost" : "btn-open"} disabled={!can} title={asked ? undefined : "Type a question first, or pick one"} onClick={() => void copy()}>{state?.copied ? "Copied" : "Copy question and findings"}</button>
        <button type="button" className="btn-ghost" disabled={!can} title="The same as a text file, for a chat that takes files" onClick={() => void current().then((own) => downloadBlob(new Blob([own.text], { type: "text/markdown;charset=utf-8" }), `${exportBaseName(data.dataset, false)} - question.md`))}>Save as a text file</button>
        {told && (named || told.key.length > 0) && <label><input type="checkbox" checked={!named} onChange={(event) => { setNamed(!event.target.checked); writeStored(NAMES_KEY, event.target.checked ? "" : "1"); }} /> Leave out names (they read “Person 1”)</label>}
      </div>
      {!ready ? <TraceLoadNote load={load} cases={data.trace_count} /> : !told && <p className="empty-note" role="status">Looking for what stands out in the log…</p>}
      {state?.copied && <p className="ask-model-note" role="status">Copied. Paste it into the chat you use; everything it needs to know is in it.</p>}
      {state?.error && <p className="pnml-error" role="alert">{state.error}</p>}
      {told && <>
        <details className="ask-told"><summary>What goes along <span className="panel-meta">{told.text.length.toLocaleString("en-US")} characters{told.cases ? `, with every step of ${told.cases === 1 ? "the case" : `the ${told.cases} cases`} you name` : ""}</span></summary>
          <p className="filters-hint">The log itself stays here. A case whose number stands in the question goes along with all its steps.</p>
          <pre tabIndex={0}>{told.text}</pre></details>
        {told.key.length > 0 && <details className="ask-told"><summary>Who is who <span className="panel-meta">{told.key.length} {told.key.length === 1 ? "name" : "names"}, seen by you only</span></summary>
          <ul className="ask-key">{told.key.map(({ name, alias }) => <li key={alias}>{alias}: <strong>{name}</strong></li>)}</ul></details>}
      </>}
    </section>
  );
}
