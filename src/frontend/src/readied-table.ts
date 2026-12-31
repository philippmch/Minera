// The last steps between a table whose columns are known and its upload: what its times, lifecycle words and row order
// need before the backend reads them. Taken out of the open (round MW), so a table can be readied, and mined, while its
// columns are still being checked.

import type {MineOptions} from "./api";
import {csvDataRows, csvHeaderNames} from "./app-logic";
import {fileWithShortNames, rolesInFile, rolesNamed} from "./column-paths";
import {combinedLogOf} from "./combined-log";
import {logColumnRoles} from "./components/LogColumnsLine";
import {joinedFileChoice, rememberJoinedFile} from "./csv-activity-join";
import {fileWithDatesRead} from "./csv-date-order";
import {fileWithoutJobParts} from "./csv-job-parts";
import {fileWithWaitsAhead} from "./csv-queued-for";
import {fileWithTimesRead, timeColumnRewrite} from "./csv-date-time";
import {fileWithChangesOnly, fileWithStatesOnce} from "./csv-snapshots";
import {keepsVersions, versionsReadText} from "./record-versions";
import {fileWithFirstStages} from "./csv-first-stages";
import {fileWithLastOutcomes} from "./csv-last-outcomes";
import {fileOldestFirst, keepNewestFirst} from "./csv-newest-first";
import {endsOpen, fileWithOpenEnds, openEndsText} from "./csv-open-ends";
import {fileInTieOrder, keepTieOrder} from "./csv-row-order";
import {fileWithoutRowsAhead} from "./csv-rows-ahead";
import {fileWithStepMarks, fileWithStepsTogether, keepsEveryEvent, keepStepsTogether, lifecycleWords, startsAndEnds, stepsReadTogether} from "./csv-step-marks";
import {keepLeftOutColumns} from "./opened-log-file";
import {fileWithoutEnclosing} from "./enclosing-steps";
import {jsonTableNote} from "./json-table";
import {sampleEndColumn, sampleStartColumn} from "./step-durations";
import {runStatesOf} from "./csv-run-states";
import {differentTexts} from "./csv-step-texts";
import {fileWithLivedSteps, statesOfRuns, tellsWholeLives} from "./step-lifecycle";

export interface TableToOpen {
  file: File;
  /** The file it came from, as the user picked it. */
  picked: File;
  /** What the upload is mined with, and the part of it the user chose. */
  options: MineOptions;
  miningOptions: MineOptions | undefined;
  /** The header line, the file's first 64 KiB and its delimiter. */
  header: string;
  sample: string;
  delimiter: string;
  /** Whether a step's start and end on two rows may be read as one step. */
  joinSteps: boolean;
}

export interface ReadiedTable {
  file: File;
  picked: File;
  options: MineOptions;
  miningOptions: MineOptions | undefined;
  /** The file as picked, where its steps were put together. */
  asPicked: File | null;
}

// A table readied ahead, for the one open that comes for it: what the user says of a file later may change how it is read.
const readied = new WeakMap<File, {picked: File; key: string; table: ReadiedTable}>();

const readiedKey = ({options, miningOptions, joinSteps}: TableToOpen) => {
  const {miningRequestId: _request, ...read} = options;
  return JSON.stringify([Object.entries(read).filter(([, value]) => value !== undefined).sort(([a], [b]) => a < b ? -1 : 1), miningOptions?.lifecycleColumn, joinSteps]);
};

/** The table as it is uploaded; null once `live` says that nobody waits for it any more. */
export async function readiedTable(table: TableToOpen, live: () => boolean = () => true): Promise<ReadiedTable | null> {
  const before = readied.get(table.file);
  readied.delete(table.file);
  return before && before.picked === table.picked && before.key === readiedKey(table) ? before.table : readyTable(table, live);
}

/** The same, kept for the open that follows. */
export async function readyTableAhead(table: TableToOpen, live: () => boolean): Promise<ReadiedTable | null> {
  const result = await readyTable(table, live);
  if (result) readied.set(table.file, {picked: table.picked, key: readiedKey(table), table: result});
  return result;
}

