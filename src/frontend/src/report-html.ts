// Round LM-C65: the report as a page of its own: nothing outside the file, so
// it opens from a mail or a shared folder, and prints on A4 or Letter.

import { leadsOn, type Report, type ReportBlock, type ReportSection, type ReportText } from "./report";
import { REPORT_FONT } from "./report-pictures";
import { xmlEscape } from "./sheet-export";
import { withUnits } from "./unit-words";

const escape = xmlEscape;
const inline = (text: readonly ReportText[]) => text.map((run) => typeof run === "string" ? escape(withUnits(run)) : `<b>${escape(withUnits(run.b))}</b>`).join("");

/** What someone typed as notes: a blank line starts a new paragraph, a line break stays one. */
export function noteParagraphs(notes: string): string[] {
  return notes.replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
}

function block(item: ReportBlock, index: number, blocks: readonly ReportBlock[]): string {
  switch (item.kind) {
    case "text": return `<p${item.small || leadsOn(blocks, index) ? ` class="${[item.small ? "small" : "", leadsOn(blocks, index) ? "lead" : ""].filter(Boolean).join(" ")}"` : ""}>${inline(item.text)}</p>`;
    case "subheading": return `<h3>${escape(item.text)}</h3>`;
    case "list": return `<ul>${item.items.map((entry) => `<li>${inline(entry)}</li>`).join("")}</ul>`;
    case "figures": return `<div class="figures">${item.items.map((figure) => `<div><strong>${escape(figure.value)}</strong><span>${escape(figure.label)}</span></div>`).join("")}</div>`;
    case "table": {
      const side = item.columns.map((column) => column.right ? ` class="right"` : "");
      return `<div class="table"><table><thead><tr>${item.columns.map((column, i) => `<th${side[i]}>${escape(column.header)}</th>`).join("")}</tr></thead><tbody>${
        item.rows.map((row) => `<tr>${row.map((cell, i) => `<td${side[i]}>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    }
    // A picture no wider than drawn; a tall map fits a printed page.
    case "picture": return `<div class="picture">${item.svg.replace("<svg ", `<svg style="max-width:min(100%,${item.width}px)" `)}</div>`;
  }
}

/**
 * Round LM-C354: Firefox keeps nothing together with what follows it (it has no "break-after: avoid"), and headings and
 * the head of a table stood alone at the end of printed pages. What leads on asks for the room of a few lines below itself
 * there, and goes on to the next page where they are not left.
 */
export const FIREFOX_BREAKS = (leading: string, tables: string) => `@supports (-moz-appearance:none){
${leading}{break-inside:avoid}
${leading}::after{content:"";display:block;height:110px;margin-bottom:-110px}
${tables}::before{content:"";display:block;height:80px;margin-bottom:-80px;break-inside:avoid}
}`;

export const REPORT_CSS = `
.report{max-width:860px;margin:0 auto;padding:40px 44px;box-sizing:border-box;background:#fff;color:#201d18;font:15px/1.5 ${REPORT_FONT};text-align:left}
.report h1{font-size:28px;line-height:1.2;margin:0 0 6px;font-weight:700;overflow-wrap:anywhere}
.report h2{font-size:19px;line-height:1.3;margin:34px 0 10px;padding-top:14px;border-top:1px solid #d9d4c8;font-weight:700}
.report h3{font-size:15px;margin:20px 0 6px;font-weight:700}
.report p{margin:0 0 10px;overflow-wrap:anywhere}
.report .about{color:#6b655b;margin:0 0 4px}
.report .notes{white-space:pre-line;margin:14px 0 0}
.report .small{color:#6b655b;font-size:13px}
.report ul{margin:0 0 12px;padding-left:20px}
.report li{margin:0 0 6px;overflow-wrap:anywhere}
.report .figures{display:flex;flex-wrap:wrap;gap:12px 34px;margin:4px 0 18px}
.report .figures strong{display:block;font-size:23px;line-height:1.2;font-weight:700}
.report .figures span{color:#6b655b;font-size:13px}
.report .table{overflow-x:auto;margin:0 0 12px}
.report table{border-collapse:collapse;width:100%;font-size:13px;line-height:1.4}
.report th{text-align:left;font-weight:600;color:#6b655b;border-bottom:1px solid #201d18;padding:5px 12px 5px 0;vertical-align:bottom}
.report td{border-bottom:1px solid #ebe7dd;padding:5px 12px 5px 0;vertical-align:top;overflow-wrap:break-word}
.report .right{text-align:right;white-space:nowrap}
.report th.right{white-space:normal}
.report .right+:not(.right){padding-left:12px}
.report th:last-child,.report td:last-child{padding-right:0}
.report .picture{margin:0 0 14px;text-align:center}
.report .picture svg{width:100%;height:auto;display:block;margin:0 auto}
@media (max-width:600px){.report{padding:24px 16px}}
@media print{
@page{margin:16mm;@bottom-right{content:counter(page) " / " counter(pages);font:8pt ${REPORT_FONT};color:#6b655b}}
.report{max-width:none;padding:0;font-size:11pt}
.report h2,.report h3,.report .lead{break-after:avoid}
.report tr,.report li,.report .figures,.report .picture,.report .together,.report .lead{break-inside:avoid}
.report thead{display:table-header-group}
.report .table{overflow:visible}
.report .picture svg{max-height:215mm}
${FIREFOX_BREAKS(".report :is(h2,h3,.lead)", ".report .table")}
}`;

/** A section's blocks; a heading, the text under it and the picture they lead to stay on one printed page. */
function sectionBody(section: ReportSection): string {
  const { blocks } = section, parts = [`<h2>${escape(section.title)}</h2>`];
  let from = 0, body = "";
  blocks.forEach((item, index) => {
    if (item.kind === "subheading" && index > from) { body += parts.splice(0).join(""); from = index; }
    parts.push(block(item, index, blocks));
    if (item.kind === "picture") { body += `<div class="together">${parts.splice(0).join("")}</div>`; from = index + 1; }
  });
  return `<section>${body}${parts.join("")}</section>`;
}

/** The report's contents, inside one element of class "report". */
export function reportBody(report: Report): string {
  return `<article class="report"><h1>${escape(report.title)}</h1>${report.about.map((line) => `<p class="about">${inline(line)}</p>`).join("")}${
    noteParagraphs(report.notes).map((part) => `<p class="notes">${escape(part)}</p>`).join("")}${
    report.sections.map(sectionBody).join("")}</article>`;
}

/** The report as an HTML file. */
export function reportHtml(report: Report): string {
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(report.title)}</title><style>body{margin:0;background:#fff}${REPORT_CSS}</style></head><body>${reportBody(report)}</body></html>\n`;
}
