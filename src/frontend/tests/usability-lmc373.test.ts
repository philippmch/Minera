// Round LM-C373: several people go through the cases of a log: who takes which, what is settled, and an analysis of the cases shown alone.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analysisBlob, readAnalysisFile, type Analysis, type AnalysisSetup } from "../src/analysis-file";
import { caseSearchIndex } from "../src/app-logic";
import { caseNotesSection } from "../src/case-notes-report";
import { carryReview, giveCases, mergedReview, namesIn, peopleOf, progressSentence, readReview, resetReview, reviewEntries, reviewOf, reviewProgress, settleCase, setReview, sharedOut, type CaseReview } from "../src/case-review";
import { besideName, columnValues, findCases, parseCaseQuery, queryColumnNames, queryReading, searchFilters, type BesideCases } from "../src/case-search";
import { caseTable } from "../src/case-table";
import { CarriedFiltersNotice } from "../src/components/CarriedFiltersNotice";
import { AnalysisNotice, SaveAnalysisDialog } from "../src/components/SavedAnalysis";
import { keepPartOf, partOf, resetHanded, tellHanded, worthTelling, type Handed } from "../src/handover";
import { UTC_CLOCK } from "../src/log-clock";
import { setupPhrases } from "../src/log-setups";
import { partLog, partName, partSetup } from "../src/part-analysis";
import type { MineraExport, Trace } from "../src/types";

const kept = new Map<string, string>();
const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } };
const fresh = () => { resetReview(); resetHanded(); };
beforeEach(() => { kept.clear(); vi.stubGlobal("localStorage", storage); fresh(); });
afterEach(() => { vi.unstubAllGlobals(); fresh(); });

const reviews = (of: Record<string, CaseReview>) => new Map(Object.entries(of));
const names = ["Order", "Pay"];
const trace = (id: string, supplier: string): Trace => ({ case_id: id, events: [0, 1].map((activity) => ({ activity, timestamp: `2026-10-0${activity + 1}T08:00:00Z`, resource: "Ana", attributes: { Supplier: supplier } })) });
const log = [trace("PO-1", "Alder"), trace("PO-2", "Brandt"), trace("PO-3", "Alder"), trace("PO-4", "Corvo")];

describe("who looks into which case (LM-C373)", () => {
  it("is kept by the log, over a reload, and what was taken back stays taken back", () => {
    settleCase("a.csv", "1", true, 10); giveCases("a.csv", new Map([["1", " Bo "], ["2", "Cy"]]), 11); settleCase("a.csv", "1", false, 12); giveCases("a.csv", new Map([["2", ""]]), 13);
    fresh();
    expect(reviewOf("a.csv")).toEqual(reviews({ 1: { who: "Bo", whoAt: 11, done: false, doneAt: 12 }, 2: { who: "", whoAt: 13 } }));
    expect(reviewOf("b.csv").size).toBe(0);
    expect(peopleOf(reviewOf("a.csv"))).toEqual(["Bo"]);
    setReview("a.csv", new Map());
    expect(reviewOf("a.csv").size).toBe(0);
  });
  it("reads what is stored and nothing else", () => {
    const own = reviews({ 1: { who: "Bo", whoAt: 1 }, 2: { done: true, doneAt: 2 } });
    expect(readReview(JSON.parse(JSON.stringify(reviewEntries(own))))).toEqual(own);
    expect(readReview([["x"], [1, "Bo"], null, "text"]).size).toBe(0);
    expect(readReview({}).size).toBe(0);
  });
  it("goes to the next export, where that says nothing of its own", () => {
    setReview("oct", reviews({ 1: { done: true, doneAt: 1 }, 2: { who: "Bo", whoAt: 1 } })); setReview("nov", reviews({ 1: { done: false, doneAt: 2 } }));
    carryReview("oct", "nov");
    expect(reviewOf("nov")).toEqual(reviews({ 1: { done: false, doneAt: 2 }, 2: { who: "Bo", whoAt: 1 } }));
    expect(setupPhrases({ targets: [], reviewed: 3, compare: null })).toEqual(["who looks into 3 cases and what is settled"]);
  });
  it("is put together from two files by the later word on each", () => {
    const merged = mergedReview(reviews({ 1: { who: "Bo", whoAt: 5 }, 2: { done: true, doneAt: 9 }, 3: { who: "Cy", whoAt: 9 } }), reviews({ 1: { who: "Bo", whoAt: 5, done: true, doneAt: 7 }, 2: { done: false, doneAt: 3 }, 3: { who: "Bo", whoAt: 2 }, 4: { who: "Dee", whoAt: 1 } }));
    expect(merged.cases).toEqual(reviews({ 1: { who: "Bo", whoAt: 5, done: true, doneAt: 7 }, 2: { done: true, doneAt: 9 }, 3: { who: "Cy", whoAt: 9 }, 4: { who: "Dee", whoAt: 1 } }));
    expect(merged.settled).toEqual(["1"]);
    expect(merged.given).toEqual(["4"]);
  });
  it("says how far everybody is", () => {
    const of = reviews({ 1: { who: "Bo", done: true }, 2: { who: "Bo" }, 3: { who: "Ana" }, 9: { done: true } });
    expect(progressSentence(reviewProgress(["1", "2", "3", "4"], of)!)).toBe("1 of the 4 cases is settled: Bo 1 of 2, Ana 0 of 1, 1 nobody has.");
    expect(progressSentence(reviewProgress(["1", "9"], of)!)).toBe("All 2 cases are settled: Bo 1 of 1, 1 nobody has (1 settled).");
    expect(progressSentence(reviewProgress(["4", "9"], of)!)).toBe("1 of the 2 cases is settled.");
    expect(reviewProgress(["4"], of)).toBeNull();
  });
});

