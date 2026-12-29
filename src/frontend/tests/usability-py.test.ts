// Round PY: objects' values over time, a filter by them, and XES logs written anew in parts of whole traces.
import { describe, expect, it } from "vitest";
import { xesWithPartsApart } from "../src/case-parts";
import { UsualOrder } from "../src/csv-usual-order";
import { DEFAULT_OCEL_FILTER, ocelPreparationFilterQuery } from "../src/ocel-preparation";
import { amount, countedFrom, linePath, lineRange, namedPeriods, periodLength, periodName, periodPlaces, stackedSteps, valueName, type OcelValueHistory } from "../src/ocel-values";
import { xesWithStatusSteps } from "../src/xes-status-steps";
import { traceJob, tracesRewritten } from "../src/xes-traces";

const HOUR = 3_600_000, DAY = 24 * HOUR, MARCH = Date.UTC(2024, 2, 4), BOX = { left: 0, right: 100, top: 0, floor: 10 };
const history = (step: number, periods: number, from = MARCH): OcelValueHistory => {
  const grid = Math.floor(from / step) * step;
  return { object_type: "parcel", attribute: "status", kind: "values", objects: 3, in_progress: 1, without_value: 0, ended_by: ["Deliver"], step_ms: step,
    starts_ms: Array.from({ length: periods }, (_, index) => Math.max(from, grid + index * step)), end_ms: grid + periods * step, different: 2, choices: [] };
};
const names = (of: OcelValueHistory) => { const { at, step } = namedPeriods(of, periodPlaces(of, BOX), 10); return at.map((index) => periodName(of.starts_ms[index], step)); };

describe("round PY: the chart of objects' values", () => {
  it("names days where they begin, and never two names in one place", () => {
    // Four hours a period, from five in the morning on: the cut first day has no name.
    expect(names(history(4 * HOUR, 96, MARCH + 5 * HOUR))).toEqual(["5 Mar", "7 Mar", "9 Mar", "11 Mar", "13 Mar", "15 Mar", "17 Mar", "19 Mar"]);
    expect(names(history(HOUR, 9, MARCH + 7 * HOUR))[0]).toBe("4 Mar, 07:00");
    expect(names(history(7 * DAY, 20))).toHaveLength(10);
  });
  it("says what a period is", () => {
    expect([12 * HOUR, HOUR, DAY, 7 * DAY, 14 * DAY, 60_000, 1000].map(periodLength)).toEqual(["12 hours", "hour", "day", "week", "2 weeks", "minute", "second"]);
    expect(periodName(MARCH, 7 * DAY, true)).toBe("7 days from 4 Mar 2024");
    expect(periodName(MARCH + 4 * HOUR, 4 * HOUR, true)).toBe("4 Mar 2024, 04:00");
  });
  it("puts the values one on the other, and breaks a line where there is none", () => {
    const { top, paths } = stackedSteps([[1, 3], [1, 1]], [0, 50, 100], BOX);
    expect(top).toBe(4);
    expect(paths).toEqual(["M0.0,7.5L50.0,7.5L50.0,2.5L100.0,2.5L100.0,10.0L50.0,10.0L50.0,10.0L0.0,10.0Z", "M0.0,5.0L50.0,5.0L50.0,0.0L100.0,0.0L100.0,2.5L50.0,2.5L50.0,7.5L0.0,7.5Z"]);
    expect(linePath([0, null, 10], [0, 20, 40, 60], BOX, [0, 10])).toBe("M10.0,10.0M50.0,0.0");
    expect(lineRange([[280_000, 290_000]])).toEqual([280_000, 290_000]);
    expect(lineRange([[5, 80]])).toEqual([0, 80]);
    expect(lineRange([[null]])).toEqual([0, 1]);
  });
  it("says from when to when an object counts", () => {
    expect(countedFrom(history(DAY, 5))).toBe("A parcel counts from its first event until its last “Deliver”.");
    expect(countedFrom({ ...history(DAY, 5), ended_by: [] })).toBe("Each parcel counts from its first event on.");
    expect([valueName({ value: "open" }), valueName({ value: null }), valueName({ value: null, others: 12 })]).toEqual(["open", "no value yet", "12 other values"]);
    expect([amount(null), amount(0.114), amount(1234.5)]).toEqual(["—", "0.11", "1,235"]);
  });
});

