// Round PT: the columns "Find links" starts with are ones that name other events, an alignment-based evaluation of a log where
// each case has its own path lists the most costly ones, and large results in table cells are cut before they are written.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiagnosticTableView } from "../src/components/ModelDiagnosticsInspection";
import { RAW_JSON_INLINE_LIMIT } from "../src/components/RawJsonDetails";
import { expandRepeatedResults, shownEntries, shownResult } from "../src/repeated-results";
import { guessLinkColumns } from "../src/related-link-guess";

describe("round PT: columns offered for linking events", () => {
  it("offers no amounts and durations, though many of their values are alike", () => {
    // Loan offers: a first withdrawal and hours on hold, both mostly 0; round amounts many cases share.
    const columns = ["case:concept:name", "concept:name", "on hold", "FirstWithdrawalAmount", "OfferedAmount", "MonthlyCost"];
    const rows: (string | number | null)[][] = [];
    for (let c = 0; c < 200; c++) {
      const amount = 1000 * (1 + (c * 7) % 60);
      rows.push([`A${c}`, "Create offer", null, c % 3 ? 0 : 1000 * (1 + (c * 11) % 60), amount, amount / 60]);
      rows.push([`A${c}`, "Call", c % 2 ? 0 : 1.25 * c, null, null, null]);
    }
    expect(guessLinkColumns(columns, rows, [], "case:concept:name")).toBeNull();
  });
  it("still offers numbers that name another event's document", () => {
    const columns = ["case", "DocNo", "Activity", "RefDoc"];
    const rows: (string | number | null)[][] = [];
    for (let i = 0; i < 40; i++) {
      rows.push([`c${i}`, 4500 + i, "Create order", 0]);
      rows.push([`d${i}`, 9900 + i, "Record goods receipt", 4500 + i]);
    }
    expect(guessLinkColumns(columns, rows, [], "case")).toEqual({ out: "DocNo", in: "RefDoc", references: 40 });
  });
});

describe("round PT: alignments of an evaluation", () => {
  const variant = (cost: number) => ({ activities: ["A"], count: 1, cost, moves: [] });
  it.each(["replay_fitness", "precision"])("puts the listed paths of %s back and says how many there are", (family) => {
    const answer: Record<string, any> = { miner: "alpha", [family]: { alignments: {
      variants: { results: [variant(9), variant(4)], of_case: [0, 1], entries: 54186, shown: [7, 2] }, alignments: null } } };
    expandRepeatedResults(answer);
    const { variants } = answer[family].alignments;
    expect(variants.map((entry: { cost: number }) => entry.cost)).toEqual([9, 4]);
    expect(shownEntries(variants)).toMatchObject({ total: 54186, at: [7, 2], deviates: true });
    expect(shownResult(answer)?.total).toBe(54186);
  });
  it("leaves an evaluation that came whole as it is", () => {
    const answer = { miner: "alpha", replay_fitness: { alignments: { variants: [variant(2)], alignments: null } } };
    expandRepeatedResults(answer);
    expect(answer.replay_fitness.alignments.variants).toEqual([variant(2)]);
    expect(shownResult(answer)).toBeUndefined();
  });
});

describe("round PT: large results in a table", () => {
  const shown = (value: unknown) => renderToStaticMarkup(createElement(DiagnosticTableView, { table: { key: "t", title: "Evaluations", columns: ["result"], rows: [[value]], records: [{ result: value }] } as never }));
  it("cuts the row's text and says so", () => {
    const page = shown({ cases: Array.from({ length: 200_000 }, (_, i) => i) });
    expect(page).toContain("full value in selected row JSON");
    expect(page).toContain("This row is longer than shown here");
    expect(page.length).toBeLessThan(RAW_JSON_INLINE_LIMIT + 10_000);
  });
  it("shows a small one in full", () => {
    const page = shown({ cost: 3 });
    expect(page).not.toContain("full value in selected row JSON");
    expect(page).not.toContain("longer than shown here");
    expect(page).toContain("cost");
  });
});
