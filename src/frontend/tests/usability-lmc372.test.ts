// Round LM-C372: a saved analysis that goes between people, and one opened together with the next export.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analysesAmong, analysisBlob, readAnalysisFile, sameLog, type Analysis } from "../src/analysis-file";
import { caseNotesOf, noteAuthors, noteCase, noteHead, noteMarksOf, resetCaseNotes, setCaseNotes, type MarkedNotes } from "../src/case-notes";
import { caseNotesSection } from "../src/case-notes-report";
import { caseTable } from "../src/case-table";
import { combinedLogFile } from "../src/combined-log";
import { AnalysisNotice, SaveAnalysisDialog } from "../src/components/SavedAnalysis";
import { addedToOpen, exportsTogether } from "../src/exports-together";
import { forgetFiles, gaveWay, gaveWayWords, keepMyName, keepOpenedFile, myName, resetHanded, savedNow, seenHere, tellHanded, withHandedNotes, worthTelling, type Handed } from "../src/handover";
import { UTC_CLOCK } from "../src/log-clock";
import { keepLogSetup, resetLogSetups, setupLike } from "../src/log-setups";
import { titleOfMonth } from "../src/report-words";
import type { Trace } from "../src/types";

const kept = new Map<string, string>();
const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } };
const fresh = () => { resetCaseNotes(); resetHanded(); resetLogSetups(); };
beforeEach(() => { kept.clear(); vi.stubGlobal("localStorage", storage); fresh(); });
afterEach(() => { vi.unstubAllGlobals(); fresh(); });

const marked = (...entries: [id: string, text: string, at?: number, by?: string][]): MarkedNotes => ({ notes: new Map(entries.map(([id, text]) => [id, text])), marks: new Map(entries.map(([id, , at, by]) => [id, { ...(at !== undefined ? { at } : {}), ...(by !== undefined ? { by } : {}) }])) });
const analysis = (over: Partial<Analysis> = {}): Analysis => ({ file: new File(["case,activity,time\nPO-1,Order,2026-10-01\n"], "orders.csv"), filters: null, route: null, dataset: "orders.csv", targets: [], workingHours: null, compare: null, report: null, ...over });
const zipped = async (of: Analysis, name = "orders - analysis.zip", now?: Date) => new File([await analysisBlob(of, now)], name);

