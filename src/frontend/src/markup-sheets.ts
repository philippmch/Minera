// Round LM-C63: tables saved as markup open as logs.
//
// Much of what is called ".xls" is no Excel workbook: web applications and
// SAP write an HTML table, a web archive (MHTML) or Excel 2003's XML under
// that name, or plain text between tabs, and Excel opens all of them.
// LibreOffice's .ods is XML in a zip. Each is read here into the rows of its
// sheets, which then go the way of an .xlsx (the sheet with the log is found,
// sheets of the same columns are joined, lookups are added).

import type { WorkbookSheet } from "./xlsx-table";

const LATIN = ("nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest "
  + "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig "
  + "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml").split(" ");
const ENTITIES = new Map<string, string>([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["euro", "€"], ["ndash", "–"], ["mdash", "—"], ["lsquo", "‘"], ["rsquo", "’"], ["ldquo", "“"], ["rdquo", "”"], ["bdquo", "„"], ["bull", "•"], ["hellip", "…"],
  ...LATIN.map((name, index): [string, string] => [name, String.fromCharCode(160 + index)])]);
const unescaped = (text: string) => !text.includes("&") ? text : text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
  if (name[0] !== "#") return ENTITIES.get(name) ?? whole;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
/** Text as written in markup, its entities as the letters they stand for. */
export const decodedMarkup = unescaped;
const attributeOf = (tag: string, name: string): string | undefined => {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return match ? unescaped(match[1] ?? match[2] ?? match[3] ?? "") : undefined;
};
const countOf = (value: string | undefined) => { const count = Number(value ?? 1); return Number.isInteger(count) && count > 0 ? count : 1; };
const trimmedRows = (rows: string[][]) => { while (rows.length && rows[rows.length - 1].every((text) => text === "")) rows.pop(); return rows; };

