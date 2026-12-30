import type { Report } from "./report";
import { reportHtml } from "./report-html";

/** Prints a page of its own (the browser's dialog also saves it as PDF, named after the report). */
export function printReport(report: Report) {
  const frame = document.createElement("iframe");
  frame.title = "Report to print";
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = reportHtml(report);
  const before = document.title;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    document.title = before;
    window.setTimeout(() => frame.remove(), 1000);
  };
  frame.onload = () => {
    const page = frame.contentWindow;
    if (!page) { finish(); return; }
    page.addEventListener("afterprint", finish);
    document.title = report.title;
    page.focus();
    page.print();
  };
  document.body.append(frame);
}
