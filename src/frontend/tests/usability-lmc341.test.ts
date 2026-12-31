// Round LM-C341: what eight exports not looked at before showed: a laboratory's tests, shipments, mortgages, a warehouse's tasks, repairs.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { MET, MISSED, targetResultSlices, type CaseTarget } from "../src/case-target";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { dateStepColumns, milestoneColumns, stepNames } from "../src/csv-milestones";
import { openTooLongSlices } from "../src/open-too-long";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { sampleStartColumn, startNamed } from "../src/step-durations";
import { writtenForStep } from "../src/step-naming";
import { lateSentences, lateWhySlices } from "../src/target-late";
import type { Trace } from "../src/types";
import { cameToNothing } from "../src/verdict-words";
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const iso = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const digits = (time: number) => iso(time).replace(/\D/g, "");

describe("round LM-C341: cases left after a step", () => {
  /** Of ten one is not sent home within the hour; one in 25 of these is after all. */
  const left = (other: string) => {
    const size = 4000, waits = (id: number) => id % 10 === 0, goes = (id: number) => waits(id) && id % 250 !== 0, names = ["Decided", "Sent home", other];
    const ends = Float64Array.from({ length: 2 * size }, (_, at) => START + (at >> 1) * HOUR + (at % 2 ? waits(at >> 1) ? 5 * HOUR : 20 * MINUTE : 0));
    const flat = { starts: null, names, ids: Array.from({ length: size }, (_, id) => String(id)), offsets: Int32Array.from({ length: size + 1 }, (_, id) => 2 * id), steps: Int32Array.from({ length: 2 * size }, (_, at) => at % 2 ? goes(at >> 1) ? 2 : 1 : 0), ends };
    return wholly(openTooLongSlices(flat, Int32Array.from({ length: size }, (_, id) => goes(id) ? 1 : 0), [1, 2], Float64Array.from({ length: size }, (_, id) => ends[2 * id + 1]), calendarSeconds, null, 1));
  };
  it("are not lost where they wait for something else", () => { expect(left("Admitted")).toBeNull(); });
  it("are told where they come to nothing", () => { expect(left("Expired")).not.toBeNull(); });
  it("come to nothing by the name of their end", () => {
    expect(["Quote lost", "Expired", "Cancelled", "No response", "Refused", "Verfallen", "Withdrawn", "Cancel order", "Turned down", "Abgelehnt", "Not approved"].map(cameToNothing)).toEqual(Array(11).fill(true));
    expect(["Admitted", "Paid", "Delivered", "Enclosed form sent"].map(cameToNothing)).toEqual(Array(4).fill(false));
  });
});

describe("round LM-C341: steps named by dates", () => {
  it("lose the word where the others do", () => {
    expect(stepNames(["Created Date", "Dispatched Date", "Arrival Date", "Completion Date", "Invoice Date"])).toEqual(["Created", "Dispatched", "Arrival", "Completion", "Invoice"]);
    expect(stepNames(["Order Date", "Ship Date", "Delivered Date"])).toEqual(["Order", "Ship", "Delivered"]);
  });
  it("keep it where all are such, and where the word alone says something else", () => {
    expect(stepNames(["Order Date", "Ship Date", "Delivery Date"])).toEqual(["Order Date", "Ship Date", "Delivery Date"]);
    expect(stepNames(["Created Date", "Due Date", "Current Status Date"]).slice(1)).toEqual(["Due Date", "Current Status Date"]);
  });
});

describe("round LM-C341: the tests of a laboratory's samples", () => {
  const NAMES = ["SAMPLE_NUMBER", "TESTED_BY", "ANALYSIS", "STATUS", "LOGIN_DATE", "RECD_DATE", "DATE_STARTED", "DATE_COMPLETED", "DATE_REVIEWED"];
  const table = (status: (test: number, sample: number) => string) => Array.from({ length: 180 }, (_, row) => {
    const sample = Math.floor(row / 3), test = row % 3, at = START + sample * 5 * HOUR, begun = at + (2 + test) * DAY;
    return [`S25-${30000 + sample}`, ["cshaw", "akeller", "mrossi"][(test + sample) % 3], ["TOC", "pH", "Nitrate"][test], status(test, sample), ...[at, at + DAY, begun, begun + 2 * HOUR, begun + DAY].map(iso)];
  });
  it("are each their own way, told apart by what was tested", () => {
    const found = dateStepColumns(NAMES, table((test, sample) => (sample * 7 + 3) % 11 === 0 && test === 2 ? "R" : "A"));
    expect([found?.likely, found?.beside]).toEqual([true, "ANALYSIS"]);
    expect(found?.dates.filter(({ step }) => step)).toHaveLength(5);
  });
  it("are events where a status has many values, the same for all of a sample", () => {
    expect(dateStepColumns(NAMES, table((_, sample) => ["Logged", "Queued", "On instrument", "Calculated", "Approved", "Released"][sample % 6]))?.likely).toBeUndefined();
  });
  it("are events where the status goes on from row to row", () => {
    expect(dateStepColumns(NAMES, table((test) => ["Received", "Tested", "Approved"][test]))?.likely).toBeUndefined();
  });
});

