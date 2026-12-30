// Round RF: a question for a language model and what goes along with it; round RG: the same for a log of cases and an object-centric one.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Asked } from "../ask-log";
import { downloadBlob } from "../download";
import { LLM_PROVIDERS, llmCompletionRequest, requestLlmCompletion, requestLlmStatus, type LlmProvider, type LlmRuntimeStatus } from "../llm";
import { withNames, type NameKey } from "../names-apart";
import { copiesLater, copyText, copyTextLater } from "../sheet-export";
import { readStored, writeStored } from "../storage";

/** Whether names of people go along: once said it holds for the next question and the next log. */
const NAMES_KEY = "minera.askWithNames";
const modelKey = (provider: LlmProvider) => `minera.askModel.${provider}`;
/** How long nothing is typed before the text is put together again (ms). */
const TYPED = 400;
const ANSWER_TOKENS = "8192";

export interface Told { question: string; text: string; key: readonly NameKey[]; /** Cases or objects the question names, which go along step by step. */ cases: number }

/** An answer as chats write them: headings, lists and bold words of Markdown, everything else as it stands. */
function Answer({ text }: { text: string }) {
  return <div className="ask-answer">{text.split("\n").map((line, index) => {
    const heading = /^#{1,6}\s+(.*)/.exec(line), item = /^(\s*)[-*]\s+(.*)/.exec(line), own = heading?.[1] ?? item?.[2] ?? line;
    const runs = own.split(/\*\*(.+?)\*\*/g).map((run, at) => at % 2 ? <strong key={at}>{run}</strong> : run);
    return <p key={index} className={heading ? "ask-answer-head" : item ? "ask-answer-item" : /^\s*\|/.test(line) ? "ask-answer-row" : undefined} style={item?.[1] ? { marginLeft: `${Math.min(4, item[1].length / 2) + 1.2}em` } : undefined}>{runs}</p>;
  })}</div>;
}

/**
 * Round RF: the question, what goes along with it, the way to a model or to the clipboard, and what was asked before. `known` is null
 * as long as what stands out in the log is being looked for; `compose` puts the text together, with the names in it or without.
 */
