// Round LM-C170: columns of nested JSON by short names, whose cases do a step again, a department that is its steps, and files that are only a part of what they should be.
import { describe, expect, it } from "vitest";
import { noEventsMessage } from "../src/active-mining-source";
import { csvHeaderLine, csvHeaderNames } from "../src/app-logic";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { CUT_OFF, errorAnswer, jsonCutOff, onlyNames, xmlCutOff } from "../src/broken-files";
import { calendarSeconds } from "../src/calendar-seconds";
import { rolesInFile, shortColumnNames } from "../src/column-paths";
import { causeSentence, causeTable, combinedCauseSlices, combinedHead, type CombinedCause } from "../src/combined-causes";
import { guessCsvRoles } from "../src/csv-column-guess";
import { jsonRecordsTable } from "../src/json-table";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { openableLogFile } from "../src/opened-log-file";
import { logCasesSlices } from "../src/over-time";
import { readiedTable } from "../src/readied-table";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

describe("round LM-C170: columns named by a path", () => {
  it("are told by the part that says enough, with what it is of where that is one word", () => {
    expect(shortColumnNames(["id", "order.totals.grandTotal", "customer.address.country", "actor.displayName", "contract.customer.segment"], true))
      .toEqual(["id", "grandTotal", "customer country", "actor displayName", "customer segment"]);
  });
  it("stay apart where two would be alike or like another column", () => {
    expect(shortColumnNames(["customer.name", "order.customer.name", "grandTotal", "order.grandTotal"], true)).toEqual(["customer name", "order customer name", "grandTotal", "order grandTotal"]);
    expect(shortColumnNames(["case:order.grandTotal", "grandTotal"], true)).toEqual(["case:order grandTotal", "grandTotal"]);
    const many = ["a.b.name", "c.b.name", "b.name", "data.name", "name", "x.data.name"];
    expect(new Set(shortColumnNames(many, true)).size).toBe(many.length);
  });
  it("never take a name the readers look for, nor touch names that are no paths", () => {
    expect(shortColumnNames(["case.id", "data.timestamp"], true).some((name) => /^(case id|timestamp)$/i.test(name))).toBe(false);
    const plain = ["Order.Date", "v1.2", "Amount (excl. VAT)", "3.5", "a..b"];
    expect(shortColumnNames(plain)).toEqual(plain);
  });
  const text = "ticket.id,change.status,change.changedAt,customer.address.country,order.totals.grandTotal\n1,Open,2026-03-01T08:00:00Z,DE,12.5\n1,Closed,2026-03-02T08:00:00Z,DE,12.5\n";
  const ready = async (options: Record<string, string>) => {
    const file = new File([text], "tickets.csv");
    return (await readiedTable({ file, picked: file, options, miningOptions: { ...options }, header: csvHeaderLine(text)!, sample: text, delimiter: ",", joinSteps: true }))!;
  };
  it("open as the log's columns, while the file as picked and what is remembered keep theirs", async () => {
    const table = await ready({ caseColumn: "ticket.id", activityColumn: "change.status", timestampColumn: "change.changedAt" });
    expect(csvHeaderNames(csvHeaderLine(await table.file.text())!, ",")).toEqual(["ticket id", "change status", "change changedAt", "customer country", "grandTotal"]);
    expect(table.options).toMatchObject({ caseColumn: "ticket id", activityColumn: "change status", timestampColumn: "change changedAt" });
    expect(table.miningOptions).toMatchObject({ caseColumn: "ticket.id" });
    expect(await table.picked.text()).toBe(text);
    expect((await table.file.text()).split("\n").slice(1)).toEqual(text.split("\n").slice(1));
  });
  it("open again from the file with the columns as the open log names them", async () => {
    const table = await ready({ caseColumn: "ticket id", activityColumn: "customer country", timestampColumn: "change changedAt" });
    expect(table.options).toMatchObject({ caseColumn: "ticket id", activityColumn: "customer country" });
    expect(table.miningOptions).toMatchObject({ caseColumn: "ticket.id", activityColumn: "customer.address.country" });
    expect(rolesInFile({ caseColumn: "elsewhere" }, ["a.b"], true)).toEqual({ caseColumn: "elsewhere" });
  });
});