describe("round LM-C341: what a file's columns are taken for", () => {
  it("a shipment's milestone codes are its steps, not the ports", () => {
    const codes = ["BOOKING_CONFIRMED", "GATE_IN", "VESSEL_DEPARTED", "VESSEL_ARRIVED", "CUSTOMS_RELEASED"], names = ["reference", "carrier.name", "milestones.code", "milestones.location.name", "milestones.actualAt"];
    const rows = Array.from({ length: 200 }, (_, row) => { const ship = Math.floor(row / 5), step = row % 5; return [`PO-${45000 + ship}`, ["MSC", "Maersk"][ship % 2], codes[step], step < 3 ? ["Shanghai", "Ningbo"][ship % 2] : ["Hamburg", "Rotterdam"][ship % 2], new Date(START + ship * 7 * HOUR + step * 4 * DAY).toISOString()]; });
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "reference", activityColumn: "milestones.code", timestampColumn: "milestones.actualAt" });
  });
  const NAMES = ["DLYTRN_ID", "OPRCOD", "ORDNUM", "WRKZON", "LST_USR_ID", "TRNBEG", "TRNEND"];
  const tasks = Array.from({ length: 180 }, (_, row) => { const order = Math.floor(row / 3), step = row % 3, at = START + order * 9 * MINUTE + step * 40 * MINUTE; return [String(row + 1), ["PCK", "PACK", "LOAD"][step], `ORD88${10000 + order}`, ["MEZZ", "BULK"][order % 2], `wh_0${1 + (row * 5) % 7}`, digits(at), digits(at + (5 + row % 7) * MINUTE)]; });
  it("a warehouse's tasks are the steps of the order, from their begin to their end", () => {
    expect(milestoneColumns(NAMES, tasks)).toBeNull();
    expect(guessedCsvRoles(NAMES, tasks)).toMatchObject({ caseColumn: "ORDNUM", activityColumn: "OPRCOD", timestampColumn: "TRNEND" });
    expect(sampleStartColumn(NAMES, tasks, "TRNEND", "ORDNUM")).toBe("TRNBEG");
    expect(["TRNBEG", "trn_beg", "SCHBEG", "Begleitung", "Beg."].map(startNamed)).toEqual([true, false, true, false, false]);
  });
  it("a loan's folder says that it was turned down, and that is its last step", () => {
    const names = ["Loan Number", "Loan Folder", "Started Date", "Processing Date", "Submittal Date", "Funding Date"];
    const rows = Array.from({ length: 120 }, (_, id) => { const denied = id % 9 === 0, at = START + id * 5 * HOUR; return [String(2501100000 + id), denied ? "Denied" : "Closed", ...[0, 3, 9, 20].map((day, step) => denied && step === 3 ? "" : iso(at + day * DAY))]; });
    expect(JSON.stringify(milestoneColumns(names, rows)?.stopped)).toContain("Denied");
    expect(milestoneColumns(names.map((name) => name === "Loan Folder" ? "Loan Notes" : name), rows)?.stopped).toBeUndefined();
  });
});

describe("round LM-C341: findings that turn the reason round", () => {
  it("a count of how often a step was done is no reason for doing it twice", () => {
    const names = ["Login", "Started", "Reviewed"], again = (id: number) => id % 6 === 0;
    const traces = Array.from({ length: 240 }, (_, id) => ({ case_id: `S${id}`, attributes: { count: again(id) ? "2" : "1" }, events: (again(id) ? [0, 1, 2, 1, 2] : [0, 1, 2]).map((activity, step) => ({ activity, timestamp: new Date(START + id * HOUR + step * MINUTE).toISOString(), attributes: {} })) }) as unknown as Trace);
    const echo = writtenForStep(traces, wholly(logCasesSlices(traces, names)).table, Uint8Array.from(traces, (_, id) => again(id) ? MISSED : MET));
    expect(echo(again, "case:count", "2")).toBe(true);
    expect(echo((id) => id % 3 === 0, "case:lab", "North")).toBe(false);
  });
  it("what somebody thought of a late repair did not make it late", () => {
    const why = (label: string) => {
      const next = dice(11), names = ["Reported", "Repaired"], traces = Array.from({ length: 400 }, (_, id) => { const late = next() < 0.25; return { case_id: `R${id}`, attributes: { [label]: late ? next() < 0.8 ? "2" : "4" : next() < 0.05 ? "2" : "4" }, events: [0, late ? 9 : 2].map((day, activity) => ({ activity, timestamp: new Date(START + id * HOUR + day * DAY).toISOString(), attributes: {} })) } as unknown as Trace; });
      const cases = wholly(logCasesSlices(traces, names)), target = { seconds: 5 * 86_400, words: "5 days", span: names, by: null, all: { amount: "5", unit: "days" }, allWords: "5 days" } as unknown as CaseTarget;
      const [result] = wholly(targetResultSlices(cases.table, [target], calendarSeconds, new Uint8Array(400)));
      return lateSentences(wholly(lateWhySlices(cases.table, result, calendarSeconds))!, target, (seconds) => `${seconds}`).map((text) => text.map((run) => typeof run === "string" ? run : run.b).join("")).join("\n");
    };
    expect(why("Satisfaction (1-5)")).not.toContain("Satisfaction");
    expect(why("Workshop")).toContain("Workshop");
  });
});
