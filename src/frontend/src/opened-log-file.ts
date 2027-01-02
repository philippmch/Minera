// Files opened from the landing page or the sidebar go to the backend by
// content: JSON is classified (Minera export, OCEL, EventTable), anything else
// is mined as CSV or XES (gzip bytes are read as gzip XES). pm4py's own OCEL
// extensions and gzip CSV need a step first, so they do not end up on the CSV
// path: a gzip CSV/TSV is decompressed in the browser, OCEL XML and SQLite are
// marked as object-centric and sent as they are (round OH), and an OCEL CSV
// (pm4py's ocel:eid, ocel:activity, ocel:timestamp header) is imported into
// standard OCEL JSON.
import { CUT_OFF, onlyNames, onlyNamesMessage, pictureEnding, xmlCutOff, zipCutOff } from "./broken-files";
import { closingOf, markClosing } from "./csv-closing";
import { keepEveryEvent, keepsEveryEvent } from "./csv-step-marks";
import { archiveLogFiles, isBlankFile, isOpenMarker, isZipName } from "./zip-archive";
import { hl7LogFile, hl7Note, isHl7Head, isHl7Name, keepHl7Note } from "./hl7-log";
import { blankTableFile } from "./blank-table";
import { isCalendarName, isMailName } from "./message-lines";
import { pickedProcess, programLogSlices, programNoteOf, programText, type ProgramNote } from "./program-logs";
import { isProgramLogName, keepProgramLogNote, messageFileLog, programLogFile, programLogNote } from "./program-log";
import { parquetCsv } from "./parquet-table";
import { partText, rowsCsvSlices, sheetsTableSlices, workbookParts, type WorkbookSheet } from "./xlsx-table";
import { isZipHead, sheetsWorkbook } from "./workbook-read";
import { workbookTable } from "./workbook-work";
import { keepFilteredFile } from "./filtered-files";
import { keepOpenedDownload } from "./log-setups";
import { xesPart } from "./xes-part";
import { isCompoundHead } from "./xls-sheets";
import { markupKind } from "./markup-sheets";
import { ruledListFile } from "./ruled-text";
import { documentParts } from "./docx-tables";
import { pdfPages } from "./pdf-read";
import { pdfSheets } from "./pdf-tables";
import { isMxmlHead, mxmlLogFile } from "./mxml-log";
import { fileWithoutWrappedRows } from "./csv-wrapped-rows";
import { fileWithoutPadding } from "./csv-padded";
import { keepRowOrder } from "./csv-row-order";
import { keepNumberedSteps } from "./csv-numbered-steps";
import { keepStepsAcross } from "./csv-across";
import { keepStepsUntil } from "./days-until";
import { keepOpenEnds } from "./csv-open-ends";
import { keepFirstStages } from "./csv-first-stages";
import { keepJsonCells } from "./csv-json-cells";
import { keepUnknownMarks } from "./csv-unknown-marks";
import { fileCasesText, keepFileCases, markFileCases } from "./csv-file-cases";
import { keepClockTimes } from "./csv-clock-times";
import { keepDayClocks } from "./csv-day-clocks";
import { keepDayRuns } from "./csv-day-runs";
import { keepPlainDigits } from "./csv-digits";
import { keepVersions } from "./csv-versions";
import { keepOldDates } from "./csv-old-dates";
import { keepTimeRanges } from "./csv-time-ranges";
import { keepDelayedClocks } from "./csv-delayed-clocks";
import { keepRowZones } from "./csv-row-zones";
import { keepDateOrder } from "./csv-date-order";
import { keepDateParts } from "./csv-date-parts";
import { keepDatev } from "./csv-datev";
import { keepOutline } from "./csv-outline";
import { keepSplitNames } from "./csv-split-names";
import { keepCodeGroups } from "./code-groups";
import { keepPathParts } from "./path-parts";
import { keepMailDomains } from "./mail-domains";
import { keepSalesLines } from "./sales-lines";
import { keepReplies } from "./reply-threads";
import { keepTrips } from "./trips";
import { keepBookings } from "./bookings";
import { keepKindTimes } from "./kinds-time";
import { keepKindCodes } from "./kind-codes";
import { keepNotDone } from "./steps-not-done";
import { keepPlatformLines } from "./platform-lines";
import { keepBedMoves } from "./bed-moves";
import { keepCodeWords } from "./code-words";
import { keepLimits } from "./sla-kept";
import { keepBlankSteps } from "./csv-blank-steps";
import { keepStatusRows } from "./csv-status-rows";
import { keepRelativeTimes } from "./csv-relative-times";
import { keepWrittenChanges } from "./csv-written-changes";
import { keepRunNumbers } from "./csv-run-numbers";
import { keepStepTexts } from "./csv-step-texts";
import { keepMended } from "./csv-mended";
import { keepFilledDown } from "./csv-filled-down";
import { keepSignedDates } from "./csv-signed-dates";
import { keepHandTimes } from "./csv-hand-times";
import { keepStepClocks } from "./csv-step-clocks";
import { keepSheetLayout, markSheetLayout } from "./sheet-layout";
import { keepReadAmounts } from "./csv-amounts";
import { keepOwnColumns, lookupNoticeText, markOwnColumns, type LookupInfo } from "./lookup-join";
import { keepsText, keepText, PIECE_BYTES } from "./file-text";
import { eachPlaceBy, helped } from "./table-work";
import { utf8LookJob } from "./utf8-look";
import { inSlices, textParts } from "./slices";
import { versionsText } from "./export-versions";
import { unionTells, unionText, type UnionNote } from "./csv-union";
import { encodingPick, keepEncodingPick, likelyEncoding, pieceDecoder, readsGarbled, TWICE } from "./text-encoding";
import { stepTablesText, type StepTablesInfo } from "./step-tables";
import { DUMP_LIMIT, readDump } from "./sql-dump";
import { columnsOf, countedTables, databaseSheets, isOcelDatabase, SQLITE_LIMIT, SqliteFile, type TableSource } from "./sqlite-tables";
import { databaseView, databaseViews, preparedLog, type DatabaseView } from "./sqlite-views";
import { isOtherProgramName, otherProgramEnding, otherProgramTables, tableCsvSlices } from "./other-programs";
import { tableSource, type NamedRoles } from "./data-tables";
import { isJsonRecordsName, jsonPick, jsonPickFile, isObjectCentricFile, jsonRecordsTable, keepJsonTableNote, markObjectCentricFile, recordsTable } from "./json-table";
import { isKnownXml, isModelXml, xmlDocumentSlices, XML_LIMIT, xmlText } from "./xml-records";

export type OpenedFileRoute = "ocel_json" | "ocel_xml" | "ocel_sqlite" | "gzip_table" | "gzip_json" | "gzip_mxml" | "gzip_xml" | "sql_dump" | "gzip_sql" | "mxml" | "as_is";

/** How an opened file reaches the backend, decided by its extension. */
export function openedFileRoute(name: string): OpenedFileRoute {
  if (/\.jsonocel$/i.test(name)) return "ocel_json";
  if (/\.xmlocel$/i.test(name)) return "ocel_xml";
  if (/\.sqlite3?$/i.test(name)) return "ocel_sqlite";
  if (/\.(csv|tsv)\.gz$/i.test(name)) return "gzip_table";
  if (/\.(json|jsonl|ndjson)\.gz$/i.test(name)) return "gzip_json";
  if (/\.sql$/i.test(name)) return "sql_dump";
  if (/\.sql\.gz$/i.test(name)) return "gzip_sql";
  if (/\.mxml\.gz$/i.test(name)) return "gzip_mxml";
  if (/\.mxml$/i.test(name)) return "mxml";
  if (/\.xml\.gz$/i.test(name)) return "gzip_xml";
  return "as_is";
}

/**
 * An OCEL XML saved as plain ".xml" (as the OCEL 2.0 downloads are named): it declares object or event types
 * (2.0), or object globals and ocel: keys (1.0), and has no XES traces.
 */
export function isOcelXmlHead(head: string): boolean {
  return !/<trace\b/.test(head) && /<(object-types|event-types)\b|<global\s+scope="object"|key="(ocel:|object-types")/.test(head);
}