describe("sharing cases out (LM-C373)", () => {
  const ids = ["1", "2", "3", "4", "5", "6", "7"], loads = (given: Map<string, string>) => Object.fromEntries([...new Set(given.values())].map((who) => [who, [...given.values()].filter((other) => other === who).length]));
  it("reads names as they are typed", () => { expect(namesIn(" Ana  Lopez, Bo;Cy\nbo,, ")).toEqual(["Ana Lopez", "Bo", "Cy"]); });
  it("gives everybody as many", () => {
    expect(loads(sharedOut(ids, ["Ana", "Bo", "Cy"], new Map()))).toEqual({ Ana: 3, Bo: 2, Cy: 2 });
    expect(sharedOut(ids, [], new Map()).size).toBe(0);
  });
  it("leaves what is settled and what somebody has, and counts that", () => {
    const has = reviews({ 1: { who: "Ana" }, 2: { who: "Ana" }, 3: { who: "Ana" }, 4: { done: true } });
    expect([...sharedOut(ids, ["Ana", "Bo"], has)]).toEqual([["5", "Bo"], ["6", "Bo"], ["7", "Bo"]]);
    expect(loads(sharedOut(ids, ["Ana", "Bo"], has, { anew: true }))).toEqual({ Ana: 3, Bo: 3 });
  });
  it("keeps the cases of one supplier with one person, whoever has some of them already", () => {
    const suppliers = ["a", "a", "a", "b", "b", "c", "a"], together = (place: number) => suppliers[place];
    const given = sharedOut(ids, ["Ana", "Bo"], new Map(), { together });
    expect(given.get("1")).toBe("Ana"); expect(given.get("7")).toBe("Ana"); expect(given.get("4")).toBe("Bo"); expect(given.get("6")).toBe("Bo");
    expect(sharedOut(ids, ["Ana", "Bo"], reviews({ 1: { who: "Bo" } }), { together }).get("7")).toBe("Bo");
  });
});

