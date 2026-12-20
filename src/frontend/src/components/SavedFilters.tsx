import { useEffect, useRef, useState } from "react";
import { carriedFiltersOffer } from "../carry-filters";
import { downloadText } from "../download";
import {
  canonicalFilters as canonical, findSavedFilters, mergeSavedFilters, readSavedFilters, readSavedFiltersFile, savableFilters, savedFiltersFile,
  savedFiltersFileName, savedFiltersOrigin, storeSavedFilters, suggestedFilterName,
  withSavedFilters, withoutSavedFilters, SAVED_FILTER_NAME_LIMIT, SAVED_FILTERS_KEY, SAVED_FILTERS_LIMIT, type SavedFilterOptions, type SavedFilterSet,
} from "../saved-filters";

const quoted = (names: readonly string[]) => names.length <= 3 ? names.map((name) => `“${name}”`).join(", ") : `${names.length} sets`;

/**
 * Round LM-C15: "Saved filters" in the Filters bar. Keeps the filters applied
 * now under a name in this browser and applies a kept set to the open log,
 * saying first what in it the log lacks.
 */
export function SavedFilters({ dataset, applied, activities, resources, span, mining, onApply }: {
  dataset: string;
  /** The filters applied to the open log, or null when none apply. */
  applied: SavedFilterOptions | null;
  activities: readonly string[];
  resources: readonly string[];
  span?: readonly [number, number] | null;
  mining: boolean;
  onApply: (filters: SavedFilterOptions) => void;
}) {
  const [sets, setSets] = useState<SavedFilterSet[]>(() => readSavedFilters());
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const savable = savableFilters(applied) ? applied : null;
  const appliedKey = savable ? canonical(savable) : null;
  const appliedSet = appliedKey ? sets.find((entry) => canonical(entry.filters) === appliedKey) : undefined;

  // Another tab may have saved or deleted a set.
  useEffect(() => {
    const changed = (event: StorageEvent) => { if (event.key === SAVED_FILTERS_KEY) setSets(readSavedFilters(event.newValue)); };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  // The name field starts from the applied filters in words.
  useEffect(() => { if (open) setName(savable && !appliedSet ? suggestedFilterName(savable, sets) : ""); }, [open, appliedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const keep = (next: SavedFilterSet[], done: string) => {
    if (!storeSavedFilters(next)) { setNote("This browser did not let Minera keep the filters (its site storage is blocked or full)."); return false; }
    setSets(next); setNote(done); return true;
  };
  const save = () => {
    const trimmed = name.trim();
    if (!savable || !trimmed) return;
    const replaced = findSavedFilters(sets, trimmed);
    if (keep(withSavedFilters(sets, { name: trimmed, filters: savable, from: dataset, saved: new Date().toISOString() }),
      replaced ? `Replaced “${replaced.name}” with the filters applied now.` : `Saved as “${trimmed}”. Open any log and pick it here to filter it the same way.`))
      setName("");
  };
  const replacing = name.trim() ? findSavedFilters(sets, name) : undefined;
  // Round LM-C16: sets to and from a file, to share with a colleague or another browser.
  const fileInput = useRef<HTMLInputElement>(null);
  const share = (chosen: readonly SavedFilterSet[]) => {
    downloadText(savedFiltersFile(chosen), savedFiltersFileName(chosen), "application/json");
    setNote(chosen.length === 1
      ? `Downloaded “${chosen[0].name}” as a file. Whoever opens it here under Saved filters → Open a file gets the same filters.`
      : `Downloaded the ${chosen.length} sets as one file. Open it here under Saved filters → Open a file, in any browser, to get them all.`);
  };
  const openFile = async (file: File) => {
    let text: string;
    try {
      text = await file.text();
    } catch {
      setNote(`${file.name} could not be read.`);
      return;
    }
    const read = readSavedFiltersFile(text);
    if ("error" in read) { setNote(`${file.name}: ${read.error}`); return; }
    const merged = mergeSavedFilters(sets, read.sets);
    const parts: string[] = [];
    if (merged.added.length) parts.push(`added ${quoted(merged.added)}`);
    if (merged.replaced.length) parts.push(`replaced ${quoted(merged.replaced)} with the file's filters`);
    if (merged.same.length) parts.push(`${quoted(merged.same)} ${merged.same.length === 1 ? "was" : "were"} kept already`);
    if (merged.dropped.length) parts.push(`the oldest ${merged.dropped.length === 1 ? "set" : `${merged.dropped.length} sets`} (${quoted(merged.dropped)}) gave way, ${SAVED_FILTERS_LIMIT} at most are kept`);
    const said = `From ${file.name}: ${parts.join("; ")}.`;
    if (!merged.added.length && !merged.replaced.length) { setNote(said); return; }
    keep(merged.sets, `${said} Pick one below to apply it.`);
  };

  return (
    <div className="saved-filters">
      <button type="button" className="btn-ghost saved-filters-toggle" aria-expanded={open} onClick={() => { setOpen((value) => !value); setNote(null); }}
        title="Keep the filters applied now under a name, or apply filters kept before (for each month's export of the same process)">
        Saved filters{sets.length ? ` (${sets.length})` : ""}
      </button>
      {open && (
        <div className="saved-filters-panel" role="region" aria-label="Saved filters">
          {savable && !appliedSet && (
            <form className="saved-filters-save" onSubmit={(event) => { event.preventDefault(); save(); }}>
              <label>
                <span>Save the filters applied now as</span>
                <input ref={input} type="text" value={name} maxLength={SAVED_FILTER_NAME_LIMIT} onChange={(event) => setName(event.target.value)} aria-label="Name of the saved filters" />
              </label>
              <button type="submit" className="lifecycle-steps-action" disabled={!name.trim()}
                title={replacing ? `“${replacing.name}” is kept already; this puts the filters applied now in its place` : "Keep these filters in this browser"}>
                {replacing ? `Replace “${replacing.name}”` : "Save"}
              </button>
            </form>
          )}
          {savable && appliedSet && !note && <p className="filters-hint">The filters applied now are saved as “{appliedSet.name}”.</p>}
          {!savable && <p className="filters-hint">Apply filters (a time frame, activities, durations…), then save them here by name to filter other logs the same way.</p>}
          {note && <p className="saved-filters-note" role="status">{note}</p>}
          {sets.length > 0 ? (
            <ul className="saved-filters-list">
              {sets.map((entry) => {
                const offer = carriedFiltersOffer({ from: entry.from, filters: entry.filters }, { activities, resources, span, dataset });
                const current = entry === appliedSet;
                const use = offer.withoutTimeFrame ?? entry.filters;
                return (
                  <li key={entry.name} className={current ? "saved-filters-item current" : "saved-filters-item"}>
                    <div className="saved-filters-what">
                      <strong>{entry.name}</strong>
                      <span>{offer.phrases.length ? offer.phrases.join(" · ") : "miner settings only"}</span>
                      <span className="saved-filters-origin">{savedFiltersOrigin(entry)}</span>
                      {offer.missing.length > 0 && <span className="saved-filters-missing">{dataset} {offer.missing.join(" and ")}{offer.keepsNothing && !offer.withoutTimeFrame ? ", so these filters would keep no case" : ""}.</span>}
                    </div>
                    <span className="saved-filters-actions">
                      {current ? <span className="saved-filters-applied">Applied</span> : (
                        <button type="button" className="lifecycle-steps-action" disabled={mining}
                          title={offer.withoutTimeFrame ? `Filter ${dataset} with “${entry.name}”, leaving out its time frame (it misses this log)` : `Filter ${dataset} with “${entry.name}”; the Filters panel shows the filters and can change them`}
                          onClick={() => { setOpen(false); onApply(use); }}>
                          {offer.withoutTimeFrame ? "Apply without the time frame" : "Apply"}
                        </button>
                      )}
                      <button type="button" className="btn-ghost" title={`Download “${entry.name}” as a file to give a colleague (they open it under Saved filters)`}
                        onClick={() => share([entry])}>Download</button>
                      <button type="button" className="btn-ghost" title={`Forget “${entry.name}” in this browser`}
                        onClick={() => keep(withoutSavedFilters(sets, entry.name), `Deleted “${entry.name}”.`)}>Delete</button>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="filters-hint">No filters are saved in this browser yet.</p>}
          <div className="saved-filters-files">
            <button type="button" className="btn-ghost" onClick={() => fileInput.current?.click()}
              title="Add the filters of a file someone downloaded here (Saved filters → Download)">Open a file…</button>
            {sets.length > 1 && (
              <button type="button" className="btn-ghost" onClick={() => share(sets)}
                title="Download every set kept here as one file (for a colleague, or to keep them when this browser's data is cleared)">Download all {sets.length}</button>
            )}
            <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Filters file"
              onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void openFile(file); }} />
          </div>
        </div>
      )}
    </div>
  );
}
