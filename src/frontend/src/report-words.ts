// Round LM-C73: the title and notes typed for a log's report. They were held only until the page was reloaded, so a
// conclusion written there was gone the next day; they are kept in the browser by the log's name, the latest twenty.
import { readStored, writeStored } from "./storage";

export interface ReportWords { title: string | null; notes: string; /** Round LM-C380: what one case is called, as typed (case-noun.ts). */ caseName?: string; }
const KEY = "minera.reportWords", MOST = 20;

let kept: Map<string, ReportWords> | null = null;
function all(): Map<string, ReportWords> {
  if (kept) return kept;
  kept = new Map();
  try {
    const stored = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    if (Array.isArray(stored)) for (const entry of stored) {
      const { log, title, notes, caseName } = (entry ?? {}) as Record<string, unknown>;
      if (typeof log === "string" && typeof notes === "string") kept.set(log, { title: typeof title === "string" ? title : null, notes, ...(typeof caseName === "string" ? { caseName } : {}) });
    }
  } catch { /* nothing kept */ }
  return kept;
}

export const reportWords = (log: string): ReportWords | null => all().get(log) ?? null;

export function keepReportWords(log: string, words: ReportWords): void {
  const known = all(), before = known.get(log);
  if ((before?.title ?? null) === words.title && (before?.notes ?? "") === words.notes && before?.caseName === words.caseName) return;
  known.delete(log);
  if (words.title !== null || words.notes !== "" || words.caseName !== undefined) known.set(log, words);
  while (known.size > MOST) known.delete(known.keys().next().value!);
  writeStored(KEY, JSON.stringify([...known].map(([name, words]) => ({ log: name, ...words }))));
}

/** Forgets what was read so far (tests start each case from storage). */
export function resetReportWords(): void { kept = null; }

const LANGUAGES = ["en", "de", "fr", "es", "it", "nl", "pt", "pl", "sv", "da"];
let named: Map<string, { language: string; month: number; width: "long" | "short" }> | null = null;
/** The names of the months as titles write them, in lower case: "october", "oct", "oktober". */
function monthNames() {
  if (named) return named;
  named = new Map();
  for (const width of ["long", "short"] as const) for (const language of width === "long" ? LANGUAGES : ["en"]) for (let month = 0; month < 12; month++) {
    const name = monthName(language, month, width).toLowerCase();
    if (!named.has(name)) named.set(name, { language, month, width });
  }
  return named;
}
const monthName = (language: string, month: number, width: "long" | "short") => new Intl.DateTimeFormat(language, { month: width, timeZone: "UTC" }).format(new Date(Date.UTC(2026, month, 15)));
/**
 * Round LM-C372: a title that names one month ("Purchasing in October 2026", "Einkauf 10/2026") with the month `to` ("2026-11") in its place, for
 * the next month's report; as it is where it names none, several, or none before it.
 */
export function titleOfMonth(title: string, to: string): string {
  const year = Number(to.slice(0, 4)), month = Number(to.slice(5, 7)) - 1, found: { at: number; text: string; when: number; next: string }[] = [], target = year * 12 + month, digits = String(month + 1).padStart(2, "0");
  for (const { 0: text, 1: name, 2: gap, 3: of, index: at } of title.matchAll(/(?<![\p{L}\d])(\p{L}{3,})([.,]?\s+(?:de\s+)?)(20\d\d)(?!\d)/gu)) {
    const own = monthNames().get(name.toLowerCase());
    if (!own) continue;
    const next = monthName(own.language, month, own.width), first = name[0] !== name[0].toLowerCase() ? next[0].toUpperCase() : next[0].toLowerCase();
    found.push({ at, text, when: Number(of) * 12 + own.month, next: `${name === name.toUpperCase() ? next.toUpperCase() : first + next.slice(1)}${gap}${year}` });
  }
  for (const { 0: text, 1: of, 2: gap, 3: own, index: at } of title.matchAll(/(?<![\d./-])(20\d\d)([-/.])(0[1-9]|1[0-2])(?![\d./-]*\d)/g)) found.push({ at, text, when: Number(of) * 12 + Number(own) - 1, next: `${year}${gap}${digits}` });
  for (const { 0: text, 1: own, 2: gap, 3: of, index: at } of title.matchAll(/(?<![\d./-])(0?[1-9]|1[0-2])([-/.])(20\d\d)(?![\d./-]*\d)/g)) found.push({ at, text, when: Number(of) * 12 + Number(own) - 1, next: `${own.length === 1 ? month + 1 : digits}${gap}${year}` });
  const [one] = found;
  return found.length === 1 && one.when < target ? title.slice(0, one.at) + one.next + title.slice(one.at + one.text.length) : title;
}