export function AskPanel({ name, fileBase, known, compose, waitingFor, tells, questions, thing, busy = false }: {
  name: string; fileBase: string; known: object | null;
  compose: (question: string, how: { named: boolean; before: readonly Asked[] }, signal?: AbortSignal) => Promise<Told>;
  /** What stands under the question until everything is known. */ waitingFor: ReactNode; /** What Minera found, in half a sentence. */ tells: string;
  questions: readonly string[]; /** What a question can name to have it go along. */ thing: readonly [one: string, many: string]; busy?: boolean;
}) {
  const [question, setQuestion] = useState(""), [named, setNamed] = useState(() => readStored(NAMES_KEY) === "1");
  const [before, setBefore] = useState<readonly Asked[]>([]);
  const [told, setTold] = useState<Told | null>(null);
  useEffect(() => {
    if (!known) { setTold(null); return; }
    const stop = new AbortController(), timer = window.setTimeout(() => { compose(question, { named, before }, stop.signal).then((own) => { if (!stop.signal.aborted) setTold(own); }, (cause: unknown) => { if (!stop.signal.aborted) setState({ error: `Could not put the text together: ${cause instanceof Error ? cause.message : String(cause)}` }); }); }, told ? TYPED : 0);
    return () => { window.clearTimeout(timer); stop.abort(); };
  }, [known, compose, question, named, before]); // eslint-disable-line react-hooks/exhaustive-deps

  const [status, setStatus] = useState<LlmRuntimeStatus | null>(null);
  useEffect(() => { const stop = new AbortController(); requestLlmStatus(stop.signal).then(setStatus, () => { if (!stop.signal.aborted) setStatus({ family: "LLM_RUNTIME", ready: false, providers: [] }); }); return () => stop.abort(); }, []);
  const connected = status?.ready ? LLM_PROVIDERS.filter(({ id }) => status.providers.some((item) => item.id === id && item.configured)) : [];
  const [picked, setPicked] = useState<LlmProvider | null>(null), provider = connected.find(({ id }) => id === picked) ?? connected[0];
  const [models, setModels] = useState<Partial<Record<LlmProvider, string>>>({}), model = provider ? models[provider.id] ?? readStored(modelKey(provider.id)) ?? "" : "";

  const [state, setState] = useState<{ copied?: true; error?: string } | null>(null), [waiting, setWaiting] = useState(false);
  const request = useRef<AbortController | null>(null), field = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const asked = question.trim(), can = Boolean(known && asked) && !busy;
  const current = () => told && told.question === question ? Promise.resolve(told) : compose(question, { named, before });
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
  return (
    <section className="panel ask-log reveal" aria-label="Ask about this log">
      <div className="panel-head"><h2>Ask about this log</h2><span className="panel-meta">{name}</span></div>
      <p className="query-intro">{provider
        ? `Your question goes to ${provider.label}, with what Minera found in the log: ${tells}.`
        : `Copy your question together with what Minera found in the log (${tells}) and paste it into ChatGPT, Claude, Gemini or your company’s assistant.`}</p>
      {before.length > 0 && <div className="ask-before">{before.map((own, index) => <article key={index}><h3>{own.question}</h3><Answer text={own.answer} /></article>)}
        <button type="button" className="btn-ghost" onClick={() => setBefore([])}>Begin anew</button></div>}
      <label className="ask-model-text"><span>{before.length ? "Ask on" : "Your question"}</span>
        <textarea ref={field} rows={3} value={question} disabled={waiting} placeholder={`For example: Why do some ${thing[1]} take so much longer than others?`} onChange={(event) => type(event.target.value)} /></label>
      <p className="filters-hint ask-often">Often asked: {questions.map((text) => <button key={text} type="button" className="link-button" disabled={waiting} onClick={() => { type(text); field.current?.focus(); }}>{text}</button>)}</p>
      {provider && <div className="ask-model-options">
        {connected.length > 1 && <label className="filters-field"><span>Ask</span><select value={provider.id} disabled={waiting} onChange={(event) => setPicked(event.target.value as LlmProvider)}>{connected.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>}
        <label className="filters-field ask-model-name"><span>Model</span><input value={model} disabled={waiting} placeholder={`The name ${provider.label} gives it`} onChange={(event) => { setModels({ ...models, [provider.id]: event.target.value }); writeStored(modelKey(provider.id), event.target.value.trim()); }} /></label>
      </div>}
      <div className="query-actions">
        {provider && <button type="button" className="btn-open" disabled={!can || waiting || !model.trim()} onClick={() => void ask()}>{waiting ? "Waiting for the answer…" : "Ask"}</button>}
        {waiting && <button type="button" className="btn-ghost" onClick={() => request.current?.abort()}>Cancel</button>}
        <button type="button" className={provider ? "btn-ghost" : "btn-open"} disabled={!can} title={asked ? undefined : "Type a question first, or pick one"} onClick={() => void copy()}>{state?.copied ? "Copied" : "Copy question and findings"}</button>
        <button type="button" className="btn-ghost" disabled={!can} title="The same as a text file, for a chat that takes files" onClick={() => void current().then((own) => downloadBlob(new Blob([own.text], { type: "text/markdown;charset=utf-8" }), `${fileBase} - question.md`))}>Save as a text file</button>
        {told && (named || told.key.length > 0) && <label><input type="checkbox" checked={!named} onChange={(event) => { setNamed(!event.target.checked); writeStored(NAMES_KEY, event.target.checked ? "" : "1"); }} /> Leave out names (they read “Person 1”)</label>}
      </div>
      {!told && !state?.error && waitingFor}
      {state?.copied && <p className="ask-model-note" role="status">Copied. Paste it into the chat you use; everything it needs to know is in it.</p>}
      {state?.error && <p className="pnml-error" role="alert">{state.error}</p>}
      {told && <>
        <details className="ask-told"><summary>What goes along <span className="panel-meta">{told.text.length.toLocaleString("en-US")} characters{told.cases ? `, with every step of ${told.cases === 1 ? `the ${thing[0]}` : `the ${told.cases} ${thing[1]}`} you name` : ""}</span></summary>
          <p className="filters-hint">The log itself stays here. {thing[0] === "case" ? "A case" : `An ${thing[0]}`} whose number stands in the question goes along with all its steps.</p>
          <pre tabIndex={0}>{told.text}</pre></details>
        {told.key.length > 0 && <details className="ask-told"><summary>Who is who <span className="panel-meta">{told.key.length} {told.key.length === 1 ? "name" : "names"}, seen by you only</span></summary>
          <ul className="ask-key">{told.key.map(({ name, alias }) => <li key={alias}>{alias}: <strong>{name}</strong></li>)}</ul></details>}
      </>}
    </section>
  );
}
