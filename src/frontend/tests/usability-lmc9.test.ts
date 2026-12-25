import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseBusinessHours, workingSeconds } from "../src/business-hours";
import { clockFromSamples } from "../src/log-clock";
import { DetailsCard, type MapDetailsSource } from "../src/components/ProcessMap";
import { durationStats, pathWaits, resetWorkingHours, setWorkingHours, shortWorking, WORKING_KEY, workingSchedule } from "../src/working-hours";
import { calendarSeconds } from "../src/timing-overview";
import type { Trace } from "../src/types";

const trace = (id: string, events: Array<[number, string]>): Trace => ({case_id: id, events: events.map(([activity, timestamp]) => ({activity, timestamp}))} as unknown as Trace);

describe("the Process map's performance view in working hours (round LM-C9)", () => {
  const slots = (parseBusinessHours("Mon-Fri 09:00-17:00") as {slots: Array<[number, number]>}).slots;
  // 2024-01-05 is a Friday.
  const traces = [
    trace("a", [[0, "2024-01-05T16:00:00Z"], [1, "2024-01-08T10:00:00Z"], [2, "2024-01-08T11:00:00Z"]]),
    trace("b", [[0, "2024-01-08T09:00:00Z"], [2, "2024-01-08T09:30:00Z"], [1, "2024-01-08T09:00:00Z"]]),
  ];

  it("measures each path's wait on the cases, hidden activities passed through", () => {
    const waits = pathWaits(traces, workingSeconds(slots));
    // Friday 16:00 to Monday 10:00 is 2 working hours, not 66 calendar hours.
    expect(waits.get("0>1")).toEqual({count: 1, total: 7200, mean: 7200, median: 7200, min: 7200, max: 7200});
    expect(waits.get("1>2")?.mean).toBe(3600);
    // A step back in time waits 0.
    expect(waits.get("2>1")?.mean).toBe(0);
    // With activity 1 hidden the map draws 0 -> 2: a's 3 working hours, b's half hour.
    const hidden = pathWaits(traces, workingSeconds(slots), new Set([1]));
    expect(hidden.get("0>2")).toMatchObject({count: 2, total: 12600, median: 6300, min: 1800, max: 10800});
    expect(hidden.has("0>1")).toBe(false);
    // On the calendar the same path is 66 hours.
    expect(pathWaits(traces, calendarSeconds).get("0>1")?.mean).toBe(66 * 3600);
  });

  it("labels short working times on the map", () => {
    expect(shortWorking(1800, 8)).toBe("30.0m");
    expect(shortWorking(4.6 * 3600, 8)).toBe("4.6 wh");
    expect(shortWorking(15 * 3600, 8)).toBe("15 wh");
    expect(shortWorking(25 * 3600, 8)).toBe("3.1 wd");
    expect(shortWorking(Number.NaN, 8)).toBe("—");
    expect(durationStats([])).toBeNull();
    expect(durationStats([3, 1, 2, 4])).toEqual({count: 4, total: 10, mean: 2.5, median: 2.5, min: 1, max: 4});
  });

  it("shares one remembered setting, read on the log's clock", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }});
    resetWorkingHours();
    setWorkingHours({on: true, text: "Mo-Fr 8-12, 13-17"});
    expect(JSON.parse(localStorage.getItem(WORKING_KEY)!)).toEqual({on: true, text: "Mo-Fr 8-12, 13-17"});
    resetWorkingHours();
    const berlin = clockFromSamples([[Date.parse("2024-01-08T08:00:00Z"), 60]]);
    const schedule = workingSchedule({on: true, text: "Mon-Fri 09:00-17:00"}, berlin)!;
    expect(schedule.dayHours).toBe(8);
    // 08:00-09:00 UTC is 09:00-10:00 in Berlin: a working hour.
    expect(schedule.measure(Date.parse("2024-01-08T08:00:00Z"), Date.parse("2024-01-08T09:00:00Z"))).toBe(3600);
    expect(workingSchedule({on: false, text: "Mon-Fri 09:00-17:00"}, berlin)).toBeNull();
    expect(workingSchedule({on: true, text: "Funday 9-17"}, berlin)).toBeNull();
    setWorkingHours({on: false, text: "Mon-Fri 09:00-17:00"});
    vi.unstubAllGlobals();
  });

  it("says a path's wait in working time in its details", () => {
    const source: MapDetailsSource = {
      activity: () => { throw new Error("not asked"); },
      path: () => ({source: 0, target: 1, from: "Create", to: "Ship", times: 3, cases: 3, totalCases: 3, direct: true, wait: {count: 3, total: 21600, mean: 7200, median: 7200, min: 3600, max: 10800}}),
    };
    const html = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: 0, target: 1}, source, onClose: () => {}, format: (seconds: number) => shortWorking(seconds, 8)}));
    expect(html).toContain("2.0 wh typically, 2.0 wh on average, at most 3.0 wh");
    const calendar = renderToStaticMarkup(createElement(DetailsCard, {picked: {kind: "edge", source: 0, target: 1}, source, onClose: () => {}}));
    expect(calendar).toContain("2 hours typically");
  });
});

