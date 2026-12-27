// Round OS: logs that are tables but for their head. Exchange's message tracking writes "#Software: ...", "#Fields: date-time,client-ip,..."
// and then rows with commas, a file a day; the network monitor Zeek "#fields<tab>ts<tab>uid..." and rows with tabs. Their name ends in ".log",
// so they were read as lines of a program, of which none names an order: "cannot be put together into cases". (The web server of
// Windows writes the same head and blanks between its fields: program-log.ts reads that.)

/** So much of a file is looked at in one go. */
const PIECE = 1 << 23, HEAD = 1 << 16;
const FIELDS = /^#fields(?::[ \t]*|\t)(.+?)\r?$/im;

/** The first line of the table such a log is; null for any other text. */
export function fieldsHeader(head: string): string | null {
  if (!/^\uFEFF?#/.test(head)) return null;
  const names = FIELDS.exec(head)?.[1], by = names?.includes("\t") ? "\t" : names?.includes(",") ? "," : null;
  return names && by && names.split(by).length >= 3 && names.split(by).every((name) => /^\s*[\w.()-]+\s*$/.test(name)) ? names.split(by).map((name) => name.trim()).join(by) : null;
}

/** The log as a table: its rows under their names, without the lines that begin with "#", wherever they are (several days put together). Null for any other text, and where the days have other columns. */
export async function fieldsTable(file: File, signal?: AbortSignal): Promise<File | null> {
  const header = fieldsHeader(await file.slice(0, HEAD).text());
  if (header === null) return null;
  const parts: BlobPart[] = [`${header}\n`], decoder = new TextDecoder("latin1");
  for (let from = 0; from < file.size;) {
    signal?.throwIfAborted();
    const bytes = new Uint8Array(await file.slice(from, from + PIECE).arrayBuffer()), last = bytes.lastIndexOf(10), size = from + bytes.length >= file.size || last < 0 ? bytes.length : last + 1;
    // Each byte is one letter, whatever the file's own letters are: only the lines' beginnings are looked at.
    const text = decoder.decode(bytes.subarray(0, size));
    if (!/^(?:ï»¿)?#/.test(text) && !text.includes("\n#")) parts.push(file.slice(from, from + size));
    else {
      for (const [line] of text.matchAll(/^(?:ï»¿)?#fields.*$/gim)) if (fieldsHeader(line.replace(/^ï»¿/, "")) !== header) return null;
      parts.push(...rowsOnly(text, bytes));
    }
    from += size;
  }
  return new File(parts, `${file.name}.csv`, { type: header.includes("\t") ? "text/tab-separated-values" : "text/csv", lastModified: file.lastModified });

  /** The stretches of rows between those lines. */
  function rowsOnly(text: string, bytes: Uint8Array<ArrayBuffer>): BlobPart[] {
    const kept: BlobPart[] = [];
    let at = 0;
    for (const found of text.matchAll(/^(?:ï»¿)?#.*(?:\r?\n|$)/gm)) { if (found.index > at) kept.push(bytes.slice(at, found.index)); at = found.index + found[0].length; }
    if (at < text.length) kept.push(bytes.slice(at, text.length));
    return kept;
  }
}
