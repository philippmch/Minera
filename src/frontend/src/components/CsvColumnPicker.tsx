import { openDealsDay } from "../csv-deals";
import {columnsToCheck} from "../picker-columns";
import {Fragment, useEffect, useRef, useState} from "react";
import {csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForFile, delimiterForHeader, isDelimitedTextName, suggestCsvColumns, unresolvedCsvRoles} from "../app-logic";
import {MINE_AHEAD_FROM, type MineOptions} from "../api";
import {keepSourceNotes, shownLogName, utf8TableFile, workbookNote, workbookNoteText} from "../opened-log-file";
import {combinedLogOf} from "../combined-log";
import {stepTablesText} from "../step-tables";
import {LongNote} from "./LongNote";
import {OneCaseRead} from "./OneCaseRead";
import {callTime, callWentTo, pieceBeside} from "../csv-call-legs";
import {itemBeside} from "../csv-shifts-and-prospects";
import {carrierNamed, anotherEachRow, caseLevelDate, momentBeside, twinWithinCases, codeNameColumn, finerStep, partOfStep, reasonOfStep, statusOfStep, guessCsvRoles, kindBeside, nameBeside, looksLikeDate, machineBeside, runnerBeside, measures, neverMoves, ofItsCustomers, plannedColumnName, tellsResults, rowCodes, peopleColumn, personNamed, surelyStep, wholeCase, withoutHollow, withoutOther, doerBeside} from "../csv-column-guess";
import {stepBeside} from "../csv-step-beside";
import {COMBINED_TIMESTAMP, fileWithDateTimeColumn, joinedDayClock, looksLikeTimeOfDay, splitDateTimeColumns, type DateTimeColumns} from "../csv-date-time";
import {sampleEndColumn, sampleStartColumn, startNamed} from "../step-durations";
import {startTitle} from "../csv-step-spans";
import {amountsText, readAmounts} from "../csv-amounts";
import {closingText} from "../csv-closing";
import {mendedNote, mendedText} from "../csv-mended";
import {TextEncodingNotice} from "./TextEncodingNotice";
import {dittosText, filledDownColumns, filledDownText} from "../csv-filled-down";
import {signedDatesText} from "../csv-signed-dates";
import {sheetLayoutText} from "../sheet-layout";
import {handTimesText} from "../csv-hand-times";
import {dayRunRoles, dayRunsText} from "../csv-day-runs";
import {stepClocksText} from "../csv-step-clocks";
import {fileInRowOrder, positionColumn, ROW_ORDER} from "../csv-row-order";
import {numberedStepsText} from "../csv-numbered-steps";
import {stepsAcrossText} from "../csv-across";
import {stepsUntilText} from "../days-until";
import {fileWithOpenEnds, hasOpenEnds} from "../csv-open-ends";
import {jsonCellsText} from "../csv-json-cells";
import {unknownMarksText} from "../csv-unknown-marks";
import {dayClocksText} from "../csv-day-clocks";
import {fileWithStepLinesTogether, MOST_LINE_BYTES, sampledStepLines} from "../csv-step-lines";
import {keepStepsTogether, placeEntered, stepsReadTogether} from "../csv-step-marks";
import { plainDigitsText } from "../csv-digits";
import { versionsText } from "../csv-versions";
import { oldDatesText } from "../csv-old-dates";
import { timeRangesText } from "../csv-time-ranges";
import { delayedClocksText } from "../csv-delayed-clocks";
import { rowZonesText } from "../csv-row-zones";
import { whoseName } from "../people-tables";
import { FIRST_ROWS, personFurtherOn, rowsToGuessBy } from "../csv-guess-rows";
import {datePartsText} from "../csv-date-parts";
import {datevText} from "../csv-datev";
import {outlineText} from "../csv-outline";
import {splitNamesText} from "../csv-split-names";
import {codeGroupsText} from "../code-groups";
import {pathPartsText} from "../path-parts";
import {mailDomainsText} from "../mail-domains";
import {salesLinesText} from "../sales-lines";
import {repliesText} from "../reply-threads";
import {tripsText} from "../trips";
import {bookingsText} from "../bookings";
import {KIND_TIME, kindTimesText, withoutKindTimes} from "../kinds-time";
import {KIND_STEP, kindCodesText, withoutKindCodes} from "../kind-codes";
import {notDoneText} from "../steps-not-done";
import {platformLinesText} from "../platform-lines";
import {bedMovesText} from "../bed-moves";
import {limitsText} from "../sla-kept";
import {codeWordsText, withoutCodeWords} from "../code-words";
import {figuresOnlyText, neverSaysWhenText, noWayText, oneDayEachText} from "../figures-only";
import {blankStepsText} from "../csv-blank-steps";
import {statusRowsText} from "../csv-status-rows";
import {relativeTimesText} from "../csv-relative-times";
import {clockTimesText} from "../csv-clock-times";
import {writtenChangesText} from "../csv-written-changes";
import {runNumbersText} from "../csv-run-numbers";
import {fileCaseColumn, fileCasesText} from "../csv-file-cases";
import {jsonTableNote} from "../json-table";
import {stepTexts, stepTextsText} from "../csv-step-texts";
import {shortenedIds, shortenedIdsText} from "../csv-short-ids";
import {repeatedColumnsText, type RepeatedColumn} from "../csv-repeated";
import {dateStepColumns, timesOfRows, daysOfRows, fileWithMilestoneSteps, fileWithNumberedSteps, MILESTONE_ACTIVITY, MILESTONE_TIME, milestoneColumns, milestonePlan, milestoneText, namesOwnRows, stepByColumns, stepUnits, type MilestoneColumns, type RowsAgain} from "../csv-milestones";
import {kindOfItem} from "../open-items";
import {fileWithRowsNamed, namesBlankRows} from "../csv-no-number";
import {caseBesideText, fileWithJoinedCase, guessedCaseBeside, MOST_BESIDE} from "../csv-case-join";
import {versionAuthor, versionTime} from "../record-versions";
import {bookedOn, EACH_ROW, filledInBy, fileWithRowNumbers, measuresOnly, rowColumnOf} from "../csv-each-row";
import {casesByPause, comesBack, EACH_DAY, fileWithVisits, guessedVisits, likelyPause, newCaseText, PAUSES, pausesOffered, READ_AHEAD, readComings, WHOLE_TABLE} from "../csv-visits";
import {columnNamesProblem, fileWithColumnNames, numberedColumns} from "../csv-headerless";
import {stepPairs} from "../csv-step-pairs";
import {wholeOfTries} from "../csv-tries";
import {columnDurationUnits, fileWithStepDurations, stepDurationColumns, stepDurationText, type StepDurationChoice} from "../csv-step-duration";
import {fileWithStatusSteps, STATUS_ACTIVITY, statusNames, statusPlan, statusTimes, statusTimesText, type StatusTimes} from "../csv-status-times";
import {activityJoinText, carriedFieldsText, longTextFields, changeLogColumns, fileWithJoinedActivity, joinedName, rememberJoinedFile, slashDatesDayFirst, type ActivityJoin, type ChangeLogColumns, type JoinedFileChoice} from "../csv-activity-join";

/** A skipped title line as read: its cells without the empty ones ("Ticket export;;;" reads "Ticket export"), cut at 80 characters. */
const skippedText = (line: string) => {
  const text = line.split(/[,;\t|]/).map(cell => cell.trim().replace(/^"|"$/g, "")).filter(Boolean).join(" ");
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
};

/**
 * Round LM-C6: what became of a row of group titles above the names ("The
 * group titles above the header (“Planned”, “Actual”) were left out; the
 * names repeated under them now carry their group: “Planned Start”, ...").
 */
export function groupHeaderText(groups: readonly string[], renamed: readonly string[]): string {
  const list = (items: readonly string[]) => items.map(item => `“${skippedText(item)}”`).join(", ");
  const titles = groups.length === 1 ? `The group title above the header (${list(groups)}) was left out` : `The group titles above the header (${list(groups)}) were left out`;
  if (!renamed.length) return `${titles}; the row below names the columns.`;
  return `${titles}; the names repeated under ${groups.length === 1 ? "it" : "them"} now carry ${groups.length === 1 ? "it" : "their group"}: ${list(renamed.slice(0, 6))}${renamed.length > 6 ? " …" : ""}.`;
}

/** The columns a joined timestamp is made of (round LM-C38: with its start pair's, once each). */
export const joinedColumns = (split: DateTimeColumns): string[] =>
  [...new Set([split.date, split.time, ...(split.start ? [split.start.date, split.start.time] : [])])];

/**
 * Round LM-C38: what the picker says of a joined timestamp: "The dates in Datum and the times in Uhrzeit are joined
 * into one timestamp, “Datum Uhrzeit”, which takes their place.", and with a start pair the start's join too.
 */
export function joinedTimestampText(split: DateTimeColumns): string {
  if (!split.start) return `The dates in ${split.date} and the times in ${split.time} are joined into one timestamp, “${split.name}”, which takes their place.`;
  if (split.start.date === split.date) return `The times in ${split.start.time} and ${split.time} are each joined with the date in ${split.date}: “${split.name}” is the timestamp (when each step ended) and “${split.start.name}” when it started, so Timing shows how long each step took; an end before its start is taken as the next day.`;
  return `${split.date} + ${split.time} are joined into the timestamp “${split.name}” (when each step ended) and ${split.start.date} + ${split.start.time} into “${split.start.name}” (when it started), so Timing shows how long each step took.`;
}

/** Round LM-C39: what the picker says of a start column beside the timestamp. */
export const startTimestampText = (start: string, end: string) =>
  `“${start}” is read as when each step started and “${end}” as when it ended, so Timing shows how long each step took.`;

/** Round LM-C39: what the picker says when the timestamp picked is the steps' start and another column their end. */
export const endTimestampText = (start: string, end: string) =>
  `“${start}” holds when each step started and “${end}” when it ended: with “${end}” as the timestamp, Timing shows how long each step took and the waits between steps.`;

/** The roles a CSV column can play when a log is opened, required ones first. */
export const CSV_PICKER_ROLES = [
  {key: "caseColumn", label: "Case", hint: "groups the events of one case (order, ticket, patient)", required: true, native: ["case_id", "case:concept:name"]},
  {key: "activityColumn", label: "Activity", hint: "what happened", required: true, native: ["activity", "concept:name"]},
  {key: "timestampColumn", label: "Timestamp", hint: "when it happened", required: true, native: ["timestamp", "time:timestamp"]},
  {key: "resourceColumn", label: "Resource", hint: "who did it (optional)", required: false, native: ["resource", "org:resource"]},
  {key: "lifecycleColumn", label: "Lifecycle", hint: "start or complete of a step (optional)", required: false, native: ["lifecycle", "lifecycle:transition"]},
] as const;
export type CsvPickerRole = typeof CSV_PICKER_ROLES[number]["key"];

export interface CsvPreview {names: string[]; rows: string[][]; delimiter: string | undefined;}

/** The header names, the first data rows and the delimiter of a CSV or TSV text sample. */
export function csvPreview(name: string, sample: string, truncated: boolean, rowCount = 5): CsvPreview | null {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const delimiter = delimiterForHeader(name, header, csvDataRows(sample, truncated)) ?? delimiterForFile(name);
  const names = csvHeaderNames(header, delimiter ?? ",");
  return {names, delimiter, rows: csvDataRows(sample, truncated, rowCount).map(row => csvHeaderNames(row, delimiter ?? ","))};
}

/** The column picked for each role at first: names other tools use (suggestCsvColumns), then the importer's own names. */
export function initialCsvRoles(names: readonly string[]): Partial<Record<CsvPickerRole, string>> {
  const suggested = suggestCsvColumns(names), picked: Partial<Record<CsvPickerRole, string>> = {};
  for (const role of CSV_PICKER_ROLES) {
    const column = suggested[role.key] ?? role.native.find(name => names.includes(name));
    if (column !== undefined) picked[role.key] = column;
  }
  return picked;
}

/** The mining options that open the CSV with the picked columns, or the reason it cannot open yet. */
export function csvPickerOptions(picked: Partial<Record<CsvPickerRole, string>>, delimiter: string | undefined, split: DateTimeColumns | null = null): {options: MineOptions} | {missing: string} {
  const missing = CSV_PICKER_ROLES.filter(role => role.required && !picked[role.key]).map(role => role.label.toLowerCase());
  if (missing.length) return {missing: `Choose the ${missing.join(", ").replace(/, ([^,]*)$/, " and $1")} column${missing.length > 1 ? "s" : ""}.`};
  const used = CSV_PICKER_ROLES.flatMap(role => picked[role.key] === COMBINED_TIMESTAMP && split ? joinedColumns(split) : [picked[role.key]]).filter((value): value is string => !!value);
  if (new Set(used).size !== used.length) return {missing: "Each column can play one role only."};
  const options: MineOptions = {delimiter};
  for (const role of CSV_PICKER_ROLES) if (picked[role.key]) options[role.key] = picked[role.key];
  return {options};
}

/**
 * The first thing Source inspector shows for a CSV or TSV file: one menu per role listing the file's own column names
 * (preselected where a name is recognized), a few rows of the file to pick from, and a button that opens the log.
 */