describe("several exports of one log open as one (round LM-C9)", () => {
  const csv = (name: string, text: string) => new File([text], name, {type: "text/csv"});

  it("reads tables in name order behind one header, rows two files hold kept once", async () => {
    const { combinedLogFile, combinedLogOf, combinedNotice, combinedName } = await import("../src/combined-log");
    const files = [
      csv("orders 10.csv", "Case,Activity,Time\nc3,a,2024-10-01 09:00\n"),
      csv("orders 2.csv", "\ufeffCase,Activity,Time\r\nc2,a,2024-02-01 09:00\r\nc2,a,2024-02-01 09:00\r\nc1,b,2024-01-31 17:00\r\n"),
      csv("orders 1.csv", "Case,Activity,Time\nc1,a,2024-01-31 09:00\nc1,b,2024-01-31 17:00\n\"c9\",\"two\nlines\",2024-01-31 18:00\n"),
    ];
    expect(combinedName(files)).toBe("orders 10 and 2 more.csv");
    const file = await combinedLogFile(files);
    expect(file.name).toBe("orders 1 and 2 more.csv");
    // A file's own repeated row stays; the row "orders 1" already held is left out.
    expect(await file.text()).toBe("Case,Activity,Time\nc1,a,2024-01-31 09:00\nc1,b,2024-01-31 17:00\n\"c9\",\"two\nlines\",2024-01-31 18:00\nc2,a,2024-02-01 09:00\nc2,a,2024-02-01 09:00\nc3,a,2024-10-01 09:00\n");
    const info = combinedLogOf(file)!;
    expect(info).toMatchObject({duplicates: 1, kind: "table", files: [{name: "orders 1.csv", rows: 3}, {name: "orders 2.csv", rows: 3}, {name: "orders 10.csv", rows: 1}]});
    expect(combinedNotice(info)).toBe("This log was opened from 3 files, read in name order: orders 1.csv (3 rows), orders 2.csv (3 rows), orders 10.csv (1 row). 1 row that an earlier file held as well was kept once.");
  });

  it("names the columns that differ, and refuses a table beside an XES log", async () => {
    const { combinedLogFile } = await import("../src/combined-log");
    await expect(combinedLogFile([csv("a.csv", "Case,Activity,Time\nc,a,2024-01-01\n"), csv("b.csv", "Case,Activity,Timestamp,Cost\nc,a,2024-01-01,3\n")]))
      .rejects.toThrow('b.csv has no "Time" and also "Timestamp", "Cost" where a.csv does not match');
    await expect(combinedLogFile([csv("a.csv", "Case;Activity\nc;a\n"), csv("b.csv", "Case,Activity\nc,a\n")]))
      .rejects.toThrow("b.csv has the same columns in another order or with another separator");
    await expect(combinedLogFile([csv("a.csv", "Case,Activity\nc,a\n"), new File(["<log></log>"], "b.xes")]))
      .rejects.toThrow("these files cannot open as one log: a.csv (a table), b.xes (an XES log)");
  });

  it("gathers XES traces under the first log's head, a case across files joined", async () => {
    const { combinedLogFile, combinedLogOf, combinedNotice } = await import("../src/combined-log");
    const xes = (name: string, traces: string) => new File([`<?xml version="1.0"?>\n<log xes.version="1.0">\n<string key="concept:name" value="${name}"/>\n${traces}</log>\n`], name);
    const trace = (id: string, ...events: string[]) => `<trace><string key="concept:name" value="${id}"/>${events.map(e => `<event><string key="concept:name" value="${e}"/></event>`).join("")}</trace>\n`;
    const file = await combinedLogFile([xes("feb.xes", trace("c1", "b", "c") + trace("c2", "a")), xes("jan.xes", trace("c1", "a", "b"))]);
    // "feb" < "jan" by name: feb's head is kept.
    const text = await file.text();
    expect(text.startsWith('<?xml version="1.0"?>\n<log xes.version="1.0">\n<string key="concept:name" value="feb.xes"/>')).toBe(true);
    expect(text.trimEnd().endsWith("</log>")).toBe(true);
    expect((text.match(/<trace>/g) ?? []).length).toBe(2);
    // c1's events from jan.xes join feb's c1; its "b" is in both and kept once.
    expect(text).toContain('value="c1"/><event><string key="concept:name" value="b"/></event>\n<event><string key="concept:name" value="c"/></event>\n<event><string key="concept:name" value="a"/></event></trace>');
    const info = combinedLogOf(file)!;
    expect(info).toMatchObject({kind: "xes", duplicates: 1, joinedCases: 1});
    expect(combinedNotice(info)).toContain("1 case runs across files and is one case here.");
    // With times, a joined case's events are in time order.
    const timed = (id: string, ...events: Array<[string, string]>) => `<trace><string key="concept:name" value="${id}"/>${events.map(([e, t]) => `<event><string key="concept:name" value="${e}"/><date key="time:timestamp" value="${t}"/></event>`).join("")}</trace>\n`;
    const sorted = await (await combinedLogFile([xes("a feb.xes", timed("c1", ["late", "2024-02-01T09:00:00Z"])), xes("b jan.xes", timed("c1", ["early", "2024-01-31T09:00:00Z"]))])).text();
    expect(sorted.indexOf('value="early"')).toBeLessThan(sorted.indexOf('value="late"'));
  });
});
