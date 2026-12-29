// Round LM-C148: steps that are status numbers, cases named by addresses, POWL models in plain words.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { backendFetch } from "../src/backend-fetch";
import { isAddress, sharedLead, shortCase } from "../src/case-names";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { PowlModel } from "../src/components/PowlModel";
import { twinWithinCases } from "../src/csv-column-guess";
import { mendedTable } from "../src/csv-mended";
import { namesApart, repeatedColumnGroups } from "../src/csv-repeated";
import { unknownMark } from "../src/csv-unknown-marks";
import { cutName } from "../src/display-label";
import { forgetPageLog, onPageLogGone, PAGE_LOG_GONE_MESSAGE, showPageLog } from "../src/page-log";
import { orderRows } from "../src/powl-order";
import { boundLabel, durationBuckets, longDuration } from "../src/timing-overview";
import type { MineraExport, PowlNode } from "../src/types";
import { xesWithCaseNames } from "../src/xes-case-names";

describe("steps that are the numbers of a status", () => {
  const rows = (more: (at: number) => string[]) => Array.from({ length: 160 }, (_, at) => [String(4500000 + Math.floor(at / 4)), ["100", "200", "300", "600"][at % 4], `2025-03-${String(1 + at % 27).padStart(2, "0")} 1${at % 10}:15:00`, ...more(at)]);
  it("are taken beside a text that says nothing of a step", () => {
    for (const name of ["Status", "StatusCode", "new_status"])
      expect(guessedCsvRoles(["Order", name, "Changed at", "Plant"], rows((at) => [["X1", "X2"][at * 7 % 3 % 2]])).activityColumn).toBe(name);
  });
  it("are left alone beside a text that is the step", () => {
    expect(guessedCsvRoles(["Order", "Status", "Changed at", "Action"], rows((at) => [["Created", "Released", "Picked", "Closed"][at % 4]])).activityColumn).toBe("Action");
  });
});

describe("cases named by their address", () => {
  const ids = ["2025003", "2025004", "2025117"].map((id) => `https://claims.example.com/app/#/claims/${id}`);
  it("are listed without what they all begin with", () => {
    const lead = sharedLead(ids);
    expect(lead).toBe("https://claims.example.com/app/#/claims/");
    expect(ids.map((id) => shortCase(id, lead))).toEqual(["…/2025003", "…/2025004", "…/2025117"]);
  });
  it("keep what tells them apart", () => {
    const lead = sharedLead(["https://git.example.com/web/issues/12", "https://git.example.com/api/issues/12", "https://git.example.com/api/issues/3"]);
    expect(shortCase("https://git.example.com/api/issues/12", lead)).toBe("…/api/issues/12");
    // One id that begins another: neither may become empty.
    const nested = sharedLead(["https://a.example.com/t/1", "https://a.example.com/t/1/2"]);
    expect([shortCase("https://a.example.com/t/1", nested), shortCase("https://a.example.com/t/1/2", nested)]).toEqual(["…/1", "…/1/2"]);
  });
  it("are left whole where there is one, where hosts differ, and where they are no addresses", () => {
    expect(sharedLead([ids[0]])).toBe("");
    expect(sharedLead(["https://a.example.com/1", "https://b.example.com/1"])).toBe("");
    expect(sharedLead([...ids, "C-12"])).toBe("");
    expect(shortCase("C-12", "")).toBe("C-12");
    expect([isAddress(ids[0]), isAddress("C-12"), isAddress("javascript:alert(1)//x/y")]).toEqual([true, false, false]);
  });
});

