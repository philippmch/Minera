import { useState, type ReactNode } from "react";
import { toNewRows } from "../page-focus";

/** The most rows a list shows in one go; a longer one goes on in portions. */
export const WHOLE_LIST = 300, PORTION = 200;

const count = (value: number) => value.toLocaleString("en-US");

/** How many of `total` rows a list shows: the first few, or once more are `asked` for all of a list that is not long, else as many. */
export const rowsShown = (total: number, first: number, asked: number): number => Math.min(total, asked === 0 ? first : total <= WHOLE_LIST ? total : Math.max(first, asked));

/** What the button under a list says ("Show all 80 people", "Show 200 more of 25,000 people"); null when all of them are shown. */
export function moreRowsText(total: number, shown: number, noun = ""): string | null {
  if (shown >= total) return null;
  const all = `${count(total)}${noun && ` ${noun}`}`;
  return total <= WHOLE_LIST || total - shown <= PORTION ? `Show all ${all}` : `Show ${PORTION} more of ${all}`;
}

/** Whether a text has every word looked for. */
export function rowFinder(query: string): ((text: string) => boolean) | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? (text) => { const own = text.toLowerCase(); return words.every((word) => own.includes(word)); } : null;
}

/**
 * Round OM: the first rows of a list, and the rest when asked for. "Show all 25,000 resources" stood the page still for
 * 12 s, took 2 GB and made each click after it slow: a list of more than 300 rows goes on 200 at a time, and one of its
 * rows is found by typing (`text`: what a row is found by).
 */
export function useRowsShown<Row>(rows: readonly Row[], first: number, { noun = "", text, className = "btn-ghost", fewer = `Show the first ${first}` }: {
  /** What the rows are, in the plural. */
  noun?: string; text?: (row: Row) => string; className?: string; /** What the button back to the first rows says; null: none. */ fewer?: string | null;
} = {}): { shown: readonly Row[]; more: ReactNode; find: ReactNode } {
  const [asked, setAsked] = useState(0), [query, setQuery] = useState("");
  const long = text !== undefined && rows.length > WHOLE_LIST, finds = long ? rowFinder(query) : null;
  const found = finds ? rows.filter((row) => finds(text!(row))) : rows;
  const shown = found.slice(0, rowsShown(found.length, first, asked)), more = moreRowsText(found.length, shown.length, noun);
  return {
    shown,
    find: long && <input className="filters-chip-search rows-find" type="search" value={query} placeholder={`Find among ${count(rows.length)} ${noun || "rows"}`} aria-label={`Find ${noun || "rows"}`}
      onChange={(event) => { setQuery(event.target.value); setAsked(0); }} />,
    more: <>
      {finds && found.length === 0 && <p className="filters-hint" role="status">No {noun || "rows"} match “{query.trim()}”.</p>}
      {more && <button type="button" className={className} onClick={(event) => { toNewRows(event); setAsked(shown.length + PORTION); }}>{more}</button>}
      {asked > 0 && fewer !== null && shown.length > first && <button type="button" className={className} onClick={(event) => { toNewRows(event); setAsked(0); }}>{fewer}</button>}
    </>,
  };
}
