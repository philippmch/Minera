// Round OU: the part of an e-mail address behind the "@", as a column of its own.
//
// Of a newsletter to 60,000 readers a fifth of the mails to one provider came back, and nothing said so: each address
// stands alone, and what the ones that failed have in common is only a part of it. Where a table has addresses at a
// handful of domains, the domain stands beside them and is found, filtered and compared like any other column.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

const ADDRESS = /^[^\s@;,<>"]+@([^\s@;,<>"]+\.[^\s@;,<>".]+)$/;
/** The domain of an address, in small letters; empty for any other text. */
export const domainOf = (address: string): string => ADDRESS.exec(address.trim())?.[1].toLowerCase() ?? "";

/** Rows with an address there must be, how many different addresses, how many domains at most and how many addresses each of them has at least on average. */
const ROWS = 20, ADDRESSES = 10, MOST_DOMAINS = 60, EACH = 3, MOST_COLUMNS = 3;
/** The name of the column beside one of addresses. */
export const domainColumn = (name: string): string => `${name.trim()} domain`;
/** A column made here: its values say nothing of which case or step a row is of. */
export const isDomainColumn = (name: string, names: readonly string[]): boolean => name.endsWith(" domain") && names.some((other) => domainColumn(other) === name);

/** The places of the columns whose addresses lie at a few domains, where no column names those already. */
export function addressColumns(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  if (names.some((name) => /domain|provider/i.test(name))) return [];
  return names.flatMap((_, at) => {
    const addresses = new Set<string>(), domains = new Set<string>();
    let filled = 0, found = 0;
    for (const row of rows) {
      const text = (row[at] ?? "").trim();
      if (!text) continue;
      filled++;
      const domain = domainOf(text);
      if (domain) { found++; domains.add(domain); addresses.add(text.toLowerCase()); }
    }
    return found >= ROWS && found >= filled * 0.9 && addresses.size >= ADDRESSES && domains.size > 1 && domains.size <= MOST_DOMAINS && addresses.size >= domains.size * EACH ? [at] : [];
  }).slice(0, MOST_COLUMNS);
}

const read = new WeakMap<File, string>();
export function keepMailDomains(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const mailDomainsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

/** The table with the domains behind its last column. */
const domainsJob = tableJob("mail domains", ({ delimiter, at, width }: { delimiter: string; at: readonly number[]; width: number }) => (text) => {
  const rows = new CellRows(text, delimiter, [...at, width - 1].filter((place, index, all) => all.indexOf(place) === index)), last = at.length && at[at.length - 1] === width - 1 ? at.length - 1 : at.length;
  while (rows.next()) {
    if (rows.index === 0) { rows.insert(at.map((_, index) => domainColumn(rows.cell(index) ?? ""))); continue; }
    // A remark between the rows stays as it is; a row that goes on past the header keeps its cells in their places.
    if (rows.single && width > 1 || rows.cell(last) === undefined && !at.some((_, index) => domainOf(rows.cell(index) ?? ""))) rows.keep();
    else rows.insert(at.map((_, index) => domainOf(rows.cell(index) ?? "")));
  }
  return rows.written();
});

/** The table with a column for the domain of its addresses; null for one that needs none. */
export async function fileWithMailDomains(file: File, sample: string, truncated: boolean): Promise<File | null> {
  if (!sample.includes("@")) return null;
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  const at = addressColumns(names, lines.map((line) => csvHeaderNames(line, delimiter)));
  if (!at.length) return null;
  const written = await fileRewrittenBy(file, domainsJob, { delimiter, at, width: names.length }), columns = at.map((place) => `“${domainColumn(names[place])}”`);
  read.set(written, `${columns.join(" and ")} ${columns.length === 1 ? "is" : "are"} added: the part of each e-mail address after the “@”.`);
  return written;
}
