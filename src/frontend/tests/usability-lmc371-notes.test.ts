// Round LM-C371: notes on cases, and cases drawn at random.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAnalysisFile, analysisBlob, readAnalysisSetup } from "../src/analysis-file";
import { carryCaseNotes, caseNotesOf, noteCase, readCaseNotes, resetCaseNotes, setCaseNotes } from "../src/case-notes";
import { caseNotesSection } from "../src/case-notes-report";
import { drawn } from "../src/case-list";
import { caseTable, NOTE_HEADER } from "../src/case-table";
import { setupPhrases } from "../src/log-setups";
import { UTC_CLOCK } from "../src/log-clock";
import type { Trace } from "../src/types";

const traces: Trace[] = ["PO-1", "PO-2", "PO-3"].map((case_id, at) => ({ case_id, attributes: { Plant: "Lyon" }, events: [{ activity: 0, timestamp: "2026-03-02T08:00:00" }, { activity: 1, timestamp: `2026-03-0${4 + at}T08:00:00` }] }));

describe("notes on cases (LM-C371)", () => {
  const kept = new Map<string, string>();
  beforeEach(() => { kept.clear(); vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } }); resetCaseNotes(); });
  afterEach(() => { vi.unstubAllGlobals(); resetCaseNotes(); });

  it("are kept by log and case, and are there after a reload", () => {
    noteCase("orders.csv", "PO-2", "  Approved by phone \n");
    noteCase("claims.csv", "PO-2", "another log");
    resetCaseNotes();
    expect([...caseNotesOf("orders.csv")]).toEqual([["PO-2", "Approved by phone"]]);
    noteCase("orders.csv", "PO-2", " ");
    resetCaseNotes();
    expect(caseNotesOf("orders.csv").size).toBe(0);
    expect(caseNotesOf("claims.csv").size).toBe(1);
  });
  it("say when the browser does not keep them, and have them until then", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => {} });
    expect(noteCase("orders.csv", "PO-1", "x")).toBe(false);
    expect(caseNotesOf("orders.csv").get("PO-1")).toBe("x");
  });
  it("leave those of another tab", () => {
    noteCase("orders.csv", "PO-1", "here");
    kept.set("minera.caseNotes", JSON.stringify([{ log: "orders.csv", notes: [["PO-1", "here"], ["PO-2", "there"]] }]));
    noteCase("orders.csv", "PO-3", "here too");
    expect([...caseNotesOf("orders.csv").keys()]).toEqual(["PO-1", "PO-2", "PO-3"]);
  });
  it("go on to the next export, where a note of its own stays", () => {
    setCaseNotes("march.csv", new Map([["PO-1", "old"], ["PO-2", "from march"]]));
    setCaseNotes("april.csv", new Map([["PO-1", "new"]]));
    carryCaseNotes("march.csv", "april.csv");
    expect([...caseNotesOf("april.csv")]).toEqual([["PO-1", "new"], ["PO-2", "from march"]]);
    expect(setupPhrases({ targets: [], notes: 2, compare: null })).toEqual(["your notes on 2 cases"]);
  });
  it("are a column of the table of cases where there are any", () => {
    const options = { activities: ["Order", "Pay"], clock: UTC_CLOCK };
    expect(caseTable(traces, { ...options, notes: new Map() }).columns.map(({ header }) => header)).not.toContain(NOTE_HEADER);
    const table = caseTable(traces, { ...options, notes: new Map([["PO-3", "paid twice"]]) }), place = table.columns.findIndex(({ header }) => header === NOTE_HEADER);
    expect([...table.rows].map((row) => row[place])).toEqual([null, null, "paid twice"]);
    expect(table.columns[place + 1].header).toBe("Plant");
    expect([...table.rows][0][place + 1]).toBe("Lyon");
  });
  it("are a part of the report, those on cases it is about", () => {
    const section = caseNotesSection(new Map([["PO-3", "paid twice"], ["PO-9", "not here"]]), traces, (seconds) => `${seconds / 86400} d`);
    expect(section?.blocks).toEqual([{ kind: "table", columns: [{ header: "Case" }, { header: "Took", right: true }, { header: "Your note" }], rows: [["PO-3", "4 d", "paid twice"]] }]);
    expect(caseNotesSection(new Map([["PO-9", "x"]]), traces, String)).toBeNull();
  });
  it("go with a saved analysis", async () => {
    const file = new File(["case,activity\nPO-1,Order\n"], "orders.csv");
    const blob = await analysisBlob({ file, filters: null, route: null, dataset: "orders.csv", targets: [], workingHours: null, compare: null, report: null, notes: new Map([["PO-1", "ok"]]) });
    expect([...(await readAnalysisFile(new File([blob], "orders - analysis.zip")))!.notes!]).toEqual([["PO-1", "ok"]]);
    const before = readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 1, log: "orders.csv" }));
    expect("error" in before ? null : before.notes?.size).toBe(0);
    expect(readCaseNotes([["a", "b"], ["c"], 3, ["d", " "]]).size).toBe(1);
  });
});

describe("cases drawn at random (LM-C371)", () => {
  it("are as many as asked for, each once, and all alike likely", () => {
    const times = new Array<number>(10).fill(0);
    let seed = 7;
    const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
    for (let round = 0; round < 4000; round++) { const places = drawn(10, 3, random); expect(new Set(places).size).toBe(3); expect([...places].sort((a, b) => a - b)).toEqual(places); for (const place of places) times[place]++; }
    for (const many of times) expect(Math.abs(many - 1200)).toBeLessThan(120);
    expect(drawn(3, 9)).toEqual([0, 1, 2]);
    expect(drawn(3, 0)).toEqual([]);
  });
});
