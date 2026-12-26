import { useState } from "react";
import { moreRowsText, PORTION, rowsShown } from "./useRowsShown";

/** Chips shown before "Show all" on a long list (BPIC 2013: 1,440 people). */
export const CHIP_LIMIT = 40;

/**
 * The names a long chip list shows: those matching the search, the first
 * `limit` of them unless all are asked for, and every dropped one (a choice
 * already made never hides).
 */
export function visibleChips(names: readonly string[], dropped: (name: string) => boolean, query: string, showAll: boolean, limit = CHIP_LIMIT): string[] {
  const needle = query.trim().toLowerCase();
  const matching = needle ? names.filter((name) => name.toLowerCase().includes(needle)) : names;
  if (showAll || matching.length <= limit) return [...matching];
  return matching.filter((name, index) => index < limit || dropped(name));
}

function chipClass(mode: "drop" | "drop-cases" | "pick", on: boolean): string {
  if (mode === "pick") return on ? "filters-chip picked" : "filters-chip unpicked";
  return on ? "filters-chip dropped" : "filters-chip";
}

function chipTitle(mode: "drop" | "drop-cases" | "pick", on: boolean, name: string): string {
  if (mode === "pick") return on ? `Stop keeping only cases with ${name}` : `Keep only the cases that contain ${name}`;
  if (mode === "drop-cases") return on ? `Keep the cases with ${name} again` : `Remove the cases that contain ${name}`;
  return on ? `Add ${name} back` : `Drop ${name}`;
}

/**
 * Click-to-drop chips; a long list gets a search box and "Show all". `mode`
 * says what a click does: "drop" (default) drops the name from every case,
 * "drop-cases" removes the cases that contain it, "pick" keeps only the cases
 * that contain a picked name (picked chips are filled, the rest plain).
 * `dropped` answers whether a name is clicked, whatever the mode.
 */
export function FilterChips({ names, dropped, onToggle, noun, mode = "drop" }: {
  names: readonly string[];
  dropped: (name: string) => boolean;
  onToggle: (name: string) => void;
  /** Plural, for "Show all 585 resources". */
  noun: string;
  mode?: "drop" | "drop-cases" | "pick";
}) {
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState(0);
  const long = names.length > CHIP_LIMIT;
  const matching = query.trim() ? names.filter((name) => name.toLowerCase().includes(query.trim().toLowerCase())).length : names.length;
  // Round OM: chips of 25,000 people held the page still for seconds; a long list goes on in portions.
  const most = rowsShown(matching, CHIP_LIMIT, asked), shown = visibleChips(names, dropped, query, false, most), more = moreRowsText(matching, shown.length, noun);
  return <>
    {long && <input className="filters-chip-search" type="search" value={query} placeholder={`Find among ${names.length.toLocaleString("en-US")} ${noun}`} aria-label={`Find ${noun}`} onChange={(event) => setQuery(event.target.value)} />}
    <div className="filters-chips">
      {shown.map((name) => {
        const off = dropped(name);
        return (
          <button key={name} className={chipClass(mode, off)} onClick={() => onToggle(name)} aria-pressed={off} title={chipTitle(mode, off, name)}>
            {name}
          </button>
        );
      })}
      {more && <button type="button" className="btn-ghost filters-chip-more" onClick={() => setAsked(most + PORTION)}>{more}</button>}
      {asked > 0 && long && !query.trim() && <button type="button" className="btn-ghost filters-chip-more" onClick={() => setAsked(0)}>Show fewer</button>}
      {long && query.trim() && shown.length === 0 && <span className="filters-chip-none">No {noun} match “{query.trim()}”.</span>}
    </div>
  </>;
}
