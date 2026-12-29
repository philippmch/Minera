// Round LM-C297: the name of the browser's tab.
//
// It was "Minera" whatever was open: two logs in two tabs looked the same, a bookmark and the list behind the Back button had one
// name for every page, and whoever went on to another tab while a large file was being read could not see from there that it was done.
import { useEffect } from "react";

export interface TitledPage { log: string | null; view: string | null; /** What is being worked out just now ("Opening repairs.csv…"). */ busy: string | null }

const APP = "Minera", LONGEST = 60;
/** Work done sooner than this leaves the name as it is, or it would flicker with every filter. */
const SOON = 1000;
const short = (name: string) => name.length > LONGEST ? `${name.slice(0, LONGEST - 1)}…` : name;

/** The log first: a tab has room for about twenty letters, and what tells two of them apart is the log. */
export function pageTitle({ log, view, busy }: TitledPage): string {
  if (busy) return `${short(busy)} – ${APP}`;
  return [log && short(log), view].filter(Boolean).join(" · ") + (log || view ? ` – ${APP}` : APP);
}

export function usePageTitle({ log, view, busy }: TitledPage): void {
  useEffect(() => {
    const name = () => { document.title = pageTitle({ log, view, busy }); };
    if (!busy) { name(); return; }
    const timer = window.setTimeout(name, SOON);
    return () => window.clearTimeout(timer);
  }, [log, view, busy]);
}