const HOUR = 3_600_000;
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const JOBS = ["Created", "Visited", "Checked", "Closed", "Cancelled"];
type Job = { meter: string; tariff: string };
/** 1,200 jobs at a utility's meters: `again` says how often a visit has to be made once more, `cancelled` how many never come to one. */
function jobs(again: (job: Job) => number, cancelled: (job: Job) => number = () => 0): Trace[] {
  const next = randomly(11), pick = <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)];
  return Array.from({ length: 1200 }, (_, index) => {
    const job = { meter: pick(["dial", "digital", "smart"]), tariff: pick(["day", "night"]) }, events: object[] = [];
    let at = Date.UTC(2026, 0, 1) + index * 3 * HOUR;
    const add = (activity: number, hours: number) => { at += -Math.log(1 - next()) * hours * HOUR; events.push({ activity, timestamp: new Date(at).toISOString(), attributes: {} }); };
    add(0, 1);
    if (next() < cancelled(job)) add(4, 24);
    else { add(1, 24); while (events.length < 5 && next() < again(job)) add(1, 24); add(2, 12); add(3, 12); }
    return { case_id: `J${index}`, attributes: { Meter: job.meter, Tariff: job.tariff }, events };
  }) as unknown as Trace[];
}
const repeats = (traces: Trace[]) => wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, JOBS)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).filter(({ comes }) => comes?.again);
const said = (found: readonly CombinedCause[]) => found.map((item) => plainText(causeSentence(item, JOBS, longDuration)));
const visits = (trace: Trace) => trace.events.filter(({ activity }) => activity === 1).length;

describe("round LM-C170: whose cases do a step again", () => {
  it("names the one value, with the cases it is true of", () => {
    const traces = jobs(({ meter }) => meter === "dial" ? 0.3 : 0.05), found = repeats(traces);
    expect(said(found)).toEqual([expect.stringMatching(/^\d+% of the cases with Meter “dial” do “Visited” more than once, \d+% of the others\.$/)]);
    const own = traces.filter(({ attributes }) => attributes!.Meter === "dial"), others = traces.filter(({ attributes }) => attributes!.Meter !== "dial");
    expect(found[0].comes).toMatchObject({ cases: own.length, held: own.filter((trace) => visits(trace) > 1).length, others: others.length, othersHeld: others.filter((trace) => visits(trace) > 1).length });
    expect(found[0].ids).toHaveLength(own.length);
    expect(combinedHead(found)).toBe("Where a step is done again");
  });
  it("names the odd one out, and counts every other case among the others", () => {
    const traces = jobs(({ meter }) => meter === "dial" ? 0.35 : meter === "smart" ? 0.3 : 0.02), found = repeats(traces);
    expect(said(found)).toEqual([expect.stringMatching(/^\d+% of the cases with Meter “digital” do “Visited” more than once, \d+% of the others\.$/)]);
    for (const { causes, ids, comes } of found) {
      expect(causes).toHaveLength(1);
      expect(comes!.cases).toBe(ids.length);
      expect(comes!.others).toBe(traces.length - ids.length);
      expect(comes!.held + comes!.othersHeld).toBe(traces.filter((trace) => visits(trace) > 1).length);
    }
  });
  it("names two values that do it together, in the sentence and the table", () => {
    const found = repeats(jobs(({ meter, tariff }) => meter === "dial" && tariff === "night" ? 0.4 : 0.05));
    expect(said(found)).toEqual([expect.stringMatching(/^\d+% of the cases with .*“(?:dial|night)” and .*“(?:dial|night)” do “Visited” more than once; with only (?:one of the two it is \d+%|the first of the two it is \d+%, with only the second \d+%)\.$/)]);
    const table = causeTable(found, JOBS, false);
    expect(table.name).toBe("Gaps, pairs and repeats");
    expect([...table.rows].map((row) => row[1])).toEqual(Array(3).fill("Visited more than once"));
  });
  it("says nothing where all do it alike, where most do it, or where more of them only come to the step", () => {
    expect(repeats(jobs(() => 0.15))).toEqual([]);
    expect(repeats(jobs(({ meter }) => meter === "dial" ? 0.7 : 0.4))).toEqual([]);
    expect(repeats(jobs(() => 0.2, ({ meter }) => meter === "dial" ? 0 : 0.8))).toEqual([]);
  });
});