/** A markup's tags in order; quoted attribute values may hold ">". */
const TAG = /<(\/?)([a-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;

/**
 * The tables of an HTML page as sheets, by caption or place. A cell over several rows holds for each of them (a case
 * written once beside its events); over several columns, it stands in the first, as a merged Excel cell does. A table
 * laid out inside a cell of another is a table of its own.
 */
export function htmlSheets(html: string): WorkbookSheet[] {
  interface Table { name: string; rows: string[][]; row: string[] | null; spans: { left: number; text: string }[]; text: string | null; wide: number; tall: number; caption: boolean }
  const source = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, "");
  const open: Table[] = [], done: Table[] = [];
  const clean = (text: string) => unescaped(text).replace(/\u00a0/g, " ").split("\n").map((line) => line.trim()).join("\n").replace(/\n{2,}/g, "\n").trim();
  const carried = (table: Table) => {
    // The columns a taller cell of an earlier row still covers.
    while (table.row && table.spans[table.row.length]?.left > 0) { const span = table.spans[table.row.length]; span.left--; table.row.push(span.text); }
  };
  const endCell = (table: Table) => {
    if (table.text === null) return;
    const text = clean(table.text);
    table.text = null;
    if (table.caption) { table.name = text; table.caption = false; return; }
    if (!table.row) return;
    carried(table);
    for (let i = 0; i < table.wide; i++) {
      table.spans[table.row.length] = { left: table.tall - 1, text: i ? "" : text };
      table.row.push(i ? "" : text);
    }
  };
  const endRow = (table: Table) => { endCell(table); if (table.row) { carried(table); if (table.row.length) table.rows.push(table.row); table.row = null; } };
  let from = 0;
  const words = (to: number) => { const table = open[open.length - 1]; if (table && table.text !== null && to > from) table.text += source.slice(from, to).replace(/[\s]+/g, " "); };
  for (const match of source.matchAll(TAG)) {
    words(match.index);
    from = match.index + match[0].length;
    const closing = match[1] === "/", tag = match[2].toLowerCase(), table = open[open.length - 1];
    if (tag === "table") {
      if (!closing) open.push({ name: "", rows: [], row: null, spans: [], text: null, wide: 1, tall: 1, caption: false });
      else if (table) { endRow(table); open.pop(); done.push(table); }
    } else if (!table) continue;
    else if (tag === "tr") { endRow(table); if (!closing) table.row = []; }
    else if (tag === "td" || tag === "th") {
      endCell(table);
      if (!closing) { table.row ??= []; table.text = ""; table.wide = Math.min(1000, countOf(attributeOf(match[3], "colspan"))); table.tall = countOf(attributeOf(match[3], "rowspan")); }
    } else if (tag === "caption") { endCell(table); if (!closing) { table.text = ""; table.caption = true; } }
    else if (/^(br|p|div|li)$/.test(tag) && table.text) table.text += "\n";
  }
  while (open.length) { const table = open.pop()!; endRow(table); done.push(table); }
  const kept = done.filter((table) => table.rows.some((row) => row.some((text) => text !== "")));
  return kept.map((table, index) => ({ name: table.name || `Table ${index + 1}`, hidden: false, rows: trimmedRows(withoutGrid(table.rows)) }));
}

/** Round LM-C122: Google Sheets saves a sheet as a page with the letters over its columns and the numbers beside its rows. */
function withoutGrid(rows: string[][]): string[][] {
  const [letters, ...rest] = rows;
  if (rest.length < 2 || letters.length < 3 || letters[0] !== "" || !letters.slice(1).every((name, at) => name === (at < 26 ? "" : String.fromCharCode(64 + Math.floor(at / 26))) + String.fromCharCode(65 + at % 26))) return rows;
  const filled = rest.filter((row) => row.some((cell) => cell !== "")), numbered = filled.filter((row) => /^\d+$/.test(row[0] ?? ""));
  return numbered.length < filled.length * 0.9 || !numbered.every((row, at) => !at || Number(row[0]) > Number(numbered[at - 1][0])) ? rows : numbered.map((row) => row.slice(1));
}

/** Excel 2003's XML ("XML Spreadsheet"): its worksheets. */
export function spreadsheetXmlSheets(xml: string): WorkbookSheet[] {
  const sheets: WorkbookSheet[] = [];
  for (const sheet of xml.matchAll(/<(?:\w+:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Worksheet>/g)) {
    const rows: string[][] = [];
    for (const row of sheet[2].matchAll(/<(?:\w+:)?Row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Row>)/g)) {
      const place = Number(attributeOf(row[1], "(?:\\w+:)?Index") ?? rows.length + 1) - 1;
      while (rows.length < Math.min(place, 1 << 20)) rows.push([]);
      const cells: string[] = [];
      let next = 0;
      for (const cell of (row[2] ?? "").matchAll(/<(?:\w+:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Cell>)/g)) {
        const column = Number(attributeOf(cell[1], "(?:\\w+:)?Index") ?? next + 1) - 1;
        next = column + 1 + Number(attributeOf(cell[1], "(?:\\w+:)?MergeAcross") ?? 0);
        const data = /<(?:\w+:)?Data\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Data>/.exec(cell[2] ?? "");
        if (!data) continue;
        let text = unescaped(data[2].replace(/<[^>]*>/g, ""));
        const type = attributeOf(data[1], "(?:\\w+:)?Type");
        if (type === "DateTime") text = text.replace("T", " ").replace(/\.0+$/, "").replace(/^1899-12-3[01] /, "");
        else if (type === "Boolean") text = text === "1" ? "TRUE" : "FALSE";
        while (cells.length < column) cells.push("");
        cells[column] = text;
      }
      rows.push(cells);
    }
    sheets.push({ name: attributeOf(sheet[1], "(?:\\w+:)?Name") ?? `Sheet ${sheets.length + 1}`, hidden: /<(?:\w+:)?Visible>\s*Sheet(?:Very)?Hidden/.test(sheet[2]), rows: trimmedRows(rows) });
  }
  return sheets;
}

/** The sheets of an OpenDocument spreadsheet's content.xml. */
export function openDocumentSheets(xml: string): WorkbookSheet[] {
  const hiddenStyles = new Set([...xml.matchAll(/<style:style\b([^>]*style:family="table"[^>]*)>([\s\S]*?)<\/style:style>/g)]
    .filter((style) => /table:display="false"/.test(style[2])).map((style) => attributeOf(style[1], "style:name")));
  // A note on a cell has paragraphs of its own.
  const words = (body: string) => [...body.replace(/<office:annotation\b[\s\S]*?<\/office:annotation>/g, "").matchAll(/<text:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/text:p>)/g)]
    .map((part) => unescaped((part[1] ?? "").replace(/<text:s\b([^>]*)\/>/g, (_, tag: string) => " ".repeat(countOf(attributeOf(tag, "text:c")))).replace(/<text:(?:tab|line-break)\s*\/>/g, " ").replace(/<[^>]*>/g, ""))).join("\n");
  return [...xml.matchAll(/<table:table\s([^>]*)>([\s\S]*?)<\/table:table>/g)].map((table, index) => {
    const rows: string[][] = [];
    let blank = 0;
    for (const row of table[2].matchAll(/<table:table-row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-row>)/g)) {
      const cells: string[] = [];
      let gap = 0;
      for (const cell of (row[2] ?? "").matchAll(/<table:(?:covered-)?table-cell\b((?:"[^"]*"|[^">])*?)(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g)) {
        const type = attributeOf(cell[1], "(?:office|calcext):value-type"), times = countOf(attributeOf(cell[1], "table:number-columns-repeated"));
        const date = type === "date" ? attributeOf(cell[1], "office:date-value") : undefined;
        const text = date !== undefined ? (date.includes("T") ? date.replace("T", " ") : `${date} 00:00:00`).replace(/\.(\d{3})\d*$/, ".$1")
          : type === "float" || type === "percentage" || type === "currency" ? attributeOf(cell[1], "office:value") ?? words(cell[2] ?? "")
            : type === "boolean" ? (attributeOf(cell[1], "office:boolean-value") === "true" ? "TRUE" : "FALSE") : words(cell[2] ?? "");
        // The empty cells to a sheet's edge are written as one repeated a thousand times.
        if (text === "") { gap += times; continue; }
        for (; gap > 0; gap--) cells.push("");
        for (let i = 0; i < times; i++) cells.push(text);
      }
      const times = countOf(attributeOf(row[1], "table:number-rows-repeated"));
      if (!cells.length) { blank += times; continue; }
      for (; blank > 0; blank--) rows.push([]);
      for (let i = 0; i < times; i++) rows.push([...cells]);
    }
    return { name: attributeOf(table[1], "table:name") ?? `Sheet ${index + 1}`, hidden: hiddenStyles.has(attributeOf(table[1], "table:style-name")), rows };
  });
}