/** SQLite's file header: an OCEL 2.0 database saved under another extension (".db"). */
export function isSqliteHead(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 16)) === "SQLite format 3\0";
}

/** Whether a failure while decompressing means the browser ran out of memory. */
function outOfMemory(cause: unknown): boolean {
  return cause instanceof RangeError ||
    (cause instanceof Error && /out of memory|allocation (size|failed)|NS_ERROR_OUT_OF_MEMORY/i.test(`${cause.name} ${cause.message}`));
}

// Decompressed bytes are folded into a Blob every 16 MiB, so the browser can
// keep them in its blob store (on disk for large files) instead of the page
// holding every chunk until the end.
const BLOB_FOLD_BYTES = 16 << 20;

/**
 * Decompresses a gzip upload into a File with the given name. An abort of
 * `signal` cancels the decompression and rejects with the signal's reason;
 * running out of memory is told apart from a file that is not gzip.
 */
export async function gunzipFile(file: Blob, name: string, type = "text/csv", signal?: AbortSignal): Promise<File> {
  if (typeof DecompressionStream === "undefined") throw new Error("this browser cannot decompress gzip; extract the file first");
  signal?.throwIfAborted();
  const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const cancel = () => { reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  let folded = new Blob([]);
  // Decompressed chunks own plain (never shared) buffers.
  let pending: Uint8Array<ArrayBuffer>[] = [];
  let pendingBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      pending.push(value as Uint8Array<ArrayBuffer>);
      pendingBytes += value.byteLength;
      if (pendingBytes >= BLOB_FOLD_BYTES) {
        folded = new Blob([folded, ...pending]);
        pending = [];
        pendingBytes = 0;
      }
    }
    return new File([folded, ...pending], name, { type });
  } catch (cause) {
    if (signal?.aborted) throw signal.reason;
    if (outOfMemory(cause)) throw new Error("the browser ran out of memory while decompressing the file; extract it first");
    const [first, second] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    throw new Error(first === 0x1f && second === 0x8b ? "this compressed file is damaged or ends in the middle: its download broke off before it was done. Download it again, and open that file." : "the file is not valid gzip");
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

/** pm4py's OCEL CSV export names its event columns ocel:eid, ocel:activity and ocel:timestamp. */
export function isOcelCsvHeader(head: string): boolean {
  const line = head.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  return ["ocel:eid", "ocel:activity", "ocel:timestamp"].every(name => line.includes(name));
}

/** Why a file cannot be opened as a log, for files people often try (spreadsheets, models, documents); null otherwise. */
export function unsupportedLogFileMessage(name: string): string | null {
  if (/\.numbers$/i.test(name))
    return "a Numbers spreadsheet cannot be opened directly. In Numbers choose File, Export To, Excel (or CSV) and open that file.";
  if (/\.(pnml|bpmn|ptml|dfg)$/i.test(name))
    return "this is a process model, not an event log. Open an event log first; Conformance can then check it against this model, and the Models tools below open models on their own.";
  if (/\.(drawio|dio|vsd|vsdx|vsdm|mmd|mermaid)(\.(png|svg|xml))?$/i.test(name))
    return "this is a drawing of a process, not an event log. Open an event log first; Conformance can then check it against this drawing.";
  if (/\.pptx?$/i.test(name))
    return "this is a presentation, not an event log. Open a CSV, Excel, XES or OCEL file; if a process is drawn on a slide, Conformance can then check the log against it.";
  if (/\.(bak|mdf|frm|ibd|dmp|dump)$/i.test(name))
    return "this database file cannot be opened directly (Access, SQLite and dBase files and .sql dumps can). Export the table with the log as CSV, or the database as an .sql dump, and open that file.";
  if (/\.(pst|ost|msg)$/i.test(name))
    return "Outlook's own files cannot be opened directly. In Outlook choose File, Open & Export, Import/Export, and export the folder as comma separated values, or save the calendar as .ics, and open that file.";
  if (/\.(orc|avro|pkl|pickle|por|sas7bdat|xpt|h5|hdf5?)$/i.test(name))
    return "this kind of data file cannot be opened directly (CSV, Excel, Parquet, Feather, JSON and the files of R, SPSS and Stata can). Write the table as CSV or Parquet with the program that made it, in Python as df.to_csv(\"log.csv\", index=False), and open that file.";
  if (/\.(doc|odt|rtf|pages)$/i.test(name))
    return "this kind of document cannot be opened directly (.docx can). Save it as .docx, or copy its table into a spreadsheet, and open that file.";
  if (/\.(png|jpe?g|heic|webp|gif|svg)$/i.test(name))
    return "this is not an event log. Open a CSV, Excel, XES or OCEL file.";
  if (/\.(7z|rar|xz)$/i.test(name))
    return "this archive format cannot be opened directly (.zip, .tar.gz, .gz and .bz2 can). Extract the log from it and open that file.";
  return null;
}

/** Round LM-C84: how a file's text was read when it was not plain UTF-8. */
export interface EncodingNote {
  /** The file as picked, to read it in another encoding. */
  source: File;
  encoding: string;
  /** Chosen by the user, not told by the text. */
  picked: boolean;
}
const encodingNotes = new WeakMap<File, EncodingNote>(), knownUtf8 = new WeakSet<File>();
/** A file written here from text: known to be UTF-8. */
export const markUtf8 = (file: File): File => { knownUtf8.add(file); return file; };
export const encodingNote = (file: File | null | undefined): EncodingNote | undefined => file ? encodingNotes.get(file) : undefined;
const keepEncodingNote = (from: File, to: File): File => {
  const note = encodingNotes.get(from);
  if (note && from !== to) encodingNotes.set(to, note);
  return to;
};

/** The file set to be read in `encoding`, whatever its text looks like. */
export function fileInEncoding(file: File, encoding: string): File {
  const { encoding: _before, ...part } = filePick(file) ?? {};
  return fileWithPick(file, { ...part, encoding });
}

/** Bytes read at a time while a whole file is decoded. */
const TEXT_PIECE = 1 << 23;
/** How much of a text's foreign words tells its encoding. */
const TELLING_BYTES = 1 << 21;

/**
 * A table whose bytes are not UTF-8 (Excel's "CSV" saves the code page of its country) re-encoded as UTF-8, so
 * "Aktivität" and "Проверка" stay readable instead of failing or turning into replacement characters; otherwise the
 * file itself. Round LM-C84: the encoding is told by the text (text-encoding.ts) or chosen, and one that shows only
 * after the first megabyte is found as well. `declared` is the encoding a file names itself.
 */
export async function utf8TableFile(file: File, signal?: AbortSignal, declared?: string): Promise<File> {
  if (knownUtf8.has(file)) return file;
  // A choice carried over from the last export does not hold for one that is UTF-8.
  const picked = encodingPick(file);
  const head = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer());
  // Excel's "Unicode Text" and some database exports write UTF-16: every
  // character takes two bytes, half of them zero, which reads as valid UTF-8
  // (columns not found). Its byte order mark, or zeros in every other byte, tells it apart.
  const utf16 = utf16Order(head);
  if (utf16) return decodedTableFile(file, utf16, false, signal);
  const strict = new TextDecoder("utf-8", { fatal: true });
  let garbled = false, seen = false;
  // Round NE: a table's text is kept for the pass that reads it next, and a piece is read while one is looked at.
  const texts: string[] | null = /\.(csv|tsv|txt)$/i.test(file.name) && keepsText(file) ? [] : null;
  const bytes = async (at: number) => new Uint8Array(await file.slice(at, at + PIECE_BYTES).arrayBuffer());
  // Round PI: a text nobody reads next is looked through by the helpers.
  const looked = texts || !helped(file) ? null : await lookedThrough(file, signal);
  if (looked) {
    if (looked.foreign !== null && picked !== "utf-8" && readsGarbled((await file.slice(looked.foreign, looked.foreign + PIECE_BYTES).text()).slice(0, TELLING_BYTES))) return decodedTableFile(file, TWICE, false, signal);
    if (looked.broken !== null) return decodedTableFile(file, picked ?? declared ?? likelyEncoding(await tellingBytes(file, looked.broken, signal)), picked !== undefined, signal);
    knownUtf8.add(file);
    return file;
  }
  let ahead = file.size <= head.length ? Promise.resolve(head) : bytes(0);
  for (let at = 0; at < file.size || at === 0; at += PIECE_BYTES) {
    const piece = await ahead, more = at + PIECE_BYTES < file.size;
    signal?.throwIfAborted();
    if (more) { ahead = bytes(at + PIECE_BYTES); ahead.catch(() => undefined); }
    try {
      // stream: a multi-byte character cut at the end of the slice is not an error.
      const text = strict.decode(piece, { stream: more });
      texts?.push(text);
      if (!seen && text.length < piece.length) { seen = true; garbled = picked !== "utf-8" && readsGarbled(text.slice(0, TELLING_BYTES)); if (garbled) break; }
    } catch {
      return decodedTableFile(file, picked ?? declared ?? likelyEncoding(await tellingBytes(file, at, signal)), picked !== undefined, signal);
    }
  }
  if (garbled) return decodedTableFile(file, TWICE, false, signal);
  knownUtf8.add(file);
  if (texts) keepText(file, texts);
  return file;
}