describe("round LM-C170: a department that is its steps", () => {
  const STEPS = ["Requested", "Approved", "Refused", "Invoiced", "Paid"];
  /** 600 purchases: a third refused after a day, the others invoiced and paid by the accounts department. */
  const purchases = (): Trace[] => {
    const next = randomly(3);
    return Array.from({ length: 600 }, (_, index) => {
      let at = Date.UTC(2026, 0, 1) + index * 5 * HOUR;
      const events: object[] = [], add = (activity: number, hours: number, department: string) => { at += (0.5 + next()) * hours * HOUR; events.push({ activity, timestamp: new Date(at).toISOString(), attributes: { Department: department } }); };
      add(0, 1, next() < 0.5 ? "Sales" : "Works");
      if (next() < 1 / 3) add(2, 24, "Purchasing");
      else { add(1, 24, "Purchasing"); for (const step of [3, 4]) add(step, 150, "Accounts"); }
      return { case_id: `P${index}`, attributes: {}, events };
    }) as unknown as Trace[];
  };
  it("is not told as what makes cases long", () => {
    const traces = purchases();
    expect(durationStandOuts(traces, attributeBreakdowns(traces), STEPS).filter(({ label }) => label.includes("Accounts"))).toEqual([]);
  });
});

describe("round LM-C170: files that are not what they should be", () => {
  const xes = '<?xml version="1.0"?>\n<!-- made by an export -->\n<log xes.version="1.0"><trace><event/></trace></log>\n';
  it("tells a file whose download broke off", async () => {
    expect([jsonCutOff('{"a": [1, 2'), jsonCutOff('[{"a": 1}]\n')]).toEqual([true, false]);
    expect(await xmlCutOff(new File([xes], "a.xes"))).toBe(false);
    expect(await xmlCutOff(new File([xes.slice(0, -20)], "a.xes"))).toBe(true);
    await expect(jsonRecordsTable(new File(['[{"id": 1, "step": "Op'], "a.json"))).rejects.toThrow(CUT_OFF);
    await expect(jsonRecordsTable(new File(['[{"id": 1, "step": Open}]'], "a.json"))).rejects.toThrow("a.json is not valid JSON");
    await expect(openableLogFile(new File([new Uint8Array([0x50, 0x4b, 3, 4, ...Array(200).fill(7)])], "a.xlsx"))).rejects.toThrow(CUT_OFF);
    const rows = new Blob([Array.from({ length: 5000 }, (_, at) => `${at},Open,${at * 7919 % 1000}`).join("\n")]), zipped = await new Response(rows.stream().pipeThrough(new CompressionStream("gzip"))).blob();
    await expect(openableLogFile(new File([zipped.slice(0, zipped.size / 2)], "a.csv.gz"))).rejects.toThrow("damaged or ends in the middle");
  });
  it("tells a picture and a PDF named as a table", async () => {
    await expect(openableLogFile(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], "log.csv"))).rejects.toThrow("this is a picture, whatever its name says");
    await expect(openableLogFile(new File(["%PDF-1.7\n%rest"], "log.csv"))).rejects.toThrow("this PDF is damaged or ends in the middle");
  });
  it("tells a table without a row, and leaves those with one", async () => {
    expect(await onlyNames(new File(["\uFEFFCase;Step;Time\r\n"], "a.csv"))).toBe(3);
    expect(await onlyNames(new File(["Case,Step,Time\n1,Open,2026-01-01\n"], "a.csv"))).toBeNull();
    expect(await onlyNames(new File(["17,Open,2026-01-01 10:00\n"], "a.csv"))).toBeNull();
    await expect(openableLogFile(new File(["Case,Step,Time\n"], "a.csv"))).rejects.toThrow("the names of its 3 columns and no row under them");
  });
  it("repeats what a service answered in place of its data", () => {
    expect(errorAnswer({ error: { code: 401, message: "Token expired" } })).toBe("Token expired");
    expect(errorAnswer({ statusCode: 500, message: "Internal server error" })).toBe("Internal server error");
    expect(errorAnswer({ title: "Orders", rows: [] })).toBeNull();
    expect(noEventsMessage({ error: "invalid_token", error_description: "Token expired" })).toContain("an error the service answered with: “Token expired”");
  });
});

it("round LM-C170: a Portuguese export's user is who did the step", () => {
  const rows = [["P1", "Pedido criado", "2026-01-05 08:00", "Ana Lopes"], ["P1", "Pedido aprovado", "2026-01-06 09:00", "Rui Costa"], ["P2", "Pedido criado", "2026-01-07 08:00", "Ana Lopes"]];
  expect(guessCsvRoles(["Pedido", "Atividade", "Data", "Utilizador"], rows)).toMatchObject({ resourceColumn: "Utilizador" });
});