describe("notes of two people (LM-C372)", () => {
  const back = { own: false, until: 100, by: "Bo", me: "Ana", now: 999 };
  it("take from a file what only its writer changed, and keep what was changed here since", () => {
    const here = marked(["1", "looked at", 50], ["2", "late again", 150], ["3", "same", 50]);
    const file = marked(["1", "looked at, phoned them", 120], ["2", "late", 50, "Ana"], ["3", "same", 50, "Ana"], ["4", "fine", 130]);
    const merged = withHandedNotes(here, file, back);
    expect([...merged.notes]).toEqual([["1", "looked at, phoned them"], ["2", "late again"], ["3", "same"], ["4", "fine"]]);
    expect(merged.marks.get("4")).toEqual({ at: 130, by: "Bo" });
    expect(merged.marks.get("2")).toEqual({ at: 150 });
    expect(merged.taken).toEqual(["1", "4"]);
    expect(merged.both).toEqual([]);
  });
  it("keep both where both wrote, and the other side then takes the two", () => {
    const ana = marked(["1", "approved by phone", 150]), bo = marked(["1", "no approval found", 160]);
    const merged = withHandedNotes(ana, bo, back);
    expect(merged.notes.get("1")).toBe("approved by phone\nBo: no approval found");
    expect(merged.both).toEqual(["1"]);
    const again = withHandedNotes(bo, { notes: merged.notes, marks: merged.marks }, { own: false, until: 155, by: "Ana", me: "Bo" });
    expect(again.notes.get("1")).toBe(merged.notes.get("1"));
    expect(again.both).toEqual([]);
  });
  it("keep both of a file that never saw the notes here, also of a version that wrote no times", () => {
    expect(withHandedNotes(marked(["1", "a", 5]), marked(["1", "b"]), { ...back, until: null, by: "" }).notes.get("1")).toBe("a\nThe other note: b");
    expect(withHandedNotes(marked(["1", "a", 5]), marked(["1", "a and b"]), { ...back, until: null }).notes.get("1")).toBe("a and b");
  });
  it("take a later word of whoever wrote the one here", () => {
    expect(withHandedNotes(marked(["1", "open", 120, "Bo"]), marked(["1", "settled", 200]), back).notes.get("1")).toBe("settled");
  });
  it("do not bring back what was taken away here, unless one's own file is opened", () => {
    const file = marked(["1", "gone", 50, "Ana"], ["2", "stays", 50, "Ana"]), here = marked(["2", "stays", 50]);
    expect([...withHandedNotes(here, file, back).notes.keys()]).toEqual(["2"]);
    expect([...withHandedNotes(here, file, { ...back, own: true }).notes.keys()]).toEqual(["2", "1"]);
    expect(withHandedNotes(marked(), file, back).notes.size).toBe(2);
    expect(withHandedNotes(marked(), file, back).marks.get("1")).toEqual({ at: 50 });
  });
  it("go out and come back through the files themselves", async () => {
    keepMyName(" Ana ");
    expect(myName()).toBe("Ana");
    noteCase("orders.csv", "1", "looked at");
    const first = await readAnalysisFile(await zipped(analysis({ notes: caseNotesOf("orders.csv"), noteMarks: noteMarksOf("orders.csv"), by: "Ana", message: "Please do the rest", lineage: savedNow("orders.csv"), steps: ["Order"] })));
    expect(first).toMatchObject({ by: "Ana", message: "Please do the rest", steps: ["Order"] });
    expect(first!.savedAt).toBeGreaterThan(0);
    expect(seenHere("orders.csv", first!.lineage!)).toEqual({ own: true, until: first!.lineage![0].at });
    const anas = new Map(kept);
    // On Bo's computer.
    kept.clear(); fresh(); keepMyName("Bo");
    const seen = seenHere("orders.csv", first!.lineage!), there = withHandedNotes({ notes: new Map(), marks: new Map() }, { notes: first!.notes!, marks: first!.noteMarks! }, { ...seen, by: first!.by!, me: "Bo" });
    expect(seen).toEqual({ own: false, until: null });
    setCaseNotes("orders.csv", there.notes, there.marks); keepOpenedFile("orders.csv", first!.lineage!);
    fresh();
    expect(noteMarksOf("orders.csv").get("1")?.by).toBe("Ana");
    noteCase("orders.csv", "2", "fine");
    const second = await readAnalysisFile(await zipped(analysis({ notes: caseNotesOf("orders.csv"), noteMarks: noteMarksOf("orders.csv"), by: "Bo", lineage: savedNow("orders.csv") })));
    expect(second!.lineage!.length).toBe(2);
    // And back on Ana's.
    kept.clear(); for (const [key, value] of anas) kept.set(key, value); fresh();
    const home = seenHere("orders.csv", second!.lineage!), merged = withHandedNotes({ notes: caseNotesOf("orders.csv"), marks: noteMarksOf("orders.csv") }, { notes: second!.notes!, marks: second!.noteMarks! }, { ...home, by: second!.by!, me: "Ana" });
    expect(home).toEqual({ own: false, until: first!.lineage![0].at });
    expect(merged.taken).toEqual(["2"]);
    expect(noteAuthors(merged, "Ana")).toEqual(new Map([["1", "Ana"], ["2", "Bo"]]));
    forgetFiles("orders.csv");
    expect(seenHere("orders.csv", second!.lineage!).until).toBeNull();
  });
  it("say whose they are in the table, the report and the list", () => {
    const traces: Trace[] = ["1", "2"].map((case_id) => ({ case_id, events: [{ activity: 0, timestamp: "2026-03-02T08:00:00" }] })), notes = new Map([["1", "x"], ["2", "y"]]), by = new Map([["1", "Ana"], ["2", ""]]);
    const table = caseTable(traces, { activities: ["Order"], clock: UTC_CLOCK, notes, notesBy: by }), headers = table.columns.map(({ header }) => header), at = headers.indexOf("Note by");
    expect(headers[at - 1]).toBe("Note on the case");
    expect([...table.rows].map((row) => [row[at - 1], row[at]])).toEqual([["x", "Ana"], ["y", null]]);
    expect(caseNotesSection(notes, traces, String, undefined, by)).toMatchObject({ title: "Notes on cases", blocks: [{ columns: [{ header: "Case" }, { header: "Took" }, { header: "Note" }, { header: "By" }], rows: [["1", "", "x", "Ana"], ["2", "", "y", ""]] }] });
    expect(noteAuthors(marked(["1", "x", 3]), "Ana")).toBeNull();
    expect([undefined, { at: 3 }, { by: "Bo" }, { by: "" }].map(noteHead)).toEqual(["Your note", "Your note", "Bo", "Note"]);
  });
});

