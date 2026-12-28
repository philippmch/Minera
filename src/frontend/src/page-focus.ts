// Round LM-C256: the way through a log with the keyboard, or a screen reader.
//
// Pressing "Keep only those 50" mines the log again, and the button is gone when it is done: the focus fell to the page itself,
// and the next Tab began above the sidebar, some thirty stops before what the page says now. The same after a log had opened, a
// filter was taken off, and a view chosen from the sidebar or the palette. So whoever is left without a place is put where the
// answer is: the title of a new page, or the line with what is shown after a filter. A control that is still there keeps the
// focus, and nothing moves for whoever went on to something else meanwhile.
import { useEffect, useRef } from "react";

/** What the page shows: which log, which of its views (or a tool), and how many of its cases; `busy` while that is being worked out. */
export interface PageShown { log: string | null; view: string; cases: number; events: number; total: number | null; name: string; busy: boolean; /** The columns are being chosen again above it. */ asking?: boolean; }

const TITLE = ".shell-main .page-title", FILTERED = [".shell-main .filters-summary", ".shell-main .filters-toggle", TITLE];

const lost = (doc: Document) => { const at = doc.activeElement; return !at || at === doc.body || !at.isConnected; };
/** Whether a view was chosen in the sidebar with the keyboard: a mouse needs no focus moved. */
function chosenByKey(doc: Document): boolean {
  const at = doc.activeElement;
  return Boolean(at?.closest(".sidebar-scroll")) && isMarked(at!);
}
/** Whether the element shows the keyboard's ring; false where the browser does not know the selector. */
function isMarked(at: Element): boolean { try { return at.matches(":focus-visible"); } catch { return false; } }

/** Round LM-C257: whether the page is used with the keyboard. A browser takes whoever has pressed nothing yet for a user of the keyboard, and so for whoever dropped a file on the page: its title stood in a ring. */
let byKey = false;
const pressed = ({ key }: KeyboardEvent) => {
  if (/^(Shift|Control|Alt|Meta)$/.test(key)) return;
  byKey = true;
  document.querySelectorAll("[data-quiet-focus]").forEach((quiet) => quiet.removeAttribute("data-quiet-focus"));
};
const pointed = () => { byKey = false; }, POINTED = ["pointerdown", "dragenter", "drop"];
function useKeysOrNot(): void {
  useEffect(() => {
    document.addEventListener("keydown", pressed, true); for (const kind of POINTED) document.addEventListener(kind, pointed, true);
    return () => { document.removeEventListener("keydown", pressed, true); for (const kind of POINTED) document.removeEventListener(kind, pointed, true); };
  }, []);
}

let searched = false;
/** The next page is one searched for: the search hands the focus back to where it was opened, which is not what the person asked for. */
export const pageSearched = (): void => { searched = true; };
const takeSearched = () => { const was = searched; searched = false; return was; };

/** Puts the focus on the first of `places` that is there, and brings it into sight for whoever uses the keyboard. */
export function focusOn(places: readonly string[], doc: Document = document): boolean {
  for (const place of places) {
    const found = doc.querySelector<HTMLElement>(place);
    if (!found) continue;
    if (!/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(found.tagName)) {
      if (!found.hasAttribute("tabindex")) found.setAttribute("tabindex", "-1");
      if (!byKey) found.setAttribute("data-quiet-focus", "");
    }
    found.focus({ preventScroll: true });
    if (byKey && isMarked(found)) found.scrollIntoView?.({ block: "nearest" });
    return true;
  }
  return false;
}

/** To the page itself, past the sidebar. */
export const focusTitle = (): void => { focusOn([TITLE]); };

let region: HTMLElement | null = null;
/** Says something to a screen reader: in a place of its own that is there before, as what comes into the page with its words is often not read. */
export function announce(text: string, doc: Document = document): void {
  if (!region?.isConnected || region.ownerDocument !== doc) {
    region = doc.createElement("div");
    region.className = "visually-hidden"; region.setAttribute("role", "status"); region.setAttribute("aria-live", "polite");
    doc.body.append(region);
  }
  region.textContent = text;
}

const count = (value: number, word: string) => `${value.toLocaleString("en-US")} ${word}${value === 1 ? "" : "s"}`;
/** What is said once a log is open, or its filters are changed; "" where nothing about it is new. */
export function shownWords(before: PageShown | null, now: PageShown): string {
  if (now.log === null) return "";
  const all = now.total === null || now.cases >= now.total;
  if (before?.log !== now.log) return now.cases === 0 ? `${now.name} is open.` : `${now.name} is open: ${count(now.cases, "case")}, ${count(now.events, "event")}.`;
  if (before.cases === now.cases && before.events === now.events) return "";
  return all ? `All ${count(now.cases, "case")} are shown again.` : `${now.cases.toLocaleString("en-US")} of ${count(now.total!, "case")} are shown.`;
}

/** The list or table a button stands under. */
function listAbove(button: Element): Element | null {
  for (let at: Element | null = button, up = 0; at && up < 4; at = at.parentElement, up++) for (let beside = at.previousElementSibling; beside; beside = beside.previousElementSibling) {
    const list = beside.matches("ol, ul") ? beside : [...beside.querySelectorAll("tbody, ol, ul")].at(-1);
    if (list) return list;
  }
  return null;
}

/**
 * For "Show 200 more", pressed with a key: on to the first of the rows that come, which stand before the button, and not behind it. Where
 * the button is gone and no row came ("Show the first 8"), to the last one. A mouse is left alone.
 */
export function toNewRows({ detail, currentTarget: button }: { detail: number; currentTarget: Element }): void {
  const list = detail === 0 ? listAbove(button) : null, had = list?.children.length ?? 0, doc = button.ownerDocument;
  if (list) window.setTimeout(() => {
    const row = list.children[had] ?? (lost(doc) ? list.lastElementChild : null);
    if (!list.isConnected || !(row instanceof HTMLElement)) return;
    const first = row.querySelector<HTMLElement>("button:not([disabled]), a[href], select, input");
    if (!first) row.tabIndex = -1;
    (first ?? row).focus();
  });
}

/** Where the focus goes when the page has changed from `before` to `now`; null: it stays. */
export function placesFor(before: PageShown | null, now: PageShown, /** Whether the page was busy in between. */ worked: boolean, doc: Document = document): readonly string[] | null {
  if (!before || now.log === null && now.view === "") return null;
  if (before.log !== now.log || before.view !== now.view) return [lost(doc), chosenByKey(doc), takeSearched()].some(Boolean) ? [TITLE] : null;
  if (before.asking && !now.asking && lost(doc)) return [".log-columns-line button", ...FILTERED];
  // Also after a run that was stopped or failed: the control that began it may be gone all the same.
  return worked && lost(doc) ? FILTERED : null;
}

/** Keeps the keyboard's place, and tells a screen reader, whenever the page shows something else. */
export function usePageFocus(now: PageShown): void {
  const shown = useRef<PageShown | null>(null), worked = useRef(false);
  const { log, view, cases, events, total, name, busy, asking } = now;
  useKeysOrNot();
  useEffect(() => {
    if (busy) { worked.current = true; return; }
    const before = shown.current, places = placesFor(before, now, worked.current), words = shownWords(before, now);
    shown.current = now; worked.current = false;
    if (words) announce(words);
    if (places) focusOn(places);
  }, [log, view, cases, events, total, name, busy, asking]);
}
