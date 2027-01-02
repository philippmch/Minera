import { useMemo, useState } from "react";
import { wordsWith } from "../asked-words";
import { caseTargets, caseTargetsOf, MISSED, RUNNING, targetLateHead } from "../case-target";
import type { CaseSearchRow } from "../app-logic";
import type { CaseStates, ParsedCaseQuery, QueryTerm, SearchFilterContext } from "../case-search";
import { casesInWords, caseWordsKnownSlices, caseWordsReading, caseWordsToTry, saysSentence, type CaseWordsKnown, type CaseWordsRead } from "../case-words";
import type { LogColumnNames } from "../log-csv";
import { logCasesSlices, targetsOfLogSlices } from "../over-time";
import { ownDateSlices } from "../overdue";
import { sharedSlices, type Slices } from "../slices";
import type { Trace } from "../types";
import type { WorkingSchedule } from "../working-hours";
import { useSliced } from "./useSliced";

const knownOf = sharedSlices<CaseWordsKnown>();
/** "plumbing in Elm Park": names of the log with a small word between them, which no case needs to hold. */
const PLACED = /\s(?:in|at|for|from|by|with|and|bei|im|von|mit|für|und)\s/i;
const allNamed = (read: CaseWordsRead): boolean => !read.unread.length && !read.guesses.length && read.parsed.terms.every((term) => term.kind !== "text");
const asksState = (terms: readonly QueryTerm[]): boolean => terms.some((term) => term.kind === "state" || (term.kind === "any" || term.kind === "all") && asksState(term.terms));

/** The cases that go on and those that are late: by the first target of the log, else by the date it names itself. */
function* statesSlices(traces: readonly Trace[], names: readonly string[], end: number | null, log: string, schedule: WorkingSchedule | null): Slices<CaseStates> {
  const cases = yield* logCasesSlices(traces, names, end), { table: { ids }, running } = cases, measure = schedule?.measure ?? ((from: number, to: number) => (to - from) / 1000);
  const targets = caseTargets(caseTargetsOf(log), schedule).slice(0, 1), result = targets.length ? (yield* targetsOfLogSlices(cases, targets, measure))[0] : (yield* ownDateSlices(cases, [], measure))?.result;
  const open = new Set<string>(), late = result ? new Set<string>() : null;
  for (let index = 0; index < ids.length; index++) { if (running[index] === RUNNING) open.add(ids[index]); if (result?.met[index] === MISSED) late!.add(ids[index]); }
  return { open, late, ...(result ? { lateWords: `late (${targetLateHead(result.target).replace(/^\p{L}/u, (letter) => letter.toLowerCase())})` } : {}) };
}

export interface CaseWordsSearch {
  /** The terms of the search: those read out of its words, else those it was written with. */
  parsed: ParsedCaseQuery;
  /** Null where the search is read as it is written. */
  read: CaseWordsRead | null;
  states?: CaseStates;
  waiting: boolean;
  tries: string[];
  /** Looks for the words as they stand, though they say more. */
  asWritten: () => void;
}

/**
 * Round LM-C375: a search that says which cases are meant ("plumbing in Elm Park, longer than 30 days") is read as such, where it is a
 * sentence or no case has all of its words. What is written with a column's name and a colon, in quotes or with a minus stays as it is.
 */
export function useCaseWords({ query, written, found, index, traces, names, columnNames, latest, end, log, ready, small, schedule }: {
  query: string; /** The search as it is written, and how many cases that finds. */ written: ParsedCaseQuery; found: number; index: ReadonlyArray<CaseSearchRow<Trace>>; traces: readonly Trace[]; names: readonly string[];
  columnNames?: LogColumnNames | null; latest?: number; end: number | null; log: string; ready: boolean; small: boolean; schedule: WorkingSchedule | null;
}): CaseWordsSearch {
  const [literal, setLiteral] = useState<string | null>(null), text = query.trim();
  const wanted = useMemo(() => {
    if (!ready || !text || literal === text || !written.terms.every((term) => term.kind === "text" && !term.not) || /^["“][^"“”]*["”]?$/.test(text) || written.unknown.length) return false;
    if (!found) return true;
    // "VPN not working" is somebody's own words where a case has just these.
    return (saysSentence(text) || PLACED.test(text)) && !index.some((row) => row.text.includes(text.toLowerCase()));
  }, [ready, text, literal, written, found, index]);
  const known = useSliced(function* () { return wanted ? yield* knownOf(traces, [names, columnNames, latest], () => caseWordsKnownSlices(traces, names, columnNames, latest)) : null; }, [wanted, traces, names, columnNames, latest], small);
  const read = useMemo(() => { const own = known && wanted ? casesInWords(text, known, (word) => index.some((row) => row.text.includes(word))) : null; return own && (own.parsed.terms.length || own.order) && (!found || saysSentence(text) || allNamed(own)) ? own : null; }, [known, wanted, text, found, index]);
  const asks = read !== null && asksState(read.parsed.terms), states = useSliced(function* () { return asks ? yield* statesSlices(traces, names, end, log, schedule) : null; }, [asks, traces, names, end, log, schedule], small) ?? undefined;
  const tries = useMemo(() => known ? caseWordsToTry(known) : [], [known]);
  return { parsed: read?.parsed ?? written, read, ...(states ? { states } : {}), waiting: wanted && !known || asks && !states, tries, asWritten: () => setLiteral(text) };
}

const quoted = (words: readonly string[]) => words.map((word) => `“${word}”`).join(", ");

/** What a search in words was understood as, and the other ways to take it. */
export function CaseWordsLine({ query, search: { read, states, waiting, asWritten }, found, written, order, context, onSearch }: {
  query: string; search: CaseWordsSearch; /** How many cases it finds, and how many have all its words as they stand. */ found: number; written: number; /** How they are sorted, where that was asked for. */ order?: string; context: SearchFilterContext; onSearch: (text: string) => void;
}) {
  if (waiting) return <p className="case-search-reading" role="status">Looking for them in the log…</p>;
  if (!read) return null;
  const words = caseWordsReading(read, { ...context, ...(states?.lateWords ? { lateWords: states.lateWords } : {}) }), noTarget = states && !states.late && /(?:^|, |\()(?:not )?late/.test(words);
  return (
    <div className="case-search-reading" role="status">
      <p><strong>{found === 1 ? "1 case" : `${found.toLocaleString("en-US")} cases`}</strong>{words && `: ${words}`}{order && `, ${order.replace(/^./, (letter) => letter.toLowerCase())}`}.{written > 0 && written !== found && <> <button type="button" className="link-button" onClick={asWritten}>Find the {written.toLocaleString("en-US")} with these very words instead</button></>}</p>
      {read.unread.length > 0 && <p><strong>Left out, as nothing in this log is called so:</strong> {quoted(read.unread)}.</p>}
      {noTarget && <p>No case counts as late: the log names no date its cases are due by, and no target is set for it on Timing.</p>}
      {read.guesses.map(({ said, from, to, as, others }) => <p key={from}>“{said}” is read as “{as}”. Or is it {others.map((other) => <button key={other} type="button" className="link-button" onClick={() => onSearch(wordsWith(query, { from, to }, other))}>{other.replace(/” “/g, " ")}</button>)}</p>)}
      {read.notes.map((note) => <p key={note}>{note}</p>)}
    </div>
  );
}