describe("what a colleague's file is set up with (LM-C372)", () => {
  const target = (amount: string) => ({ amount, unit: "days" as const });
  it("gives way only where the two differ, and is told in words", () => {
    const here = { targets: [target("7")], rules: [], ends: ["Pay"], report: { title: null, notes: "Mine" } };
    expect(gaveWay(here, { targets: [target("7")], ends: [], report: null })).toBeNull();
    const lost = gaveWay(here, { targets: [target("5")], ends: ["Cancel"], report: { title: null, notes: "Theirs" } })!;
    expect(lost).toEqual({ targets: [target("7")], ends: ["Pay"], report: { title: null, notes: "Mine" } });
    expect(gaveWayWords(lost)).toBe("target (within 7 days), marks of which steps end a case and title and notes of the report");
  });
  const handed: Handed = { log: "orders.csv", own: false, at: Date.UTC(2027, 0, 2, 12), by: "Bo", message: "Look at Lyon", taken: ["1"], both: ["2"], lost: { targets: [target("7")] }, had: true };
  const words = (of: Handed) => renderToStaticMarkup(createElement(AnalysisNotice, { handed: of, onShow: () => {}, onTakeBack: () => {}, onClose: () => {} })).replace(/<[^>]+>/g, "");
  it("is told once, with who saved it and what is new", () => {
    expect(words(handed)).toMatch(/^This analysis was saved by Bo on 2 Jan 2027, \d\d:00\. Look at Lyon It has a note on 1 case that is new to you\. On 1 case you and Bo both wrote a note: both are kept there\. In place of your target \(within 7 days\) it shows its own\.Show these 2 casesUse mine again/);
    expect(words({ ...handed, by: "", at: null, message: "", taken: [], lost: null })).toContain("you and somebody else both wrote");
    expect(words({ ...handed, taken: ["1", "3"], both: [], lost: null, had: false, with: [{ by: "Ana", at: null, message: "" }] })).toMatch(/^2 saved analyses of this log were put together: that of Ana and that of Bo of 2 Jan 2027, \d\d:00 \(Look at Lyon\)\. It is set up as the last of them was\. It has notes on 2 cases\.Show these 2 cases/);
    expect(worthTelling({ ...handed, own: true, taken: [], both: [], lost: null })).toBe(false);
    tellHanded(handed); resetHanded();
    expect(JSON.parse(kept.get("minera.handedOver")!)).toMatchObject({ by: "Bo", taken: ["1"] });
    tellHanded(null);
    expect(kept.has("minera.handedOver")).toBe(false);
  });
  it("the file is asked for with a name, and says that it holds the cases filtered out", () => {
    const dialog = (cases: number, allCases: number | null) => renderToStaticMarkup(createElement(SaveAnalysisDialog, { name: "Ana", file: "x.zip", cases, allCases, notes: 2, onSave: () => {}, onCancel: () => {} }));
    expect(dialog(40, 1500)).toContain("the 40 cases shown and the 1,460 the filters leave out");
    expect(dialog(40, null)).not.toContain("leave out.");
    expect(dialog(40, null)).toContain('value="Ana"');
  });
});

describe("the report's title of the month before (LM-C372)", () => {
  it.each([["Purchasing in Lyon, October 2026", "Purchasing in Lyon, November 2026"], ["EINKAUF OKTOBER 2026", "EINKAUF NOVEMBER 2026"], ["Achats, décembre 2025", "Achats, novembre 2026"], ["Orders (Oct 2026)", "Orders (Nov 2026)"],
    ["Compras de octubre de 2026", "Compras de noviembre de 2026"], ["Orders 2026-10", "Orders 2026-11"], ["Einkauf 10/2026", "Einkauf 11/2026"], ["Orders", "Orders"], ["October 2026 beside September 2026", "October 2026 beside September 2026"],
    ["Plan for December 2026", "Plan for December 2026"], ["As of 31.10.2026", "As of 31.10.2026"], ["As of 2026-10-31", "As of 2026-10-31"], ["Room 2026", "Room 2026"]])("%s", (title, next) => expect(titleOfMonth(title, "2026-11-30")).toBe(next));
  it("in January is of the new year", () => expect(titleOfMonth("Orders, Dec 2026", "2027-01-31")).toBe("Orders, Jan 2027"));
});

describe("a saved analysis among other files (LM-C372)", () => {
  it("is told from tables, the latest saved last", async () => {
    const old = await zipped(analysis({ by: "Ana" }), "a.zip", new Date("2026-11-01")), late = await zipped(analysis({ by: "Bo" }), "b.zip", new Date("2026-11-03")), csv = new File(["case,activity,time\nPO-2,Order,2026-11-01\n"], "november.csv");
    const { analyses, others } = await analysesAmong([late, csv, old]);
    expect(analyses.map(({ by }) => by)).toEqual(["Ana", "Bo"]);
    expect(others).toEqual([csv]);
    expect(sameLog(analyses[0], analyses[1])).toBe(true);
    expect(addedToOpen(exportsTogether(csv, [old]))).toBe(true);
  });
  it("gives its log alone where it is joined with another", async () => {
    const own = await zipped(analysis({ table: { file: new File(["a,b\n1,2\n"], "raw.csv"), chosen: { roles: { caseColumn: "a", activityColumn: "b", timestampColumn: "b" } } } })), other = new File(["case,activity,time\nPO-2,Order,2026-11-01\n"], "november.csv");
    expect((await (await combinedLogFile([own, other])).text()).trim().split(/\r?\n/).sort()).toEqual(["PO-1,Order,2026-10-01", "PO-2,Order,2026-11-01", "case,activity,time"]);
  });
  it("is known as the export before by its columns, until its steps are", () => {
    const columns = ["case", "activity", "time"], has = () => true;
    keepLogSetup({ log: "october.csv", columns, steps: [], filters: null, compare: null });
    expect(setupLike({ columns, steps: ["Order"] }, has)?.log).toBe("october.csv");
    keepLogSetup({ log: "october.csv", columns, steps: ["Admit", "Discharge"], filters: null, compare: null });
    expect(setupLike({ columns, steps: ["Order"] }, has)).toBeNull();
  });
});
