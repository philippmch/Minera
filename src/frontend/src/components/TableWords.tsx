import { useMemo, useState } from "react";
import { tableInWords, wordsToTry, wordsWith, type WordsKnown, type WordsRead } from "../table-words";

const count = (value: number) => value.toLocaleString("en-US"), quoted = (words: readonly string[]) => words.map((word) => `“${word}”`).join(", ");

/** The ids of the cases with the values the words name: of one column any of them, of several all. */
export function casesNamed({ values }: Pick<WordsRead, "values">, ids: readonly string[]): { ids: string[]; words: string } {
  const columns = new Map<string, { holds: (index: number) => boolean; words: string }[]>();
  for (const { dimension, place } of values) { const { holds, name } = dimension.groups[place]; columns.set(dimension.id, [...columns.get(dimension.id) ?? [], { holds, words: name.words }]); }
  const sides = [...columns.values()];
  return {
    ids: ids.filter((_, index) => sides.every((groups) => groups.some(({ holds }) => holds(index)))),
    words: sides.map((groups, side) => groups.map(({ words }, at) => side || at ? words.replace(/^(?:the )?cases (?:with )?/, (start) => at ? "" : start.endsWith("with ") ? "with " : "") : words).join(" or ")).join(", "),
  };
}

/** Round LM-C374: a table asked for in words. `read`: how the last question was read, while its table is the one shown. */
export function TableWords({ asked, onAsk, known, waiting, read, path, ids, busy, onFocus, onFilterCases, onHold }: {
  asked: string; onAsk: (text: string) => void; known: WordsKnown | null; /** The log is still being looked through for the answer. */ waiting: boolean; read: WordsRead | null; path: readonly string[];
  ids: readonly string[]; busy: boolean; onFocus: () => void; onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** Holds the cases to the deadline of the log, where there is one. */
  onHold?: () => void;
}) {
  const [typed, setTyped] = useState<{ of: string; text: string }>({ of: asked, text: asked }), text = typed.of === asked ? typed.text : asked;
  const tries = useMemo(() => known ? wordsToTry(known, path) : [], [known, path]), ask = (words: string) => { setTyped({ of: words.trim(), text: words }); onAsk(words.trim()); };
  const named = useMemo(() => read?.spec && read.values.length ? casesNamed(read, ids) : null, [read, ids]);
  return (
    <form className="table-words" onSubmit={(event) => { event.preventDefault(); if (text.trim()) ask(text); }}>
      <label className="filters-field"><span className="filters-label">Say what you want to see</span>
        <input type="text" value={text} onChange={(event) => setTyped({ of: asked, text: event.target.value })} onFocus={onFocus} placeholder={tries[0] ?? "how many cases per month"} enterKeyHint="search" autoComplete="off" /></label>
      <button type="submit" className="btn-ghost" disabled={!text.trim()}>Show</button>
      {waiting ? <p className="filters-hint" role="status">Looking for it in the log…</p> : read && <div className="filters-hint" role="status">
        {!read.spec && !read.needsTarget && <p>{read.unread.length ? `No step, column or common value of this log is called ${quoted(read.unread)}.` : "That does not say what to count."} Name its steps or columns, for example: {tries.map((words) => <button key={words} type="button" className="link-button" onClick={() => ask(words)}>{words}</button>)}</p>}
        {read.spec && read.unread.length > 0 && <p><strong>Left out, as no step, column or common value is called so:</strong> {quoted(read.unread)}.</p>}
        {read.guesses.map(({ said, from, to, as, others }) => <p key={from}>“{said}” is read as “{as}”. Or is it {others.map((other) => <button key={other} type="button" className="link-button" onClick={() => ask(wordsWith(asked, { from, to }, other))}>{other}</button>)}</p>)}
        {read.notes.map((note) => <p key={note}>{note}{read.needsTarget && known?.due && onHold && <button type="button" className="link-button" disabled={busy} onClick={onHold}>Hold cases to their “{known.due}”</button>}</p>)}
        {named && named.ids.length > 0 && named.ids.length < ids.length && onFilterCases && <p>The table has all others beside them. <button type="button" className="link-button" disabled={busy} title="Filter the log to these cases, on every view" onClick={() => onFilterCases(named.ids, true, named.words)}>Keep only the {count(named.ids.length)} {named.words.replace(/^the /, "")}</button></p>}
      </div>}
    </form>
  );
}

/** How the words of a question are read, once the log is known well enough. */
export function useWordsRead(asked: string | undefined, known: WordsKnown | null): WordsRead | null {
  return useMemo(() => asked && known ? tableInWords(asked, known) : null, [asked, known]);
}