describe("a POWL model", () => {
  const data = { activities: ["Received", "Checked", "Paid", "Sent", "Asked back"].map((name) => ({ name })) } as unknown as MineraExport;
  const step = (activity: number, minimum = 1, maximum: number | null = 1): PowlNode => ({ kind: "transition", activity, frequency: { minimum, maximum } });
  const words = (model: PowlNode) => renderToStaticMarkup(createElement(PowlModel, { model, data })).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  it("puts parts that follow each other one below the other", () => {
    expect(orderRows(3, [{ source: 2, target: 0 }, { source: 0, target: 1 }, { source: 2, target: 1 }])?.map((row) => row.parts.map((part) => part.child))).toEqual([[2], [0], [1]]);
    const text = words({ kind: "strict_partial_order", children: [step(1), step(2), step(0)], order: [{ source: 2, target: 0 }, { source: 0, target: 1 }, { source: 2, target: 1 }] });
    expect(text).toContain("One after the other|Received|↓|Checked|↓|Paid");
    expect(text).not.toContain("STRICT");
  });
  it("numbers the parts only where one waits for some of those above", () => {
    const rows = orderRows(4, [{ source: 0, target: 2 }, { source: 0, target: 3 }, { source: 1, target: 3 }])!;
    expect(rows.map((row) => row.parts)).toEqual([[{ child: 0, after: null }, { child: 1, after: null }], [{ child: 2, after: [0] }, { child: 3, after: null }]]);
    const text = words({ kind: "strict_partial_order", children: [step(0), step(1), step(2), step(3)], order: [{ source: 0, target: 2 }, { source: 0, target: 3 }, { source: 1, target: 3 }] });
    expect(text).toContain("3 · after 1|Paid");
    expect(words({ kind: "strict_partial_order", children: [step(0), step(1)], order: [] })).toContain("In any order|Received|Checked");
  });
  it("says what may be left out or repeated", () => {
    expect(words({ kind: "xor", children: [step(2), { kind: "silent" }] })).toContain("May be left out|Paid|");
    expect(words({ kind: "xor", children: [step(2), step(3)] })).toContain("One of these|Paid|Sent");
    expect(words({ kind: "loop", children: [step(1), step(4)] })).toContain("May be repeated|Checked|before each repeat|Asked back");
    expect(words(step(1, 0, null))).toContain("Checked|any number of times, or not at all");
  });
});

it("a step's name told by the way is cut where it is a sentence", () => {
  expect(cutName("Checked")).toBe("Checked");
  expect([...cutName("Back office checks whether the request is complete and all attachments are readable")].length).toBeLessThanOrEqual(48);
});

describe("columns that share a name", () => {
  const rows = Array.from({ length: 60 }, (_, at) => [`O${Math.floor(at / 3)}`, `2025-01-${String(1 + Math.floor(at / 3)).padStart(2, "0")}`, ["Ordered", "Packed", "Sent"][at % 3], `2025-02-${String(1 + Math.floor(at / 3)).padStart(2, "0")} 1${at % 3}:00`, `note ${at}`]);
  it("get names of their own where nearly every row fills both", () => {
    const names = ["Order", "Date", "Step", "Date", ""];
    expect(repeatedColumnGroups(names, rows)).toEqual([]);
    expect(namesApart(names, rows)).toEqual(["Order", "Date", "Step", "Date (2)", "Column 5"]);
    expect(namesApart(["Order", "Created", "Step", "Date", "Note"], rows)).toBeNull();
  });
  it("and the one that moves within the cases is their time", () => {
    const names = ["Order", "Date", "Step", "Date (2)", "Note"];
    expect(twinWithinCases(names, rows, "Date", 0)).toBe("Date (2)");
    expect(twinWithinCases(names, rows.map((row) => [row[0], row[3], row[2], row[1], row[4]]), "Date", 0)).toBe("Date");
    expect(guessedCsvRoles(names, rows).timestampColumn).toBe("Date (2)");
  });
});

describe("tables", () => {
  const file = (text: string, name = "log.csv") => new File([text], name);
  it("keep a text with quotation marks and commas in one piece", async () => {
    const text = "Case,Step,When\n" + Array.from({ length: 40 }, (_, at) => `C${at >> 1},"Check ""credit"", again",2025-01-0${1 + at % 9} 10:00:00`).join("\n") + "\n";
    expect(await mendedTable(file(text))).toBeNull();
  });
  it("read a dash as nobody, but not where it is a sign", () => {
    const table = (values: string[]) => Array.from({ length: 60 }, (_, at) => [`C${at}`, values[at % values.length]]);
    expect(unknownMark(table(["Kim", "Lee", "-", "Ann"]))).toBe("-");
    expect(unknownMark(table(["+", "-", "+", "+"]))).toBeNull();
  });
});

