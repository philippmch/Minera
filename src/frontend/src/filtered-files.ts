// Round LM-C343: "orders - filtered.csv", opened again a month later or by the colleague it was sent to, looked like a log of its own: that it holds
// 165 of 480 cases, those of one judge, stood nowhere, and every share on its pages was read as one of all cases. What a download was filtered by is
// kept in this browser, and a workbook carries it along (as it does its columns, log-setups.ts).
import { exportBaseName } from "./log-csv";
import { readStored, writeStored } from "./storage";
import type { LogShown } from "./workbook-cover";

export interface FilteredFile {
  /** The file's name without what it ends with, and the log it was made from. */
  file: string; of: string;
  /** The filters in words, the cases they kept and those there were. */
  filters: readonly string[]; cases: number; allCases: number;
}

const KEY = "minera.filtered-files";
/** Files remembered, the latest first, filters named of each, and how long one's words may be. */
const MOST = 20, NAMED = 6, LONGEST = 200;

/** The name a browser gives the second download of a file: "orders - filtered (1).csv". */
const plainName = (name: string) => exportBaseName(name, false).replace(/\s*\(\d+\)$/, "");
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;

function readFile(value: unknown): FilteredFile | null {
  if (!value || typeof value !== "object") return null;
  const { file, of, filters, cases, allCases } = value as Record<string, unknown>;
  return typeof file === "string" && typeof of === "string" && Array.isArray(filters) && filters.length > 0 && filters.every((text) => typeof text === "string") && isCount(cases) && isCount(allCases) && cases < allCases
    ? { file, of, filters: filters.slice(0, NAMED).map((text: string) => text.slice(0, LONGEST)), cases, allCases } : null;
}
function keptFiles(): FilteredFile[] {
  try {
    const stored = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    return Array.isArray(stored) ? stored.flatMap((item) => readFile(item) ?? []) : [];
  } catch { return []; }
}

/** What a download of the log shown would say of itself; null for the whole log. */
export function filteredFile(log: LogShown | null, of: string): FilteredFile | null {
  if (!log || log.allCases === null) return null;
  const { filters } = log, named = filters.length > NAMED ? [...filters.slice(0, NAMED - 1), `${filters.length - NAMED + 1} more filters`] : filters;
  return readFile({ file: exportBaseName(log.data.dataset, true), of, filters: named, cases: log.data.trace_count, allCases: log.allCases });
}
/** Round LM-C344: `opened`: the name of the file that says it, which may be another one than it was saved under. */
export function keepFilteredFile(value: unknown, opened?: string): void {
  const said = readFile(value), file = said && opened !== undefined ? { ...said, file: plainName(opened) } : said;
  if (file) writeStored(KEY, JSON.stringify([file, ...keptFiles().filter((other) => other.file !== file.file || other.cases !== file.cases)].slice(0, MOST)));
}

/** What is known of an opened file: by its name and how many cases it holds, as each download of a log has the same name whatever it was filtered by. */
export const filteredFileOf = (name: string, cases: number): FilteredFile | null => { const file = plainName(name); return keptFiles().find((kept) => kept.file === file && kept.cases === cases) ?? null; };

/** Whether two files are one filtered download in two formats, neither a later export to hold the other against. ("orders - filtered (1).csv" was filtered otherwise.) */
export const sameDownload = (name: string, other: string): boolean => / - filtered(?: \(\d+\))?$/.test(exportBaseName(name, false)) && exportBaseName(name, false) === exportBaseName(other, false);
