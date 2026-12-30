// Round RF: the report as text, for a language model or a mail: headings, lists and tables as Markdown writes them, no pictures.
import type { ReportBlock, ReportSection, ReportText } from "./report";
import { withUnits } from "./unit-words";

const inline = (text: readonly ReportText[]) => text.map((run) => withUnits(typeof run === "string" ? run : run.b)).join("").trim();
/** A bar parts the cells of a table, and a line break ends its row. */
const cell = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ").replace(/\|/g, "\\|").trim();

function block(item: ReportBlock): string {
  switch (item.kind) {
    case "text": return inline(item.text);
    case "subheading": return `### ${item.text}`;
    case "list": return item.items.map((entry) => `- ${inline(entry)}`).join("\n");
    case "figures": return item.items.map(({ value, label }) => `- ${label}: ${value}`).join("\n");
    case "table": return [item.columns.map(({ header }) => cell(header)), item.columns.map(({ right }) => right ? "--:" : "---"), ...item.rows.map((row) => row.map(cell))].map((row) => `| ${row.join(" | ")} |`).join("\n");
    case "picture": return "";
  }
}

/** A section as text, or null where it is nothing but pictures and the lines that lead to them. */
export function sectionText({ title, blocks }: Pick<ReportSection, "title" | "blocks">): string | null {
  // A heading with nothing but a picture under it says nothing without the picture.
  const told = blocks.filter((item, index) => {
    if (item.kind === "picture") return false;
    if (item.kind !== "subheading") return true;
    const next = blocks.findIndex((other, at) => at > index && other.kind === "subheading"), own = blocks.slice(index + 1, next < 0 ? undefined : next);
    return own.some(({ kind }) => kind !== "picture");
  });
  if (!told.some(({ kind }) => kind === "list" || kind === "figures" || kind === "table") && blocks.some(({ kind }) => kind === "picture")) return null;
  const text = told.map(block).filter(Boolean).join("\n\n");
  return text ? `## ${title}\n\n${text}` : null;
}

export const aboutText = (about: readonly (readonly ReportText[])[]): string => about.map(inline).join("\n");
