// Round LM-C147: steps named by whole sentences, cases named by their address, logs of 50 columns, names read from the right, and the downloads in one place.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { columnsAtFirst } from "../src/components/AttributeBreakdownPanel";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { NodeName } from "../src/components/NodeName";
import { VisualizationExplain } from "../src/components/VisualizationExplain";
import { computeLayout, nameLines } from "../src/layout";
import { pathWords } from "../src/report";
import { computePetriLayout } from "../src/petri-layout";
import { computeTreeLayout } from "../src/tree-layout";
import type { MineraExport, PetriNetModel, ProcessTreeNode } from "../src/types";

/** Every letter as wide as the next, as a monospaced font has them. */
const width = (text: string) => 7 * [...text].length;
const LONG = "Back office checks whether the request is complete and all of the mandatory attachments are readable";

describe("a step named by a whole sentence", () => {
  it("is told on up to three lines, a short name on one as before", () => {
    expect(nameLines("Triage", width)).toEqual(["Triage"]);
    const lines = nameLines("Second assessment by the team lead, required above the threshold", width);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe("Second assessment by the team lead, required above the threshold");
    for (const line of lines) expect(width(line)).toBeLessThanOrEqual(215);
  });
  it("is cut where three lines do not hold it, and a word without spaces is parted", () => {
    const lines = nameLines(LONG, width);
    expect(lines).toHaveLength(3);
    expect(lines[2].endsWith("…")).toBe(true);
    const parted = nameLines("A".repeat(50), width);
    expect(parted.join("")).toBe("A".repeat(50));
    for (const line of [...lines, ...parted]) expect(width(line)).toBeLessThanOrEqual(215);
  });
  it("makes its box higher, not wider, and says the whole name on hover only where it is cut", () => {
    const activity = (name: string) => ({ name, count: 5, start_count: 0, end_count: 0, rework_cases: 0 });
    const { nodes } = computeLayout({ trace_count: 5, event_count: 10, activities: [activity(LONG), activity("Triage")], edges: [{ source: 1, target: 0, count: 5 }], variants: [] } as unknown as MineraExport);
    const [long, short] = [nodes.find(({ id }) => id === 0)!, nodes.find(({ id }) => id === 1)!];
    expect(long.lines).toHaveLength(3);
    expect(long.h).toBeGreaterThan(short.h);
    expect(long.w).toBeLessThan(260);
    const drawn = (node: typeof long) => renderToStaticMarkup(createElement("svg", null, createElement(NodeName, { node, figure: "5" })));
    expect(drawn(long)).toContain(`<title>${LONG}</title>`);
    expect(drawn(short)).not.toContain("<title>");
  });
});

describe("a model with such a step", () => {
  const data = { activities: [{ name: LONG }, { name: "Triage" }] } as unknown as MineraExport;
  it("draws the tree's boxes higher, not wider", () => {
    const { nodes } = computeTreeLayout({ operator: "sequence", children: [{ operator: "activity", activity: 0, children: [] }, { operator: "activity", activity: 1, children: [] }] } as unknown as ProcessTreeNode, data);
    const [long, short] = ["Back", "Tri"].map((start) => nodes.find(({ label }) => label.startsWith(start))!);
    expect([long.lines.length, short.lines.length]).toEqual([3, 1]);
    expect(long.h - short.h).toBe(30);
    expect(long.w).toBeLessThan(260);
  });
  it("keeps the net's boxes apart", () => {
    const { transitions } = computePetriLayout({ place_count: 2, source: 0, sink: 1, transitions: [0, 1, null].map((activity) => ({ activity, inputs: [0], outputs: [1] })) } as unknown as PetriNetModel, data);
    const down = [...transitions].sort((a, b) => a.y - b.y);
    expect(down.map(({ lines }) => lines.length).sort()).toEqual([1, 1, 3]);
    for (let at = 1; at < down.length; at++) expect(down[at].y - down[at].h / 2 - (down[at - 1].y + down[at - 1].h / 2)).toBeGreaterThanOrEqual(46);
  });
});

describe("cases named by their address", () => {
  const rows = (cases: number, more: (at: number) => string[]) => Array.from({ length: cases * 4 }, (_, at) => [`https://desk.example.org/cases/${1000 + Math.floor(at / 4) * 7}`, ["Received", "Checked", "Decided", "Closed"][at % 4], `2025-03-${String(1 + at % 27).padStart(2, "0")} 1${at % 10}:15:00`, ...more(at)]);
  it("are read from “Case URL”, not from the kind of request beside it", () => {
    for (const name of ["Case URL", "Ticket link", "caseUrl"]) expect(guessedCsvRoles([name, "Step", "Performed at", "Type of request"], rows(30, (at) => [["Permit", "Allowance", "Exemption"][Math.floor(at / 4) % 3]])).caseColumn).toBe(name);
  });
  it("are left alone where another column names the case", () => {
    expect(guessedCsvRoles(["Case URL", "Step", "Performed at", "Case ID"], rows(30, (at) => [`C-${Math.floor(at / 4)}`])).caseColumn).toBe("Case ID");
  });
});

describe("a path of names read from the right", () => {
  it("keeps its arrows in the order of the steps", () => {
    expect(pathWords(["استلام", "מסמכים"])).toBe("استلام \u200e→\u200e מסמכים");
    expect(pathWords(["Received", "Closed"])).toBe("Received → Closed");
  });
  it("cuts names as long as sentences only where it is told by the way", () => {
    expect(pathWords([LONG, "Closed"])).toBe(`${LONG} → Closed`);
    const brief = pathWords([LONG, "Closed"], 8, true);
    expect(brief).toMatch(/^Back office checks .*… → Closed$/);
    expect([...brief].length).toBeLessThan(60);
  });
});

describe("a log of many columns", () => {
  const columns = Array.from({ length: 50 }, (_, at) => ({ level: "case", key: `Field ${at + 1}` }));
  it("offers the first twelve, the one picked and those told of", () => {
    const first = columnsAtFirst(columns, columns[30], [{ level: "case", key: "Field 45" }, { level: "event", key: "Field 46" }]);
    expect(first).toHaveLength(14);
    expect(first.slice(12).map(({ key }) => key)).toEqual(["Field 31", "Field 45"]);
  });
  it("offers a few more than twelve at once", () => expect(columnsAtFirst(columns.slice(0, 16), undefined, [])).toHaveLength(16));
});

describe("Export or explain", () => {
  it("leads to the log's own downloads only where a log is open", () => {
    const panel = (wholeLog: boolean) => renderToStaticMarkup(createElement(VisualizationExplain, { dataset: "a.csv", busy: false, wholeLog }));
    expect(panel(true)).toContain("#/view/log");
    expect(panel(false)).not.toContain("#/view/log");
  });
});
