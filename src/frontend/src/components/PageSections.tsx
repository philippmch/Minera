import { useEffect, useRef, useState } from "react";

/** One part of the page: its heading, and what it is called in the row. */
interface Section { heading: HTMLElement; name: string; }

/** Parts from which on, and heights of the window a page must be, for the row to help; and the most it names. */
const FEWEST = 2, TALL = 1.6, MOST = 10;

const shown = (heading: HTMLElement) => heading.closest("details:not([open])") === null && heading.getClientRects().length > 0;

/** The headings of a page in the order they are read; the smaller ones only where they are few enough. */
export function sectionsOf(page: ParentNode, visible: (heading: HTMLElement) => boolean = shown): Section[] {
  const read = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)].flatMap((heading) => { const name = heading.textContent?.trim() ?? ""; return name && visible(heading) ? [{ heading, name }] : []; });
  const all = read("h2, h3:not(.in-short-part)");
  return all.length <= MOST ? all : read("h2").slice(0, MOST);
}

/** Round LM-C294: what is shown of a filtered log: "132 of 4,200 cases". */
export interface FilteredShown { short: string; words: string; busy: boolean; onUndo?: () => void; }

const same = (a: readonly Section[], b: readonly Section[]) => a.length === b.length && a.every((one, at) => one.heading === b[at].heading && one.name === b[at].name);

/** Round RT: to a part of the page that is there, by what it is called for a screen reader; its heading may change with its figures. */
export function goToPart(label: string): void {
  const page = document.querySelector<HTMLElement>(".shell-main"), heading = [...page?.querySelectorAll<HTMLElement>("section[aria-label]") ?? []].find((part) => part.getAttribute("aria-label") === label)?.querySelector<HTMLElement>("h2, h3");
  if (heading) scrollToHeading(heading, page!.querySelector(".page-sections"));
}

function scrollToHeading(heading: HTMLElement, row: HTMLElement | null) {
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches, above = row ? row.offsetHeight + (parseFloat(getComputedStyle(row).top) || 0) : 0;
  window.scrollTo({ top: window.scrollY + heading.getBoundingClientRect().top - above - 16, behavior: calm ? "auto" : "smooth" });
  if (heading.tagName !== "BUTTON") heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

/** How long a view may take to have a part (ms) before it is left at its top. */
const PART_WITHIN = 4000;
/**
 * Round LM-C135: goes to the part of the next view that `name` heads, once it is there and nothing above it grows any
 * more; whoever scrolls or types meanwhile is left alone.
 */
export function openAtPart(name: string): void {
  const until = performance.now() + PART_WITHIN, stop = new AbortController();
  for (const kind of ["wheel", "touchstart", "keydown", "pointerdown"]) window.addEventListener(kind, () => stop.abort(), { signal: stop.signal, passive: true });
  let before = NaN;
  const look = () => {
    if (stop.signal.aborted) return;
    const page = document.querySelector<HTMLElement>(".shell-main"), found = page && [...page.querySelectorAll<HTMLElement>("h2, h3")].find((heading) => heading.textContent?.trim() === name && shown(heading));
    const top = found ? window.scrollY + found.getBoundingClientRect().top : NaN;
    if (found && top === before) { stop.abort(); scrollToHeading(found, page.querySelector(".page-sections")); return; }
    before = top;
    if (performance.now() < until) window.setTimeout(look, 150); else stop.abort();
  };
  window.setTimeout(look, 150);
}

/**
 * Round LM-C116: the parts of a long view in a row that stays at the top, each a click away: the cases of a log lay below
 * all that was found about them, and "Where cases wait longest" two screens down with nothing that said it was there.
 */
export function PageSections({ filtered }: { filtered?: FilteredShown }) {
  const bar = useRef<HTMLElement>(null), line = useRef<HTMLDivElement>(null), [sections, setSections] = useState<readonly Section[]>([]), [current, setCurrent] = useState(-1);
  const [away, setAway] = useState(false);
  // Round LM-C294: further down a page nothing said that it is not the whole log, or let one undo what was just clicked there.
  useEffect(() => {
    if (!filtered) { setAway(false); return; }
    let frame = 0;
    const read = () => { frame = 0; const bars = bar.current?.closest(".shell-main")?.querySelector(".filters-bar"); setAway(Boolean(bars && bars.getBoundingClientRect().bottom < (bar.current?.getBoundingClientRect().bottom || 0) + 4)); };
    const soon = () => { frame ||= requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", soon, { passive: true }); window.addEventListener("resize", soon);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", soon); window.removeEventListener("resize", soon); };
  }, [Boolean(filtered)]);
  useEffect(() => {
    const page = bar.current?.closest<HTMLElement>(".shell-main");
    if (!page) return;
    let timer = 0;
    const look = () => { timer = 0; const next = page.scrollHeight > TALL * window.innerHeight ? sectionsOf(page) : []; setSections((old) => same(old, next.length >= FEWEST ? next : []) ? old : next.length >= FEWEST ? next : []); };
    const soon = () => { if (!timer) timer = window.setTimeout(look, 200); };
    look();
    const changes = new MutationObserver(soon);
    changes.observe(page, { childList: true, subtree: true });
    // A part opened or closed adds nothing to the page, but its headings are seen or not.
    page.addEventListener("toggle", soon, true);
    window.addEventListener("resize", soon);
    return () => { window.clearTimeout(timer); changes.disconnect(); page.removeEventListener("toggle", soon, true); window.removeEventListener("resize", soon); };
  }, []);
  useEffect(() => {
    if (!sections.length) return;
    let frame = 0;
    const read = () => { frame = 0; const from = (bar.current?.getBoundingClientRect().bottom ?? 0) + 24; let at = -1; sections.forEach(({ heading }, index) => { if (heading.getBoundingClientRect().top <= from) at = index; }); setCurrent(at); };
    const soon = () => { frame ||= requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", soon, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", soon); };
  }, [sections]);
  // The part being read stays in sight in a row that is wider than the page (a phone's).
  useEffect(() => {
    const row = line.current, item = row?.querySelector<HTMLElement>("[aria-current]");
    if (row && item && row.scrollWidth > row.clientWidth) row.scrollLeft = item.offsetLeft - 40;
  }, [current]);
  // A row wider than the page fades out where it goes on.
  useEffect(() => {
    const row = line.current;
    if (!row || !sections.length) return;
    const read = () => { row.classList.toggle("more-before", row.scrollLeft > 4); row.classList.toggle("more-after", row.scrollLeft + row.clientWidth < row.scrollWidth - 4); };
    read();
    row.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => { row.removeEventListener("scroll", read); window.removeEventListener("resize", read); };
  }, [sections]);
  const go = ({ heading }: Section) => scrollToHeading(heading, bar.current);
  const toFilters = () => { const filters = bar.current?.closest(".shell-main")?.querySelector<HTMLElement>(".filters-toggle"); if (filters) scrollToHeading(filters, bar.current); };
  return <nav ref={bar} className="page-sections" aria-label="On this page" hidden={!sections.length && !away}><div ref={line}>
    {sections.map((section, at) => <button key={at} type="button" aria-current={at === current ? "location" : undefined} onClick={() => go(section)}>{section.name}</button>)}
  </div>{filtered && away && <span className="page-filtered">
    <button type="button" onClick={toFilters} title={`${filtered.words}. Go to the filters`}>{filtered.short}</button>
    {filtered.onUndo && <button type="button" disabled={filtered.busy} onClick={filtered.onUndo} title="Undo the last change of the filters (Ctrl+Z)">Undo</button>}
  </span>}</nav>;
}