/** The roles picked at first: recognized names (initialCsvRoles), then guesses from the values of up to 200 rows for the rest. */
/** A date column and a time-of-day column (splitDateTimeColumns) are picked together as the timestamp. */
/** Rows to tell by, how few moments a file is written in, and how many more the rows' own column has. */
const WRITTEN_ROWS = 50, WRITTEN_AT = 3, OWN_MOMENTS = 10;
/** Round LM-C312: the column of times to go by where the one picked holds the moment the file was written, two or three where it was in parts; else undefined. */
export function notWhenWritten(names: readonly string[], rows: readonly string[][], time: string | undefined): string | undefined {
  const at = time === undefined ? -1 : names.indexOf(time);
  if (at < 0 || rows.length < WRITTEN_ROWS) return undefined;
  const moments = (index: number) => new Set(rows.map(row => (row[index] ?? "").trim()).filter(Boolean)).size, own = moments(at);
  if (own > WRITTEN_AT) return undefined;
  const others = names.filter((name, index) => index !== at && !plannedColumnName(name) && moments(index) >= own * OWN_MOMENTS && rows.every(row => looksLikeDate((row[index] ?? "").trim())));
  // Of several the last, as the one that says when a row was over is the time of its step.
  return others.at(-1);
}

/** The id that all releases of one tender share (the Open Contracting standard). */
const CONTRACTING_ID = /^ocid$/i;

export function guessedCsvRoles(names: readonly string[], rows: readonly string[][], sentences?: string): Partial<Record<CsvPickerRole, string>> {
  // Round LM-C311: rows of several kinds, whose times stand in one column now (kinds-time.ts): the kind is what happened, unless a column names it surely.
  const kinds = withoutKindTimes(names, rows);
  if (kinds) {
    const own = guessedCsvRoles(kinds.names, kinds.rows, sentences), step = own.activityColumn !== undefined && surelyStep(own.activityColumn) || own.caseColumn === kinds.kind ? own.activityColumn : kinds.kind;
    return {...(own.caseColumn === undefined ? {} : {caseColumn: own.caseColumn}), ...(own.resourceColumn === undefined ? {} : {resourceColumn: own.resourceColumn}), ...(step === undefined ? {} : {activityColumn: step}), timestampColumn: KIND_TIME};
  }
  // Round LM-C314: nor is what each kind of event writes into a column of its own (kind-codes.ts).
  const coded = withoutKindCodes(names, rows);
  if (coded) {
    const {caseColumn, resourceColumn, timestampColumn} = guessedCsvRoles(coded.names, coded.rows, sentences);
    return {...(caseColumn === undefined ? {} : {caseColumn}), ...(resourceColumn === undefined ? {} : {resourceColumn}), ...(timestampColumn === undefined ? {} : {timestampColumn}), activityColumn: KIND_STEP};
  }
  // Round LM-C315: codes known the world over stand in words in a column of their own (code-words.ts), the step.
  const worded = withoutCodeWords(names, rows);
  if (worded) {
    const own = guessedCsvRoles(worded.names, worded.rows, sentences);
    if (own.activityColumn === worded.code) return {...own, activityColumn: worded.words};
    // Something else was taken for the step, or the code for the case: the others are told without it.
    const without = worded.names.flatMap((name, at) => name === worded.code || anotherEachRow(worded.rows, at) && !worded.rows.every(row => looksLikeDate((row[at] ?? "").trim()) || looksLikeTimeOfDay((row[at] ?? "").trim())) ? [] : [at]);
    const {caseColumn, resourceColumn, timestampColumn} = guessedCsvRoles(without.map(at => worded.names[at]), worded.rows.map(row => without.map(at => row[at] ?? "")), sentences);
    const whole = names.find(name => CONTRACTING_ID.test(name)) ?? caseColumn;
    return {...(whole === undefined ? {} : {caseColumn: whole}), ...(resourceColumn === undefined ? {} : {resourceColumn}), ...(timestampColumn === undefined ? {} : {timestampColumn}), activityColumn: worded.words};
  }
  const named = withoutOther(withoutHollow(initialCsvRoles(names), names, rows), names, rows), guessed = guessCsvRoles(names, rows, sentences), picked: Partial<Record<CsvPickerRole, string>> = {...named};
  const whole = wholeCase(names, rows, named.caseColumn);
  if (whole && !Object.values(named).includes(whole)) picked.caseColumn = whole;
  const split = splitDateTimeColumns(names, rows);
  if (split && (!picked.timestampColumn || joinedColumns(split).includes(picked.timestampColumn))) picked.timestampColumn = momentBeside(names, rows, joinedColumns(split), picked.caseColumn ?? guessed.caseColumn) ?? COMBINED_TIMESTAMP;
  // Round LM-C134: a login by its usual name ("Username") whose events the table lists is the case, not who did them.
  if (!picked.caseColumn && guessed.caseColumn !== undefined && guessed.caseColumn === picked.resourceColumn) { picked.caseColumn = guessed.caseColumn; delete picked.resourceColumn; }
  const used = new Set(Object.values(picked));
  if (picked.timestampColumn === COMBINED_TIMESTAMP && split) for (const column of joinedColumns(split)) used.add(column);
  for (const role of CSV_PICKER_ROLES) {
    const column = guessed[role.key];
    if (!picked[role.key] && column !== undefined && !used.has(column)) { picked[role.key] = column; used.add(column); }
  }
  // Round LM-C68: a step column by its name that never changes ("Action": "updateCard") gives way to one that does.
  // Round LM-C92: so does one of results ("Access Granted" beside the door).
  const activityAt = named.activityColumn === undefined ? -1 : names.indexOf(named.activityColumn);
  if (activityAt >= 0 && guessed.activityColumn && guessed.activityColumn !== named.activityColumn && (rowCodes(rows, activityAt) || tellsResults(rows, activityAt) || stepBeside(names, rows, named.activityColumn, picked.caseColumn) !== undefined || kindBeside(names, rows, activityAt, picked.caseColumn ? names.indexOf(picked.caseColumn) : -1) !== undefined || neverMoves(rows, activityAt, picked.caseColumn ? names.indexOf(picked.caseColumn) : -1))) picked.activityColumn = guessed.activityColumn;
  // Round LM-C66: steps written as codes go by the column that names them.
  picked.activityColumn = codeNameColumn(names, rows, picked.activityColumn, [...used]) ?? picked.activityColumn;
  // Round LM-C306: "in_transit" four times in a row is what the message beside it says.
  const finer = finerStep(names, rows, picked.activityColumn, picked.caseColumn ?? guessed.caseColumn);
  if (finer !== null && !used.has(finer)) picked.activityColumn = finer;
  if (picked.activityColumn === undefined) delete picked.activityColumn;
  // Round LM-C82: ids Excel shortened look alike, so the status was taken for the case and the ids for the steps.
  if (picked.activityColumn && picked.caseColumn && !named.caseColumn && shortenedIds(names, rows).some(({column}) => column === picked.activityColumn)) [picked.caseColumn, picked.activityColumn] = [picked.activityColumn, picked.caseColumn];
  // Round LM-C242: nor is a project the case where the log says which to-do of it each step was done to.
  // Round LM-C244: nor an order of ten pieces where each of them has its own way through the line.
  picked.caseColumn = itemBeside(names, rows, picked.caseColumn, picked.activityColumn) ?? pieceBeside(names, rows, picked.caseColumn) ?? picked.caseColumn;
  if (picked.caseColumn === undefined) delete picked.caseColumn;
  // Round LM-C244: the legs of a call go by where it went, not by "Answered" or their number.
  const went = callWentTo(names, rows, picked.caseColumn, picked.activityColumn);
  if (went) { picked.activityColumn = went.place; if (went.agent && picked.resourceColumn === undefined || picked.resourceColumn === went.place) picked.resourceColumn = went.agent; }
  // Round LM-C378: "ENTER" and "EXIT" are the start and the end of being at the place beside them, which is the step.
  const place = picked.lifecycleColumn === undefined ? placeEntered(names, rows, picked.caseColumn, picked.activityColumn) : null;
  if (place !== null) { picked.lifecycleColumn = picked.activityColumn; picked.activityColumn = place; if (picked.resourceColumn === place) delete picked.resourceColumn; }
  // Round LM-C117: whom a request is about ("Employee") gives way to who did its steps ("Action By").
  picked.resourceColumn = runnerBeside(names, rows, picked) ?? doerBeside(names, rows, picked) ?? picked.resourceColumn ?? nameBeside(names, rows, picked) ?? machineBeside(names, rows, picked) ?? undefined;
  // Round LM-C210: nor is it the customer a case is of.
  if (picked.resourceColumn === undefined || ofItsCustomers(names, rows, picked)) delete picked.resourceColumn;
  // Round LM-C97: a ledger's "Vorgang" ("Zahlung verbucht") beside its "Beleg" ("RE-3000") is what happened, not to what.
  if (picked.activityColumn && picked.caseColumn && /^(?:vorgang|prozess|process|operation)$/i.test(picked.caseColumn.trim())) {
    const seen = [picked.caseColumn, picked.activityColumn].map((name) => { const at = names.indexOf(name), cells = rows.map(row => (row[at] ?? "").trim()).filter(Boolean); return {cells, distinct: new Set(cells).size}; });
    if (3 * seen[0].distinct <= seen[1].distinct && !seen[0].cells.some(cell => /\d/.test(cell)) && seen[1].cells.every(cell => /\d/.test(cell))) [picked.caseColumn, picked.activityColumn] = [picked.activityColumn, picked.caseColumn];
  }
  // Round LM-C98: a task's "Close Date" beside its "Create Date" (claims systems): the row is the task done, begun when it was made.
  const made = picked.timestampColumn, caseAt = picked.caseColumn ? names.indexOf(picked.caseColumn) : -1;
  if (made && !named.timestampColumn && /creat|open|activat|assign/i.test(made) && !milestoneColumns(names, rows)?.caseColumn) picked.timestampColumn = names.find((name, at) => name !== made && /(?:^|[^a-z])(?:clos|complet|finish|resolv|approv|decision|decided)/i.test(name) && !plannedColumnName(name) && !openDealsDay(names, rows, name) && !(caseAt >= 0 && caseLevelDate(rows, caseAt, at)) &&
    2 * rows.filter(row => (row[at] ?? "").trim() !== "").length >= rows.length && sampleStartColumn(names, rows, name, picked.caseColumn) === made) ?? made;
  // Round LM-C134: "StartTime" is a usual name for the time and "StopTime" is none, so steps with both opened without how long they took.
  const until = picked.timestampColumn === undefined || picked.timestampColumn === COMBINED_TIMESTAMP || milestoneColumns(names, rows)?.caseColumn ? null : sampleEndColumn(names, rows, picked.timestampColumn, picked.caseColumn);
  // Round LM-C140: nor is a booking's "Check-In" the end of what was recorded as "Created At": it stays the same through each case.
  if (until !== null && !(caseAt >= 0 && caseLevelDate(rows, caseAt, names.indexOf(until))) && !plannedColumnName(until) && !openDealsDay(names, rows, until) && !Object.values(picked).includes(until) && 2 * rows.filter(row => (row[names.indexOf(until)] ?? "").trim() !== "").length >= rows.length) picked.timestampColumn = until;
  // Round LM-C244: nor is a call over when it is answered.
  picked.timestampColumn = callTime(names, rows, picked.timestampColumn) ?? picked.timestampColumn;
  // Round LM-C148: of two columns of one name ("status" and "status (2)" of a query over orders and their history) the one that changes within the cases tells their steps.
  if (picked.caseColumn) for (const role of ["activityColumn", "timestampColumn", "resourceColumn"] as const) picked[role] &&= twinWithinCases(names, rows, picked[role]!, names.indexOf(picked.caseColumn));
  // Round LM-C312: when the file was written ("timestamp", the same on every row) is not when each row happened.
  picked.timestampColumn = notWhenWritten(names, rows, picked.timestampColumn) ?? picked.timestampColumn;
  // Round LM-C71: app analytics (Amplitude's "user_id" beside "device_id" and "session_id"): the user is the case, not who did it.
  if (picked.resourceColumn && picked.caseColumn && /^(?:device|session|anonymous)[ _]?id$/i.test(picked.caseColumn) && /^user[ _]?id$/i.test(picked.resourceColumn)) {
    const user = names.indexOf(picked.resourceColumn);
    if (rows.filter(row => (row[user] ?? "").trim() !== "").length >= rows.length * 0.95) { picked.caseColumn = picked.resourceColumn; delete picked.resourceColumn; }
  }
  // Round LM-C229: a version of a record holds from "ValidFrom" on; nobody worked on it until "ValidTo".
  picked.timestampColumn = versionTime(names, picked) ?? picked.timestampColumn;
  if (picked.timestampColumn === undefined) delete picked.timestampColumn;
  picked.resourceColumn = signerOf(names, rows, picked) ?? picked.resourceColumn;
  if (picked.resourceColumn === undefined) delete picked.resourceColumn;
  const author = versionAuthor(names, picked);
  if (author) picked.resourceColumn = author;
  const called = nameOfId(names, rows, picked);
  if (called) picked.resourceColumn = called;
  // Round LM-C324: a permit refused and asked for again under the next number is one piece of work.
  const tried = wholeOfTries(names, rows, picked.caseColumn);
  if (tried && !Object.values(picked).includes(tried)) picked.caseColumn = tried;
  return picked;
}
/** Round LM-C315: "buyer.name" ("Ministry of Health") beside "buyer.id" ("GB-GOR-1"), "agent_name" beside "agent_id": the same people, by the names one knows them by. */
export function nameOfId(names: readonly string[], rows: readonly string[][], {resourceColumn: who, ...others}: Partial<Record<CsvPickerRole, string>>): string | undefined {
  const [, stem, gap] = /^(.*?)([._ -]?)(?:id|key)$/i.exec(who?.trim() ?? "") ?? [], at = names.indexOf(who ?? "");
  if (!stem || at < 0) return undefined;
  const taken = new Set(Object.values(others)), ends = ["name", "displayname", "display_name", "fullname", "full_name", "label"];
  return names.find((name, index) => {
    const own = name.trim().toLowerCase();
    if (taken.has(name) || !ends.some(end => own === `${stem}${gap}${end}`.toLowerCase())) return false;
    const called = new Map<string, string>(), ids = new Map<string, string>();
    return rows.some(row => (row[index] ?? "").trim()) && rows.every(row => { const id = (row[at] ?? "").trim(), text = (row[index] ?? "").trim(); if (!id !== !text) return false; if ((called.get(id) ?? text) !== text || (ids.get(text) ?? id) !== id) return false; called.set(id, text); ids.set(text, id); return true; });
  });
}
/**
 * Round LM-C308: "sys_updated_by" did what is dated "sys_updated_at", not "sys_created_by" or whom the ticket was assigned to:
 * ServiceNow's incidents opened with who had opened them for who did every step.
 */