describe("the search, the tables and the report (LM-C373)", () => {
  const beside: BesideCases = { notes: new Map([["PO-2", "Phoned them, fine"]]), reviews: reviews({ "PO-1": { who: "Bo Chen", done: true }, "PO-3": { who: "Bo Chen" }, "PO-4": { who: "Ana" } }) };
  const columns = queryColumnNames(log, null, true), index = caseSearchIndex(log, names), read = (query: string) => parseCaseQuery(query, columns, columnValues(log, names, beside));
  const found = (query: string) => findCases(index, read(query), { activities: names, beside }).map((row) => row.trace.case_id);
  it("find a word of a note, whose a case is and what is open", () => {
    expect(found("phoned")).toEqual(["PO-2"]);
    expect(found("-phoned")).toEqual(["PO-1", "PO-3", "PO-4"]);
    expect(found("Note: fine")).toEqual(["PO-2"]);
    expect(found("For: Bo Chen")).toEqual(["PO-1", "PO-3"]);
    expect(found('For: "Bo Chen" Settled: no')).toEqual(["PO-3"]);
    expect(found("Settled: yes")).toEqual(["PO-1"]);
    expect(found("Settled: no Supplier: Alder")).toEqual(["PO-3"]);
    expect(queryReading(read('For: "Bo Chen" Settled: no'))).toBe("given to “Bo Chen”, not settled yet");
  });
  it("go by other names where the log has such columns, and are kept as filters by their cases", () => {
    const own = queryColumnNames([{ ...log[0], attributes: { Settled: "2026-10-01", For: "x" } }], null, true);
    expect([besideName(own, "settled"), besideName(own, "for"), besideName(own, "note")]).toEqual(["Settled here", "Given to", "Note"]);
    expect(searchFilters({}, read("Settled: no"), true, { traces: log, activities: names, working: false })).toBeNull();
    expect(searchFilters({}, read("For: Ana"), false, { traces: log, activities: names, working: false })).toBeNull();
  });
  it("have a column each only where there is something to say", () => {
    const of = (own: BesideCases["reviews"]) => caseTable(log, { activities: names, clock: UTC_CLOCK, reviews: own }), table = of(beside.reviews), headers = table.columns.map(({ header }) => header);
    const at = ["Who looks into it", "Settled"].map((header) => headers.indexOf(header));
    expect([...table.rows].map((row) => at.map((place) => row[place]))).toEqual([["Bo Chen", "yes"], [null, "no"], ["Bo Chen", "no"], ["Ana", "no"]]);
    expect([...table.rows].every((row) => row.length === headers.length)).toBe(true);
    expect(of(new Map()).columns.some(({ header }) => header === "Settled")).toBe(false);
  });
  it("tell in the report how far the cases are", () => {
    const section = caseNotesSection(beside.notes, log, String, undefined, null, beside.reviews)!, [said, table] = section.blocks;
    expect(said).toMatchObject({ kind: "text", text: ["1 of the 4 cases is settled: Bo Chen 1 of 2, Ana 0 of 1, 1 nobody has."] });
    expect(table.kind === "table" && table.rows[0].at(-1)).toBe("no");
    expect(caseNotesSection(new Map(), log, String, undefined, null, beside.reviews)?.title).toBe("Cases looked into");
    expect(caseNotesSection(new Map(), log, String, undefined, null, new Map())).toBeNull();
  });
});

