import { describe, expect, it } from "vitest";
import { areStepLines, fileWithStepLinesTogether, stepLines } from "../src/csv-step-lines";
import { stepsReadTogether } from "../src/csv-step-marks";
import { fileWithoutUnknownMarks, saysNoDate, unknownMarksText } from "../src/csv-unknown-marks";
import type { Json } from "../src/json-values";
import { runFeeds } from "../src/json-runs";
import { RUNNING } from "../src/case-target";
import { UTC_CLOCK as CLOCK } from "../src/log-clock";
import { FEW_TIMES, weekLengthSlices } from "../src/week-times";
import { wholly } from "../src/slices";
import { daysOffByPeriod } from "../src/work-over-time";

const HOUR = 3_600_000;
const file = (text: string, name = "log.csv") => new File([text], name, { type: "text/csv" });

describe("dates that say there is none (round LM-C132)", () => {
  it.each(["0001-01-01T00:00:00Z", "0001-01-01 00:00:00.000", "0000-00-00", "0000-00-00 00:00:00", "01.01.0001 00:00:00", "1/1/0001 12:00:00 AM", "9999-12-31", "9999-12-31T23:59:59.9999999", "31.12.9999"])("%s", (text) => expect(saysNoDate(text)).toBe(true));
  // The last is a position of a bill of quantities.
  it.each(["2025-01-01", "0001-01-02", "1900-01-01", "10001-01-01", "0001", "01.01.0001"])("not %s", (text) => expect(saysNoDate(text)).toBe(false));

  it("reads them as empty, and says so", async () => {
    const rows = Array.from({ length: 200 }, (_, at) => `${at},build,2025-03-03T08:00:00Z,${at === 150 ? "0001-01-01T00:00:00Z" : "2025-03-03T09:00:00Z"}`), text = `job,step,started_at,finished_at\n${rows.join("\n")}\n`;
    const made = await fileWithoutUnknownMarks(file(text), text, false), lines = (await made!.text()).split("\n");
    expect([lines[150], lines[151]]).toEqual(["149,build,2025-03-03T08:00:00Z,2025-03-03T09:00:00Z", "150,build,2025-03-03T08:00:00Z,"]);
    expect(unknownMarksText(made)).toBe("“0001-01-01T00:00:00Z” stands for a date there is not yet in this file, so those cells are read as empty.");
    expect(await fileWithoutUnknownMarks(file("a,b\n1,2\n"), "a,b\n1,2\n", false)).toBeNull();
  });
});

describe("the alerts of Alertmanager (round LM-C132)", () => {
  const read = (value: Json) => runFeeds.map((feed) => feed(value)).find(Boolean) ?? null;
  const alert = (id: string, status: string, startsAt: string, endsAt: string) => ({ status, labels: { alertname: "DiskFull", instance: `db${id}` }, startsAt, endsAt, fingerprint: id });
  const call = (...alerts: Json[]) => ({ receiver: "team", status: "firing", alerts, groupKey: "{}" });

  it("has a case for each alert, which fires once and is resolved", () => {
    const feed = read([
      call(alert("1", "firing", "2025-03-03T08:00:00Z", "0001-01-01T00:00:00Z"), alert("2", "firing", "2025-03-03T08:05:00Z", "0001-01-01T00:00:00Z")),
      call(alert("1", "firing", "2025-03-03T08:00:00Z", "0001-01-01T00:00:00Z")),
      call(alert("1", "resolved", "2025-03-03T08:00:00Z", "2025-03-03T12:00:00Z"), alert("3", "resolved", "2025-03-03T09:00:00Z", "2025-03-03T09:30:00Z")),
    ])!;
    expect(feed.records.map((one) => [one.case_id, one.activity, one.timestamp])).toEqual([["1", "Firing", "2025-03-03T08:00:00Z"], ["2", "Firing", "2025-03-03T08:05:00Z"],
      ["1", "Resolved", "2025-03-03T12:00:00Z"], ["3", "Firing", "2025-03-03T09:00:00Z"], ["3", "Resolved", "2025-03-03T09:30:00Z"]]);
    expect(feed.records[0]).toMatchObject({ alert: "DiskFull", instance: "db1", receiver: "team" });
    expect(feed.text).toContain("1 reminder of alerts still firing is left out");
  });
  it("leaves other lists alone", () => expect(read([{ id: 1, startsAt: "2025-03-03", endsAt: "2025-03-04" }])).toBeNull());
});