/** Bytes of markup as text, in the encoding it names, else UTF-8 where it reads as such, else Windows-1252. */
export function markupText(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const named = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be"
    : bytes[0] === 0x3c && bytes[1] === 0 ? "utf-16le" : /^\uFEFF?<\?xml[^>]*\sencoding=["']([\w-]+)/i.exec(head)?.[1] ?? /<meta\b[^>]*\bcharset=["']?([\w-]+)/i.exec(head)?.[1];
  // A page that names UTF-8 or nothing, and does not read as such, is Windows-1252; "utf-16" named in readable bytes is not true.
  if (named && (!/^utf-?(8|16)$/i.test(named))) try { return new TextDecoder(named).decode(bytes); } catch { /* an unknown name */ }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

function decodedPart(body: string, encoding: string): Uint8Array {
  if (encoding === "base64") return Uint8Array.from(atob(body.replace(/[^A-Za-z0-9+/=]/g, "")), (char) => char.charCodeAt(0));
  const text = encoding === "quoted-printable" ? body.replace(/=[ \t]*\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))) : body;
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

/** The pages of a web archive (MHTML), as Excel and SAP save workbooks "as a web page". */
export function webArchiveParts(bytes: Uint8Array): string[] {
  // ISO-8859-1 as String.fromCharCode reads it: a byte a character (a TextDecoder's "latin1" is Windows-1252).
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  const boundary = /boundary=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(text.slice(0, 8192));
  if (!boundary) return [];
  return text.split(`--${boundary[1] ?? boundary[2]}`).slice(1).flatMap((part) => {
    const split = /\r?\n\r?\n/.exec(part.replace(/^\s+/, ""));
    if (!split) return [];
    const whole = part.replace(/^\s+/, ""), headers = whole.slice(0, split.index);
    if (!/^content-type:\s*(text\/html|(application|text)\/xml|application\/vnd\.ms-excel)/im.test(headers)) return [];
    const encoding = /^content-transfer-encoding:\s*([\w-]+)/im.exec(headers)?.[1].toLowerCase() ?? "";
    const charset = /charset="?([\w-]+)/i.exec(headers)?.[1];
    const body = decodedPart(whole.slice(split.index + split[0].length), encoding);
    if (charset && !/^(us-ascii|utf-?8)$/i.test(charset)) try { return [new TextDecoder(charset).decode(body)]; } catch { /* an unknown name */ }
    return [markupText(body)];
  });
}

export type MarkupKind = "html" | "spreadsheetml" | "webarchive";
/** What markup a file's first bytes (as text) are, whatever its name; null for anything else. */
export function markupKind(head: string): MarkupKind | null {
  const text = head.replace(/^\uFEFF/, "").replace(/\0/g, "").trimStart();
  if (/^(mime-version|content-type|from|x-document-type|subject|date):/im.test(text.slice(0, 40)) && /multipart\/related/i.test(text)) return "webarchive";
  if (!text.startsWith("<")) return null;
  if (/urn:schemas-microsoft-com:office:spreadsheet/.test(text) && /<(?:\w+:)?Workbook\b/.test(text)) return "spreadsheetml";
  return /<(html|table|!doctype\s+html|meta|head|body|div|tr)\b/i.test(text) && !/^<\?xml[^>]*\?>\s*<(?!html|table|!doctype)/i.test(text) ? "html" : null;
}

const pageSheets = (text: string) => markupKind(text.slice(0, 1 << 14)) === "spreadsheetml" ? spreadsheetXmlSheets(text) : htmlSheets(text);
/** The sheets of a file that is markup of `kind`. */
export function markupSheets(bytes: Uint8Array, kind: MarkupKind): WorkbookSheet[] {
  if (kind !== "webarchive") return pageSheets(markupText(bytes));
  const sheets = webArchiveParts(bytes).flatMap(pageSheets);
  return sheets.map((sheet, index) => /^Table \d+$/.test(sheet.name) ? { ...sheet, name: `Table ${index + 1}` } : sheet);
}
