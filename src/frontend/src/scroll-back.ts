// Round LM-C297: back to where one was reading.
//
// "In short" leads to Timing, to the Process map and to Compare, and Back led to the top of the Event log, two screens above the sentence
// one had come from. A browser puts a page back where it was, but it does so at once, when the view that comes back is still empty.
// So how far down each page of the history was stands in its entry, and the view is put there once it is long enough.
import { useEffect } from "react";

/** Milliseconds: a scroll is over after so long, so long a view may take to be there, a log that opens again after a reload, and so long nothing must grow any more. */
const STILL = 150, PATIENCE = 4000, REOPENS = 20_000, SETTLED = 700;
/** Whoever does something of their own is not moved any more. */
const HANDS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const kept = (state: unknown): number => {
  const down = state && typeof state === "object" ? (state as { down?: unknown }).down : undefined;
  return typeof down === "number" && down > 0 ? down : 0;
};

/** What a page is asked for, so that this can be tried without a browser. */
export interface ScrolledPage { height: () => number; at: () => number; go: (down: number) => void; now: () => number; }
/**
 * One look at a page that is to be `down`: puts it there once it is long enough, again when what stands above has grown since, and says whether to
 * go on looking. Moved by somebody else (the scroll bar gives no other sign) or still for a while, it is left alone.
 */
export function backAt(page: ScrolledPage, down: number, within: number): () => boolean {
  const until = page.now() + within;
  let height = NaN, since = 0, put = false;
  return () => {
    const now = page.now(), tall = page.height();
    if (tall !== height) { height = tall; since = now; }
    else if (put && Math.abs(page.at() - down) > 1) return false;
    if (tall >= down && Math.abs(page.at() - down) > 1) page.go(down);
    put ||= tall >= down;
    return now < until && !(put && now - since > SETTLED);
  };
}

let stop = () => {};
/** `ready`: whether the page is the one to be put back yet. */
function putBack(down: number, within = PATIENCE, ready = () => true): void {
  stop();
  let look: (() => boolean) | null = null, going = true;
  const until = performance.now() + within, end = () => { going = false; HANDS.forEach((kind) => window.removeEventListener(kind, end, true)); };
  stop = end;
  HANDS.forEach((kind) => window.addEventListener(kind, end, { capture: true, passive: true }));
  const page: ScrolledPage = { height: () => document.documentElement.scrollHeight - window.innerHeight, at: () => window.scrollY, go: (top) => window.scrollTo({ top, behavior: "instant" }), now: () => performance.now() };
  const next = () => {
    if (!going) return;
    if (!look && ready()) look = backAt(page, down, PATIENCE);
    if (look ? look() : performance.now() < until) window.requestAnimationFrame(next); else end();
  };
  window.requestAnimationFrame(next);
}

/** Round LM-C298: Undo goes back in the history too, and leaves the page where it is. */
export function stayPut(): void { stays = true; }
let stays = false;

/** Keeps how far down each page is in the browser's history, and goes there again with Back, Forward and a reload. */
export function useScrollBack(): void {
  useEffect(() => {
    const { history } = window, before = history.scrollRestoration;
    history.scrollRestoration = "manual";
    let timer = 0, page = window.location.href;
    // After a reload the log is opened again first.
    if (kept(history.state)) putBack(kept(history.state), REOPENS, () => window.location.hash.startsWith("#/view/") && document.querySelector(".shell-main .page-title") !== null);
    const note = () => {
      window.clearTimeout(timer);
      // Going to another view scrolls up first: that is no place of the page left.
      if (window.location.href !== page) return;
      const down = Math.round(window.scrollY);
      if (kept(history.state) === down) return;
      try { history.replaceState({ ...(history.state as object | null), down }, ""); } catch { /* Too many in a short time: the last one stays. */ }
    };
    const scrolled = () => { window.clearTimeout(timer); page = window.location.href; timer = window.setTimeout(note, STILL); };
    // A click may lead away before the scroll was over.
    const pressed = () => { page = window.location.href; note(); };
    const back = (event: PopStateEvent) => { window.clearTimeout(timer); stop(); if (!stays) putBack(kept(event.state)); stays = false; };
    window.addEventListener("scroll", scrolled, { passive: true }); window.addEventListener("pointerdown", pressed, true); window.addEventListener("keydown", pressed, true); window.addEventListener("popstate", back);
    return () => { history.scrollRestoration = before; window.clearTimeout(timer); window.removeEventListener("scroll", scrolled); window.removeEventListener("pointerdown", pressed, true); window.removeEventListener("keydown", pressed, true); window.removeEventListener("popstate", back); };
  }, []);
}
