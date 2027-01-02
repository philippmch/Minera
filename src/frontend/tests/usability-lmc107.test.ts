// Round LM-C107: an emergency department, a factory line and exports of tools no round had tried.
import { describe, expect, it } from "vitest";
import { caseAmountSlices } from "../src/case-amounts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { dateOrderText, datesOrder, fileWithDatesRead, fileWithDatesTurned } from "../src/csv-date-order";
import { stepsReadTogether } from "../src/csv-step-marks";
import { fileWithStepTexts } from "../src/csv-step-texts";
import { caseEndings } from "../src/open-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { stepSpansSlices } from "../src/step-spans";
import { timeChangeSlices } from "../src/value-changes";
import type { Trace } from "../src/types";

const file = (lines: string[], name = "log.csv") => new File([lines.join("\n") + "\n"], name, { type: "text/csv" });
const columns = { id: "Case", time: "Time" };
const two = (value: number) => String(value).padStart(2, "0");
/** Cases of two steps on the days given, written with `separator`, the day first or second. */
const days = (list: readonly (readonly [number, number])[], separator: string, dayFirst: boolean, clock = " 08:00") => ["Case,Step,Time", ...list.flatMap(([day, month], index) => {
  const date = [dayFirst ? day : month, dayFirst ? month : day].map(two).join(separator) + `${separator}2025${clock}`;
  return [`C${index},Start,${date}`, `C${index},End,${date}`];
})];

describe("dates without a day over 12", () => {
  const week = [1, 2, 3, 4, 5, 6].map((day) => [day, 9] as const);
  it("have the day first where they are written with dots", async () => {
    const read = await fileWithDatesRead(file(days(week, ".", true)), ",", columns);
    expect((await read.text()).split("\n")[1]).toBe("C0,Start,2025-09-01T08:00:00");
    expect(dateOrderText(read)).toBe("");
  });
  it("keep days without a time as days", async () => {
    const read = await fileWithDatesRead(file(days(week, ".", true, "")), ",", columns);
    expect((await read.text()).split("\n")[3]).toBe("C1,Start,2025-09-02");
  });
  it("are read as the days in a row they are with slashes, either way round", async () => {
    const british = await fileWithDatesRead(file(days(week, "/", true)), ",", columns);
    expect((await british.text()).split("\n")[3]).toBe("C1,Start,2025-09-02T08:00:00");
    expect(dateOrderText(british)).toContain("“01/09/2025” are read day first, as 1 September 2025");
    const american = file(days(week, "/", false)), read = await fileWithDatesRead(american, ",", columns);
    expect(read).toBe(american);
    expect(dateOrderText(read)).toBe("");
  });
  it("say so where nothing tells, and can be turned round and back", async () => {
    const log = file(days([[5, 3], [7, 6], [2, 11], [4, 1]], "/", false)), read = await fileWithDatesRead(log, ",", columns);
    expect(read).toBe(log);
    expect(dateOrderText(read)).toContain("read month first, as 5 March 2025. Nothing in the file tells");
    const turned = await fileWithDatesTurned(read, ",", log);
    expect((await turned.text()).split("\n")[1]).toBe("C0,Start,2025-05-03T08:00:00");
    expect(stepsReadTogether(turned)).toMatchObject({ apart: log, back: "Read the month first" });
    const british = await fileWithDatesRead(file(days(week, "/", true)), ",", columns), back = await fileWithDatesTurned(british, ",", log);
    expect((await back.text()).split("\n")[3]).toBe("C1,Start,2025-02-09T08:00:00");
  });
  it("follow another date column that does tell", async () => {
    const lines = days([[5, 3], [7, 6], [2, 11], [4, 1]], "/", true).map((line, index) => index ? `${line},${20 + index}/0${index % 9 + 1}/2025` : `${line},Due`);
    const order = await datesOrder(file(lines), ",", columns);
    expect(order).toMatchObject({ dayFirst: true, by: "Due", certain: true });
  });
  it("follow the way the steps of a case go", async () => {
    const lines = ["Case,Step,Time", ...[0, 1, 2, 3].flatMap((id) => [[3, 1], [1, 2], [9, 3], [2, 5], [1, 8]].map(([day, month], step) => `C${id},S${step},${two(day)}/${two(month)}/2025`))];
    expect(await datesOrder(file(lines), ",", columns)).toMatchObject({ dayFirst: true, certain: true });
  });
  it("leave bills of the first of each month alone", async () => {
    const lines = days([1, 2, 3, 4, 5, 6].map((month) => [1, month] as const), "/", false, "");
    expect(await datesOrder(file(lines), ",", columns)).toMatchObject({ dayFirst: false });
  });
  it("are none of its business where a day over 12 comes later, or in a large file at its end", async () => {
    expect(await datesOrder(file(days([...week, [13, 9]], ".", true)), ",", columns)).toBeNull();
    const many = days(Array.from({ length: 6000 }, (_, index) => [1 + Math.floor(index / 300), 9] as const), "/", true);
    expect(await datesOrder(file(many), ",", columns)).toBeNull();
    expect(await datesOrder(file(["Case,Step,Time", "A,x,2025-03-04"]), ",", columns)).toBeNull();
  });
});

