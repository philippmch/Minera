import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WaitingWork } from "../src/components/CasePaths";
import { serverCsvBlob } from "../src/download";
import { isPreparationRun, preparationSummary, preparedTableCsv, requestPreparation, taskVariant, type PreparationRun } from "../src/preparation-workspace";
import { isTransformationRun } from "../src/transformation-workspace";
import { readWaitingWork, requestEveryWait, requestWaitingWork } from "../src/waiting-work";

afterEach(() => vi.unstubAllGlobals());
const answer = { family: "WAITING_WORK", source_id: "7", wait_count: 90, events_left_out: 2, from: 1000, to: 5000.5, open: [3, 40, 12, 1], peak: { moment: 2000, cases: 40 }, moment: 2000, case_count: 40, hand_off_count: 9, hand_offs: [["A", "B", 30], ["B", "C", 4], ["C", "D", 1]], skip: 0, cases: [["c1", "A", "B", 1000, 9000], ["c2", "B", "C", 1940, 2060]] };
const respond = (body: unknown, status = 200) => vi.fn(async (_url: string, _init?: RequestInit) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("waiting work on any log (round PN)", () => {
  it("reads the backend's answer and refuses what is none", () => {
    expect(readWaitingWork(answer)).toMatchObject({ waits: 90, leftOut: 2, peak: { moment: 2000, cases: 40 }, handOffs: [{ from: "A", to: "B", cases: 30 }, {}, {}], cases: [{ caseId: "c1", from: "A", to: "B", since: 1000, until: 9000 }, {}] });
    for (const broken of [null, [], { ...answer, family: "OTHER" }, { ...answer, open: ["3"] }, { ...answer, cases: [["c1", "A", "B", 1]] }, { ...answer, peak: null }, { ...answer, wait_count: -1 }]) expect(readWaitingWork(broken)).toBeNull();
  });
  it("asks for one moment and one page, and says a refusal in the backend's words", async () => {
    const fetch = respond(answer); vi.stubGlobal("fetch", fetch);
    await requestWaitingWork("7"); await requestWaitingWork("7", 1234.5, 25);
    const asked = fetch.mock.calls.map(([url]) => new URL(String(url), "http://x").searchParams);
    expect([asked[0].get("moment"), asked[0].get("skip"), asked[0].get("limit")]).toEqual([null, "0", "25"]);
    expect([asked[1].get("moment"), asked[1].get("skip")]).toEqual(["1234.500000", "25"]);
    vi.stubGlobal("fetch", respond({ error: "the source log changed" }, 409)); await expect(requestWaitingWork("7")).rejects.toThrow("the source log changed");
    vi.stubGlobal("fetch", respond("{}")); await expect(requestWaitingWork("7")).rejects.toThrow(/cannot be read/);
  });
  it("shows the curve, the moment, its hand-offs and a page of its cases", () => {
    const html = renderToStaticMarkup(createElement(WaitingWork, { first: readWaitingWork(answer)!, ask: async () => readWaitingWork(answer)! }));
    expect(html).toContain("Most cases waited at once: <strong>40</strong>");
    expect(html).toContain("most of them for B after A (30)");
    expect(html).toContain("6 other hand-offs");
    expect(html).toContain("1–2 of 40");
    expect(html).toContain("2 events have no step or no readable time and are left out.");
    expect(html).not.toContain("Back to the busiest moment");
  });
  it("says so where nothing waited", () => {
    const none = readWaitingWork({ ...answer, wait_count: 0, open: [], case_count: 0, hand_offs: [], hand_off_count: 0, cases: [] })!;
    expect(renderToStaticMarkup(createElement(WaitingWork, { first: none, ask: async () => none }))).toContain("No case waited between two steps");
  });
  it("marks a file from the backend for spreadsheets only where it needs it", async () => {
    const bytes = async (text: string) => [...new Uint8Array(await (await serverCsvBlob(new Blob([text]))).arrayBuffer())].slice(0, 3);
    expect(await bytes("a,b\n")).toEqual([97, 44, 98]);
    expect(await bytes("a,ü\n")).toEqual([0xef, 0xbb, 0xbf]);
    vi.stubGlobal("fetch", respond("case,finished\n")); expect(await (await requestEveryWait("7")).text()).toBe("case,finished\n");
  });
});

const log = { attributes: [], traces: [{ case_id: "c1 (first 1)", attributes: [], events: [{ case_id: "c1 (first 1)", activity: "A", timestamp: "", resource: "", lifecycle: "", input_order: 0, attributes: [] }] }] };
const output = { id: "log", name: "Prefixes", case_count: 5000, event_count: 9_000_000, activity_attribute: "concept:name", complete_activity_field: true, xes: null, preview_case_count: 1 };
const run = (more: object) => ({ family: "LOG_PREPARATION", source_id: "7", result: { family: "LOG_UTIL", variant: "FIXED_PREFIXES", log }, outputs: [{ ...output, ...more }] });
const table = { family: "LOG_PREPARATION", source_id: "7", result: { family: "LOG_CONVERSION", variant: "TO_DATA_FRAME", table: { columns: ["x"], rows: [[{ key: "x", value: "1", kind: "int" }], [null]] } }, outputs: [], table_row_count: 3000 };

describe("prepared logs of any size (round PN)", () => {
  it("makes prefixes of every length as cases of their own", async () => {
    expect(taskVariant("prefixes", "")).toEqual({ method: "utilities", variant: "every_prefix" });
    expect(isPreparationRun(run({ xes_deferred: true, xes_error: null }))).toBe(true);
    expect(isPreparationRun(run({ xes_error: "too many events" }))).toBe(true);
    expect(isPreparationRun(run({}))).toBe(false);
    vi.stubGlobal("fetch", respond(run({ xes_deferred: true }))); const made = await requestPreparation("utilities", "7", { variant: "every_prefix" });
    expect(preparationSummary(made, "prefixes", 40)).toBe("5,000 prefixes with 9,000,000 events, from 40 cases.");
  });
  it("shows a table's first rows, counts all and fetches them as a file", async () => {
    const fetch = respond(table); vi.stubGlobal("fetch", fetch);
    const made = await requestPreparation("conversion", "7", { log_conversion_variant: "to_data_frame" }, undefined, 1000);
    expect(String(fetch.mock.calls[0][0])).toContain("table_rows=1000");
    expect(preparationSummary(made, "table")).toBe("3,000 rows, one per event, with 1 column.");
    const file = respond("x\r\n1\r\n"); vi.stubGlobal("fetch", file);
    expect(await (await preparedTableCsv(made)).text()).toBe("x\r\n1\r\n");
    expect(String(file.mock.calls[0][0])).toMatch(/table_rows=1000&output=table$/);
    expect(await (await preparedTableCsv({ ...made, table_row_count: 2 } as PreparationRun)).text()).toBe('"x"\r\n"1"\r\n\r\n');
    vi.stubGlobal("fetch", respond({ error: "no memory" }, 503)); await expect(preparedTableCsv(made)).rejects.toThrow("no memory");
    expect(isPreparationRun({ ...table, table_row_count: 1 })).toBe(false);
  });
  it("takes a big label split whose rows are its first cases'", () => {
    const labels = { traces: [{ case_id: "c1", events: [{ activity: "A_0", timestamp: "", resource: "", lifecycle: "", input_order: 0 }] }] };
    const split = { family: "LOG_TRANSFORMATION", source_id: "7", cases: [{ index: 0, case_id: "c1", event_count: 1 }, { index: 1, case_id: "c2", event_count: 9 }], result: { family: "LABEL_SPLITTING", variant: "contextual", log: labels }, transformed_xes: null, transformed_xes_deferred: true, preview_case_count: 1, activity_attribute: "concept:name", complete_activity_field: false, label_rows: [{ case_index: 0, event_index: 0, input: "A", previous: "A", output: "A_0" }], changed_label_count: 8 };
    const { changed_label_count: _, ...whole } = split;
    expect([isTransformationRun(split), isTransformationRun(whole), isTransformationRun({ ...split, changed_label_count: -1 })]).toEqual([true, false, false]);
  });
});
