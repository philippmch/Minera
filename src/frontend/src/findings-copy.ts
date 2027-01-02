// Round LM-C381: what was found, as text for a mail or a chat. The answer to somebody's question stood on the page in six lines, and the ways
// out of it were a picture, a workbook or a report of ten pages: each line had to be marked and copied, its buttons with it.
import type { ReportText } from "./report";
import { spoken } from "./spoken";

export interface FindingsPart { heading?: string; lines: readonly (readonly ReportText[])[]; }

const escaped = (text: string) => text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
const plain = (line: readonly ReportText[]) => line.map((run) => spoken(typeof run === "string" ? run : run.b)).join("").trim();
const rich = (line: readonly ReportText[]) => line.map((run) => typeof run === "string" ? escaped(spoken(run)) : `<b>${escaped(spoken(run.b))}</b>`).join("").trim();

/** The findings with a title and, last, which log they are of: plain, and with its lists and bold words for programs that take them. */
export function findingsToPaste(title: string, parts: readonly FindingsPart[], about: readonly (readonly ReportText[])[]): { text: string; html: string; lines: number } {
  const told = parts.filter(({ lines }) => lines.length);
  return {
    text: [spoken(title), ...told.map(({ heading, lines }) => [...(heading ? [`${heading}:`] : []), ...lines.map((line) => `- ${plain(line)}`)].join("\n")), about.map(plain).join("\n")].filter(Boolean).join("\n\n") + "\n",
    html: [`<p><b>${escaped(spoken(title))}</b></p>`, ...told.map(({ heading, lines }) => `${heading ? `<p>${escaped(heading)}:</p>` : ""}<ul>${lines.map((line) => `<li>${rich(line)}</li>`).join("")}</ul>`), ...about.map((line) => `<p><small>${rich(line)}</small></p>`)].join(""),
    lines: told.reduce((sum, { lines }) => sum + lines.length, 0),
  };
}
