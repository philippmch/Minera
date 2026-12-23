// Round LM-C72: a log pasted on the start page. Rows copied in Excel, Google Sheets or from a table on a web page are
// on the clipboard as tab-separated text; saving them to a file first, to open that, is a detour. Text copied from an
// editor (a CSV's, an XES or a JSON log's) opens too. Excel also puts a picture of the cells on the clipboard, so a
// table's text goes before files.
import { csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { blankTable } from "./blank-table";
import { combinedStandIn } from "./combined-log";
import { copiedChat } from "./message-lines";
import { notedText } from "./text-notes";

export const PASTE_HELP = "The clipboard holds no table. Copy the rows of the log with their column names (in Excel, Google Sheets or a web page), then paste them here.";

/** The pasted text as a file the start page opens, or null when it holds neither a table of two rows and columns nor a log. */
export function pastedLogFile(text: string): File | null {
  const head = text.slice(0, 1 << 16), body = head.replace(/^\uFEFF/, "").trimStart();
  if (/^<(\?xml|log[\s>])/i.test(body)) return /<log[\s>]/.test(head) ? new File([text], "Pasted log.xes", { type: "application/xml" }) : null;
  if (/^[[{]/.test(body)) { try { JSON.parse(text); return new File([text], "Pasted log.json", { type: "application/json" }); } catch { /* a table whose first cell starts with a bracket */ } }
  const records = csvRecords(head, text.length > head.length, 21);
  if (records.length < 2) return null;
  // A sheet's cells: tabs in every row, whatever commas their texts hold.
  const tabs = records.every((record) => csvHeaderNames(record, "\t").length === csvHeaderNames(records[0], "\t").length) && records[0].includes("\t");
  if (tabs) return new File([text], "Pasted table.tsv", { type: "text/tab-separated-values" });
  // Round LM-C121: a list copied out of a PDF or a printed report, a chat, a journal: read as the text file they would be saved in.
  const lines = head.split(/\r?\n/).filter((line) => line.trim());
  if (notedText(lines.slice(0, 2000)) || copiedChat(lines.slice(0, 2000), Date.now()) || blankTable(head, text.length > head.length)) return new File([text], "Pasted text.txt", { type: "text/plain" });
  const delimiter = delimiterForHeader("pasted.csv", records[0], records.slice(1)) ?? ",", width = csvHeaderNames(records[0], delimiter).length;
  // Lines of prose have commas too, but not the same number in each.
  if (width < 2 || records.slice(1).filter((record) => csvHeaderNames(record, delimiter).length === width).length < (records.length - 1) * 0.8) return null;
  return new File([text], delimiter === "\t" ? "Pasted table.tsv" : "Pasted table.csv", { type: "text/csv" });
}

/** What a paste holds for the start page: its table or log, else the files copied in a file manager; null: neither. */
export function pastedFile(data: Pick<DataTransfer, "getData" | "files"> | null | undefined): File | null {
  if (!data) return null;
  const table = pastedLogFile(data.getData("text/plain") ?? "");
  if (table) return table;
  const files = Array.from(data.files ?? []).filter((file) => !file.type.startsWith("image/"));
  return files.length > 1 ? combinedStandIn(files) : files[0] ?? null;
}

/** Whether a paste belongs to a field being typed in. */
export const pasteIntoField = (target: EventTarget | null): boolean =>
  typeof HTMLElement !== "undefined" && target instanceof HTMLElement && (target.isContentEditable || target.matches("textarea, select, input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button])"));
