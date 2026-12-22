// Round LM-C73: the title and notes typed for a log's report. They were held only until the page was reloaded, so a
// conclusion written there was gone the next day; they are kept in the browser by the log's name, the latest twenty.
import { readStored, writeStored } from "./storage";

export interface ReportWords { title: string | null; notes: string; }
const KEY = "minera.reportWords", MOST = 20;

let kept: Map<string, ReportWords> | null = null;
function all(): Map<string, ReportWords> {
  if (kept) return kept;
  kept = new Map();
  try {
    const stored = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    if (Array.isArray(stored)) for (const entry of stored) {
      const { log, title, notes } = (entry ?? {}) as Record<string, unknown>;
      if (typeof log === "string" && typeof notes === "string") kept.set(log, { title: typeof title === "string" ? title : null, notes });
    }
  } catch { /* nothing kept */ }
  return kept;
}

export const reportWords = (log: string): ReportWords | null => all().get(log) ?? null;

export function keepReportWords(log: string, words: ReportWords): void {
  const known = all(), before = known.get(log);
  if ((before?.title ?? null) === words.title && (before?.notes ?? "") === words.notes) return;
  known.delete(log);
  if (words.title !== null || words.notes !== "") known.set(log, words);
  while (known.size > MOST) known.delete(known.keys().next().value!);
  writeStored(KEY, JSON.stringify([...known].map(([name, { title, notes }]) => ({ log: name, title, notes }))));
}

/** Forgets what was read so far (tests start each case from storage). */
export function resetReportWords(): void { kept = null; }
