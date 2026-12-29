// Round LM-C294: filters that leave no case. The app said "No events were read, check that the file is not empty", drew an
// empty map and took half of the views out of the sidebar. What one wants to know there is which of the filters to give up:
// each says how many cases come back without it.
import { useEffect, useState } from "react";
import type { AppliedOptions, FilterPart } from "../filter-parts";
import { withUnits } from "../unit-words";

const count = (value: number) => value.toLocaleString("en-US");
const cases = (value: number) => `${count(value)} case${value === 1 ? "" : "s"}`;

/** What comes back without one of the filters, in words; null while it is not known. */
export function backWithout(kept: number | null | undefined): string | null {
  return kept === null || kept === undefined ? null : kept === 0 ? "without it there is still no case" : `without it: ${cases(kept)}`;
}

export function NoCasesLeft({ parts, total, busy, onCount, onPut, onChange, onUndo, onClear }: {
  parts: readonly FilterPart[];
  /** The cases of the whole log. */
  total: number;
  busy: boolean;
  /** How many cases the filters would keep; null where that cannot be counted. */
  onCount: (filters: AppliedOptions, signal: AbortSignal) => Promise<number | null>;
  onPut: (filters: AppliedOptions) => void;
  /** Leads to the filter's fields in the panel. */
  onChange: (part: FilterPart) => void;
  onUndo?: () => void;
  onClear: () => void;
}) {
  const filters = parts.filter((part) => !part.column), key = JSON.stringify(filters.map((part) => part.without));
  const [known, setKnown] = useState<{ key: string; kept: readonly (number | null)[] }>({ key, kept: [] });
  useEffect(() => {
    // A single filter gives the whole log back, which needs no counting.
    if (filters.length < 2 || busy) return;
    const controller = new AbortController();
    void (async () => {
      const kept: (number | null)[] = [];
      for (const part of filters) {
        kept.push(await onCount(part.without, controller.signal).catch(() => null));
        if (controller.signal.aborted) return;
        setKnown({ key, kept: [...kept] });
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, busy]);
  const kept = known.key === key ? known.kept : [], none = filters.length > 1 && kept.length === filters.length && kept.every((value) => value === 0);
  return <main className="layout-log"><section className="panel no-cases-left" aria-label="No case is left">
    <h2>No case is left</h2>
    <p>{filters.length === 1 ? `None of the ${count(total)} cases of the log meets the filter.` : filters.length ? `None of the ${count(total)} cases of the log meets all ${filters.length} filters.` : `The settings leave none of the ${count(total)} cases of the log.`}
      {none && " Taking off one of them is not enough."}</p>
    {filters.length > 0 && <ul>{filters.map((part, at) => { const back = backWithout(kept[at]); return <li key={at}>
      <span className="no-cases-filter">{withUnits(part.text)}{back && <small>{back}</small>}</span>
      <span className="no-cases-actions">
        {part.at && <button type="button" className="btn-ghost" disabled={busy} aria-label={`Change: ${part.text}`} onClick={() => onChange(part)}>Change</button>}
        {filters.length > 1 && <button type="button" className="btn-ghost" disabled={busy} aria-label={`Leave this filter out: ${part.text}`} onClick={() => onPut(part.without)}>Take off</button>}
      </span>
    </li>; })}</ul>}
    <div className="query-actions">
      {onUndo && <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={onUndo}>Undo the last change</button>}
      <button type="button" className="btn-ghost" disabled={busy} onClick={onClear}>Show all {count(total)} cases</button>
    </div>
  </section></main>;
}