describe("an analysis of the cases shown (LM-C373)", () => {
  const data = { dataset: "orders.csv", activities: names.map((name) => ({ name, count: 4 })), resources: { resources: [{ name: "Ana" }] } } as unknown as MineraExport;
  const setup: AnalysisSetup = { filters: { keepCaseIds: ["PO-1"] } as never, route: null, dataset: "orders.csv", targets: [], workingHours: null, compare: { by: "case:Supplier", a: "Corvo", b: "Brandt", since: null } as never, report: { title: "Alder", notes: "" },
    notes: new Map([["PO-1", "late"], ["PO-2", "secret"]]), noteMarks: new Map([["PO-2", { at: 1, by: "Zoe" }]]), review: reviews({ "PO-1": { done: true, doneAt: 3 }, "PO-4": { who: "Zoe", whoAt: 1 } }), made: ["put together from secret.csv"],
    systems: { Ana: false, Zoe: true }, steps: ["Order", "Secret step"], unusual: { against: "secret.csv" } as never, by: "Ana" };
  it("holds nothing of the others and says what it is a part of", async () => {
    const shown = [log[0], log[2]], name = partName("orders.csv", 2), cut = await partLog(data, shown, name);
    const part: Analysis = { ...partSetup(setup, { ids: new Set(["PO-1", "PO-3"]), people: new Set(["ana"]), steps: names, name, partOf: { log: "orders.csv", cases: 4, held: 2 } }), ...cut };
    const blob = await analysisBlob(part), raw = new TextDecoder("latin1").decode(await blob.arrayBuffer());
    for (const gone of ["Zoe", "ecret", "PO-2", "PO-4", "Brandt", "Corvo"]) expect(raw).not.toContain(gone);
    const back = (await readAnalysisFile(new File([blob], "x.zip")))!;
    expect(back).toMatchObject({ dataset: "orders - 2 cases.csv", filters: null, compare: null, partOf: { log: "orders.csv", cases: 4, held: 2 }, by: "Ana", report: { title: "Alder" }, miningOptions: { caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "resource" } });
    expect([...back.notes!]).toEqual([["PO-1", "late"]]);
    expect(back.review).toEqual(reviews({ "PO-1": { done: true, doneAt: 3 } }));
    expect((await back.file.text()).split("\r\n").length).toBe(6);
  });
  it("is remembered as a part where it is opened", () => {
    keepPartOf("orders - 2 cases.csv", { log: "orders.csv", cases: 4, held: 2 });
    expect(partOf("orders - 2 cases.csv")).toEqual({ log: "orders.csv", cases: 4, held: 2 });
    expect(partOf("orders.csv")).toBeUndefined();
    kept.set("minera.partsOf", '[null,{"part":"x","of":{"log":"y"}}]');
    expect(partOf("x")).toBeUndefined();
  });
  const handed: Handed = { log: "orders.csv", own: false, at: null, by: "Bo", message: "", taken: ["PO-1"], both: [], lost: null, had: true, settled: ["PO-1", "PO-3"], part: { log: "orders.csv", cases: 2, of: 4, back: true } };
  const words = (of: Handed) => renderToStaticMarkup(createElement(AnalysisNotice, { handed: of, onShow: () => {}, onTakeBack: () => {}, onClose: () => {} })).replace(/<[^>]+>/g, "");
  it("says what came back, over a reload too", () => {
    tellHanded(handed); resetHanded();
    expect(JSON.parse(kept.get("minera.handedOver")!)).toMatchObject({ settled: ["PO-1", "PO-3"] });
    expect(words(handed)).toContain("2 cases are settled in it that were open here. It holds 2 cases of this log; what was noted on them is kept here now.");
    expect(words(handed)).toContain("Show these 2 cases");
    expect(words({ ...handed, had: false, taken: [], settled: [], given: 2, part: { log: "orders.csv", cases: 2, of: 4 } })).toContain("It says who looks into 2 cases. It holds only 2 of the 4 cases in “orders.csv”.");
    expect(words({ ...handed, with: [{ by: "Cy", at: null, message: "" }] })).toMatch(/^2 saved analyses of some of its cases were taken into this log: that of Cy and that of Bo\. They have a note on 1 case that is new to you\. 2 cases are settled in them that were open here\.Show these 2 cases/);
    expect(worthTelling({ ...handed, own: true, by: "", taken: [], settled: [], part: undefined })).toBe(false);
  });
  it("is offered to the next export as what it is, no filters", () => {
    const offer = (setup: { notes?: number; reviewed?: number }, filters = {}) => renderToStaticMarkup(createElement(CarriedFiltersNotice, { carried: { from: "oct.csv", filters, setup: { targets: [], compare: null, ...setup } }, dataset: "nov.csv", activities: ["Create order"], resources: [], onApply: () => {}, onDismiss: () => {} })).replace(/<[^>]+>/g, "");
    expect(offer({ reviewed: 5 })).toBe("oct.csv says who looks into 5 cases and what is settled.Bring them alongNot now");
    expect(offer({ reviewed: 1 })).toContain("Bring it along");
    expect(offer({ notes: 1, reviewed: 1 })).toContain("oct.csv was gone through: the note on a case · who looks into a case and what is settled.Bring them along");
    expect(offer({ reviewed: 5 }, { startActivities: ["Create order"] })).toContain("Set this log up the same way");
  });
  it("is asked for only where filters leave cases out", () => {
    const dialog = (allCases: number | null) => renderToStaticMarkup(createElement(SaveAnalysisDialog, { name: "", file: "a.zip", partFile: "b.zip", cases: 2, allCases, notes: 0, onSave: () => {}, onCancel: () => {} }));
    expect(dialog(4)).toContain("Only the 2 cases shown");
    expect(dialog(null)).not.toContain("radio");
    expect(renderToStaticMarkup(createElement(SaveAnalysisDialog, { name: "", file: "a.zip", cases: 4, allCases: null, people: [{ who: "Bo", cases: 2 }], notes: 0, onSave: () => {}, onCancel: () => {} }))).toContain("Bo (2)");
  });
});
