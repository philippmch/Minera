// Round LM-C370: files of programs that are no spreadsheets: Access, R, SPSS, Stata, dBase and FoxPro, Arrow and Feather.
//
// Each was answered with how to export it, which asks for the program it came from: whoever was sent the file often has none. What reads them is
// fetched with the first such file.
import type { DataTable } from "./data-tables";
import type { Slices } from "./slices";
import type { TableSource } from "./sqlite-tables";

const NAME = /\.(?:accdb|accde|mdb|mde|rds|rda|rdata|sav|zsav|dta|dbf|feather|arrow)$/i;
export const isOtherProgramName = (name: string): boolean => NAME.test(name);
/** The ending such a file without a fitting one would have, told by its first bytes. */
export function otherProgramEnding(head: Uint8Array): string | null {
  const start = String.fromCharCode(...head.subarray(0, 20));
  return /^\0\x01\0\0Standard (?:Jet|ACE) /.test(start) ? ".accdb" : /^\$FL[23]/.test(start) ? ".sav" : start.startsWith("<stata_dta>") ? ".dta" : start.startsWith("ARROW1\0\0") ? ".arrow" : null;
}
/** Larger files are not read whole in the browser. */
const LIMIT = 2 ** 30;

/** The tables of such a file: one, or those of a database. */
export async function otherProgramTables(file: File, letters?: string): Promise<{ tables: DataTable[] } | { database: TableSource }> {
  if (file.size > LIMIT) throw new Error("this file is larger than the browser can read (1 GB). Export the table with the log as CSV with the program it came from, and open that file.");
  let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(await file.arrayBuffer());
  const name = file.name.replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");
  if (/\.(?:accdb|accde|mdb|mde)$/i.test(file.name)) {
    const { AccessFile } = await import("./access-file"), database = new AccessFile(bytes), linked = database.linked;
    const own = database.tables.filter((table) => database.count(table) > 0);
    // The file with the forms: its tables are in another, and what it keeps itself are lists for its own use.
    if (linked.length && !own.some((table) => table.columns.some((column) => column.type === "datetime"))) {
      const files = [...new Set(linked.map((table) => table.file).filter(Boolean))], tables = `${linked.slice(0, 3).map((table) => `“${table.name}”`).join(", ")}${linked.length > 3 ? " and others" : ""}`;
      throw new Error(files.length
        ? `this Access file only has links to its tables (${tables}). They are in ${files.slice(0, 3).map((path) => `“${path}”`).join(" and ")}: open that file.`
        : `this Access file only has links to its tables (${tables}), which are on a database server. In Access, export the one with the log as Excel or text, and open that file.`);
    }
    if (!database.tables.length) throw new Error("this Access file holds no tables. Open the one its program keeps the data in.");
    return { database };
  }
  if (/\.(?:rds|rda|rdata)$/i.test(file.name)) {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await unpacked(bytes);
    else if (bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68) bytes = (await import("./bunzip2")).bunzip2(bytes);
    else if (bytes[0] === 0xfd && bytes[1] === 0x37) throw new Error("this R file is packed with xz, which the browser cannot unpack. Save it in R once more with saveRDS(log, \"log.rds\"), and open that file.");
    return { tables: (await import("./r-data")).rTables(bytes, name) };
  }
  if (/\.z?sav$/i.test(file.name)) {
    const { isSpssHead, spssTable } = await import("./spss-data");
    if (!isSpssHead(bytes)) throw new Error("this is no file of SPSS, or it is protected by a password. Save it in SPSS without one, or as CSV, and open that file.");
    return { tables: [await spssTable(bytes, name)] };
  }
  if (/\.dta$/i.test(file.name)) return { tables: [(await import("./stata-data")).stataTable(bytes, name)] };
  if (/\.dbf$/i.test(file.name)) return { tables: [(await import("./dbase-data")).dbaseTable(bytes, name, letters)] };
  const { arrowTable, isArrowHead, isOldFeather } = await import("./arrow-table");
  if (isOldFeather(bytes)) throw new Error("this is a Feather file of the first version, which cannot be opened. Write it once more with df.to_feather(\"log.feather\"), or as CSV, and open that file.");
  if (!isArrowHead(bytes)) throw new Error("this is no Arrow or Feather file. Write the table as CSV or Parquet, in Python as df.to_csv(\"log.csv\", index=False), and open that file.");
  return { tables: [arrowTable(bytes, name)] };
}

async function unpacked(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()); }
  catch { throw new Error("this R file is damaged or ends in the middle. Copy or save it once more, and open that file."); }
}

const cell = (text: string) => /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
/** A table as CSV, in pieces. */
export function* tableCsvSlices({ columns, rows }: DataTable): Slices<string[]> {
  const parts = [`${columns.map(({ name }) => cell(name)).join(",")}\n`];
  let lines = "";
  for (let row = 0; row < rows; row++) {
    for (let at = 0; at < columns.length; at++) lines += (at ? "," : "") + cell(columns[at].at(row));
    lines += "\n";
    if (row % 512 === 511) { if (lines.length > 1 << 20) { parts.push(lines); lines = ""; } yield; }
  }
  if (lines) parts.push(lines);
  return parts;
}