const trace = (id: string, steps: readonly (readonly [number, number])[], attributes?: Record<string, string>): Trace => ({ case_id: id, attributes: attributes ?? {}, events: steps.map(([activity, minute]) => ({ activity, timestamp: new Date(Date.UTC(2025, 2, 1) + minute * 60_000).toISOString(), attributes: {} })) }) as unknown as Trace;

describe("cases with an entry after their end", () => {
  const names = ["Arrival", "Vital signs", "Departed", "Reopened"];
  const usual = Array.from({ length: 40 }, (_, index) => trace(`U${index}`, [[0, index * 600], [1, index * 600 + 10], [2, index * 600 + 60]]));
  const last = trace("Z", [[0, 90_000], [1, 90_010], [2, 90_060]]);
  it("are finished", () => {
    const late = [0, 1, 2].map((index) => trace(`L${index}`, [[0, index * 700], [2, index * 700 + 60], [1, index * 700 + 70]]));
    expect(caseEndings([...usual, ...late, last], names).stopped).toBeNull();
    const without = [0, 1, 2].map((index) => trace(`W${index}`, [[0, index * 700], [1, index * 700 + 70]]));
    expect(caseEndings([...usual, ...without, ...late, last], names).stopped?.ids).toEqual(["W0", "W1", "W2"]);
  });
  it("are not where the case was opened again", () => {
    const again = [0, 1, 2, 3].map((index) => trace(`R${index}`, [[0, index * 700], [2, index * 700 + 60], [3, index * 700 + 70], ...(index ? [[2, index * 700 + 90] as const] : [])]));
    expect(caseEndings([...usual, ...again, last], names).stopped?.ids).toEqual(["R0"]);
  });
});

