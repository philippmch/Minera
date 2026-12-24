import { useEffect, useRef, useState } from "react";

/** One part of the page: its heading, and what it is called in the row. */
interface Section { heading: HTMLElement; name: string; }

/** Parts from which on, and heights of the window a page must be, for the row to help; and the most it names. */
const FEWEST = 2, TALL = 1.6, MOST = 10;

const shown = (heading: HTMLElement) => heading.closest("details:not([open])") === null && heading.getClientRects().length > 0;

/** The headings of a page in the order they are read; the smaller ones only where they are few enough. */
export function sectionsOf(page: ParentNode, visible: (heading: HTMLElement) => boolean = shown): Section[] {
  const read = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)].flatMap((heading) => { const name = heading.textContent?.trim() ?? ""; return name && visible(heading) ? [{ heading, name }] : []; });
  const all = read("h2, h3");
  return all.length <= MOST ? all : read("h2").slice(0, MOST);
}

const same = (a: readonly Section[], b: readonly Section[]) => a.length === b.length && a.every((one, at) => one.heading === b[at].heading && one.name === b[at].name);

function scrollToHeading(heading: HTMLElement, row: HTMLElement | null) {
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches, above = row ? row.offsetHeight + (parseFloat(getComputedStyle(row).top) || 0) : 0;
  window.scrollTo({ top: window.scrollY + heading.getBoundingClientRect().top - above - 16, behavior: calm ? "auto" : "smooth" });
  heading.tabIndex = -1;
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
export function PageSections() {
  const bar = useRef<HTMLElement>(null), line = useRef<HTMLDivElement>(null), [sections, setSections] = useState<readonly Section[]>([]), [current, setCurrent] = useState(-1);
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
  return <nav ref={bar} className="page-sections" aria-label="On this page" hidden={!sections.length}><div ref={line}>
    {sections.map((section, at) => <button key={at} type="button" aria-current={at === current ? "location" : undefined} onClick={() => go(section)}>{section.name}</button>)}
  </div></nav>;
}