describe("several rows for one step (round LM-C132)", () => {
  const roles = { caseColumn: "order", activityColumn: "type", timestampColumn: "posted", resourceColumn: "" };
  const orders = Array.from({ length: 6 }, (_, at) => [`${at};Order;2025-03-0${at + 1} 08:00:00;Principal;29,99;100`, `${at};Order;2025-03-0${at + 1} 08:00:00;Commission;-4,50;100`, `${at};Refund;2025-03-0${at + 1} 10:00:00;Principal;-1.029,99;100`]).flat();
  const table = file(`order;type;posted;what;amount;order total\n${orders.join("\n")}\n`);

  it("counts them", async () => {
    const found = await stepLines(table, ";", roles);
    expect(found).toEqual({ again: 6, rows: 18, days: false });
    expect(areStepLines(found!)).toBe(true);
    expect(await stepLines(table, ";", { ...roles, timestampColumn: "" })).toBeNull();
    // Two people at one moment did two steps, and rows alike word for word are told of elsewhere.
    expect((await stepLines(table, ";", { ...roles, resourceColumn: "what" }))!.again).toBe(0);
    expect((await stepLines(file("order;type;posted\n1;A;2025-01-01\n1;A;2025-01-01\n"), ";", roles))!.again).toBe(0);
  });
  it("reads them as one step: amounts added up, other values listed, an amount that is the same on each row left", async () => {
    const made = await fileWithStepLinesTogether(table, ";", roles, table), lines = (await made.text()).trimEnd().split("\n");
    expect(lines).toHaveLength(13);
    expect(lines.slice(0, 3)).toEqual(["order;type;posted;what;amount (total);order total;rows (count)", "0;Order;2025-03-01 08:00:00;Principal, Commission;25.49;100;2", "0;Refund;2025-03-01 10:00:00;Principal;-1029.99;100;1"]);
    expect(stepsReadTogether(made)?.text).toBe("The rows of one step are read as one event: 12 events from 18 rows. “amount” is added up, other values are listed.");
  });
  it("leaves rows without a time as they are", async () => {
    const made = await fileWithStepLinesTogether(file("order;type;posted;x\n1;A;;p\n1;A;;q\n1;B;2025-01-01;p\n1;B;2025-01-01;q\n"), ";", roles, table);
    expect((await made.text()).trimEnd().split("\n")).toEqual(["order;type;posted;x;rows (count)", "1;A;;p;1", "1;A;;q;1", "1;B;2025-01-01;p, q;2"]);
  });
});

describe("how long it takes by the hour of the week (round LM-C132)", () => {
  // Cases of two steps: started Mondays at 9, done after 1 to 6 hours; one more on a Friday; the last still runs.
  const monday = Date.UTC(2025, 2, 3, 9), begun = [...Array.from({ length: 6 }, (_, at) => monday + at * 7 * 24 * HOUR), monday + 4 * 24 * HOUR, monday];
  const ends = Float64Array.from(begun.flatMap((at, index) => [at, at + (index + 1) * HOUR])), starts = null;
  const cases = { table: { offsets: Int32Array.from(begun.map((_, at) => at * 2).concat(begun.length * 2)), steps: Int32Array.from(begun.flatMap(() => [0, 1])), ends, starts }, running: Uint8Array.from(begun.map((_, at) => at === 7 ? RUNNING : 0)) };
  const measure = (from: number, to: number) => (to - from) / HOUR, read = (step: number | null) => wholly(weekLengthSlices(cases as never, CLOCK, step, measure));

  it("tells the typical time where there are enough, without cases still running", () => {
    const { typical, times } = read(null);
    expect([times[0][9], typical[0][9]]).toEqual([6, 3]);
    expect([times[4][9], typical[4][9]]).toEqual([1, null]);
    expect(FEW_TIMES).toBe(5);
  });
  it("tells the time to the next step", () => {
    expect(read(0).times[0][9]).toBe(7);
    expect(read(1).times.flat().every((count) => count === 0)).toBe(true);
  });
});

describe("days nobody worked on the timeline (round LM-C132)", () => {
  const buckets = [0, 1, 2].map((at) => ({ start: Date.UTC(2025, 4, 1 + at) })) as never;
  it("finds the day of each", () => expect([...daysOffByPeriod({ buckets, period: "day" }, ["2025-05-01", "2025-06-09"])]).toEqual([[0, ["2025-05-01"]]]));
  it("none by the hour", () => expect(daysOffByPeriod({ buckets, period: "hour" }, ["2025-05-01"]).size).toBe(0));
});