describe("columns of the new exports", () => {
  it("dates in words are no steps told in texts", async () => {
    const lines = ["Subject,Visit,Visit Date,Entry Date", ...Array.from({ length: 80 }, (_, index) => `S${index >> 2},Visit ${index % 4},${two(index % 28 + 1)} ${["Sep", "Oct"][index % 2]} 2025,${two(index % 28 + 1)} ${["Sep", "Oct"][index % 2]} 2025 0${index % 10}:${10 + index % 50}:04`)];
    expect(await fileWithStepTexts(file(lines), lines.join("\n") + "\n", false)).toBeNull();
  });
  it("find who did a step", () => {
    const rows = Array.from({ length: 60 }, (_, index) => [`E${510000 + (index >> 2)}`, ["Arrival", "Triage", "Roomed", "Departed"][index % 4], `2025-03-${two(1 + (index >> 2))} 1${index % 4}:00`, ["RN Doyle", "Dr. Osei", "RN Kim"][index * 7 % 3]]);
    expect(guessCsvRoles(["EncounterID", "EventName", "EventDateTime", "CareProvider"], rows)).toMatchObject({ caseColumn: "EncounterID", activityColumn: "EventName", resourceColumn: "CareProvider" });
  });
  it("a patient's number is no amount, a headcount may be", () => {
    const traces = Array.from({ length: 200 }, (_, index) => trace(`E${index}`, [[0, index], [1, index + 1]], { MRN: String(100_000 + index % 90), Customer: String(700_100 + index % 90), Headcount: String(20 + index % 50), Fee: String(80 + index * 3 % 700) }));
    expect(wholly(caseAmountSlices(traces, ["a", "b"])).columns.map((column) => column.label).sort()).toEqual(["Fee", "Headcount"]);
  });
});

describe("steps side by side", () => {
  // Order a scan, wait for it while the pulse is taken again and the lab answers, now before and now after it; from case 120 on the scan comes an hour later.
  const names = ["Seen", "CT ordered", "Pulse", "Lab", "CT started", "Left", "Repair"];
  const traces = Array.from({ length: 240 }, (_, index) => {
    const start = index * 1440, wait = (index < 120 ? 40 : 100) + index % 7, between = [[2, start + 6 + index * 7 % 30], [3, start + 6 + index * 11 % 160]] as [number, number][];
    return trace(`C${index}`, ([[0, start], [2, start + 2], [1, start + 5], ...between.filter((_, one) => (index + one) % 4 > 0 && index % 5 > 0).sort((a, b) => a[1] - b[1]), [4, start + 5 + wait], [5, start + 170 + wait]] as [number, number][]).sort((a, b) => a[1] - b[1]));
  });
  it("are timed from the step they wait for", () => {
    const { table } = wholly(logCasesSlices(traces, names)), spans = wholly(stepSpansSlices(table, (from, to) => (to - from) / 1000));
    expect(spans.map(({ from, to, cases }) => [names[from], names[to], cases])).toContainEqual(["CT ordered", "CT started", 240]);
    // Round SZ: they leave as long after the CT as ever, whenever the blood and the other findings came in between.
    expect(spans.filter(({ to }) => names[to] === "Left").map(({ from }) => names[from])).toEqual(["CT started"]);
  });
  it("say since when they wait longer", () => {
    const cases = wholly(logCasesSlices(traces, names)), measure = (from: number, to: number) => (to - from) / 1000;
    const when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, measure))!;
    const [change] = wholly(timeChangeSlices(cases, [], when, measure));
    expect(change.value).toEqual({ kind: "time", from: 1, to: 4 });
    expect(change.median.map((seconds) => Math.round(seconds / 60))).toEqual([43, 103]);
  });
  it("a step now and then on the way is part of the way", () => {
    const papers = Array.from({ length: 100 }, (_, index) => trace(`P${index}`, [[0, index * 9], ...(index % 2 ? [[2, index * 9 + 20] as [number, number]] : []), [5, index * 9 + 60]]));
    expect(wholly(stepSpansSlices(wholly(logCasesSlices(papers, names)).table, (from, to) => (to - from) / 1000))).toEqual([]);
  });
  it("a repair that sends a case back is none of them", () => {
    const again = Array.from({ length: 60 }, (_, index) => trace(`R${index}`, index % 2 ? [[0, index], [6, index + 5], [0, index + 9], [1, index + 20], [5, index + 30]] : [[0, index], [1, index + 5], [6, index + 9], [1, index + 20], [5, index + 30]]));
    expect(wholly(stepSpansSlices(wholly(logCasesSlices(again, names)).table, (from, to) => (to - from) / 1000)).filter(({ to }) => names[to] === "Repair")).toEqual([]);
  });
});