async function readyTable(table: TableToOpen, live: () => boolean): Promise<ReadiedTable | null> {
  const {header, sample, delimiter, joinSteps} = table;
  let {file, picked, options, miningOptions} = table, asPicked: File | null = null;
  if (options.miningInputFormat === "table") return {file, picked, options, miningOptions, asPicked};
  // Round LM-C5: times written with a zone name ("10:00:00 CET") or as Unix seconds/milliseconds are text or
  // numbers to the CSV reader, so the log opened without durations (zone names only through the "Read the times as
  // dates" offer); they are written as ISO times with their offsets before the first open instead (the same
  // instants).
  const names = csvHeaderNames(header, delimiter);
  // Round LM-C170: a log opened again from its file may come with the short names its columns have on the pages.
  options = rolesInFile(options, names, !!jsonTableNote(file));
  if (miningOptions) miningOptions = rolesInFile(miningOptions, names, !!jsonTableNote(file));
  const column = options.timestampColumn ?? ["time:timestamp", "timestamp"].find(name => names.includes(name));
  const rows = csvDataRows(sample, file.size > 1 << 16, 200).map(row => csvHeaderNames(row, delimiter));
  // Round LM-C186: a step that has started and is not over yet stands at its start, wherever in the file its row is.
  const begun = column && names.includes(column) && !openEndsText(file) ? sampleStartColumn(names, rows, column, logColumnRoles(names, options).caseColumn) : null;
  if (column && begun && await endsOpen(file, delimiter, begun, column)) file = keepLeftOutColumns(file, await fileWithOpenEnds(file, delimiter, begun, column));
  if (!live()) return null;
  const rewrite = column ? timeColumnRewrite(rows, names.indexOf(column)) : null;
  if (column && rewrite) {
    file = keepLeftOutColumns(file, await fileWithTimesRead(file, delimiter, column, rewrite));
    if (!live()) return null;
  }
  // Round LM-C337: and when each step began, where it is written the same odd way.
  const began = column && names.includes(column) ? begun ?? sampleStartColumn(names, rows, column, logColumnRoles(names, options).caseColumn) : null, startRewrite = began ? timeColumnRewrite(rows, names.indexOf(began)) : null;
  if (began && startRewrite && startRewrite.kind !== "loose") {
    file = keepLeftOutColumns(file, await fileWithTimesRead(file, delimiter, began, startRewrite));
    if (!live()) return null;
  }
  const byName = logColumnRoles(names, options);
  if (column && names.includes(column)) {
    // Round LM-C107: "03.09.2025" and "03/09/2025" where no date of the file says which number is the day.
    const dated = await fileWithDatesRead(file, delimiter, {id: byName.caseColumn, time: column});
    if (!live()) return null;
    if (dated !== file) file = keepLeftOutColumns(file, dated);
  }
  // Round LM-C78: a step's "started" and "completed" (Beginn, Ende…) are written as the start and complete the readers know.
  const roles = byName, {caseColumn: id, activityColumn: step} = roles;
  let lifecycle = roles.lifecycleColumn;
  // Round LM-C333: unless some runs "failed", which may show only far down: these are the states of runs (below), and the column stays as how each ended.
  if (joinSteps && id && step && lifecycle && names.includes(lifecycle) && !keepsEveryEvent(picked) && !stepsReadTogether(picked) && runStatesOf(names, rows, {id, step, time: column ?? roles.timestampColumn ?? ""})?.state === lifecycle
    && statesOfRuns(await differentTexts(file, delimiter, names.indexOf(lifecycle)))) {
    const without = (from: MineOptions) => Object.fromEntries(Object.entries(from).filter(([key]) => key !== "lifecycleColumn")) as MineOptions;
    options = without(options);
    miningOptions &&= without(miningOptions);
    lifecycle = undefined;
  }
  if (!live()) return null;
  const words = id && step && lifecycle ? lifecycleWords(names, rows, {id, step, lifecycle}) : null;
  if (words) {
    file = keepLeftOutColumns(file, await fileWithStepMarks(file, delimiter, lifecycle!, words));
    if (!live()) return null;
  }
  // Round LM-C80: a table with its latest rows on top is turned over, so steps at the same time keep their order.
  const time = column && names.includes(column) ? column : roles.timestampColumn;
  if (id && step && time) {
    // Round LM-C88: unless a column of the table says itself which step comes first ("_SORTING", "Step no").
    const placed = await fileInTieOrder(file, delimiter, {id, step, time}) ?? await fileOldestFirst(file, delimiter, {id, step, time});
    if (!live()) return null;
    if (placed) file = keepLeftOutColumns(file, placed);
    // Round LM-C187: a table of moves says where a case was before the first one.
    const begins = !begun && !lifecycle ? await fileWithFirstStages(file, delimiter, {id, step, time, who: roles.resourceColumn}, rows) : null;
    if (!live()) return null;
    if (begins) {
      keepNewestFirst(file, begins);
      keepTieOrder(file, begins);
      file = keepLeftOutColumns(file, begins);
    }
  }
  // Round LM-C91: a step's start and end on two rows are read as one step as the log opens, with a way back to every row.
  if (joinSteps && id && step && time && lifecycle && !keepsEveryEvent(picked) && !stepsReadTogether(picked)
    && (words || startsAndEnds(names, rows, {id, step, lifecycle}) || tellsWholeLives(rows.map(row => ({id: row[names.indexOf(id)] ?? "", step: row[names.indexOf(step)] ?? "", value: row[names.indexOf(lifecycle)] ?? ""}))))) {
    // Round LM-C92: or by its whole life ("schedule", "suspend", "withdraw"), which may show only far down.
    const together = await fileWithStepsTogether(file, delimiter, {id, step, time, lifecycle}, picked, true) ?? await fileWithLivedSteps(file, delimiter, {id, step, time, lifecycle}, picked);
    if (!live()) return null;
    if (together) {
      // What the log was opened from is told by the file as picked; the log itself is the one read together.
      const choice = joinedFileChoice(picked), without = (from: MineOptions | undefined) => ({...Object.fromEntries(Object.entries(from ?? {}).filter(([key]) => key !== "lifecycleColumn")), caseColumn: id, activityColumn: step, timestampColumn: time, ...(roles.resourceColumn ? {resourceColumn: roles.resourceColumn} : {})}) as MineOptions;
      asPicked = picked;
      keepStepsTogether(together, {...stepsReadTogether(together)!, ...(miningOptions?.caseColumn ? {roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))} : {})});
      picked = file = keepLeftOutColumns(file, together);
      if (choice) rememberJoinedFile(picked, choice);
      options = without(options);
      miningOptions = without(miningOptions);
    }
  }
  // Round LM-C332: nor is a run that a scheduler writes down as queued, in progress and failed three steps.
  if (joinSteps && id && step && time && !lifecycle && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
    const states = runStatesOf(names, rows, {id, step, time});
    const runs = states && await fileWithLivedSteps(file, delimiter, {id, step, time, lifecycle: states.state, states: {run: states.run, started: begun ?? undefined}}, picked);
    if (!live()) return null;
    if (runs) {
      const choice = joinedFileChoice(picked);
      asPicked = picked;
      if (miningOptions?.caseColumn) keepStepsTogether(runs, {...stepsReadTogether(runs)!, roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))});
      picked = file = keepLeftOutColumns(file, runs);
      if (choice) rememberJoinedFile(picked, choice);
    }
  }
  // Round LM-C229: a table that keeps each version of a record says its state again whenever something else changed.
  if (joinSteps && id && step && time && !lifecycle && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
    // Round LM-C324: nor is what a table writes down of each case every month done again each time.
    const changes = keepsVersions(names, rows, {id, step}) ? await fileWithChangesOnly(file, delimiter, {id, step, time}, picked, (kept, all) => versionsReadText(step, kept, all)) : await fileWithStatesOnce(file, delimiter, {id, step, time}, picked, rows, names);
    if (!live()) return null;
    if (changes) {
      const choice = joinedFileChoice(picked);
      asPicked = picked;
      if (miningOptions?.caseColumn) keepStepsTogether(changes, {...stepsReadTogether(changes)!, roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))});
      picked = file = keepLeftOutColumns(file, changes);
      if (choice) rememberJoinedFile(picked, choice);
    }
  }
  // Round LM-C273: appointments already made (a court's hearings of the months to come) have not happened yet.
  if (joinSteps && id && step && time && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
    const happened = await fileWithoutRowsAhead(file, delimiter, {id, step, time}, picked, !!combinedLogOf(picked));
    if (!live()) return null;
    if (happened) {
      const choice = joinedFileChoice(picked);
      asPicked = picked;
      if (miningOptions?.caseColumn) keepStepsTogether(happened, {...stepsReadTogether(happened)!, roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))});
      picked = file = keepLeftOutColumns(file, happened);
      if (choice) rememberJoinedFile(picked, choice);
    }
  }
  // Round LM-C318: "Rejected" or "Hired" beside the last stage of each case is how it ended.
  if (joinSteps && id && step && time && !lifecycle && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
    const ended = await fileWithLastOutcomes(file, delimiter, {id, step, time, who: roles.resourceColumn, start: begun ?? undefined}, rows, picked);
    if (!live()) return null;
    if (ended) {
      const choice = joinedFileChoice(picked);
      asPicked = picked;
      if (miningOptions?.caseColumn) keepStepsTogether(ended, {...stepsReadTogether(ended)!, roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))});
      picked = file = keepLeftOutColumns(file, ended);
      if (choice) rememberJoinedFile(picked, choice);
    }
  }
  // Round LM-C319: the run that only encloses the others of its trace is no step of it.
  if (joinSteps && id && step && time && !lifecycle && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
    const over = begun ? null : sampleEndColumn(names, rows, time, id), start = begun ?? (over ? time : null);
    const parts = start ? await fileWithoutEnclosing(file, delimiter, {id, step, time, start, end: over ?? time}, rows, picked) : null;
    if (!live()) return null;
    if (parts) {
      const choice = joinedFileChoice(picked);
      asPicked = picked;
      if (miningOptions?.caseColumn) keepStepsTogether(parts, {...stepsReadTogether(parts)!, roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))});
      picked = file = keepLeftOutColumns(file, parts);
      if (choice) rememberJoinedFile(picked, choice);
    }
  }
  // Round LM-C331: what ran within a cluster's job is no job of its own.
  if (joinSteps && id && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
    const jobs = await fileWithoutJobParts(file, delimiter, id, rows, picked);
    if (!live()) return null;
    if (jobs) {
      const choice = joinedFileChoice(picked);
      asPicked = picked;
      if (miningOptions?.caseColumn) keepStepsTogether(jobs, {...stepsReadTogether(jobs)!, roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))});
      picked = file = keepLeftOutColumns(file, jobs);
      if (choice) rememberJoinedFile(picked, choice);
    }
  }
  // Round LM-C331: when the work came in, beside when it was begun and done, is the wait for a case's first step.
  if (joinSteps && id && step && time && begun && !lifecycle && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
    const waited = await fileWithWaitsAhead(file, delimiter, {id, step, time, who: roles.resourceColumn, start: begun}, rows, picked);
    if (!live()) return null;
    if (waited) {
      const choice = joinedFileChoice(picked);
      asPicked = picked;
      if (miningOptions?.caseColumn) keepStepsTogether(waited, {...stepsReadTogether(waited)!, roles: Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const).flatMap(role => miningOptions![role] ? [[role, miningOptions![role]!]] : []))});
      picked = file = keepLeftOutColumns(file, waited);
      if (choice) rememberJoinedFile(picked, choice);
    }
  }
  // Round LM-C170: "order.totals.grandTotal" is "grandTotal" in the log; the file as picked keeps its own names.
  const short = await fileWithShortNames(file, delimiter);
  if (!live()) return null;
  if (short) {
    file = keepLeftOutColumns(file, short.file);
    options = rolesNamed(options, short.named);
  }
  return {file, picked, options, miningOptions, asPicked};
}
