// Round LM-C294: a table of many columns on a phone. Its last columns, with "Why?", "Cases" and "Keep" in them, lay beyond the
// screen's edge and nothing said so. There each row becomes a block: what it is about, then its figures with the names of
// their columns, then its buttons. The names are read from the table's own head, so that a new column has one too.
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Writes each column's heading on its cells (`data-label`), but for the first `lead` cells, which name the row, and rows of one wide cell. */
export function nameCells(table: HTMLTableElement, lead: number): void {
  const heads = [...table.querySelectorAll<HTMLTableCellElement>(":scope > thead > tr:last-child > th")].map((head) => head.querySelector(".visually-hidden") || head.getAttribute("aria-hidden") === "true" ? "" : head.textContent?.replace(/\s*[↑↓]$/, "").trim() ?? "");
  for (const row of table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr")) {
    const cells = [...row.children] as HTMLTableCellElement[];
    if (cells.some((cell) => cell.colSpan > 1)) continue;
    cells.forEach((cell, at) => { const name = at < lead ? "" : heads[at] ?? ""; if (name) { if (cell.dataset.label !== name) cell.dataset.label = name; } else delete cell.dataset.label; });
  }
}

/** The box a wide table scrolls in; `lead`: how many of its first columns say what a row is about ("Assigned", "Attended"). */
export function CardRows({ className = "query-table-wrap", lead = 1, children }: { className?: string; lead?: 1 | 2; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const table = box.current?.querySelector("table"); if (table) nameCells(table, lead); });
  return <div ref={box} className={`${className} card-rows${lead === 2 ? " card-pairs" : ""}`}>{children}</div>;
}
