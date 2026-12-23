// Round LM-C121: logs kept in a Word document.
//
// Clubs, workshops and offices keep their lists in Word: a table with a row
// for each thing done, or notes under the day. "This is not an event log",
// the document was told. Its tables are read as the sheets of a workbook
// are, and a document without one as the lines of a text.
import { decodedMarkup, htmlSheets } from "./markup-sheets";
import type { WorkbookSheet } from "./xlsx-table";

const PART = /<w:(t|delText)(?:\s[^>]*)?>([^<]*)<\/w:\1>|<(\/?)w:(tbl|tr|tc|p|br|tab|cr|gridSpan)\b([^>]*?)(\/?)>/g;
/** Word's text is escaped once already, as a web page's is. */
export function documentParts(xml: string): { sheets: WorkbookSheet[]; lines: string[] } {
  const page: string[] = [], lines: string[] = [];
  // What stands over a table names it: the last line before it.
  let depth = 0, line = "", above = "", cell: number | null = null;
  const enter = () => { if (cell !== null) { page.push(cell > 1 ? `<td colspan="${cell}">` : "<td>"); cell = null; } };
  const said = () => { const text = decodedMarkup(line).trim(); if (text) { lines.push(text); above = text; } line = ""; };
  for (const [, kind, text, closing, tag, attributes, empty] of xml.matchAll(PART)) {
    if (kind) { if (kind === "t") { if (depth) { enter(); page.push(text); } else line += text; } continue; }
    if (tag === "tbl") {
      if (closing) { page.push("</table>"); depth--; }
      else { enter(); page.push("<table>"); if (!depth && above && above.length <= 60) page.push(`<caption>${above.replace(/[\s:]+$/, "").replace(/&/g, "&amp;").replace(/</g, "&lt;")}</caption>`); above = ""; depth++; }
    } else if (!depth) { if (tag === "p" && (closing || empty)) said(); else if (tag === "br" || tag === "cr") said(); else if (tag === "tab") line += "\t"; }
    else if (tag === "tr") page.push(closing ? "</tr>" : "<tr>");
    else if (tag === "tc") { if (closing) { enter(); page.push("</td>"); } else cell = 1; }
    else if (tag === "gridSpan") cell = cell === null ? null : Number(/w:val="(\d+)"/.exec(attributes)?.[1] ?? 1);
    else if (tag === "tab") page.push(" ");
    else if (tag === "br" || tag === "cr" || closing) page.push("<br>");
  }
  said();
  const taken = new Set<string>(), sheets = htmlSheets(page.join("")).map((sheet, index) => {
    const name = taken.has(sheet.name) ? `${sheet.name} (${index + 1})` : sheet.name;
    taken.add(name);
    return { ...sheet, name };
  });
  return { sheets, lines };
}
