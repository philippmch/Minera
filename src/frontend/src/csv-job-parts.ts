// Round LM-C331: the parts a computing cluster lists under each of its jobs.
//
//   JobID|JobName|User|Partition|Submit|Start|End|State
//   2200001|fold|mlee|gpu|2025-12-01T00:46:00|2025-12-01T06:09:22|2025-12-01T09:16:42|TIMEOUT
//   2200001.batch|batch|||2025-12-01T06:09:22|2025-12-01T06:09:22|2025-12-01T09:16:42|CANCELLED
//   2200001.extern|extern|||2025-12-01T06:09:22|2025-12-01T06:09:22|2025-12-01T09:16:42|COMPLETED
//
// Slurm's accounting (sacct) has a row for the job and one for each part that ran within it, "handed in" as it began. 900 jobs were 2,648 cases, of
// which two in three never waited, and "50% of the cases with ExitCode “0:15” have State “CANCELLED”" told of the script of every job that ran out of time.
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { CellRows } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";

/** The number of a job, an array's task or a part of a mixed job, and what stands behind the point: "2200001.batch", "2200001_4.0". */
const PART = /^(\d+(?:_\d+|\+\d+)?)\.(batch|extern|interactive|\d+)$/;
/** Parts there must be, and the share of them whose job has rows of its own. */
const FEWEST = 5, WITH_JOB = 0.95;

/** The table without the rows of parts of a job, `apart` the file as picked; null for any other table. */
export async function fileWithoutJobParts(file: File, delimiter: string, id: string, sample: readonly (readonly string[])[], apart: File): Promise<File | null> {
  const names = csvHeaderNames(csvHeaderLine(await file.slice(0, 1 << 16).text()), delimiter), at = names.indexOf(id);
  if (at < 0 || !sample.some((row) => /\.(?:batch|extern)$/.test((row[at] ?? "").trim()))) return null;
  const jobs = new Set<string>(), parts = new Map<string, string>();
  await forEachPieceOf(file, (text) => {
    const rows = new CellRows(text, delimiter, [at]);
    rows.next();
    while (rows.next()) { const own = (rows.cell(0) ?? "").trim(), job = PART.exec(own); if (job) parts.set(own, job[1]); else if (own) jobs.add(own); }
  });
  const within = new Set([...parts].flatMap(([part, job]) => jobs.has(job) ? [part] : []));
  if (within.size < FEWEST || within.size < WITH_JOB * parts.size) return null;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Infinity);
    return `${[header ?? csvHeaderLine(text), ...records.filter((record) => !within.has((csvHeaderNames(record, delimiter)[at] ?? "").trim()))].join("\n")}\n`;
  });
  const kinds = [...new Set([...within].map((part) => `“.${PART.exec(part)![2]}”`))], shown = kinds.length > 3 ? `${kinds.slice(0, 2).join(", ")} and others` : kinds.join(" and ");
  keepStepsTogether(written, { apart, text: `${within.size.toLocaleString("en-US")} parts of jobs (${shown}) are left out: each ran within the job of its number, which has rows of its own.`, back: "Read them as cases too" });
  return written;
}