function signerOf(names: readonly string[], rows: readonly string[][], {timestampColumn: time, resourceColumn: who, activityColumn: step, caseColumn: of}: Partial<Record<CsvPickerRole, string>>): string | undefined {
  const stem = time === undefined ? null : /^(.*[a-z]{3,}ed)[ _]?(?:at|on|date|time|datetime)$/i.exec(time.trim())?.[1].toLowerCase();
  if (!stem || who !== undefined && !/(?:^|[ _])(?:by|to)$/i.test(who.trim())) return undefined;
  const by = names.findIndex(name => name !== step && name !== of && name.trim().toLowerCase().replace(/[ _]?by$/, "") === stem && /by$/i.test(name.trim()));
  return by >= 0 && 2 * rows.filter(row => (row[by] ?? "").trim()).length >= rows.length ? names[by] : undefined;
}
/**
 * Round LM-C210: what is said of a chosen step column that holds another value on nearly every row, with the column the
 * guess takes for the step where that is a better one; null where the column's values come back.
 */
export function stepEachRowText(names: readonly string[], rows: readonly string[][], step: string, caseColumn?: string): string | null {
  const at = names.indexOf(step);
  if (at < 0 || !anotherEachRow(rows, at)) return null;
  const better = guessedCsvRoles(names, rows).activityColumn;
  const named = better !== undefined && better !== step && better !== caseColumn && names.includes(better) && !anotherEachRow(rows, names.indexOf(better));
  return `“${step}” has another value on nearly every row, and each would become a step of its own. Choose the column that says what happened${named ? `, such as “${better}”` : ""}.`;
}

/** Round LM-C99: the guessed roles; where each file is a case, `byFile` (its name's column) is the case whatever else comes back. */
export function rolesByFile(names: readonly string[], rows: readonly string[][], byFile: string | undefined, sentences?: string): Partial<Record<CsvPickerRole, string>> {
  if (byFile === undefined || !names.includes(byFile)) return guessedCsvRoles(names, rows, sentences);
  return {...guessedCsvRoles(names.map(name => name === byFile ? "case_id" : name === "case_id" ? "case_id " : name), rows, sentences), caseColumn: byFile};
}

/**
 * Round LM-C29: the roles of a log whose last columns were added from tables that describe its cases (a customer's
 * name is no activity, a case's order date no event time): guessed from the event table's own `own` columns only,
 * the roles none of them plays left empty.
 */
export function ownColumnRoles(names: readonly string[], rows: readonly string[][], own: number, byFile?: string): Partial<Record<CsvPickerRole, string>> {
  const guessed = rolesByFile(names.slice(0, own), rows.map(row => row.slice(0, own)), byFile);
  // Round LM-C121: but what the steps' codes mean ("S10", "Received"), from the sheet that lists them, names the steps.
  // Round LM-C225: one text for each code, not a claim's number, which comes back as the codes do.
  const step = guessed.activityColumn === undefined ? -1 : names.indexOf(guessed.activityColumn);
  const meant = step < 0 ? undefined : names.slice(own).find((_, at) => codeNameColumn(["code", "text"], rows.map(row => [row[step] ?? "", row[own + at] ?? ""]), "code") !== undefined);
  if (meant !== undefined) guessed.activityColumn = meant;
  // Round LM-C224: numbers alone say nothing of a person ("author_id" 17); with the names the list of users gave them they do.
  if (guessed.resourceColumn === undefined) {
    const named = names.slice(0, own).map(name => { const who = whoseName(name); return names.findIndex((other, at) => at >= own && (other === who || other === `${who} name`)); });
    // Who approved the last step did not do the others.
    const filled = named.map(at => at < 0 ? 0 : rows.filter(row => (row[at] ?? "").trim()).length), least = Math.max(...filled) / 2;
    named.forEach((_, at) => { if (filled[at] < least) named[at] = -1; });
    if (named.some(at => at >= 0)) {
      const who = rolesByFile(names.slice(0, own), rows.map(row => row.slice(0, own).map((cell, at) => named[at] >= 0 ? row[named[at]] ?? "" : filled[at] ? "" : cell)), byFile).resourceColumn, at = who === undefined ? -1 : named[names.indexOf(who)];
      if (at >= 0) guessed.resourceColumn = names[at];
    }
  }
  if (guessed.resourceColumn !== undefined) guessed.resourceColumn = namesOfPeople(names, rows, own, names.indexOf(guessed.resourceColumn)) ?? guessed.resourceColumn;
  return Object.fromEntries(CSV_PICKER_ROLES.map(role => [role.key, guessed[role.key] ?? ""]));
}

/** Round LM-C223: "A07" did a ticket's steps, and the list of agents opened with it calls that one Kim: the added column that has one name for each number, and no two numbers under one name. */
function namesOfPeople(names: readonly string[], rows: readonly string[][], own: number, who: number): string | undefined {
  const ids = rows.map(row => (row[who] ?? "").trim());
  if (who < 0 || !ids.some(Boolean) || ids.some(id => id && !/\d/.test(id))) return undefined;
  return names.slice(own).find((name, at) => {
    if (!/(?:^|[^a-z])(?:name|nom|nombre|nome|naam|navn|namn|login)$/i.test(name.trim().replace(/([a-z])([A-Z])/g, "$1 $2")) && !personNamed(name)) return false;
    const called = new Map<string, string>();
    for (const [index, row] of rows.entries()) {
      const id = ids[index], text = (row[own + at] ?? "").trim();
      if (!id) continue;
      if (!text || /\d/.test(text.replace(/(\p{L}) \([^()]*\)$/u, "$1")) || (called.get(id) ?? text) !== text) return false;
      called.set(id, text);
    }
    return called.size > 1 && new Set(called.values()).size === called.size;
  });
}

/** Round LM-C12: the roles to start from: those named in `initial` as given ("" for none), the others guessed. */
export function startingCsvRoles(guessed: Partial<Record<CsvPickerRole, string>>, initial?: Partial<Record<CsvPickerRole, string>>, names: readonly string[] = []): Partial<Record<CsvPickerRole, string>> {
  if (!initial) return guessed;
  const picked: Partial<Record<CsvPickerRole, string>> = {};
  for (const role of CSV_PICKER_ROLES) {
    const value = role.key in initial ? initial[role.key] : guessed[role.key];
    if (value && (names.length === 0 || names.includes(value) || value === COMBINED_TIMESTAMP || value === MILESTONE_ACTIVITY || value === MILESTONE_TIME || value === WHOLE_TABLE || value === EACH_ROW || value === STATUS_ACTIVITY || value === ROW_ORDER)) picked[role.key] = value;
  }
  return picked;
}

/** Round LM-C82: whether no column holds dates or is named for a time (one that is may hold times written in a way not known here). */
const noTimes = (names: readonly string[], rows: readonly string[][]): boolean => rows.length > 0 && names.every((name, at) =>
  !/time|date|zeit|datum|fecha|hora|heure|(?:^|[^a-z])(?:at|on|am|ts|when|day|tag|week|woche|month|monat|year|jahr)$/i.test(name.trim()) && rows.filter(row => looksLikeDate((row[at] ?? "").trim())).length < Math.max(1, rows.length * 0.2));

/** Round LM-C312: whether the only column named for a time holds the year, or a month or weekday, and no more. */
const PERIOD = /^(?:year|jahr|month|monat|week|woche|day ?of ?week|weekday|quarter)$/i;
const yearsAlone = (names: readonly string[], rows: readonly string[][]): boolean => { const kept = names.flatMap((name, at) => PERIOD.test(name.trim()) ? [] : [at]); return kept.length < names.length && noTimes(kept.map(at => names[at]), rows.map(row => kept.map(at => row[at] ?? ""))); };

const casesText = (count: number) => `${count.toLocaleString("en-US")} case${count === 1 ? "" : "s"}`;

/**
 * Round LM-C219: who did the steps that have nobody of their own. "Requested by" is who requested it: of a legal team's list it had
 * done the whole of each request, and the column "Lawyer" stood unread beside it.
 */
export function whoDidTheRest(names: readonly string[], rows: readonly string[][], table: Pick<MilestoneColumns, "caseColumn" | "dates">, guessed: string | undefined): string | undefined {
  if (guessed === undefined) return undefined;
  const steps = table.dates.filter(date => date.step && !date.notes).map(date => date.name), own = stepByColumns(names, rows, steps, [table.caseColumn ?? ""]);
  if (!own.includes(guessed) || own.every(name => name !== null)) return guessed;
  return peopleColumn(names, rows, [table.caseColumn ?? undefined, ...own.map(name => name ?? undefined)]);
}
/** Round LM-C338: a shop's orders were "done by" their carrier from the purchase on: of a list with one row a case it does a step of it, not the whole. */
export const ofOneStep = (guessed: string | undefined, caseColumn: string | null): boolean => guessed !== undefined && guessed !== caseColumn && carrierNamed(guessed);
/** Round LM-C72: who the steps are read as done by: "Opened by opened_by; the others by Team". */
export function stepByText(steps: ReadonlyArray<{name: string; by?: string}>, resource?: string): string {
  const own = steps.filter(step => step.by), others = steps.length - own.length;
  if (!own.length) return resource ? `every step by ${resource}` : "not known: pick a resource, or a column for each step";
  return `${own.map(step => `${step.name} by ${step.by}`).join(", ")}${resource && others ? `; the other${others === 1 ? "" : "s"} by ${resource}` : ""}`;
}

/** A table as its columns were chosen: columns joined, steps read from dates and so on written into the file. */
export interface PreparedTable {file: File; options: MineOptions}
/** How long the choices stand before a big table is read ahead with them. */
const AHEAD_AFTER_MS = 600;

/** Round LM-C222: the columns that tell a case together with the one picked: a menu more once one is chosen. */
function CaseBeside({names, chosen, label, onChange}: {names: readonly string[]; chosen: readonly string[]; label: (name: string) => string; onChange: (columns: readonly string[]) => void}) {
  return <div className={chosen.length ? "filters-field csv-case-join" : "filters-field csv-case-join csv-seldom"}><span>Case joined with</span>
    {[...chosen, ...(chosen.length < MOST_BESIDE ? [""] : [])].map((picked, at) => (at === 0 || picked || chosen.length === at) && <select key={at} aria-label={at ? "and with" : "Case joined with"} value={picked} onChange={event => onChange([...chosen.slice(0, at), ...(event.target.value ? [event.target.value] : []), ...chosen.slice(at + 1)])}>
      <option value="">{at ? "and no other" : "None"}</option>
      {names.filter(name => name === picked || !chosen.includes(name)).map(name => <option key={name} value={name}>{label(name)}</option>)}
    </select>)}<small>where one column does not name the case alone (a site and its ticket number)</small></div>;
}