describe("round PY: the filter by an object's value", () => {
  const form = { ...DEFAULT_OCEL_FILTER, variant: "object_values" as const, type: "parcel", key: "status" };
  const asked = (change: Partial<typeof DEFAULT_OCEL_FILTER>) => Object.fromEntries(new URLSearchParams(ocelPreparationFilterQuery({ ...form, ...change })));
  it("asks for the values picked, or for the limits of a number", () => {
    expect(asked({ chosen: ["sent", ""], moment: "ever" })).toMatchObject({ variant: "object_values", object_type: "parcel", attribute_key: "status", moment: "ever", values_json: '["sent",""]', positive: "true" });
    const limits = asked({ atLeast: "1,500.5", atMost: "-0" });
    expect(limits).toMatchObject({ at_least: "1500.5", at_most: "0" });
    expect(limits).not.toHaveProperty("values_json");
  });
  it("asks for nothing without them", () => {
    expect(() => asked({})).toThrow("Pick a value first.");
    expect(() => asked({ atLeast: "many" })).toThrow("At least must be a number.");
    expect(() => asked({ key: "" })).toThrow();
  });
});

const time = (hour: number) => `<date key="time:timestamp" value="${new Date(MARCH + hour * HOUR).toISOString()}"/>`;
const HEAD = `<?xml version="1.0"?>\n<log>\n<string key="concept:name" value="tickets"/>\n`;
const statusLog = (cases: number) => HEAD + Array.from({ length: cases }, (_, index) => `<trace><string key="concept:name" value="T${index}"/>${["New", "Open", "Held", "Done"].slice(0, 3).map((from, at, all) => `<event><string key="concept:name" value="Status changed"/>${time(index + at)}<string key="from" value="${from}"/><string key="to" value="${[...all.slice(1), "Done"][at]}"/></event>`).join("")}</trace>\n`).join("") + "</log>\n";

describe("round PY: an XES log written anew trace by trace", () => {
  it("keeps everything outside the traces, and tells of each part", async () => {
    const job = traceJob("test: ends", (mark: string) => () => { let traces = 0; return { told: () => traces, rewrite: (trace) => { traces++; return trace.replace("</trace>", `${mark}</trace>`); } }; });
    const text = statusLog(30), file = new File([text], "tickets.xes", { lastModified: 7 }), { log, told } = await tracesRewritten(file, job, "<!-- seen -->");
    expect(await log.text()).toBe(text.replaceAll("</trace>", "<!-- seen --></trace>"));
    expect(told.reduce((sum, traces) => sum + traces, 0)).toBe(30);
    expect([log.name, log.lastModified]).toEqual(["tickets.xes", 7]);
  });
  it("gives a trace its place in the whole log where it asks for it", async () => {
    // Above the 4 MB of a part, so that later parts have traces before them.
    const filler = "x".repeat(3000), text = `<log>${`<trace><string key="note" value="${filler}"/></trace>`.repeat(3000)}</log>`;
    const job = traceJob("test: places", (_: null) => () => ({ told: () => null, rewrite: (_trace, place) => `<trace n="${place()}"></trace>` }));
    const { log, told } = await tracesRewritten(new File([text], "a.xes"), job, null);
    expect(told.length).toBeGreaterThan(1);
    expect([...(await log.text()).matchAll(/n="(\d+)"/g)].map(([, place]) => Number(place))).toEqual(Array.from({ length: 3000 }, (_, index) => index + 1));
  });
  it("reads changes of a status as steps, and names a case's parts", async () => {
    const file = new File([statusLog(20)], "tickets.xes"), read = await xesWithStatusSteps(file, file);
    const first = (await read!.text()).match(/<trace>[\s\S]*?<\/trace>/)![0];
    expect([...first.matchAll(/<event><string key="concept:name" value="([^"]*)"/g)].map(([, step]) => step)).toEqual(["New", "Open", "Held", "Done"]);
    const apart = await (await xesWithPartsApart(file, "to", file)).text();
    expect(apart.match(/<trace\b/g)!.length).toBeGreaterThan(20);
  });
  it("learns the usual order of steps in parts as at once", () => {
    const cases = Array.from({ length: 40 }, (_, index) => [{ step: "A", when: index }, { step: "B", when: index + (index % 7 ? 1 : 0) }, { step: "C", when: index + 2 }]);
    const whole = new UsualOrder<string>(), sum = new UsualOrder<string>();
    for (const one of cases) whole.learn(one);
    for (const part of [cases.slice(0, 13), cases.slice(13)]) { const order = new UsualOrder<string>(); for (const one of part) order.learn(one); sum.add(order.learned()); }
    expect(sum.learned()).toEqual(whole.learned());
    expect(sum.arranged(["C", "A", "B"])).toEqual([1, 2, 0]);
  });
});