describe("XES cases without a name", () => {
  const log = (trace: (at: number) => string) => new File([`<?xml version="1.0"?>\n<log>\n${[0, 1, 2].map((at) => `<trace>${trace(at)}<event><string key="concept:name" value="A"/><date key="time:timestamp" value="2025-01-01T10:00:0${at}.000Z"/></event></trace>`).join("\n")}\n</log>`], "log.xes");
  it("take the id they have, else a number", async () => {
    const named = await (await xesWithCaseNames(log((at) => `<string key="id" value="R-${at + 7}"/>`)))!.text();
    expect(named.match(/key="concept:name" value="R-\d"/g)).toEqual(["7", "8", "9"].map((id) => `key="concept:name" value="R-${id}"`));
    const numbered = await (await xesWithCaseNames(log(() => "")))!.text();
    expect(numbered.match(/value="Case \d"/g)).toEqual(["value=\"Case 1\"", "value=\"Case 2\"", "value=\"Case 3\""]);
    expect(await xesWithCaseNames(log((at) => `<string key="concept:name" value="${at}"/>`))).toBeNull();
  });
});

describe("cases that take less than a minute", () => {
  it("are told in milliseconds", () => {
    expect([0.167, 0.0014, 0.0000004].map(longDuration)).toEqual(["167 ms", "1.4 ms", "under a millisecond"]);
  });
  it("are counted in bands of their own", () => {
    const bands = durationBuckets(Array.from({ length: 40 }, (_, at) => ({ caseId: String(at), seconds: 0.02 + at * 0.01, events: 3 })));
    expect(bands.length).toBeGreaterThan(2);
    expect(bands.reduce((sum, band) => sum + band.count, 0)).toBe(40);
    expect(bands[0].label).toContain("ms");
  });
  it("have the ends of one chart written alike", () => {
    expect(boundLabel(4 * 86400, 12 * 3600, 20 * 86400)).toBe("4 days");
    expect(boundLabel(4.5 * 86400, 12 * 3600, 20 * 86400)).toBe("4 days 12 h");
  });
});

describe("the log a page shows", () => {
  afterEach(() => { forgetPageLog(); onPageLogGone(null); vi.unstubAllGlobals(); });
  const answers = (response: () => Response) => { const sent = vi.fn(async (_input: string, _init?: RequestInit) => response()); vi.stubGlobal("fetch", sent); return sent; };
  const named = (sent: ReturnType<typeof answers>) => new Headers(sent.mock.lastCall?.[1]?.headers).get("X-Minera-Log");
  it("is named with each request, beside what the request says itself", async () => {
    const sent = answers(() => new Response("{}"));
    await backendFetch("/api/xes");
    expect(sent.mock.lastCall).toEqual(["/api/xes"]);
    showPageLog(null);
    await backendFetch("/api/mine", { method: "POST", headers: { "Content-Type": "text/plain" } });
    expect(named(sent)).toBe("none");
    expect(new Headers(sent.mock.lastCall?.[1]?.headers).get("Content-Type")).toBe("text/plain");
    showPageLog("12", "run-a");
    await backendFetch("/api/xes");
    expect(named(sent)).toBe("run-a.12");
    await backendFetch("https://other.example.com/api/xes");
    expect(named(sent)).toBeNull();
  });
  it("is opened again once the server let it go, not after another refusal", async () => {
    const heard = vi.fn(), settle = () => new Promise((done) => setTimeout(done, 5));
    onPageLogGone(heard); showPageLog("12", "run-a");
    answers(() => new Response(JSON.stringify({ error: "no mined log" }), { status: 409 }));
    await backendFetch("/api/xes"); await settle();
    expect(heard).not.toHaveBeenCalled();
    answers(() => new Response(JSON.stringify({ error: PAGE_LOG_GONE_MESSAGE }), { status: 409 }));
    const response = await backendFetch("/api/xes"); await settle();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(((await response.json()) as { error: string }).error).toBe(PAGE_LOG_GONE_MESSAGE);
    // An answer about the log shown before says nothing of the one shown now.
    const late = backendFetch("/api/xes"); showPageLog("13", "run-a"); await late; await settle();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
