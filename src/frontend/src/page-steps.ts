// Round OP: page addresses as steps.
//
// A shop's or an app's clicks come with the address of each page: "/product/30160", "/search?q=red+247", "/blog/how-to-tie-a-tie".
// Read as they stand, 1.4 million clicks were 77,000 different steps, and the log did not open at all. A web server's own log has
// had the ids and the query left out of its addresses since round LM-C79 (`pageName`); a table's are now read so too, and where
// many pages still lie side by side they are one step: "/blog/…".
import { pageName } from "./program-log";

const VARIES = "…";
/** Kinds of pages at most, and pages side by side from which on they may be one. */
const MOST_PAGES = 60, MANY_BESIDE = 5;
/** Of pages side by side at the top, those with this part of the rows stay by their names ("/cart" among the articles), so many of them at most. */
const OFTEN = 0.005, KEPT = 25;
/** What pages of one script are told apart by ("index.php?route=checkout/cart"). */
const PAGE_KEY = /[?&](route|page|view|action|controller|module|mod|do|task|screen|step|seite)=([^&#]*)/gi;

const ADDRESS = /^(?:https?:\/\/[^\s/?#]+(?:[/?#]\S*)?|\/(?!\/)\S*)$/i;
/** Whether these are addresses of pages, but for a few. */
export const arePages = (values: readonly string[]): boolean => values.length > 0 && values.filter((value) => ADDRESS.test(value)).length >= 0.9 * values.length;

export interface PagesRead { /** The places whose pages are one step, each with those that keep their names. */ folded: ReadonlyMap<string, ReadonlySet<string>>; /** The part of the query that names the page. */ key: string | null }

/** The page an address is of, before many are taken together. */
function named(address: string, key: string | null): string {
  if (!ADDRESS.test(address)) return address;
  const page = pageName(address);
  if (key === null) return page;
  for (const [, own, value] of address.matchAll(PAGE_KEY)) if (own.toLowerCase() === key && value && !/\d/.test(value)) return `${page}?${own}=${value}`;
  return page;
}

function folding(folded: PagesRead["folded"]): (page: string) => string {
  return (page) => {
    if (!folded.size || page[0] !== "/") return page;
    let out = "";
    for (const part of page.slice(1).split("/")) { const kept = folded.get(out); out += `/${kept && !kept.has(part) ? VARIES : part}`; }
    return out;
  };
}

/** How the addresses of a column are read; `rows`: how many rows have each. */
export function readPages(rows: ReadonlyMap<string, number>): PagesRead {
  let total = 0;
  const values = new Map<string, Map<string, number>>();
  for (const [address, count] of rows) {
    total += count;
    for (const [, own, value] of address.matchAll(PAGE_KEY)) { const key = own.toLowerCase(), said = values.get(key) ?? new Map<string, number>(); said.set(value, (said.get(value) ?? 0) + count); values.set(key, said); }
  }
  // Only where the addresses are of a page or two without it.
  const scripts = new Set<string>();
  for (const address of rows.keys()) { scripts.add(pageName(address)); if (scripts.size > 3) break; }
  const key = scripts.size > 3 ? null : [...values].find(([, said]) => said.size > 1 && said.size <= MOST_PAGES && [...said].reduce((sum, [value, count]) => sum + (/\d/.test(value) ? 0 : count), 0) >= total / 2)?.[0] ?? null;
  const pages = new Map<string, number>();
  for (const [address, count] of rows) { const page = named(address, key); pages.set(page, (pages.get(page) ?? 0) + count); }
  const folded = new Map<string, ReadonlySet<string>>();
  for (;;) {
    const fold = folding(folded), kinds = new Set<string>(), beside = new Map<string, Map<string, number>>();
    for (const [page, count] of pages) {
      const step = fold(page);
      kinds.add(step);
      if (step[0] !== "/") continue;
      for (let at = 0; at >= 0;) {
        const next = step.indexOf("/", at + 1), place = step.slice(0, at), part = step.slice(at + 1, next < 0 ? undefined : next);
        let parts = beside.get(place);
        if (!parts) beside.set(place, parts = new Map());
        parts.set(part, (parts.get(part) ?? 0) + count);
        at = next;
      }
    }
    if (kinds.size <= MOST_PAGES) break;
    const [place, parts] = [...beside].filter(([at, own]) => !folded.has(at) && own.size >= MANY_BESIDE).reduce<[string, Map<string, number>] | []>((most, own) => most[1] && most[1].size >= own[1].size ? most : own, []);
    if (place === undefined || !parts) break;
    folded.set(place, new Set(place ? [] : ["", ...[...parts].filter(([, count]) => count >= OFTEN * total).sort((a, b) => b[1] - a[1]).slice(0, KEPT).map(([part]) => part)]));
  }
  return { folded, key };
}

/** The step an address is read as. */
export function pageStep({ folded, key }: PagesRead): (address: string) => string {
  const fold = folding(folded);
  return (address) => fold(named(address.trim(), key));
}