export function CsvColumnPicker({before, auto = false, file, disabled, onOpen: onOpenFile, onAhead, onCancel, onReadAs, guessed = false, asBefore = false, again = true, skippedLines = [], closing = [], groupTitles, repeated = [], initial, initialJoin, initialSteps, initialStepBy, initialStepsApart = false, initialNamesTogether = false, initialTook, initialStatuses, initialPause, initialCaseWith}: {file: File; disabled: boolean; onOpen: (file: File, options: MineOptions) => void; onCancel?: () => void; guessed?: boolean;
  /** Round MW: a big table's choices have stood for a moment: it can be read ahead, as `prepare` gives it. */
  onAhead?: (prepare: () => Promise<PreparedTable>) => void;
  /** Round LM-C76: the log these columns were chosen on before; `auto`: this one has the same and opens by itself. */
  before?: string; auto?: boolean;
  /** Round LM-C67: the starting columns are those of the log this one is to be compared with. */
  asBefore?: boolean;
  /** Round LM-C75: `initial` holds the columns of the open log (false: columns a joined table is known to have). */
  again?: boolean;
  /** Round LM-C64: how long each step took, as the log was opened with (null: not read). */
  initialTook?: StepDurationChoice | null;
  /** Round LM-C64: the status columns read as steps, as the log was opened with. */
  initialStatuses?: readonly string[];
  /** Round LM-C93: the pause after which a new case starts, as the log was opened with. */
  initialPause?: number;
  /** Round LM-C222: the columns read together with the case column, as the log was opened with. */
  initialCaseWith?: readonly string[];
  /** Round LM-C59: the date columns read as steps, as the log was opened with. */
  initialSteps?: readonly string[];
  /** Round LM-C84: opens the file with its text read in another encoding. */
  onReadAs?: (file: File) => void;
  /** Round LM-C60: who did each step, from its own column, as the log was opened with (empty: the resource picked for all). */
  initialStepBy?: Readonly<Record<string, string>>;
  /** Round LM-C62: a step's start and end column read as two steps, as the log was opened with. */
  initialStepsApart?: boolean;
  /** Round LM-C194: the rows of one name are one case, whenever they begin. */
  initialNamesTogether?: boolean;
  /** Round LM-C58: the activity's second column, the field read alone and the fields carried, as the log was opened with. */
  initialJoin?: JoinedFileChoice["join"];
  /** Round LM-C12: the columns to start from (an open log's, when they are chosen again). */
  initial?: Partial<Record<CsvPickerRole, string>>;
  /** Round LM-C5: the title lines found above the header and left out. */
  skippedLines?: readonly string[];
  /** Round LM-C125: the lines under the table, left out as well. */
  closing?: readonly string[];
  /** Round LM-C6: the group titles found above the names and left out, and the names that now carry them. */
  groupTitles?: {groups: readonly string[]; renamed: readonly string[]};
  /** Round LM-C60: the names the header gave several columns, read as one. */
  repeated?: readonly RepeatedColumn[]}) {
  const [preview, setPreview] = useState<CsvPreview | null>(null), [picked, setPicked] = useState<Partial<Record<CsvPickerRole, string>>>({});
  // Round LM-C295: the file whose columns have been guessed; until then the choices are empty and nothing of them is said.
  const [guessedFor, setGuessedFor] = useState<File | null>(null), ready = guessedFor === file, [moreRoles, setMoreRoles] = useState(false);
  const [split, setSplit] = useState<DateTimeColumns | null>(null), [joining, setJoining] = useState<string | null>(null), [readying, setReadying] = useState(false);
  // Round LM-C39: the sampled rows, to say which column Timing reads as each step's start.
  // Round LM-C133: whether the rows of one step are read together; undefined: where they are the items of an order.
  const [linesTogether, setLinesTogether] = useState<boolean>();
  const [sampleRows, setSampleRows] = useState<string[][]>([]);
  // Round LM-C57: the activity joined from a second column, and (a change history) one field's changes alone.
  const [second, setSecond] = useState<string | undefined>(undefined), [only, setOnly] = useState<string | undefined>(undefined);
  const [changeLog, setChangeLog] = useState<ChangeLogColumns | null>(null);
  // Round LM-C58: with one field read alone, the other fields kept at each of its changes.
  const [carry, setCarry] = useState(true);
  // Round LM-C59: other fields' changes read as steps beside the one read alone (a status with its reassignments).
  const [also, setAlso] = useState<string[]>([]);
  // Round LM-C59: a table of one row per case with a date column per milestone, and the date columns read as steps.
  const [milestones, setMilestones] = useState<MilestoneColumns | null>(null), [stepColumns, setStepColumns] = useState<string[]>([]);
  // Round LM-C60: each step's resource from its own column ("opened_by" for "opened_at", "Reporter" for "Created").
  const [ownBy, setOwnBy] = useState(initialStepBy ? Object.keys(initialStepBy).length > 0 : true);
  // Round LM-C72: or from the column picked for it ("": the resource picked), and names for numbered columns.
  const [chosenBy, setChosenBy] = useState<Readonly<Record<string, string>>>(initialStepBy ?? {});
  const [columnNames, setColumnNames] = useState<Readonly<Record<string, string>>>({});
  // Round LM-C62: "Picking Start" and "Picking End" read as one step, "Picking", with how long it took.
  const [apart, setApart] = useState(initialStepsApart), [namesTogether, setNamesTogether] = useState(initialNamesTogether);
  // Round LM-C64: a duration column read as the step's missing end or start (undefined: as found, null: not read), and
  // the time spent in each status read as steps.
  const [tookChoice, setTookChoice] = useState<StepDurationChoice | null | undefined>(initialTook);
  const [statuses, setStatuses] = useState<StatusTimes | null>(null), [statusColumns, setStatusColumns] = useState<string[]>([]);
  // Round LM-C93: a table without a case, whose events come in bursts: a new case starts after this pause.
  const [pause, setPause] = useState<number | undefined>(initialPause), [comings, setComings] = useState<{of: string; owners: number; cases: ReadonlyMap<number, number>; likely: number | null} | null>(null), [parted, setParted] = useState<boolean | "again" | "name">(false);
  // Round LM-C309: a table of figures, of which nothing is picked.
  const [figures, setFigures] = useState<string | null>(null);
  // Round LM-C222: a case told by several columns together (a charging point and its connector, a site and its number).
  const [caseBeside, setCaseBeside] = useState<readonly string[]>(initialCaseWith ?? []), [besideFound, setBesideFound] = useState<string>();
  const caseWith = picked.caseColumn && picked.caseColumn !== WHOLE_TABLE && picked.caseColumn !== EACH_ROW ? caseBeside.filter(name => name !== picked.caseColumn && name !== picked.activityColumn && name !== picked.timestampColumn) : [];
  const comingsOf = picked.caseColumn && picked.timestampColumn && (picked.caseColumn === WHOLE_TABLE || pause !== undefined || comesBack(picked.caseColumn)) ? JSON.stringify([picked.caseColumn, picked.timestampColumn, picked.activityColumn, caseWith]) : "";
  useEffect(() => {
    if (!preview || !comingsOf || comings?.of === comingsOf || file.size > READ_AHEAD) return;
    const [of, time, step, beside] = JSON.parse(comingsOf) as [string, string, string | null, string[]];
    if (time !== COMBINED_TIMESTAMP && !preview.names.includes(time) || time === COMBINED_TIMESTAMP && !split) return;
    let live = true;
    const start = time === COMBINED_TIMESTAMP ? null : sampleStartColumn(preview.names, sampleRows, time, of);
    void readComings(file, preview.delimiter ?? ",", {of: of === WHOLE_TABLE ? null : of, with: beside, time: time === COMBINED_TIMESTAMP ? [split!.date, split!.time] : time, ...(start ? {start} : {})}, step ?? undefined)
      .then(found => {
        if (!live) return;
        const likely = likelyPause(found);
        if (of === WHOLE_TABLE) setPause(current => current ?? likely ?? EACH_DAY);
        setComings({of: comingsOf, owners: found.groups.length, cases: new Map([...PAUSES, EACH_DAY].map(minutes => [minutes, casesByPause(found, minutes)])), likely});
      }).catch(() => undefined);
    return () => {live = false;};
  }, [preview, comingsOf, comings, file, split, sampleRows]);
  useEffect(() => {
    let live = true;
    setPreview(null);
    void (async () => {
      const readable = await utf8TableFile(file);
      const sample = await readable.slice(0, 1 << 16).text();
      const result = csvPreview(file.name, sample, readable.size > 1 << 16);
      if (!live) return;
      setPreview(result);
      const delimiter = result?.delimiter ?? ",";
      const rows = result ? await rowsToGuessBy(readable, result.names, csvDataRows(sample, readable.size > 1 << 16, FIRST_ROWS).map(row => csvHeaderNames(row, delimiter)), delimiter) : [];
      if (!live) return;
      const dateTime = result ? splitDateTimeColumns(result.names, rows) : null;
      setSplit(dateTime);
      setSampleRows(rows);
      // Round LM-C89: steps told in sentences go by the column that has them without their values, which is nothing else than that.
      const told = stepTexts(file)?.column, toldAt = result && told !== undefined ? result.names.indexOf(told) : -1, others = <T,>(row: readonly T[]) => toldAt < 0 ? [...row] : row.filter((_, at) => at !== toldAt);
      // Round LM-C307: events in lists within lists are of the record that holds them all, not of a participant of the call.
      const held = jsonTableNote(file)?.nested, byFile = fileCaseColumn(file) ?? held?.of;
      const roles = result ? startingCsvRoles(rolesByFile(others(result.names), rows.map(others), byFile, stepTexts(file)?.name), initial, result.names) : {};
      // Unless a column says the step surely ("Operation" beside its "Details").
      if (told && !initial && toldAt >= 0 && !(roles.activityColumn && roles.activityColumn !== stepTexts(file)!.name && surelyStep(roles.activityColumn))) roles.activityColumn = told;
      // A table whose case repeats (an order's lines) offers its date columns as steps without picking them.
      // Round LM-C378: what runs every day is a case a day, by the step and the clocks found in all of the file (csv-day-runs.ts).
      const daily = result && !initial && byFile === undefined ? dayRunRoles(file) : null;
      const sheet = result && !daily ? milestoneColumns(result.names, rows) : null;
      // Round LM-C71: a sheet of times of day on one date is read time by time, not as one date and time joined.
      const table = result ? (!dateTime || sheet && (daysOfRows(sheet, roles.caseColumn) || timesOfRows(sheet)) || sheet?.dates.some(date => date.day) ? sheet : null) ?? (dateTime || daily ? null : dateStepColumns(result.names, rows)) : null;
      if (daily) {
        const step = daily.steps.includes(roles.activityColumn ?? "") ? roles.activityColumn! : daily.steps[0], person = roles.resourceColumn;
        Object.assign(roles, {caseColumn: daily.caseColumn, activityColumn: step, timestampColumn: daily.timestampColumn});
        if (person === undefined || [daily.caseColumn, daily.day, step].includes(person)) roles.resourceColumn = peopleColumn(result!.names, rows, [daily.caseColumn, daily.day, step]);
        if (roles.resourceColumn === undefined) delete roles.resourceColumn;
        setCaseBeside([daily.day]); setBesideFound(daily.day);
      }
      setMilestones(table);
      setStepColumns(initialSteps ? [...initialSteps] : table ? table.dates.filter(date => date.step).map(date => date.name) : []);
      const inStatus = result && !dateTime && !daily ? statusTimes(result.names, rows) : null;
      setStatuses(inStatus);
      setStatusColumns(initialStatuses ? [...initialStatuses] : inStatus ? inStatus.columns.filter(column => column.step).map(column => column.name) : []);
      if (inStatus && !initial && byFile === undefined) {roles.caseColumn = inStatus.caseColumn; roles.activityColumn = STATUS_ACTIVITY; roles.timestampColumn = inStatus.dateColumn ?? undefined; roles.resourceColumn = peopleColumn(result!.names, rows, [inStatus.caseColumn]);}
      else if (table?.caseColumn && !initial && byFile === undefined) {roles.caseColumn = table.caseColumn; roles.activityColumn = MILESTONE_ACTIVITY; roles.timestampColumn = MILESTONE_TIME;
        // Round LM-C361: bill 1042 of one supplier and bill 1042 of another.
        if (table.beside !== undefined) {setCaseBeside([table.beside]); setBesideFound(table.beside);}
        // Round LM-C87: "Employee ID" names people and is the case (a joiners' list): both at once kept the log from opening.
        if (!table.caseDay && roles.resourceColumn === table.caseColumn) delete roles.resourceColumn;
        if (ofOneStep(roles.resourceColumn, table.caseColumn)) delete roles.resourceColumn;
        // Round LM-C320: "Current Status" of a list of permits ("complete", "withdrawn") says how the row stands, not whether a step begins or ends.
        delete roles.lifecycleColumn;
        roles.resourceColumn ??= peopleColumn(result!.names, rows, [table.caseColumn]);
        roles.resourceColumn = whoDidTheRest(result!.names, rows, table, roles.resourceColumn);}
      // Round LM-C91: every unit sent to a call on a row of its own, with the times of its way: those are the steps of the call.
      else if (table?.likely && !initial) {delete roles.lifecycleColumn; roles.activityColumn = MILESTONE_ACTIVITY; roles.timestampColumn = MILESTONE_TIME;
        // Round LM-C341: the tests of a sample have each their own way: "from “Reviewed” to “Started”" was from one test to the next.
        if (table.beside !== undefined && byFile === undefined && roles.caseColumn !== undefined && roles.caseColumn !== table.beside) {setCaseBeside([table.beside]); setBesideFound(table.beside);}
        if (table.eachRow && byFile === undefined) {roles.caseColumn = EACH_ROW;
          // Round LM-C218: who sent a form in did not approve it too.
          const filler = filledInBy(result!.names, rows), first = table.dates.find(date => date.step)?.name;
          if (filler !== undefined && first !== undefined) {setChosenBy({[first]: filler}); if (roles.resourceColumn === undefined || roles.resourceColumn === filler) roles.resourceColumn = peopleColumn(result!.names, rows, [filler]);}
          roles.resourceColumn = whoDidTheRest(result!.names, rows, table, roles.resourceColumn);}}
      // Round LM-C57: a change history reads the field and its new value as the activity, a state field's changes alone.
      const history = result ? changeLogColumns(result.names, rows) : null;
      setChangeLog(history);
      setLinesTogether(undefined);
      if (initialJoin) {
        setSecond(initialJoin.second);
        setOnly(initialJoin.only);
        setCarry(initialJoin.carry !== false);
        setAlso(initialJoin.also ?? []);
      } else if (history && !initial) {
        roles.activityColumn = history.field;
        setSecond(history.value);
        setOnly(history.preferred ?? undefined);
      } else {
        // Round LM-C307: "ACSP" three times in a row is told apart by the reason beside it.
        setSecond(result && !initial && !inStatus && !table?.caseColumn && !table?.likely && (partOfStep(result.names, rows, roles.activityColumn, held?.between) ?? reasonOfStep(result.names, rows, roles.activityColumn, roles.caseColumn) ?? statusOfStep(result.names, rows, roles.activityColumn)) || undefined);
        setOnly(undefined);
      }
      // Round LM-C82: a table with a case and a step and no column of times opens in the order of its rows.
      if (result && !roles.timestampColumn && roles.caseColumn && roles.activityColumn && roles.activityColumn !== STATUS_ACTIVITY && !initial && noTimes(result.names, rows)) roles.timestampColumn = ROW_ORDER;
      // Round LM-C93: no column names a case: whose events they are, and after what pause a new case starts.
      const time = roles.timestampColumn === COMBINED_TIMESTAMP && dateTime ? [dateTime.date, dateTime.time] as const : roles.timestampColumn !== undefined && result?.names.includes(roles.timestampColumn) ? roles.timestampColumn : null;
      if (result && time && !initial && !daily && byFile === undefined && !inStatus && !(table?.caseColumn || table?.likely) && !history && !told) {
        const start = typeof time === "string" ? sampleStartColumn(result.names, rows, time, roles.caseColumn) : null;
        const visits = await guessedVisits(file, delimiter, result.names, rows, roles, {time, ...(start ? {start} : {})}, guessedCsvRoles).catch(() => null);
        if (!live) return;
        if (visits?.pause !== undefined) {
          Object.assign(roles, {resourceColumn: undefined, lifecycleColumn: undefined}, visits.roles);
          setPause(visits.pause);
          setParted(visits.again === "name" ? "name" : visits.again ? "again" : true);
          if (visits.second) setSecond(visits.second);
          // Round LM-C111: never an address as the case where a column says whose events they are.
        } else if (visits && visits.roles.caseColumn !== roles.caseColumn) Object.assign(roles, visits.roles);
        // Round LM-C217: how long a call took, or the week a guest came, is no case: each call and each booking is.
        // Round LM-C222: a machine's connectors, or sites that each number their cases, stand in a column beside it.
        // Round LM-C330: nor do the tickets of two branches that both begin with "A001" each morning belong together.
        if (visits?.pause === undefined || visits.again === true) {
          const beside = await guessedCaseBeside(file, delimiter, result.names, rows, roles, {time, ...(start ? {start} : {})}, visits?.pause).catch(() => null);
          if (!live) return;
          if (beside !== null) {setCaseBeside([beside]); setBesideFound(beside); if (roles.resourceColumn === beside) delete roles.resourceColumn;}
        }
        if (visits?.pause === undefined && measuresOnly(result.names, rows, roles.caseColumn)) roles.caseColumn = bookedOn(result.names, rows, [roles.activityColumn, roles.resourceColumn]) ?? EACH_ROW;
        if (visits?.pause === undefined && roles.resourceColumn === undefined && roles.caseColumn !== EACH_ROW) {
          const later = await personFurtherOn(readable, result.names, rows, delimiter, Object.values(roles)).catch(() => undefined);
          if (!live) return;
          if (later !== undefined) roles.resourceColumn = later;
        }
      }
      const bare = result && !initial && byFile === undefined && !inStatus && !(table?.caseColumn || table?.likely) && !history && !told && !tripsText(file) && !bookingsText(file) ? figuresOnlyText(result.names, rows, noTimes(result.names, rows)) ?? oneDayEachText(result.names, rows, roles) ?? noWayText(result.names, rows, roles, time === null ? [] : rows.map(row => (typeof time === "string" ? [time] : time).map(name => (row[result.names.indexOf(name)] ?? "").trim()).join(" ").trim())) ?? neverSaysWhenText(result.names, rows, roles, !roles.timestampColumn && yearsAlone(result.names, rows)) : null;
      setFigures(bare);
      if (bare) for (const role of ["caseColumn", "activityColumn", "resourceColumn", "lifecycleColumn"] as const) delete roles[role];
      setPicked(roles);
      setGuessedFor(file);
    })().catch(() => {if (live) setPreview(null);});
    return () => {live = false;};
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the starting columns are read once per file
  }, [file]);
  // Round LM-C76: read as the log before was, without asking; the columns are shown once something is in the way of it.
  const openNow = useRef<(() => Promise<void>) | null>(null), [asked, setAsked] = useState(!auto);
  useEffect(() => {
    if (asked || !preview || !ready) return;
    if (openNow.current) void openNow.current(); else setAsked(true);
  }, [preview, ready, asked]);
  // Round MW: a big table is read while its columns are still on screen, once the choices have stood for a moment.
  const ahead = useRef<{key: string; table: Promise<PreparedTable>} | null>(null);
  const aheadNow = useRef<{choices: string; start: () => void} | null>(null), aheadStarted = useRef<string | null>(null);
  useEffect(() => {
    const next = aheadNow.current;
    if (!onAhead || !asked || disabled || file.size < MINE_AHEAD_FROM || !next || aheadStarted.current === next.choices) return;
    const timer = setTimeout(() => {aheadStarted.current = next.choices; next.start();}, AHEAD_AFTER_MS);
    return () => clearTimeout(timer);
  });
  // Round LM-C172: Enter opens the log once its columns are shown; it opened the file dialog again, where the focus was.
  const openButton = useRef<HTMLButtonElement>(null), shown = asked && !!preview && ready;
  useEffect(() => {
    const at = document.activeElement;
    if (shown && (!at || at === document.body || at.matches('.landing-drop input[type="file"]'))) openButton.current?.focus({preventScroll: true});
  }, [shown]);
  if (!isDelimitedTextName(file.name) || !preview || preview.names.length < 2) return null;
  // Round LM-C59: each date column picked read as a step (the date of each step its time).
  const unread = picked.caseColumn && picked.activityColumn ? null : figures;
  const stepsFromDates = !!milestones && picked.activityColumn === MILESTONE_ACTIVITY;
  const stepsFromStatuses = !!statuses && picked.activityColumn === STATUS_ACTIVITY;
  const picks = (key: CsvPickerRole, value: string | undefined) => {
    // Round LM-C222: what was found beside one case column says nothing of another.
    if (key === "caseColumn") {setCaseBeside([]); setBesideFound(undefined);}
    // Round LM-C93: an order is one case, however long it rests.
    if (key === "caseColumn" && value !== undefined && value !== WHOLE_TABLE && (value === EACH_ROW || !comesBack(value))) setPause(undefined);
    setPicked(current => {
      const next = {...current, [key]: value};
      // Round LM-C64: the statuses run from a date of the case.
      if (key === "activityColumn" && value === STATUS_ACTIVITY && (!next.timestampColumn || next.timestampColumn === MILESTONE_TIME)) next.timestampColumn = statuses?.dateColumn ?? undefined;
      // The date columns as steps go with the date of each step, and the other way round.
      if (key === "activityColumn" && value === MILESTONE_ACTIVITY) next.timestampColumn = MILESTONE_TIME;
      else if (key === "activityColumn" && current.activityColumn === MILESTONE_ACTIVITY && next.timestampColumn === MILESTONE_TIME) next.timestampColumn = undefined;
      if (key === "timestampColumn" && value === MILESTONE_TIME) next.activityColumn = MILESTONE_ACTIVITY;
      else if (key === "timestampColumn" && current.timestampColumn === MILESTONE_TIME && next.activityColumn === MILESTONE_ACTIVITY) next.activityColumn = undefined;
      return next;
    });
  };
  /** The pause picked; without one a person is the case, and no longer who did it as well. */
  const pickPause = (value: string) => {
    setPause(value === "" ? undefined : Number(value));
    if (value === "" && picked.resourceColumn === picked.caseColumn) setPicked(current => ({...current, resourceColumn: undefined}));
  };
  const pairsFound = stepsFromDates ? stepPairs(stepColumns) : [];
  // Round LM-C194: a name that comes again is of someone else.
  const nameRows = !!stepsFromDates && !!milestones && !milestones.caseDay && !milestones.lines && !milestones.rounds && namesOwnRows(preview.names, sampleRows, picked.caseColumn, milestones.dates.map(date => ({...date, step: stepColumns.includes(date.name)})), milestones.dayFirst), ownRows = nameRows && !namesTogether;
  const namesRepeat = nameRows && (() => {const at = preview.names.indexOf(picked.caseColumn!), all = sampleRows.map(row => (row[at] ?? "").trim()).filter(Boolean); return new Set(all).size < all.length;})();
  const byFound = stepsFromDates ? stepByColumns(preview.names, sampleRows, stepColumns, [picked.caseColumn ?? ""], apart ? [] : pairsFound) : [];
  const stepBy: Record<string, string> = Object.fromEntries(stepColumns.flatMap((step, index) => byFound[index] ? [[step, byFound[index]!]] : []));
  const units = stepUnits(stepColumns, apart);
  // A log opened again keeps a step without a column of its own as it was, whatever its name suggests.
  const keptPlain = (step: string) => initialStepBy !== undefined && !!initialSteps?.includes(step) && !(step in initialStepBy);
  const byOf = (column: string) => chosenBy[column] ?? (keptPlain(column) ? "" : stepBy[column] ?? "");
  const usedBy: Record<string, string> = !ownBy ? {} : Object.fromEntries(units.flatMap(unit => {const by = byOf(unit.column); return by ? [unit.start, unit.column].filter((name): name is string => !!name).map(name => [name, by]) : [];}));
  const stepPeople = stepsFromDates ? preview.names.filter(name => name !== picked.caseColumn && !milestones?.dates.some(date => date.name === name) && name !== milestones?.caseDay) : [];
  const unitOf = (name: string) => units.find(unit => unit.column === name || unit.start === name);
  const outcomeOf = (name: string) => milestones?.dates.find(date => date.name === name)?.outcome;
  /** What a ticked column is read as: "as “Opened”", "the start of “Picking”". */
  const readAs = (name: string) => {
    const unit = unitOf(name);
    return !unit ? "" : unit.start ? ` the ${unit.start === name ? "start" : "end"} of “${unit.name}”` : outcomeOf(name) ? ` as “${unit.name}: …”, by “${outcomeOf(name)}”` : unit.name !== name ? ` as “${unit.name}”` : "";
  };
  // Round LM-C71: a person's days are cases of their own (a timesheet), and the person who did each step.
  const personsDays = stepsFromDates && !!milestones?.caseDay && !!picked.caseColumn && picked.caseColumn === milestones.caseColumn && picked.resourceColumn === picked.caseColumn;
  // Round LM-C93: a new case after a pause, of the case column's or of the table as a whole.
  const canPart = !stepsFromDates && !stepsFromStatuses && !(changeLog && picked.activityColumn === changeLog.field && second === changeLog.value) && !!picked.timestampColumn && picked.timestampColumn !== ROW_ORDER;
  const whole = picked.caseColumn === WHOLE_TABLE, eachRow = picked.caseColumn === EACH_ROW, visiting = canPart && pause !== undefined && !!picked.caseColumn && !eachRow, owner = whole ? null : picked.caseColumn ? [picked.caseColumn, ...caseWith].join(" + ") : null;
  const askPause = canPart && !!picked.caseColumn && !eachRow && (whole || pause !== undefined || comesBack(picked.caseColumn)), counted = comings?.of === comingsOf ? comings : null;
  const checked = csvPickerOptions(visiting ? {...picked, caseColumn: WHOLE_TABLE} : personsDays ? {...picked, caseColumn: milestones.caseDay} : picked, preview.delimiter, split);
  const outcome: ReturnType<typeof csvPickerOptions> = stepsFromDates && "options" in checked && !stepColumns.length ? {missing: "Tick the date columns to read as steps."}
    : stepsFromDates && "options" in checked && picked.caseColumn && stepColumns.includes(picked.caseColumn) ? {missing: "Each column can play one role only."} : stepsFromStatuses && !statusColumns.length ? {missing: "Tick the statuses to read as steps."}
    // Without a date no case can be placed in time, nor opened.
    : whole && !visiting ? {missing: canPart ? "Choose when a new case starts." : "Choose the case column."}
    : stepsFromStatuses && !picked.timestampColumn ? {missing: "Choose the date each case starts from as the timestamp. If the table has none, add the created date to the export."} : checked;
  /** A column in the menus: a numbered one with its typed name, or with its first value. */
  const columnLabel = (name: string) => {
    if (!numbered) return name || "(unnamed column)";
    const value = columnNames[name]?.trim() || (preview.rows[0]?.[preview.names.indexOf(name)] ?? "").trim();
    return columnNames[name]?.trim() ? value : value ? `${name} (${value.length > 30 ? `${value.slice(0, 29)}…` : value})` : name;
  };
  const shortened = shortenedIds(preview.names, sampleRows).filter(({column}) => column === picked.caseColumn || column === (picked.activityColumn ?? "") || /(?:^|[^a-z])(?:id|nr|no|num|number|nummer|key|ref)$/i.test(column.trim()));
  const position = positionColumn(preview.names, sampleRows, picked.caseColumn, [picked.activityColumn ?? ""]);
  const numbered = numberedColumns(preview.names), namesProblem = numbered ? columnNamesProblem(preview.names, columnNames) : null;
  const combined = !!split && picked.timestampColumn === COMBINED_TIMESTAMP;
  const roleOf = (name: string) => CSV_PICKER_ROLES.find(item => picked[item.key] === name || combined && item.key === "timestampColumn" && (name === split.date || name === split.time));
  // Round LM-C57: the second column of the activity (none once it is the activity itself).
  const activity = picked.activityColumn;
  const joinWith = second && activity && !stepsFromDates && !stepsFromStatuses && second !== activity && preview.names.includes(second) ? second : undefined;
  const history = !!changeLog && activity === changeLog.field && joinWith === changeLog.value;
  // Round LM-C58: the other fields at each change of the one read alone, from the case and time columns picked.
  const timeColumns = combined && split ? [split.date, split.time] : picked.timestampColumn ? [picked.timestampColumn] : [];
  const carried = history && only !== undefined && carry && picked.caseColumn && timeColumns.length && changeLog
    ? {caseColumn: picked.caseColumn, timeColumns, oldColumn: changeLog.old, dayFirst: slashDatesDayFirst(sampleRows.map(row => row[preview.names.indexOf(timeColumns[0])] ?? ""))} : undefined;
  const alsoShown = also.filter(name => name !== only && !!changeLog?.fields.some(item => item.name === name));
  const join: ActivityJoin | null = activity && joinWith ? {first: activity, second: joinWith, separator: history ? ": " : " - ",
    name: joinedName(preview.names, activity, joinWith, history ? only : undefined), ...(history && only !== undefined ? {only} : {}),
    ...(history && only !== undefined && alsoShown.length ? {also: alsoShown} : {}), ...(carried ? {carry: carried} : {}), ...(history ? {history: true} : {})} : null;
  const stepAt = !stepsFromDates && !stepsFromStatuses && !join && picked.activityColumn ? preview.names.indexOf(picked.activityColumn) : -1;
  const stepEachRow = stepAt >= 0 ? stepEachRowText(preview.names, sampleRows, picked.activityColumn!, picked.caseColumn) : null;
  const longText = history && changeLog ? longTextFields(changeLog, preview.names, sampleRows) : new Set<string>();
  const otherFields = history && changeLog && only !== undefined ? changeLog.fields.map(item => item.name).filter(name => name !== only && !longText.has(name)) : [];
  // Round LM-C39: a start written as a full time ("Beginn" beside "Ende", "Start Time" beside "End Time") is tagged too,
  // and a start picked as the timestamp names the end column that would give each step's duration.
  const startColumn = !combined && !stepsFromDates && !stepsFromStatuses ? sampleStartColumn(preview.names, sampleRows, picked.timestampColumn, picked.caseColumn) : null;
  // Round LM-C186: a start told by its times ("Got it" beside "Passed on") gets a name that says so, by which the log finds it.
  const startShown = startColumn ? columnNames[startColumn]?.trim() || startColumn : null;
  const startCalled = startShown && !startNamed(startShown) ? startTitle(startShown, preview.names) : null;
  // Round LM-C90: steps with a start and no end yet stand at their start.
  const openEnds = hasOpenEnds(preview.names, sampleRows, startColumn, picked.timestampColumn);
  const endFound = !combined && !stepsFromDates && !stepsFromStatuses && !startColumn ? sampleEndColumn(preview.names, sampleRows, picked.timestampColumn, picked.caseColumn) : null, endColumn = endFound !== null && openDealsDay(preview.names, sampleRows, endFound) ? null : endFound;
  // Round LM-C64: a start (or an end) with how long the step took beside it, the date and time joined where they are apart.
  const joinedTime = combined && split && !split.start;
  const timedNames = joinedTime ? [...preview.names, split.name] : preview.names;
  const timedRows = joinedTime ? sampleRows.map(row => [...preview.names.map((_, index) => row[index] ?? ""), joinedDayClock((row[preview.names.indexOf(split.date)] ?? "").trim(), (row[preview.names.indexOf(split.time)] ?? "").trim())]) : sampleRows;
  const timeName = joinedTime ? split.name : picked.timestampColumn;
  const tookColumns = stepsFromDates || stepsFromStatuses || combined && !joinedTime ? [] : stepDurationColumns(timedNames, timedRows, timeName, picked.caseColumn);
  const tookOf = (name: string): StepDurationChoice | null => { const column = tookColumns.find(item => item.name === name); return column ? {column: name, side: column.side, unit: column.written && !column.twoPart ? null : column.reading.unit ?? (column.written ? "h" : "s"), dayHours: column.reading.dayHours} : null; };
  const took = tookChoice === undefined ? (tookColumns[0]?.picked ? tookOf(tookColumns[0].name) : null) : tookChoice && tookColumns.some(column => column.name === tookChoice.column) ? tookChoice : null;
  const tookUnits = took ? columnDurationUnits(tookColumns.find(column => column.name === took.column)!) : [];
  const startOf = (name: string) => combined ? split.start && name !== split.date && (name === split.start.date || name === split.start.time) : name === startColumn;
  // The date and time columns are joined in the browser into a new column, which opens as the timestamp.
  // Round LM-C72: the names typed for numbered columns go into the header of the file as it opens.
  const named = Object.entries(columnNames).some(([, name]) => name.trim() !== "");
  // Round LM-C133: rows that each hold an item of a step (an order's, a delivery's) are read as one event, unless told otherwise.
  const linesOf = stepsFromDates || stepsFromStatuses || visiting || eachRow || took || history || picked.timestampColumn === ROW_ORDER || !picked.caseColumn || !activity || !timeColumns.length ? null
    : sampledStepLines(preview.names, sampleRows, [picked.caseColumn, activity, timeColumns[0], ...timeColumns.slice(1), ...caseWith, ...[joinWith, picked.resourceColumn, picked.lifecycleColumn, startColumn, combined ? split?.start?.date : undefined, combined ? split?.start?.time : undefined].filter((name): name is string => !!name)]);
  const gathered = !!linesOf && file.size <= MOST_LINE_BYTES && (linesTogether ?? linesOf.sure);
  const asGathered = async (opened: File, options: MineOptions) => gathered ? fileWithStepLinesTogether(opened, preview.delimiter ?? ",", {caseColumn: options.caseColumn ?? picked.caseColumn, activityColumn: options.activityColumn ?? activity, timestampColumn: options.timestampColumn ?? picked.timestampColumn,
    ...(picked.resourceColumn ? {resourceColumn: picked.resourceColumn} : {}), ...(picked.lifecycleColumn ? {lifecycleColumn: picked.lifecycleColumn} : {}), ...(startColumn ?? split?.start?.name ? {startColumn: startColumn ?? split!.start!.name} : {})}, opened) : opened;
  // Round LM-C362: a bill without a number is owed too, and was left out of the log.
  const numberless = !eachRow && !visiting && (stepsFromDates || kindOfItem(picked.activityColumn ?? "")) && namesBlankRows(preview.names, sampleRows, picked.caseColumn), blanks = numberless && sampleRows.some(row => !(row[preview.names.indexOf(picked.caseColumn!)] ?? "").trim());
  const asIs = !blanks && (!combined || !split) && picked.timestampColumn !== ROW_ORDER && !join && !stepsFromDates && !stepsFromStatuses && !took && !openEnds && !visiting && !eachRow && !caseWith.length && !gathered && !(numbered && named) && !startCalled;
  const withNames = async (opened: File, options: MineOptions): Promise<PreparedTable> => {
    const titles = {...(numbered && named ? columnNames : {}), ...(startCalled ? {[startColumn!]: startCalled} : {})};
    if (!Object.keys(titles).length) return {file: keepSourceNotes(file, opened), options};
    const renamed = await fileWithColumnNames(opened, preview.delimiter ?? ",", titles);
    const roles = Object.fromEntries(CSV_PICKER_ROLES.flatMap(role => options[role.key] ? [[role.key, titles[options[role.key]!]?.trim() || options[role.key]]] : []));
    const read = stepsReadTogether(opened);
    if (read) keepStepsTogether(renamed, read);
    return {file: keepSourceNotes(file, renamed), options: {...options, ...roles}};
  };
  // The file and options the choices made open the log with.
  const prepare = async (outcome: {options: MineOptions}): Promise<PreparedTable> => {
    if (asIs) return {file, options: outcome.options};
    let opened = file, options = outcome.options, names = preview.names, caseColumn = picked.caseColumn;
    if (eachRow) {
      // Round OU: the steps of the rows are written with their numbers in one go.
      const made = stepsFromDates && milestones ? {file, column: await rowColumnOf(file, preview.delimiter ?? ",")} : await fileWithRowNumbers(file, preview.delimiter ?? ",");
      opened = made.file; caseColumn = made.column; names = [...names, made.column]; options = {...options, caseColumn};
    }
    let unnumbered = 0;
    if (numberless && caseColumn && (blanks || stepsFromDates || caseWith.length)) {const made = await fileWithRowsNamed(file, preview.delimiter ?? ",", caseColumn); opened = made.file; unnumbered = made.count;}
    if (caseWith.length && caseColumn) {
      const made = await fileWithJoinedCase(opened, preview.delimiter ?? ",", [caseColumn, ...caseWith]);
      opened = made.file; caseColumn = made.column; names = [...names, made.column]; options = {...options, caseColumn};
    }
    const beside = {...(caseWith.length ? {caseWith} : {}), ...(unnumbered ? {unnumbered} : {})};
    if (stepsFromDates && milestones) {
      const plan = milestonePlan(names, milestones, stepColumns, caseColumn, usedBy, picked.resourceColumn, apart);
      // Round LM-C72: a numbered column named here names its step too.
      if (named && plan.names) plan.names = plan.names.map(name => columnNames[name]?.trim() || name);
      const counted: RowsAgain = {again: 0};
      if (ownRows) plan.ownRows = true;
      opened = await (eachRow ? fileWithNumberedSteps : fileWithMilestoneSteps)(opened, preview.delimiter ?? ",", plan, counted);
      rememberJoinedFile(opened, {file, roles: picked, ...beside, steps: plan.steps, stepBy: usedBy, stepsApart: apart, ...(counted.again ? {namesAgain: counted.again} : {}), ...(counted.undated ? {undated: counted.undated} : {}), ...(nameRows && namesTogether ? {namesTogether} : {})});
      return withNames(opened, {...options, ...(plan.caseName ? {caseColumn: plan.caseName} : {}), activityColumn: plan.stepName, timestampColumn: plan.timeName, ...(plan.resourceName ? {resourceColumn: plan.resourceName} : {})});
    }
    if (stepsFromStatuses && statuses && picked.timestampColumn) {
      const plan = statusPlan(names, statuses, statusColumns, picked.timestampColumn);
      opened = await fileWithStatusSteps(opened, preview.delimiter ?? ",", plan);
      rememberJoinedFile(opened, {file, roles: picked, ...beside, statuses: {columns: statusColumns, from: picked.timestampColumn}});
      return withNames(opened, {...options, activityColumn: plan.stepName, timestampColumn: plan.timeName});
    }
    if (join) {opened = await fileWithJoinedActivity(opened, preview.delimiter ?? ",", join.carry && caseColumn ? {...join, carry: {...join.carry, caseColumn}} : join); options = {...options, activityColumn: join.name};}
    if (picked.timestampColumn === ROW_ORDER) {const made = await fileInRowOrder(opened, preview.delimiter ?? ",", caseColumn ?? "", position); opened = made.file; options = {...options, timestampColumn: made.column};}
    if (combined && split) {opened = await fileWithDateTimeColumn(opened, preview.delimiter ?? ",", split); options = {...options, timestampColumn: split.name};}
    if (openEnds && startColumn && picked.timestampColumn) opened = await fileWithOpenEnds(opened, preview.delimiter ?? ",", startColumn, picked.timestampColumn);
    if (took && timeName) {
      const names = csvHeaderNames(csvHeaderLine(await opened.slice(0, 1 << 16).text()) ?? "", preview.delimiter ?? ",");
      const timed = await fileWithStepDurations(opened, preview.delimiter ?? ",", names, timeName, took);
      opened = timed.file; options = {...options, timestampColumn: timed.timestampColumn};
    }
    if (visiting) {
      const start = combined ? split?.start?.name : startColumn ?? undefined;
      // Round LM-C379: with how long each step took, the time of a step is its end now: a night that ends at midnight was the next day's, 186 days of a logbook for the 180 offered.
      const began = took?.side === "start" && timeName ? timeName : null;
      const parts = await fileWithVisits(opened, preview.delimiter ?? ",", {of: whole ? null : caseColumn ?? null, time: began ?? options.timestampColumn!, ...(start && !began ? {start} : {})}, pause);
      opened = parts.file; options = {...options, caseColumn: parts.column};
    }
    // Round LM-C58: "Choose other columns" goes back to the file as picked, with its fields and the choices made.
    // Round LM-C76: and a date and a time column joined, so the next export with these two is read the same way.
    if (gathered) opened = await asGathered(opened, options);
    if (unnumbered || gathered || join || took || openEnds || startCalled || visiting || eachRow || caseWith.length || combined && split || picked.timestampColumn === ROW_ORDER) rememberJoinedFile(opened, {file, roles: picked, ...beside, ...(visiting ? {visits: {pause}} : {}), ...(took ? {took: {...took, of: timeName}} : {}), ...(join ? {join: {second: join.second, only: join.only, carry: history && only !== undefined ? carry : undefined, ...(join.also ? {also: join.also} : {})}} : {})});
    return withNames(opened, options);
  };
  // Round MW: a table prepared while the choices stood is opened as it is.
  const choices = JSON.stringify([outcome, picked, caseWith, join, split, startColumn, openEnds, gathered, took, timeName, visiting, String(pause), owner, position, stepColumns, usedBy, apart, statusColumns, columnNames]);
  const prepared = (outcome: {options: MineOptions}): Promise<PreparedTable> => {
    if (ahead.current?.key !== choices) ahead.current = {key: choices, table: prepare(outcome)};
    return ahead.current.table;
  };
  const open = async () => {
    if (!("options" in outcome) || namesProblem) return;
    if (asIs) {onOpenFile(file, outcome.options); return;}
    setJoining(null);
    // Round QG: the steps of 300,000 building permits take 2 s to write, and the button looked as if it had not been pressed.
    setReadying(true);
    try {
      const table = await prepared(outcome);
      onOpenFile(table.file, table.options);
    }
    catch (cause) {ahead.current = null; setAsked(true); setJoining(cause instanceof Error ? cause.message : String(cause));}
    finally {setReadying(false);}
  };
  // Round LM-C295: the columns chosen first; numbered ones keep their places, as they are named there.
  const shownColumns = numbered ? preview.names.map((_, at) => at) : columnsToCheck(preview.names, name => {
    const role = roleOf(name);
    return role ? CSV_PICKER_ROLES.indexOf(role) * 2 : caseWith.includes(name) ? 1 : join && name === join.second || stepsFromDates && stepColumns.includes(name) || stepsFromStatuses && statusColumns.includes(name) ? 3 : startOf(name) || took?.column === name ? 5 : null;
  });
  // Round LM-C127: an export whose filter found nothing.
  const bare = preview.rows.length === 0 && file.size <= 1 << 16;
  openNow.current = !bare && "options" in outcome && !namesProblem && (!initialSteps || stepColumns.every(name => preview.names.includes(name))) ? open : null;
  aheadNow.current = "options" in outcome && !namesProblem ? {choices, start: () => onAhead?.(() => prepared(outcome))} : null;
  // Round LM-C296: the sheets had no "Activity" and no "Timestamp", and nothing said where these came from until the log was open.
  // Nor which of a database's tables these columns are of.
  const sheets = workbookNote(file), steps = sheets?.steps ?? combinedLogOf(file)?.steps, fromTables = steps ? stepTablesText(steps) : sheets?.others.length ? workbookNoteText(sheets) : null;
  if (!asked) return <section className="panel csv-column-picker" role="status"><p>Opening {shownLogName(file.name)} {before ? <>with the columns chosen for {before}</> : "again"}…</p></section>;
  return <section className="panel csv-column-picker" aria-label="Choose the log columns">
    <div className="panel-head"><h2>Choose the columns</h2><span className="panel-meta">{shownLogName(file.name)} · {preview.names.length} columns</span></div>
    {!ready && !bare ? <p role="status">Looking through the first rows to see which column is which…</p> : bare ? <p role="alert">This file holds the names of its columns ({preview.names.slice(0, 6).join(", ")}{preview.names.length > 6 ? ", …" : ""}) and no rows, so there is nothing to open. Export it again with its rows.</p> : <p>{before && !again ? `The columns are picked as they were chosen for ${before}. Check them and open the log.` : asBefore ? "The file has the columns of the log it is compared with, so they are picked as they were there. Check them and open the log." : initial ? again ? "These are the columns the log was read with. Choose others and open it again; the other columns are kept as event attributes." : "Minera filled in the columns it knows. Check them and open the log; the other columns are kept as event attributes." : <>{split && !stepsFromDates && (split.start ? `Each step's start and end are written as a date and a time of day; Minera joins them into two timestamps. ` : `The date and the time of day are in two columns (${split.date} and ${split.time}); Minera joins them into one timestamp. `)}{milestones?.caseColumn && stepsFromDates && (milestones.lines ? `This looks like a table of cases and their lines, with a date for each milestone of the case: the dates are read as the steps. ` : milestones.rounds ? `This looks like a table of cases that can go round again, one row a round with a date for each milestone: the dates are read as the steps. ` : `This looks like a table of one row per case with a ${milestones.dates.some(date => date.day) ? "time" : "date"} for each milestone: the ${milestones.dates.some(date => date.day) ? "times" : "dates"} are read as the steps. `)}{statuses && stepsFromStatuses && `This looks like a time-in-status report, one row per case with the time spent in each status: the statuses are read as the steps. `}{changeLog && history && `This looks like a change history, one row for each field changed (${changeLog.field}, ${changeLog.value}${changeLog.old ? `, ${changeLog.old}` : ""}): the steps are read from the new values, not the old ones. `}{(milestones?.caseColumn && stepsFromDates) || stepsFromStatuses ? "Check the steps ticked below and open the log; the other columns are kept on every step." : numbered ? "The file starts with its first event, without a row of column names, so the columns are numbered. Check what Minera guessed from the values, name the columns above their values where it helps, and open the log." : unread ? unread : tripsText(file) ?? bookingsText(file) ?? kindTimesText(file) ?? kindCodesText(file) ?? bedMovesText(file) ?? codeWordsText(file) ?? limitsText(file) ? "Check the columns and open the log; the other columns are kept as event attributes." : guessed && unresolvedCsvRoles(preview.names).length > 0 ? "The header does not use the usual column names, so Minera guessed from the values. Check the guesses and open the log; the other columns are kept as event attributes." : split ? "Check the columns and open the log; the other columns are kept as event attributes." : "Tell Minera which column holds each part of an event. The other columns are kept as event attributes."}</>}</p>}
    {onReadAs && <TextEncodingNotice picker file={file} onOpen={onReadAs} />}
    {groupTitles && groupTitles.groups.length > 0 && <p className="filters-hint">{groupHeaderText(groupTitles.groups, groupTitles.renamed)}</p>}
    {fromTables && <div className="filters-hint"><LongNote text={fromTables} /></div>}
    {fileCaseColumn(file) !== undefined && <p className="filters-hint">{fileCasesText(file)}</p>}
    {[sheetLayoutText(file), signedDatesText(file), handTimesText(file), stepClocksText(file), dayRunsText(file)].filter(Boolean).map(text => <p key={text} className="filters-hint">{text}</p>)}
    {filledDownColumns(file).length > 0 && <p className="filters-hint">{filledDownText(filledDownColumns(file))}</p>}
    {parted === "name" && visiting && owner && <p className="filters-hint">The same “{owner}” is given again after a long time, so a new case starts when a name has no event for {newCaseText(pause).replace(/^after | without an event$/g, "")}. Another pause, or a column for the case, can be chosen below.</p>}
    {parted === "again" && visiting && owner && <p className="filters-hint">The numbers of “{owner}” start over and over again, so a new case starts when a number has no event for {newCaseText(pause).replace(/^after | without an event$/g, "")}. Another pause, or a column for the case, can be chosen below.</p>}
    {parted === true && visiting && <p className="filters-hint">No column of this file names a case. {pause === EACH_DAY ? `So each day${owner ? ` of one “${owner}”` : ""} is read as a case.` : `Its events come in bursts with longer pauses between them, so a new case starts when ${owner ? `one “${owner}” has no event` : "there are no events"} for ${newCaseText(pause).replace(/^after | without an event$/g, "")}.`} Another pause, or a column for the case, can be chosen below.</p>}
    {besideFound !== undefined && caseWith.includes(besideFound) && picked.caseColumn && <p className="filters-hint">{caseBesideText(picked.caseColumn, besideFound)}</p>}
    {eachRow && !stepsFromDates && <p className="filters-hint">No column of this file names a case, so each row is one, with a single step. Where a column says which rows belong together (an order, a patient, a machine), choose it as the case.</p>}
    {picked.timestampColumn === ROW_ORDER && !unread && <p className="filters-hint">No column of this file holds times. The log can open all the same: the steps of each case are read in the order of {position ? `“${position}”` : "the rows"}. The map, the variants and the models work; durations and waits are not known.</p>}
    {clockTimesText(file) && <p className="filters-hint">{clockTimesText(file)}</p>}
    {writtenChangesText(file) && <p className="filters-hint">{writtenChangesText(file)}</p>}
    {runNumbersText(file) && <p className="filters-hint">{runNumbersText(file)}</p>}
    {relativeTimesText(file) && <p className="filters-hint">{relativeTimesText(file)}</p>}
    {datePartsText(file) && <p className="filters-hint">{datePartsText(file)}</p>}
    {(datevText(file) ?? outlineText(file) ?? statusRowsText(file) ?? splitNamesText(file)) && <p className="filters-hint">{datevText(file) ?? outlineText(file) ?? statusRowsText(file) ?? splitNamesText(file)}</p>}
    {dittosText(file) && <p className="filters-hint">{dittosText(file)}</p>}
    {plainDigitsText(file) && <p className="filters-hint">{plainDigitsText(file)}</p>}
    {versionsText(file) && <p className="filters-hint">{versionsText(file)}</p>}
    {delayedClocksText(file) && <p className="filters-hint">{delayedClocksText(file)}</p>}
    {timeRangesText(file) && <p className="filters-hint">{timeRangesText(file)}</p>}
    {rowZonesText(file) && <p className="filters-hint">{rowZonesText(file)}</p>}
    {codeGroupsText(file) && <p className="filters-hint">{codeGroupsText(file)}</p>}
    {pathPartsText(file) && <p className="filters-hint">{pathPartsText(file)}</p>}
    {mailDomainsText(file) && <p className="filters-hint">{mailDomainsText(file)}</p>}
    {blankStepsText(file) && <p className="filters-hint">{blankStepsText(file)}</p>}
    {repliesText(file) && <p className="filters-hint">{repliesText(file)}</p>}
    {platformLinesText(file) && <p className="filters-hint">{platformLinesText(file)}</p>}
    {notDoneText(file) && <p className="filters-hint">{notDoneText(file)}</p>}
    {(tripsText(file) ?? bookingsText(file) ?? kindTimesText(file) ?? kindCodesText(file) ?? bedMovesText(file) ?? codeWordsText(file) ?? limitsText(file)) && <p className="filters-hint">{tripsText(file) ?? bookingsText(file) ?? kindTimesText(file) ?? kindCodesText(file) ?? bedMovesText(file) ?? codeWordsText(file) ?? limitsText(file)}</p>}
    {salesLinesText(file) && <p className="filters-hint">{salesLinesText(file)}</p>}
    {oldDatesText(file) && <p className="filters-hint">{oldDatesText(file)}</p>}
    {dayClocksText(file) && <p className="filters-hint">{dayClocksText(file)}</p>}
    {unknownMarksText(file) && <p className="filters-hint">{unknownMarksText(file)}</p>}
    {jsonCellsText(file) && <p className="filters-hint">{jsonCellsText(file)}</p>}
    {stepTextsText(file) && <p className="filters-hint">{stepTextsText(file)}</p>}
    {numberedStepsText(file) && <p className="filters-hint">{numberedStepsText(file)}</p>}
    {(stepsAcrossText(file) ?? stepsUntilText(file)) && <p className="filters-hint">{stepsAcrossText(file) ?? stepsUntilText(file)}</p>}
    {shortened.length > 0 && <p className="miner-card-error" role="alert">{shortenedIdsText(shortened)}</p>}
    {mendedNote(file) && <p className="filters-hint">{mendedText(mendedNote(file)!)}</p>}
    {readAmounts(file).length > 0 && <p className="filters-hint">{amountsText(readAmounts(file))}</p>}
    {repeated.length > 0 && <p className="filters-hint">{repeatedColumnsText(repeated)}</p>}
    {skippedLines.length > 0 && <p className="filters-hint">{skippedLines.length === 1 ? "The line" : `The ${skippedLines.length} lines`} above the header {skippedLines.length === 1 ? "was" : "were"} left out: {skippedLines.map(line => `“${skippedText(line)}”`).join(", ")}.</p>}
    {closing.length > 0 && <p className="filters-hint">{closingText(closing)}</p>}
    <fieldset className={moreRoles ? "query-options csv-picker-roles" : "query-options csv-picker-roles few"} disabled={!ready}>
      {CSV_PICKER_ROLES.map(role => <Fragment key={role.key}><label className={role.key === "lifecycleColumn" && !picked[role.key] ? "filters-field csv-seldom" : "filters-field"}><span>{role.label}</span>
        <select value={picked[role.key] ?? ""} onChange={event => picks(role.key, event.target.value || undefined)}>
          <option value="">{role.required ? "Choose a column" : "None"}</option>
          {role.key === "caseColumn" && (canPart || whole) && <option value={WHOLE_TABLE}>none: a new case starts after a pause</option>}
          {role.key === "caseColumn" && <option value={EACH_ROW}>none: each row is a case of its own</option>}
          {role.key === "activityColumn" && statuses && <option value={STATUS_ACTIVITY}>each status column ticked below ({statusColumns.length} step{statusColumns.length === 1 ? "" : "s"})</option>}
          {role.key === "activityColumn" && milestones && <option value={MILESTONE_ACTIVITY}>each {milestones.dates.some(date => date.day) ? "time" : "date"} column ticked below ({units.length} step{units.length === 1 ? "" : "s"})</option>}
          {role.key === "timestampColumn" && milestones && <option value={MILESTONE_TIME}>the {milestones.dates.some(date => date.day) ? "time" : "date"} of each step</option>}
          {role.key === "timestampColumn" && !stepsFromDates && !stepsFromStatuses && <option value={ROW_ORDER}>none: the steps are in the order of {position ? `“${position}”` : "the rows"}</option>}
          {role.key === "timestampColumn" && split && <option value={COMBINED_TIMESTAMP}>{split.date} + {split.time} (date and time joined{split.start ? `; start: ${split.start.date === split.date ? split.start.time : `${split.start.date} + ${split.start.time}`}` : ""})</option>}
          {preview.names.map(name => <option key={name} value={name}>{columnLabel(name)}</option>)}
        </select><small>{stepsFromStatuses && role.key === "timestampColumn" ? "the date each case starts from" : role.hint}</small></label>
        {role.key === "caseColumn" && askPause && <label className="filters-field csv-new-case"><span>A new case starts</span>
        <select value={pause ?? ""} onChange={event => pickPause(event.target.value)}>
          {whole ? pause === undefined && <option value="">Choose a pause</option> : <option value="">never: all events of one {owner} are a case{counted ? ` (${casesText(counted.owners)})` : ""}</option>}
          {pausesOffered(counted?.cases, whole ? undefined : counted?.owners, pause).map(minutes => <option key={minutes} value={minutes}>{newCaseText(minutes)}{counted ? ` (${casesText(counted.cases.get(minutes) ?? 0)})` : ""}</option>)}
          <option value={EACH_DAY}>{newCaseText(EACH_DAY)}{counted ? ` (${casesText(counted.cases.get(EACH_DAY) ?? 0)})` : ""}</option>
        </select><small>for events of people, machines or visitors who come back{counted?.likely && pause === undefined ? `; here they pause ${newCaseText(counted.likely).replace(/^after /, "").replace(/ without an event$/, "")} or longer between two bursts` : ""}</small></label>}</Fragment>)}
      {stepsFromStatuses && statuses && <div className="filters-field csv-milestone-steps"><span>Steps from</span>
        <div className="csv-milestone-list">{statuses.columns.map((column, at, all) => {const step = statusNames(all.map(({name}) => name))[at]; return <label key={column.name} className="csv-carry-toggle"><input type="checkbox" checked={statusColumns.includes(column.name)}
          onChange={event => setStatusColumns(current => event.target.checked ? preview.names.filter(name => name === column.name || current.includes(name)) : current.filter(name => name !== column.name))} />{column.name}{step !== column.name && <em> as “{step}”</em>}</label>;})}</div>
        <small>each status with time in it is a step that long, in the order of the columns</small></div>}
      {tookColumns.length > 0 && <label className="filters-field csv-step-took"><span>How long each step took</span>
        <select value={took?.column ?? ""} onChange={event => setTookChoice(event.target.value ? tookOf(event.target.value) : null)}>
          <option value="">Not read</option>
          {tookColumns.map(column => <option key={column.name} value={column.name}>{column.name}</option>)}
        </select><small>a duration beside the timestamp (optional)</small></label>}
      {took && tookUnits.length > 0 && <label className="filters-field csv-step-took"><span>{took.column} in</span>
        <select value={took.unit ?? ""} onChange={event => setTookChoice({...took, unit: event.target.value as StepDurationChoice["unit"]})}>
          {tookUnits.map(([unit, words]) => <option key={unit} value={unit}>{words}</option>)}
        </select><small>the unit of its numbers</small></label>}
      {took && <label className="filters-field csv-step-took"><span>The timestamp is when a step</span>
        <select value={took.side} onChange={event => setTookChoice({...took, side: event.target.value as StepDurationChoice["side"]})}>
          <option value="start">started</option><option value="end">ended</option>
        </select><small>the other is reckoned from how long it took</small></label>}
      {stepsFromDates && milestones && <div className="filters-field csv-milestone-steps"><span>Steps from</span>
        <div className="csv-milestone-list">{milestones.dates.map(date => <label key={date.name} className="csv-carry-toggle"><input type="checkbox" checked={stepColumns.includes(date.name)}
          onChange={event => setStepColumns(current => event.target.checked ? preview.names.filter(name => name === date.name || current.includes(name)) : current.filter(name => name !== date.name))} />{date.name}{readAs(date.name) && <em>{readAs(date.name)}</em>}{date.notes && <em> (each entry a step)</em>}{date.why === "empty" && <em> (empty in the first rows)</em>}</label>)}</div>
        <small>each {milestones.dates.some(date => date.day) ? "time" : "date"} filled in is a step named after its column{milestones.dates.some(date => date.notes) ? "; a column of dated entries, a step for each entry by its author" : ""}</small></div>}
      {linesOf && file.size <= MOST_LINE_BYTES && <div className="filters-field csv-activity-carry csv-step-lines"><span>Several rows for one step</span>
        <label className="csv-carry-toggle"><input type="checkbox" checked={gathered} onChange={event => setLinesTogether(event.target.checked)} />Read them as one step</label>
        <small>{linesOf.item ? `each “${linesOf.item}” has a row of its own` : `in the first rows ${linesOf.again} of ${linesOf.rows} tell of a step that another row tells of`}: amounts are added up, other values listed</small></div>}
      {pairsFound.length > 0 && <div className="filters-field csv-activity-carry csv-step-pairs"><span>A start and an end</span>
        <label className="csv-carry-toggle"><input type="checkbox" checked={!apart} onChange={event => setApart(!event.target.checked)} />Read as one step</label>
        <small>{pairsFound.slice(0, 6).map(pair => `“${pair.name}”`).join(", ")}{pairsFound.length > 6 ? ` and ${pairsFound.length - 6} more` : ""}: from its start to its end, so Timing shows how long {pairsFound.length === 1 ? "it" : "each"} took</small></div>}
      {stepsFromDates && milestones && units.length > 0 && stepPeople.length > 0 && !personsDays && <div className="filters-field csv-activity-carry csv-step-by"><span>Who did each step</span>
        {Object.keys(stepBy).length > 0 && <label className="csv-carry-toggle"><input type="checkbox" checked={ownBy} onChange={event => setOwnBy(event.target.checked)} />From its own column</label>}
        <small>{stepByText(units.map(unit => ({name: unit.name, by: usedBy[unit.column] === unit.column ? "its author" : usedBy[unit.column]})), picked.resourceColumn)}</small>
        <details className="csv-step-people"><summary>Choose step by step</summary>
          <div>{units.map(unit => <label key={unit.column}><span>{unit.name}</span>
            <select aria-label={`Who did ${unit.name}`} value={usedBy[unit.column] ?? ""} onChange={event => {setChosenBy(current => ({...(ownBy ? current : Object.fromEntries(units.map(item => [item.column, ""]))), [unit.column]: event.target.value})); setOwnBy(true);}}>
              <option value="">{picked.resourceColumn ? `${picked.resourceColumn} (the resource)` : "not known"}</option>
              {stepBy[unit.column] === unit.column && <option value={unit.column}>its author</option>}
              {stepPeople.filter(name => name !== picked.resourceColumn).map(name => <option key={name} value={name}>{name}</option>)}
            </select></label>)}</div></details></div>}
      {picked.caseColumn && !whole && !eachRow && <CaseBeside names={preview.names.filter(name => name !== picked.caseColumn && name !== picked.activityColumn && name !== picked.timestampColumn)} chosen={caseWith} label={columnLabel} onChange={setCaseBeside} />}
      {activity && !stepsFromDates && !stepsFromStatuses && <label className={joinWith ? "filters-field csv-activity-join" : "filters-field csv-activity-join csv-seldom"}><span>Activity joined with</span>
        <select aria-label="Activity joined with" value={joinWith ?? ""} onChange={event => setSecond(event.target.value || undefined)}>
          <option value="">None</option>
          {preview.names.filter(name => name !== activity).map(name => <option key={name} value={name}>{name || "(unnamed column)"}</option>)}
        </select><small>a second column read with it (“Approve” and “Invoice”: “Approve - Invoice”)</small></label>}
      {history && changeLog && <label className="filters-field csv-activity-only"><span>Changes of</span>
        <select aria-label="Changes of" value={only ?? ""} onChange={event => setOnly(event.target.value || undefined)}>
          <option value="">every field (“status: Done”)</option>
          {changeLog.fields.map(item => <option key={item.name} value={item.name}>{item.name} alone</option>)}
        </select><small>one field's changes alone: its new values are the steps</small></label>}
      {history && changeLog && only !== undefined && changeLog.fields.length > 1 && <div className="filters-field csv-milestone-steps csv-activity-also"><span>With the changes of</span>
        <div className="csv-milestone-list">{changeLog.fields.filter(item => item.name !== only).map(item => <label key={item.name} className="csv-carry-toggle"><input type="checkbox" checked={also.includes(item.name)}
          onChange={event => setAlso(current => event.target.checked ? [...current, item.name] : current.filter(name => name !== item.name))} />{item.name}</label>)}</div>
        <small>read as steps too, as the field and its new value (“assignee: carla”): who it went to between {only} changes</small></div>}
      {otherFields.length > 0 && <div className="filters-field csv-activity-carry"><span>Other fields</span>
        <label className="csv-carry-toggle"><input type="checkbox" checked={carry} onChange={event => setCarry(event.target.checked)} />Keep them at each step</label>
        <small>as they stood then (who it was assigned to when its {only} changed)</small></div>}
      {!moreRoles && <button type="button" className="link-button csv-more-roles" onClick={() => setMoreRoles(true)}>More columns to choose (lifecycle, columns joined)</button>}
    </fieldset>
    {preview.rows.length > 0 && <div className="table-scroll"><table className="csv-picker-preview"><thead><tr>{shownColumns.map(index => {const name = preview.names[index], role = roleOf(name); return <th key={index}>{numbered ? <input className="csv-column-name" aria-label={`Name of ${name}`} placeholder={name} value={columnNames[name] ?? ""} onChange={event => setColumnNames(current => ({...current, [name]: event.target.value}))} /> : name}{role ? <em> · {role.label}</em> : caseWith.includes(name) ? <em> · Case</em> : stepsFromDates && stepColumns.includes(name) ? <em> · {unitOf(name)?.start ? `${unitOf(name)!.start === name ? "Start" : "End"} of ${unitOf(name)!.name}` : "Step"}</em> : Object.values(usedBy).includes(name) ? <em> · Resource of {units.filter(unit => usedBy[unit.column] === name).map(unit => unit.name).join(", ")}</em> : join && name === join.second ? <em> · {join.only !== undefined ? "Activity (new value)" : "Activity (joined)"}</em> : stepsFromStatuses && statusColumns.includes(name) ? <em> · Step</em> : took?.column === name ? <em> · Step duration</em> : startOf(name) && <em> · Step start</em>}</th>;})}</tr></thead>
      <tbody>{preview.rows.map((row, index) => <tr key={index}>{shownColumns.map(column => <td key={column} title={(row[column] ?? "").length > 30 ? row[column] : undefined}>{row[column] ?? ""}</td>)}</tr>)}</tbody></table></div>}
    {/* Round LM-C381: where the table's columns are read as they stand; what makes the steps otherwise says so in words below. */}
    {ready && "options" in outcome && !stepsFromDates && !stepsFromStatuses && !visiting && !eachRow && !join && !gathered && !caseWith.length && picked.timestampColumn !== ROW_ORDER && timeColumns.length > 0
      && <OneCaseRead file={file} delimiter={preview.delimiter ?? ","} caseColumn={picked.caseColumn!} activityColumn={activity!} timeColumns={combined && split ? [split.date, split.time] : timeColumns} />}
    <div className="query-actions">
      <button ref={openButton} className="btn-open" disabled={disabled || readying || bare || "missing" in outcome || !!namesProblem} onClick={() => void open()}>Open log with these columns</button>
      {onCancel && <button className="btn-ghost" onClick={onCancel}>Cancel</button>}
      {"missing" in outcome && <span role="status">{outcome.missing}</span>}
      {stepAt >= 0 && (measures(sampleRows, stepAt, picked.activityColumn!)
        ? <span role="alert">“{picked.activityColumn}” holds measurements, and each different number would become a step of its own. Choose the column that says what happened; a table without one holds no process to show.</span>
        : stepEachRow && <span role="alert">{stepEachRow}</span>)}
      {namesProblem && <span role="alert">{namesProblem}</span>}
      {combined && split && <span role="status">{joinedTimestampText(split)}</span>}
      {stepsFromDates && milestones && stepColumns.length > 0 && <span role="status">{milestoneText(milestones, stepColumns, usedBy, picked.resourceColumn, apart, ownRows && namesRepeat ? picked.caseColumn : undefined, eachRow)}</span>}
      {namesRepeat && <label className="csv-carry-toggle"><input type="checkbox" checked={namesTogether} onChange={event => setNamesTogether(event.target.checked)} />Put the rows with the same {picked.caseColumn} together as one case</label>}
      {stepsFromStatuses && statuses && statusColumns.length > 0 && picked.timestampColumn && <span role="status">{statusTimesText(statuses, statusColumns, picked.timestampColumn)}</span>}
      {took && timeName && <span role="status">{stepDurationText(timeName, took)}</span>}
      {join && <span role="status">{activityJoinText(join, history)}{join.carry && otherFields.length > 0 ? ` ${carriedFieldsText(otherFields, join.only ?? "")}` : ""}</span>}
      {startColumn && <span role="status">{startTimestampText(startColumn, picked.timestampColumn!)}</span>}
      {endColumn && <span role="status">{endTimestampText(picked.timestampColumn!, endColumn)}</span>}
      {readying && <span role="status">Getting the table ready to open…</span>}
      {joining && <span role="alert">{joining}</span>}
    </div>
  </section>;
}