/** Where the first pieces of the file begin that hold letters beyond ASCII, and bytes that are no UTF-8 (nothing after those is looked at); null where a piece was not looked at. */
async function lookedThrough(file: File, signal?: AbortSignal): Promise<{ foreign: number | null; broken: number | null } | null> {
  const found: { foreign: number | null; broken: number | null } = { foreign: null, broken: null };
  let at = 0, missed = false;
  await eachPlaceBy(file, PIECE_BYTES, utf8LookJob, { file, size: PIECE_BYTES }, (look) => {
    signal?.throwIfAborted();
    if (look === null) { missed = true; return false; }
    if (look === "broken") { found.broken = at; return false; }
    if (look === "foreign") found.foreign ??= at;
    at += PIECE_BYTES;
  });
  return missed ? null : found;
}

/** Round LM-C84: an XES log in the encoding it names (or is found to be in), as the UTF-8 the server reads. */
async function readableXes(file: File, signal?: AbortSignal): Promise<File> {
  const named = /^[^<]*<\?xml[^>]*\sencoding=["']([\w.:-]+)["']/i.exec(new TextDecoder("latin1").decode(await file.slice(0, 1 << 10).arrayBuffer()))?.[1];
  let declared: string | undefined;
  if (named && !/^utf-?(8|16)$/i.test(named)) try { declared = new TextDecoder(named).encoding; } catch { /* an unknown name: told by the text */ }
  const readable = await utf8TableFile(file, signal, declared), note = encodingNotes.get(readable);
  // What the file says of itself is no guess to be checked.
  if (note && !note.picked && note.encoding === declared) encodingNotes.delete(readable);
  if (readable === file) return file;
  const head = await readable.slice(0, 1 << 10).text(), prolog = head.slice(0, head.indexOf("?>") + 2), said = prolog.replace(/(\sencoding=["'])[\w.:-]+/i, "$1UTF-8");
  if (said === prolog) return readable;
  // The prolog is ASCII: as many bytes as characters.
  const log = new File([said, readable.slice(prolog.length)], file.name, { type: file.type, lastModified: file.lastModified });
  knownUtf8.add(log);
  return keepEncodingNote(readable, log);
}

/** Gzip bytes up to which a log is unpacked to look at all of its text; beyond, only its first line tells. */
const LOOKED_THROUGH = 16 << 20;
/** Round LM-C85: the same for one packed as ".xes.gz", which the server unpacks itself where it is UTF-8. */
async function readableGzipXes(file: File, signal?: AbortSignal): Promise<File> {
  if (typeof DecompressionStream === "undefined") return file;
  if (file.size > LOOKED_THROUGH) {
    const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const first = await reader.read().catch(() => null);
    reader.cancel().catch(() => undefined);
    const head = first?.value as Uint8Array | undefined, named = head && /^[^<]*<\?xml[^>]*\sencoding=["']([\w.:-]+)["']/i.exec(new TextDecoder("latin1").decode(head.subarray(0, 1 << 10)))?.[1];
    if (!head || !utf16Order(head) && (!named || /^(utf-?8|us-ascii)$/i.test(named))) return file;
  }
  // What is no gzip file is told by the server.
  const plain = await gunzipFile(file, file.name.replace(/\.gz$/i, ""), "application/xml", signal).catch((cause: unknown) => { if (signal?.aborted) throw cause; return null; });
  if (!plain) return file;
  keepEncodingPick(file, plain);
  const readable = await readableXes(plain, signal);
  return readable === plain ? file : readable;
}

/** Lines with bytes beyond ASCII from `from` on: a big table's first megabytes may hold only a few. */
async function tellingBytes(file: File, from: number, signal?: AbortSignal): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let at = from; at < file.size && size < TELLING_BYTES && at < from + 8 * TEXT_PIECE; at += TEXT_PIECE) {
    const piece = new Uint8Array(await file.slice(at, at + TEXT_PIECE).arrayBuffer());
    signal?.throwIfAborted();
    for (let i = 0; i < piece.length && size < TELLING_BYTES; i++) {
      if (piece[i] < 0x80) continue;
      const start = piece.lastIndexOf(10, i) + 1, stop = piece.indexOf(10, i), line = piece.subarray(start, Math.min(stop < 0 ? piece.length : stop + 1, start + (1 << 16)));
      parts.push(line);
      size += line.length;
      i = start + line.length - 1;
    }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}

/**
 * The file decoded from `encoding` and written as UTF-8 (without a byte order
 * mark), piece by piece: round LM-C6, a Windows-1252 export of a few hundred
 * megabytes no longer becomes one string longer than a browser holds.
 */
async function decodedTableFile(file: File, encoding: string, picked: boolean, signal?: AbortSignal): Promise<File> {
  const parts: Blob[] = [], texts: string[] = [], decode = pieceDecoder(encoding);
  for (let at = 0; at < file.size || at === 0; at += TEXT_PIECE) {
    const read = decode(new Uint8Array(await file.slice(at, at + TEXT_PIECE).arrayBuffer()), at + TEXT_PIECE >= file.size), text = at === 0 ? read.replace(/^\uFEFF/, "") : read;
    // Round ND: handed over piece by piece, as a table rewritten is.
    parts.push(new Blob([text]));
    texts.push(text);
    signal?.throwIfAborted();
  }
  const decoded = new File(parts, file.name, {type: file.type || "text/csv", lastModified: file.lastModified});
  knownUtf8.add(decoded);
  keepText(decoded, texts);
  encodingNotes.set(decoded, { source: file, encoding, picked });
  return decoded;
}

/** "utf-16le" or "utf-16be" when the bytes are UTF-16 text (by its byte order mark, or by zero bytes in every other place), else null. */
export function utf16Order(head: Uint8Array): "utf-16le" | "utf-16be" | null {
  if (head.length >= 2 && head[0] === 0xff && head[1] === 0xfe) return "utf-16le";
  if (head.length >= 2 && head[0] === 0xfe && head[1] === 0xff) return "utf-16be";
  const pairs = Math.min(head.length >> 1, 512);
  if (pairs < 4) return null;
  let evenZero = 0, oddZero = 0;
  for (let i = 0; i < pairs; i++) { if (head[2 * i] === 0) evenZero++; if (head[2 * i + 1] === 0) oddZero++; }
  if (oddZero > pairs * 0.9 && evenZero === 0) return "utf-16le";
  if (evenZero > pairs * 0.9 && oddZero === 0) return "utf-16be";
  return null;
}

/** Round LM-C63: files read as a workbook, told by their name; what they hold is told by their first bytes. */
const WORKBOOK_NAME = /\.(xlsx|xlsm|xlsb|xls|xlt|ods|html?|mht|mhtml)$/i;
const isWorkbookBytes = (head: Uint8Array) => isZipHead(head) || isCompoundHead(head);

const csvFile = async (pieces: readonly string[], name: string, signal?: AbortSignal): Promise<File> => new File(await textParts(pieces, signal), name, { type: "text/csv" });

const notedLines = (file: File, lines: readonly string[], signal?: AbortSignal): Promise<File | null> =>
  programLogFile(new File([lines.join("\n")], `${file.name}.txt`, { type: "text/plain", lastModified: file.lastModified }), false, signal, file);

/** Round LM-C369: a PDF's tables as the sheets of a workbook, or the notes in one without any. */
async function pdfLog(file: File, signal?: AbortSignal): Promise<{ sheets: WorkbookSheet[] } | File> {
  const { sheets, lines } = pdfSheets(await pdfPages(file, signal));
  if (sheets.some((sheet) => sheet.rows.length > 2)) return { sheets };
  const notes = await notedLines(file, lines, signal);
  if (notes) return notes;
  throw new Error("this PDF holds text but no table Minera can find in it. If the program it came from can also export CSV or Excel, open that file.");
}

/** Round LM-C121: a Word document's tables, or the notes in one without any, as the file it would be in a program made for them. */
async function documentLog(file: File, signal?: AbortSignal): Promise<{ sheets: WorkbookSheet[] } | File> {
  let xml = "";
  try { xml = await partText(file, (await workbookParts(file)).get("word/document.xml"), signal); } catch (cause) { if (signal?.aborted) throw cause; }
  if (!xml) throw new Error("this is no Word document Minera can read (it may be protected by a password). Copy its table into a spreadsheet and open that file.");
  const { sheets, lines } = documentParts(xml);
  if (sheets.some((sheet) => sheet.rows.length > 2)) return { sheets };
  const notes = await notedLines(file, lines, signal);
  if (notes) return notes;
  throw new Error("this document holds no table, and no lines with a day and the order or case they are about. Open a CSV, Excel, XES or OCEL file.");
}

/** Text saved under a workbook's name (SAP and many web applications write tabs between fields as ".xls"), as a table. */
async function textWorkbook(file: File): Promise<File> {
  const text = await utf8TableFile(file), head = await text.slice(0, 1 << 16).text();
  if (!head.split(/\r?\n/).slice(0, 20).some((line) => /[\t,;|]/.test(line)) || head.includes("\0")) throw new Error(/\.xls[xm]$/i.test(file.name)
    ? "the file is not a valid Excel workbook (.xlsx). Save the sheet as CSV (UTF-8) and open that file."
    : "the file is not a workbook Minera can read. Save the sheet as .xlsx or as CSV (UTF-8) and open that file.");
  const tabs = head.split(/\r?\n/).slice(0, 20).filter((line) => line.includes("\t")).length;
  return keepEncodingNote(text, new File([text], `${file.name}.${tabs ? "tsv" : "csv"}`, { type: tabs ? "text/tab-separated-values" : "text/csv", lastModified: file.lastModified }));
}

/** A text table as opened: UTF-8, and a list drawn with bars and dashes (SAP's "unconverted" lists) as a plain CSV. */
async function textTable(file: File, signal?: AbortSignal): Promise<File> {
  const decoded = await utf8TableFile(file, signal), text = await fileWithoutWrappedRows(decoded, signal) ?? decoded;
  return keepEncodingNote(decoded, await ruledListFile(text, signal) ?? (/\.(?:txt|dat|data|prn|lst|asc)$/i.test(file.name) ? await blankTableFile(text, signal) : null) ?? (/\.txt$/i.test(file.name) ? await programLogFile(text, false, signal, file) : null) ?? text);
}

/** Round LM-C75: a plain database's tables as a log, put together as the sheets of a workbook are; null for an OCEL database. */
async function databaseLog(file: File, source: TableSource, signal?: AbortSignal, views: readonly DatabaseView[] = []): Promise<File | null> {
  const picked = sheetPicks.get(file), prepared = views.find((view) => view.name === picked) ?? (picked === undefined ? preparedLog(views) : undefined);
  const listed = (without?: string) => views.filter((view) => view.name !== without).map((view) => ({ name: view.name, rows: view.count }));
  if (prepared) {
    // Read whole only now; one too large for that is no reason not to open the tables.
    const view = prepared.rows.length >= prepared.count ? prepared : await databaseView(file, prepared.name, signal).catch((cause: unknown) => { if (signal?.aborted || picked !== undefined) throw cause; return null; });
    if (view) {
      const tables = countedTables(source).counted.map(({ name, rows }) => ({ name, rows }));
      const log = await csvFile(await inSlices(rowsCsvSlices([view.names, ...view.rows]), signal), `${file.name}.csv`, signal);
      workbookNotes.set(log, { workbook: file, opened: [view.name], rows: view.rows.length, others: [...listed(view.name), ...tables], picked: picked !== undefined, page: true, view: true });
      return log;
    }
  }
  // Round LM-C228: Redmine's, osTicket's or PrestaShop's tables by what they mean, not by how their columns are called.
  const process = pickedProcess(picked), program = picked === undefined || process !== undefined ? await inSlices(programLogSlices(source.tables.map((table) => ({ name: table.name, columns: columnsOf(table), get count() { return source.count(table); }, rows: () => source.rows(table) })), process), signal) : null;
  signal?.throwIfAborted();
  if (program) {
    const log = await csvFile(program.parts, `${file.name}.csv`, signal), { counted } = countedTables(source), read = (name: string) => program.used.includes(name);
    workbookNotes.set(log, { workbook: file, opened: counted.filter(({ table }) => read(table.name)).map(({ name }) => name), rows: program.rows, others: counted.filter(({ table }) => !read(table.name)).map(({ name, rows }) => ({ name, rows })), picked: false, page: true, program: { ...programNoteOf(program), main: counted.filter(({ table }) => program.main.includes(table.name)).map(({ name }) => name) } });
    return log;
  }
  const found = await inSlices(databaseSheets(source, process === undefined ? picked : undefined), signal);
  signal?.throwIfAborted();
  if (!found) return null;
  const { sheets, large, others, naming, secret } = found, table = large ? { parts: large.parts, opened: [large.name], rows: large.rows, others: [] } : await inSlices(sheetsTableSlices(sheets, picked, "table"), signal);
  const log = await csvFile(table.parts, `${file.name}.csv`, signal);
  if ("own" in table && table.own !== undefined) markOwnColumns(log, table.own);
  workbookNotes.set(log, { ...("lookups" in table ? { lookups: table.lookups } : {}), ...("steps" in table && table.steps ? { steps: table.steps } : {}), workbook: file, opened: table.opened, rows: table.rows, others: [...[...table.others, ...others].filter((other) => !naming.includes(other.name)), ...listed()], picked: picked !== undefined, page: true, ...(naming.length ? { naming } : {}), ...(secret.length ? { secret } : {}) });
  return log;
}

/** Round LM-C370: what Access, R, SPSS, Stata, dBase or Arrow keeps, as the log it holds. */
async function otherProgramLog(file: File, signal?: AbortSignal): Promise<File> {
  // Places in the file that lie outside of it: nobody can do anything with the browser's words for that.
  try { return await otherProgramTable(file, signal); }
  catch (cause) { if (cause instanceof RangeError || cause instanceof TypeError) throw new Error("this file is damaged, or was still being written when it was copied. Copy or save it once more, and open that file."); throw cause; }
}
async function otherProgramTable(file: File, signal?: AbortSignal): Promise<File> {
  const held = await otherProgramTables(file, encodingPick(file)), picked = sheetPicks.get(file);
  signal?.throwIfAborted();
  if ("database" in held) { const log = await databaseLog(file, held.database, signal); if (log) return log; throw new Error("the object-centric tables in this database cannot be read from it. Export them as an OCEL file, and open that."); }
  const { tables } = held, filled = tables.filter((table) => table.rows > 0), rest = filled.length ? filled : tables;
  // bupaR's logs say of themselves that they are; any other are looked through as the tables of a database.
  const one = rest.length === 1 ? rest[0] : rest.find((table) => picked === undefined ? table.roles : table.name === picked);
  if (!one) return (await databaseLog(file, tableSource(rest), signal))!;
  const log = await csvFile(await inSlices(tableCsvSlices(one), signal), `${file.name}.csv`, signal);
  if (one.skipped.length) leftOut.set(log, one.skipped);
  if (one.roles) namedRoles.set(log, one.roles);
  if (rest.length > 1) workbookNotes.set(log, { workbook: file, opened: [one.name], rows: one.rows, others: rest.filter((table) => table !== one).map(({ name, rows }) => ({ name, rows })), picked: picked !== undefined, page: true });
  return log;
}
const namedRoles = new WeakMap<File, NamedRoles>();
/** The columns a file itself names as the case, the step and its time (a log of R's bupaR). */
export const rolesOfFile = (file: File): NamedRoles | undefined => namedRoles.get(file);

/** Round LM-C82: an XML export's records as a table; an error in words where it holds none. */
async function xmlTable(file: File, signal?: AbortSignal): Promise<File> {
  if (file.size > XML_LIMIT) throw new Error("this XML file is larger than the browser can read (256 MB). Export the log as CSV and open that file, or in several smaller files.");
  let value: Awaited<ReturnType<typeof readXml>>;
  try { value = await readXml(file, signal); } catch (cause) {
    if (signal?.aborted || outOfMemory(cause)) throw cause;
    throw new Error(`${file.name} is not valid XML (${cause instanceof Error ? cause.message : String(cause)}).`);
  }
  const table = value === null ? null : await recordsTable(file, value, signal);
  if (!table) throw new Error("this XML file holds no list of records Minera can read as events. Open a CSV, XES or OCEL file, or an XML export with an element for each event.");
  return table;
}
const readXml = async (file: File, signal?: AbortSignal) => inSlices(xmlDocumentSlices(await xmlText(file)), signal);

/** The file to open in place of `file`: converted when its extension (or an OCEL CSV header) needs it, otherwise itself. */
export async function openableLogFile(file: File, signal?: AbortSignal): Promise<File> {
  // Round MT: an object-centric log the backend wrote needs no look through its text.
  if (isObjectCentricFile(file)) return file;
  const before = readBefore.get(file);
  if (before) return before;
  if (/\.xes(?:\.gz)?$/i.test(file.name)) keepFilteredFile(await xesPart(file), file.name);
  const opened = await openedLogFile(file, signal);
  if (opened !== file) readBefore.set(file, opened);
  return opened;
}
/**
 * Round MV: what a file was read as, for as long as the file is held. A table is read once for its columns to be chosen
 * and again to be opened with them, which for a workbook of half a million rows was the longer part of either. Another
 * sheet, list or encoding is asked for with a file of its own (`fileWithPick`).
 */
const readBefore = new WeakMap<File, File>();

async function openedLogFile(file: File, signal?: AbortSignal): Promise<File> {
  // Round LM-C90: Gerrit's answers begin with a line that keeps web pages from reading them.
  if (/\.json$/i.test(file.name) && await file.slice(0, 4).text() === ")]}'") file = new File([file.slice(4)], file.name, { type: file.type, lastModified: file.lastModified });
  if (isOpenMarker(file.name)) throw new Error(`this is only the mark Excel or Word keeps beside a file that is open. Open “${file.name.slice(2)}” instead, the file without “~$” in front.`);
  // Round LM-C128: it opened as a log of no events.
  if (await isBlankFile(file)) throw new Error("this file is empty: whatever wrote it stopped before the first line, or found nothing to write. Export it again, over a time with something in it, and open that file.");
  // Round LM-C170: a picture or a PDF under another ending, and a table of names only.
  const picture = /\.(?:pdf|png|jpe?g|gif|webp)$/i.test(file.name) ? null : await pictureEnding(file);
  // Round LM-C369: a PDF is one under any name.
  if (picture === ".pdf") return openedLogFile(new File([file], `${file.name}.pdf`, { lastModified: file.lastModified }), signal);
  if (picture) throw new Error("this is a picture, whatever its name says. Open the CSV, Excel, JSON or XES file the log was exported to.");
  if (await zipCutOff(file)) throw new Error(CUT_OFF);
  const columns = /\.(?:csv|tsv|txt)$/i.test(file.name) ? await onlyNames(file) : null;
  if (columns !== null) throw new Error(onlyNamesMessage(columns));
  const opened = await convertedLogFile(file, signal);
  // Round LM-C83: names and cells with blanks around them, in a sheet as in a text.
  if (!/\.(csv|tsv|txt)$/i.test(opened.name) || programLogNote(opened) || hl7Note(opened) || /^\uFEFF?\s*</.test(await opened.slice(0, 1 << 10).text())) return opened;
  const tidy = await fileWithoutPadding(opened, signal);
  return tidy ? keepLeftOutColumns(opened, tidy) : opened;
}

/** The endings the rest of this file reads, or says of why not. */
const KNOWN_ENDING = /\.(?:csv|tsv|txt|text|tab|psv|dsv|dat|prn|lst|asc|rpt|md|markdown|xes|mxml|xml|xmlocel|json|jsonl|ndjson|jsonocel|xls|xlt|xlsx|xlsm|xlsb|ods|htm|html|mht|mhtml|docx|pdf|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|sql|sqlite3?|db|db3|s3db|sdb|zip|gz|bz2|tgz|tar|log|out|hl7|mbox|eml|ics|ical|vcs)$/i;
/** Whether the lines are rows of one table: nearly all with the same number of separators, two or more. */
function alikeLines(text: string, cut: boolean): boolean {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/), rows = (cut && lines.length > 3 ? lines.slice(0, -1) : lines).filter((line) => line.trim() !== "");
  if (rows.length < 3) return false;
  return ["\t", ";", "|", ","].some((mark) => { const held = rows.map((row) => row.split(mark).length); return held[0] > 2 && held.filter((count) => count === held[0]).length >= rows.length * 0.9; });
}

/**
 * Round LM-C145: the ending a file without one would have ("queue_log" of a telephone system, "orders" or "export.2025-03"
 * of a nightly job), told by how it begins; null for one that has an ending, or is nothing Minera reads.
 */
export async function missingEnding(file: File): Promise<string | null> {
  // Round LM-C146: and one whose ending only its own program knows ("orders.edi", "history.asp_export"): as a table or a
  // document it opens like any other, everything else is refused by its name as before.
  const named = /\.[a-z][\w-]{0,9}$/i.test(file.name);
  if (named && KNOWN_ENDING.test(file.name)) return null;
  const bytes = new Uint8Array(await file.slice(0, 1 << 12).arrayBuffer());
  if (isSqliteHead(bytes)) return ".sqlite";
  const other = otherProgramEnding(bytes);
  if (other) return other;
  // A program's own archive (.pbix, .vsdx) is no workbook.
  if (isWorkbookBytes(bytes)) return named && bytes[0] === 0x50 && !/xl\/|opendocument\.spreadsheet/.test(new TextDecoder("latin1").decode(bytes)) ? null : ".xlsx";
  const start = new TextDecoder("latin1").decode(bytes).replace(/^(?:ï»¿)?\s+|^ï»¿/, ""), wide = bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0xfe && bytes[1] === 0xff;
  if (start.includes("\0") && !wide) return null;
  if (/^[{[]\s*["{[]/.test(start)) return ".json";
  if (named && !start.startsWith("<") && !alikeLines(wide ? new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes) : start, bytes.length === 1 << 12)) return null;
  return !start.startsWith("<") ? ".txt" : /<log\b/.test(start) ? ".xes" : /^<(?:!doctype\s+html|html)\b/i.test(start) ? ".html" : ".xml";
}

async function convertedLogFile(file: File, signal?: AbortSignal): Promise<File> {
  const unsupported = unsupportedLogFileMessage(file.name);
  if (unsupported) throw new Error(unsupported);
  const ending = isProgramLogName(file.name) || isHl7Name(file.name) || isMailName(file.name) || isCalendarName(file.name) ? null : await missingEnding(file);
  if (ending) return convertedLogFile(keepEncodingPick(file, new File([file], `${file.name}${ending}`, { lastModified: file.lastModified })), signal);
  // Round LM-C370: packed with bzip2.
  if (/\.bz2$/i.test(file.name)) {
    const unpacked = await inSlices((await import("./bunzip2")).bunzip2Slices(new Uint8Array(await file.arrayBuffer())), signal);
    return openableLogFile(keepEncodingPick(file, new File([unpacked], file.name.replace(/\.bz2$/i, ""), { lastModified: file.lastModified })), signal);
  }
  if (isOtherProgramName(file.name)) return otherProgramLog(file, signal);
  // Round LM-C26: a zip archive opens the log inside (parts of one export as one log).
  if (isZipName(file.name)) {
    const files = await archiveLogFiles(file, signal);
    if (files.length === 1) return openableLogFile(files[0], signal);
    const { combinedLogFile } = await import("./combined-log");
    const joined = await combinedLogFile(files, signal);
    // The others were empty.
    return files.includes(joined) ? openableLogFile(joined, signal) : joined;
  }
  // Round LM-C86: what "git log" prints has no cases, and as a table it was read by whatever commas its messages hold.
  if (/\.(txt|log|csv)$/i.test(file.name) && /^\uFEFF?commit [0-9a-f]{40}[^\n]*\n(?:\w+: .*\n)*Date: /.test(await file.slice(0, 1 << 12).text()))
    throw new Error("this is a Git history: a list of commits, not of cases and their steps. To see how work moves, open the issues or pull requests of the repository instead, as “gh pr list --state all --json number,title,createdAt,mergedAt,closedAt,author” or the GitHub or GitLab API write them.");
  // Round LM-C80: HL7 messages, under their own name or one an interface engine gave them.
  if ((isHl7Name(file.name) || /\.(txt|dat|msg|er7|log|csv)$/i.test(file.name)) && isHl7Head(await file.slice(0, 1 << 12).text())) {
    const table = await hl7LogFile(await utf8TableFile(file), signal);
    if (table) return table;
  }
  // Round LM-C122: mails and appointments that name an order.
  if (isMailName(file.name) || isCalendarName(file.name)) return messageFileLog(await utf8TableFile(file), signal, file);
  if (isHl7Name(file.name)) throw new Error("this file holds no HL7 version 2 messages (“MSH|^~\\&|…”). Open the messages as text, or a CSV, XES or OCEL file.");
  // Round LM-C121: a table or a printed report under a name of its program's own ("history.prn", "export.dat", "result.rpt").
  // Round LM-C130: and the tables of a Markdown page.
  if (/\.(prn|lst|asc|rpt|tab|psv|dsv|dat|text|md|markdown)$/i.test(file.name) && !(await file.slice(0, 1 << 12).text()).includes("\0"))
    return convertedLogFile(keepEncodingPick(file, new File([file], `${file.name}.txt`, { type: "text/plain", lastModified: file.lastModified })), signal);
  // Round LM-C79: the text log a program or a web server writes; its lines are read into a table.
  if (isProgramLogName(file.name)) {
    const picked = file;
    if (/\.gz$/i.test(file.name)) file = await gunzipFile(file, file.name.replace(/\.gz$/i, ""), "text/plain", signal);
    // Any other file named ".log" is told by its first bytes, as one named ".csv" is.
    const start = new Uint8Array(await file.slice(0, 1 << 12).arrayBuffer());
    if (isWorkbookBytes(start) || /^\s*<(\?xml|log|!doctype\s+html|html)\b/i.test(new TextDecoder("latin1").decode(start)))
      throw new Error("the lines of this log are not text Minera can read. Open the file under the name of its format (.xes, .xlsx, .html), or a CSV, XES or OCEL file.");
    const readable = await utf8TableFile(keepEncodingPick(picked, file), signal), table = keepEncodingNote(readable, (await programLogFile(readable, true, signal, picked))!);
    return isJsonRecordsName(table.name) ? openableLogFile(table, signal) : table;
  }
  let route: OpenedFileRoute | "ocel_csv" = openedFileRoute(file.name);
  // An OCEL CSV would otherwise be mined as a case log and fail on its missing case column.
  if (route === "as_is" && /\.csv$/i.test(file.name) && isOcelCsvHeader(await file.slice(0, 1 << 16).text())) route = "ocel_csv";
  // OCEL files under the extensions other tools give them: a classic log would open empty (".xml") or fail
  // on a missing case column (".db" read as CSV).
  if (route === "as_is" && /\.xml$/i.test(file.name) && isOcelXmlHead(await file.slice(0, 1 << 16).text())) route = "ocel_xml";
  if (route === "as_is" && !/\.(csv|tsv|txt|xes|json|xlsx|xlsm|xlsb|gz)$/i.test(file.name) &&
      !WORKBOOK_NAME.test(file.name) && isSqliteHead(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) route = "ocel_sqlite";
  if (route === "ocel_sqlite") {
    if (file.size > SQLITE_LIMIT) throw new Error("this database is larger than the browser can read (1 GB). Export the table with the log as CSV and open that file.");
    const database = new SqliteFile(new Uint8Array(await file.arrayBuffer()));
    const table = await databaseLog(file, database, signal, database.views.length && !isOcelDatabase(database.tables) ? await databaseViews(file, signal) : []);
    if (table) return table;
  }
  if (route === "gzip_sql") {
    // The dump inside is what "Open “orders” instead" opens again.
    return openableLogFile(await gunzipFile(file, file.name.replace(/\.gz$/i, ""), "text/plain", signal), signal);
  }
  if (route === "sql_dump") {
    if (file.size > DUMP_LIMIT) throw new Error("this dump is larger than the browser can read (400 MB). Export the table with the log as CSV and open that file.");
    const start = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (String.fromCharCode(...start.subarray(0, 5)) === "PGDMP") throw new Error("this is a PostgreSQL archive, not a text dump. Write it as text with “pg_restore -f dump.sql” and open that file.");
    const readable = await utf8TableFile(file, signal), dump = await inSlices(readDump(await readable.text()), signal);
    if (!dump.tables.some((table) => dump.count(table) > 0)) throw new Error("this SQL file holds no rows of a table (INSERT or COPY statements). Dump the database with its data, or export the table with the log as CSV.");
    const table = await databaseLog(file, dump, signal);
    if (table) return keepEncodingNote(readable, table);
  }
  // Round LM-C63: a workbook or web page saved or renamed as ".csv" is told by its first bytes.
  const tableName = /\.(csv|tsv|txt)$/i.test(file.name);
  const head = tableName ? new Uint8Array(await file.slice(0, 1 << 12).arrayBuffer()) : null;
  // Round LM-C82: Excel saves its "XML Spreadsheet 2003" as ".xml".
  const document = /\.docx$/i.test(file.name) ? await documentLog(file, signal) : /\.pdf$/i.test(file.name) ? await pdfLog(file, signal) : null;
  if (document instanceof File) return document;
  const sheetXml = /\.xml$/i.test(file.name) && markupKind(await file.slice(0, 1 << 14).text()) === "spreadsheetml";
  if (document || WORKBOOK_NAME.test(file.name) || sheetXml || head && (isWorkbookBytes(head) || /^\s*<(!doctype\s+html|html)\b/i.test(new TextDecoder("latin1").decode(head)))) {
    // The sheet with the log (round LM-C12: not just the first sheet with data), as the CSV it would be saved as.
    const found = document ? await sheetsWorkbook({ ...document, page: true }, sheetPicks.get(file), signal) : await workbookTable(file, sheetPicks.get(file), signal);
    signal?.throwIfAborted();
    if (!found) return textTable(await textWorkbook(file), signal);
    if (found.about !== undefined) keepOpenedDownload(found.about, file.name);
    const { table } = found, csv = new File(found.csv, `${file.name}.csv`, { type: "text/csv" });
    if (table.own !== undefined) markOwnColumns(csv, table.own);
    if (table.byFile !== undefined) markFileCases(csv, table.byFile);
    markSheetLayout(csv, table.layout);
    markClosing(csv, table.closing ?? []);
    if (table.others.length || table.opened.length > 1 || sheetPicks.has(file) || table.lookups)
      workbookNotes.set(csv, { workbook: file, opened: table.opened, rows: table.rows, others: table.others, picked: sheetPicks.has(file), lookups: table.lookups, ...(table.program ? { program: table.program } : {}), ...(table.union ? { union: table.union } : {}), ...(table.versions ? { versions: table.versions } : {}), ...(table.duplicates ? { duplicates: table.duplicates } : {}), ...(table.byFile !== undefined ? { fileCases: fileCasesText(csv)! } : {}), ...(table.steps ? { steps: table.steps } : {}), ...(found.page ? { page: true } : {}) });
    return csv;
  }
  if (/\.parquet$/i.test(file.name)) {
    // The table as the CSV pandas would write, row group by row group.
    const { parts, skipped } = await parquetCsv(await file.arrayBuffer(), signal);
    signal?.throwIfAborted();
    const table = await csvFile(parts, `${file.name}.csv`, signal);
    if (skipped.length) leftOut.set(table, skipped);
    return table;
  }
  if (route === "gzip_table") {
    const name = file.name.replace(/\.gz$/i, "");
    return utf8TableFile(keepEncodingPick(file, await gunzipFile(file, name, /\.tsv$/i.test(name) ? "text/tab-separated-values" : "text/csv", signal)), signal);
  }
  if (route === "gzip_json") {
    // Round LM-C28: JSON exports travel gzipped (BigQuery's JSON Lines, API dumps): decompressed, then opened by content.
    const name = file.name.replace(/\.gz$/i, "");
    return openableLogFile(await gunzipFile(file, name, "application/json", signal), signal);
  }
  if (route === "gzip_xml") return openableLogFile(await gunzipFile(file, file.name.replace(/\.gz$/i, ""), "application/xml", signal), signal);
  // Round LM-C63: MXML, the log format before XES, under its own name or as ".xml".
  if (route === "gzip_mxml") return mxmlLogFile(await gunzipFile(file, file.name.replace(/\.gz$/i, ""), "application/xml", signal));
  if (route === "mxml" || route === "as_is" && /\.xml$/i.test(file.name) && isMxmlHead(await file.slice(0, 1 << 16).text())) return mxmlLogFile(file);
  if (route === "ocel_xml" || route === "ocel_sqlite" || route === "ocel_csv") {
    if (route === "ocel_xml" && await xmlCutOff(file)) throw new Error(CUT_OFF);
    // Round OH: the backend reads the file itself; turned into JSON first, 665,000 events took 46 s to open instead of 20.
    // Round OI: an object-centric CSV as well.
    markObjectCentricFile(file);
    return file;
  }
  // Round LM-C82: any other XML (an ERP's orders with their history, a table written row by row) is read as records.
  if (route === "as_is" && /\.xml$/i.test(file.name)) {
    const start = await file.slice(0, 1 << 16).text();
    if (isModelXml(start)) throw new Error(unsupportedLogFileMessage("model.bpmn")!);
    const table = isKnownXml(start) ? null : await xmlTable(file, signal);
    if (table) return table;
  }
  // Round LM-C28: events saved as JSON records (an array, JSON Lines, records under a key, pandas' layouts) open as a table.
  if (route === "as_is" && isJsonRecordsName(file.name)) {
    // Round LM-C84: PowerShell writes JSON as UTF-16; what was chosen in the file still counts.
    const readable = await utf8TableFile(file, signal), table = await jsonRecordsTable(readable === file ? file : fileWithPick(readable, filePick(file)), signal);
    if (table) return keepEncodingNote(readable, table);
    if (/\.(jsonl|ndjson)$/i.test(file.name)) throw new Error("this file holds no JSON records (one object a line). Open a CSV, XES or OCEL file, or JSON Lines with one event a line.");
  }
  return tableName ? textTable(file, signal) : /\.xes$/i.test(file.name) ? readableXes(file, signal) : /\.xes\.gz$/i.test(file.name) ? readableGzipXes(file, signal) : file;
}

const leftOut = new WeakMap<File, string[]>();

/** Round LM-C12: which sheets of a workbook a log opened, and the workbook's other sheets. */
export interface WorkbookNote {
  /** Round LM-C154: cases on several sheets, read as the latest has them, and rows kept once. */
  versions?: number;
  duplicates?: number;
  /** The workbook as picked, to open another of its sheets. */
  workbook: File;
  opened: string[];
  rows: number;
  others: { name: string; rows: number }[];
  /** The sheet was chosen by the user (not by Minera). */
  picked: boolean;
  /** Round LM-C29: sheets whose columns were added to the events. */
  lookups?: LookupInfo;
  /** Round LM-C74: the sheets each held a step of the cases (Orders, Deliveries, Invoices). */
  steps?: StepTablesInfo;
  /** Round LM-C87: columns not every one of the sheets has. */
  union?: UnionNote;
  /** Round LM-C63: a web page (often named ".xls") or a database: its tables are named as such. */
  page?: boolean;
  /** Round LM-C81: what opened is a view of the database. */
  view?: boolean;
  /** Round LM-C99: what is said where each sheet is a case. */
  fileCases?: string;
  /** Round LM-C75: a database's tables of names ("statuses"), whose ids the log shows as those names. */
  naming?: string[];
  /** Round LM-C83: columns of passwords and sign-in keys, which stay in the database. */
  secret?: string[];
  /** Round LM-C228: the tables are those of a program known here, read by what they mean. */
  program?: ProgramNote;
}
const workbookNotes = new WeakMap<File, WorkbookNote>();
const sheetPicks = new WeakMap<File, string>();

/** The workbook to open again with only `sheet` read. */
export function workbookSheetFile(workbook: File, sheet: string): File {
  const copy = new File([workbook], workbook.name, { type: workbook.type, lastModified: workbook.lastModified });
  sheetPicks.set(copy, sheet);
  return keepEncodingPick(workbook, copy);
}

/** Round LM-C75: the part of a file chosen to open instead of the one Minera took: a sheet or table, or a list of a JSON file. */
export interface FilePick { sheet?: string; list?: string; /** Round LM-C84: the encoding its text is read in. */ encoding?: string; }
/** What was chosen in `file`. A reload and a saved analysis open the same part again: they opened the first choice, under the other's filters. */
export function filePick(file: File): FilePick | undefined {
  const sheet = sheetPicks.get(file), list = jsonPick(file), encoding = encodingPick(file);
  return sheet === undefined && list === undefined && encoding === undefined ? undefined
    : { ...(sheet !== undefined ? { sheet } : list !== undefined ? { list } : {}), ...(encoding !== undefined ? { encoding } : {}) };
}
/** The file set to open that part. */
export function fileWithPick(file: File, pick: FilePick | undefined): File {
  if (!pick) return file;
  const part = pick.sheet !== undefined ? workbookSheetFile(file, pick.sheet) : pick.list !== undefined ? jsonPickFile(file, pick.list) : file;
  if (pick.encoding === undefined) return part;
  return keepEncodingPick(file, part === file ? new File([file], file.name, { type: file.type, lastModified: file.lastModified }) : part, pick.encoding);
}

/** The sheets an opened workbook log came from, when the workbook has other sheets or several were joined. */
export const workbookNote = (file: File | null | undefined): WorkbookNote | undefined => file ? workbookNotes.get(file) : undefined;

const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(names.length === 2 ? " and " : ", ").replace(/, (“[^”]*”)$/, ", and $1");
const rowCount = (rows: number) => `${rows.toLocaleString("en-US")} row${rows === 1 ? "" : "s"}`;

/** "Opened the sheet “Events” of report.xlsx (1,200 rows). Its other sheet: “Info” (4 rows)." */
export function workbookNoteText(note: WorkbookNote): string {
  const kind = note.page ? "table" : "sheet";
  if (note.program) return `${note.workbook.name} holds the tables of ${note.program.program}. ${programText(note.program, note.opened, kind)}${note.others.length ? ` The other ${note.others.length === 1 ? kind : `${note.others.length} ${kind}s`} in it ${note.others.length === 1 ? "is" : "are"} not needed for that.` : ""}`;
  const shown = note.opened.length > 8 ? `${note.opened.slice(0, 3).map((name) => `“${name}”`).join(", ")} and ${note.opened.length - 3} more` : quoted(note.opened);
  const opened = note.view ? `Opened the view ${quoted(note.opened)} of ${note.workbook.name} (${rowCount(note.rows)})${note.picked ? "" : ", an event log prepared in the database"}.` : note.steps ? stepTablesText(note.steps) : note.opened.length > 1
    ? `Opened the ${kind}s ${shown} of ${note.workbook.name} as one log (${rowCount(note.rows)})${note.union && unionTells(note.union) ? `. ${unionText(note.union, `${kind}s`)}` : ": they have the same columns."}`
    : `Opened the ${kind} ${quoted(note.opened)} of ${note.workbook.name} (${rowCount(note.rows)})${note.picked ? "" : ", the one that looks like an event log"}.`;
  const added = (note.versions ? ` ${versionsText(note.versions, kind)}` : "") + (note.duplicates ? ` ${rowCount(note.duplicates)} that an earlier ${kind} holds as well ${note.duplicates === 1 ? "was" : "were"} kept once.` : "") + (note.fileCases ? ` ${note.fileCases}` : "") + (note.naming?.length ? ` Ids are shown as the names in ${quoted(note.naming)}.` : "") + (note.lookups ? ` ${lookupNoticeText(note.lookups)}` : "") + (note.secret?.length ? ` Passwords and sign-in keys (${quoted(note.secret)}) are left out.` : "");
  if (!note.others.length) return opened + added;
  const others = note.others.map((other) => `${quoted([other.name])} (${rowCount(other.rows)})`).join(", ");
  return `${opened}${added} ${note.view ? "It also holds" : note.others.length === 1 ? `Its other ${kind}` : `Its other ${kind}s`}: ${others}.`;
}

/**
 * Round LM-C81: a file whose columns were rewritten as it was opened (its dates as steps, a date and a time joined) still
 * says which table or list it came from. Without it a sheet of one row per case lost the way to the other sheets.
 */
export function keepSourceNotes(from: File, to: File): File {
  if (from === to) return to;
  const skipped = leftOut.get(from), sheets = workbookNotes.get(from);
  keepEncodingNote(from, to);
  if (skipped) leftOut.set(to, skipped);
  if (sheets) workbookNotes.set(to, sheets);
  keepJsonTableNote(from, to);
  keepNumberedSteps(from, to);
  keepStepsAcross(from, to);
  keepStepsUntil(from, to);
  keepOpenEnds(from, to);
  keepFirstStages(from, to);
  keepJsonCells(from, to);
  keepUnknownMarks(from, to);
  keepStepTexts(from, to);
  keepRunNumbers(from, to);
  keepFileCases(from, to);
  keepWrittenChanges(from, to);
  keepClockTimes(from, to);
  keepDateParts(from, to);
  keepDatev(from, to);
  keepOutline(from, to);
  keepStatusRows(from, to);
  keepSplitNames(from, to);
  keepMailDomains(from, to);
  keepCodeGroups(from, to);
  keepPathParts(from, to);
  keepSalesLines(from, to);
  keepReplies(from, to);
  keepTrips(from, to);
  keepBookings(from, to);
  keepKindTimes(from, to);
  keepKindCodes(from, to);
  keepNotDone(from, to);
  keepPlatformLines(from, to);
  keepBedMoves(from, to);
  keepCodeWords(from, to);
  keepLimits(from, to);
  keepBlankSteps(from, to);
  keepDayClocks(from, to);
  keepDayRuns(from, to);
  keepOldDates(from, to);
  keepPlainDigits(from, to);
  keepVersions(from, to);
  keepDelayedClocks(from, to);
  keepTimeRanges(from, to);
  keepRowZones(from, to);
  keepDateOrder(from, to);
  keepRelativeTimes(from, to);
  // Round LM-C90: a table whose date and time were joined in the picker lost what was said of its amounts and rows.
  keepFilledDown(from, to);
  keepSignedDates(from, to);
  keepHandTimes(from, to);
  keepStepClocks(from, to);
  keepSheetLayout(from, to);
  keepReadAmounts(from, to);
  keepMended(from, to);
  // Round LM-C91: gone back to every event, a table whose columns are picked again stays so.
  if (keepsEveryEvent(from)) keepEveryEvent(to);
  return to;
}

/** Round LM-C5: a file rewritten from an opened one (its times made readable) names the same left-out columns. */
export function keepLeftOutColumns(from: File, to: File): File {
  const skipped = leftOut.get(from), roles = namedRoles.get(from);
  if (skipped) leftOut.set(to, skipped);
  if (roles) namedRoles.set(to, roles);
  keepEncodingNote(from, to);
  keepOwnColumns(from, to);
  markClosing(to, closingOf(from));
  // Round LM-C12: and the workbook sheets it came from.
  const sheets = workbookNotes.get(from);
  if (sheets) workbookNotes.set(to, sheets);
  // Round LM-C28: and where in a JSON file its records were.
  keepJsonTableNote(from, to);
  // Round LM-C63: and the columns filled down.
  keepFilledDown(from, to);
  keepSignedDates(from, to);
  keepHandTimes(from, to);
  keepStepClocks(from, to);
  keepSheetLayout(from, to);
  // Round LM-C82: and that it has no times.
  keepRowOrder(from, to);
  // Round LM-C82: and the numbered steps read as rows.
  keepNumberedSteps(from, to);
  keepStepsAcross(from, to);
  keepStepsUntil(from, to);
  keepOpenEnds(from, to);
  keepFirstStages(from, to);
  keepJsonCells(from, to);
  keepUnknownMarks(from, to);
  keepStepTexts(from, to);
  keepRunNumbers(from, to);
  keepFileCases(from, to);
  keepWrittenChanges(from, to);
  keepClockTimes(from, to);
  keepDateParts(from, to);
  keepDatev(from, to);
  keepOutline(from, to);
  keepStatusRows(from, to);
  keepSplitNames(from, to);
  keepMailDomains(from, to);
  keepCodeGroups(from, to);
  keepPathParts(from, to);
  keepSalesLines(from, to);
  keepReplies(from, to);
  keepTrips(from, to);
  keepBookings(from, to);
  keepKindTimes(from, to);
  keepKindCodes(from, to);
  keepNotDone(from, to);
  keepPlatformLines(from, to);
  keepBedMoves(from, to);
  keepCodeWords(from, to);
  keepLimits(from, to);
  keepBlankSteps(from, to);
  keepDayClocks(from, to);
  keepDayRuns(from, to);
  keepOldDates(from, to);
  keepPlainDigits(from, to);
  keepVersions(from, to);
  keepDelayedClocks(from, to);
  keepTimeRanges(from, to);
  keepRowZones(from, to);
  keepDateOrder(from, to);
  keepRelativeTimes(from, to);
  // Round LM-C86: and the separators read as part of a text.
  keepMended(from, to);
  // Round LM-C64: and the amounts read as numbers.
  keepReadAmounts(from, to);
  // Round LM-C79: and how a program's log was read.
  keepProgramLogNote(from, to);
  // Round LM-C80: and HL7 messages.
  keepHl7Note(from, to);
  return to;
}

/**
 * Round LM-C4: the columns a Parquet file had that its table leaves out
 * (lists of records, lists in lists, maps of records); they were dropped
 * without a word.
 */
export function leftOutColumns(file: File | null | undefined): string[] {
  return (file && leftOut.get(file)) ?? [];
}

/** Round LM-C370: the same, and why. */
export function leftOutText(file: File): string {
  const names = leftOutColumns(file).join(", ");
  return /\.dbf\.csv$/i.test(file.name) ? `Left out of this table: ${names}. Long texts are in a file of their own beside it (.dbt or .fpt), which is not read.`
    : `Left out of this file: ${names}. These columns hold records, or lists inside lists or maps, which have no one value per event; save them as text columns to keep them.`;
}

/**
 * Round LM-C28: the name of a log opened through a table written in the browser (Excel, Parquet, JSON records) as
 * picked: "orders.json", not "orders.json.csv".
 */
export const shownLogName = (name: string): string => isProgramLogName(name.replace(/\.(csv|jsonl|jsonl\.csv)$/i, "")) ? name.replace(/\.(csv|jsonl|jsonl\.csv)$/i, "") : name.replace(/\.(json|jsonl|ndjson|xml|parquet|accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow|xlsx|xlsm|xlsb|xls|xlt|ods|docx|pdf|html?|mht|mhtml|txt|tsv|csv|db|db3|sqlite|sqlite3|sql|hl7|dat|prn|lst|asc|rpt|tab|md|markdown|msg|er7|ics|ical|vcs|mbox|eml)\.(?:csv|tsv)$/i, ".$1").replace(/\.(mxml|xml)\.xes$/i, ".$1").replace(/\.(prn|lst|asc|rpt|tab|psv|dsv|dat|text|md|markdown)\.txt$/i, ".$1");

/** The name to show for an opened source. */
export const sourceDisplayName = (file: File): string => isObjectCentricFile(file) ? file.name.replace(/\.gz$/i, "") : file.name;
/** "name · N bytes". */
export const sourceBytesLabel = (file: File): string => `${file.name} · ${file.size.toLocaleString("en-US")} bytes`;
