// Round LM-C142: a lasting change is not told as months that passed too, what comes of the cases is told before the last of the news, work that takes longer at some hours or days and with whom, whose approval is followed by a failure later on; columns of Zabbix and kintone.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { changesInBrief, logChangeSlices, passedSpells } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { weekCasesWords, weekSentence, weekTable, weekTimeSlices } from "../src/week-times";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const iso = (at: number) => new Date(at).toISOString();

describe("the first months of what lasts", () => {
  const NAMES = ["Declared", "Notice received", "Released"], START = Date.UTC(2025, 0, 1, 8);
  /** Six cases a day for 450 days at two offices; `wait`: the days Hamburg waits for the notice, by the month. */
  const told = (wait: (month: string) => number) => {
    const chance = dealer(5), traces = Array.from({ length: 2700 }, (_, index) => {
      const office = chance() < 0.45 ? "Hamburg" : "Bremen", from = START + Math.floor(index / 6) * DAY + (index % 6) * HOUR, days = [0, (office === "Hamburg" ? wait(iso(from).slice(0, 7)) : 4) * (0.6 + 0.8 * chance()), 1 + chance()];
      let at = from;
      return { case_id: `Z-${index}`, attributes: { Office: office }, events: days.map((day, activity) => ({ activity, timestamp: iso(at += day * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
    const changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    return { spells: passedSpells(changes, NAMES, longDuration).map(({ text }) => plainText(text)), brief: changesInBrief(periods, changes, NAMES, longDuration).map(({ text }) => plainText(text)) };
  };
  it("are told as the change alone, though the months after them were a little quicker", () => {
    const { spells, brief } = told((month) => month < "2025-11" ? 4 : month < "2026-01" ? 11 : 8);
    expect(brief.filter((text) => /Since Nov 2025/.test(text))).toHaveLength(1);
    expect(spells).toEqual([]);
  });
  it("months that did pass are told as such", () => {
    expect(told((month) => month === "2025-06" ? 11 : 4).spells).toEqual([expect.stringMatching(/Hamburg” started in Jun 2025 took \d(\.\d)? days longer than those before and after/)]);
  });
});

describe("work that takes longer at some times", () => {
  const NAMES = ["Taken", "Analysed", "Reported"], START = Date.UTC(2025, 0, 6);
  /** 30 samples a day for 120 days; `minutes`: how long the analyser takes. */
  const found = (minutes: (who: string, weekend: boolean, hour: number) => number, seed = 3) => {
    const chance = dealer(seed), traces = Array.from({ length: 3600 }, (_, index) => {
      const day = Math.floor(index / 30), who = ["Cobas 1", "Cobas 2", "Cobas 3"][Math.floor(3 * chance())];
      let at = START + day * DAY + (6 + 14 * chance()) * HOUR;
      const step = (activity: number, resource: string, long: number) => { const from = at += (2 + 10 * chance()) * MINUTE; at += long * (0.6 + 0.8 * chance()) * MINUTE; return { activity, resource, timestamp: iso(at), attributes: { StartTime: iso(from) } }; };
      return { case_id: `S-${index}`, attributes: {}, events: [step(0, "Nurse", 4), step(1, who, minutes(who, day % 7 > 4, new Date(at).getUTCHours())), step(2, "LIS", 1)] };
    }) as unknown as Trace[];
    return wholly(weekTimeSlices(wholly(logCasesSlices(traces, NAMES)), UTC_CLOCK, calendarSeconds));
  };
  const said = (items: ReturnType<typeof found>) => items.filter(({ kind }) => kind === "work").map((item) => plainText(weekSentence(item, NAMES, longDuration)));
  it("is told of the one analyser that is slow at the weekend", () => {
    const items = found((who, weekend) => who === "Cobas 2" && weekend ? 36 : 12), [item] = items.filter(({ kind }) => kind === "work");
    expect(said(items)).toEqual([expect.stringMatching(/^“Analysed” typically takes 3\d minutes with Cobas 2 at the weekend, 1\d minutes on other days; with the others (about )?1\d minutes either way\.$/)]);
    expect(weekCasesWords(item, NAMES)).toBe("cases with “Analysed” by Cobas 2 at the weekend");
    expect(item.ids.length).toBe(item.cases[0]);
    expect([...weekTable([item], NAMES, longDuration).rows][0][1]).toBe("at the weekend");
  });
  it("is told of everybody where all of them are, once", () => {
    expect(said(found((_, weekend) => weekend ? 30 : 12))).toEqual([expect.stringMatching(/^“Analysed” typically takes (29|3\d) minutes at the weekend, 1\d minutes on other days\.$/)]);
    expect(said(found((_, __, hour) => hour >= 16 ? 30 : 12))).toEqual([expect.stringMatching(/^“Analysed” typically takes (2\d|3\d) minutes between 1\d:00 and \d+:00, 1\d minutes at other times\.$/)]);
  });
  it("is no news where one is slower at all times, or nobody", () => {
    for (let seed = 0; seed < 6; seed++) {
      expect(said(found((who) => who === "Cobas 2" ? 30 : 12, seed))).toEqual([]);
      expect(said(found(() => 12, seed))).toEqual([]);
    }
  });
});

describe("in short", () => {
  const NAMES = ["Opened", "Checked", "Rejected", "Repaired", "Closed", "Returned"], START = Date.UTC(2025, 0, 1, 8);
  const lines = (rejected: (old: boolean) => number, wait: (month: string) => number) => {
    const chance = dealer(9), paths = new Map<string, { activities: number[]; count: number }>();
    const traces = Array.from({ length: 2400 }, (_, index) => {
      const old = chance() < 0.4, from = START + Math.floor(index / 6) * DAY + (index % 6) * HOUR, late = wait(iso(from).slice(0, 7)), no = chance() < rejected(old), more = !no && late > 3 && chance() < 0.5;
      const steps: [number, number][] = [[0, 0], [1, late * (0.8 + 0.4 * chance())], ...(no ? [[2, 1]] : [[3, 4 * (0.8 + 0.4 * chance())], ...(more ? [[5, 2]] : []), [4, 1]]) as [number, number][]], activities = steps.map(([step]) => step), key = activities.join(), path = paths.get(key) ?? { activities, count: 0 };
      path.count++; paths.set(key, path);
      let at = from;
      return { case_id: `W-${index}`, attributes: { Age: old ? "old" : "new" }, events: steps.map(([activity, days]) => ({ activity, timestamp: iso(at += days * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    const data = { dataset: "warranty.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: 1, start_count: at ? 0 : traces.length, end_count: 0, rework_cases: 0 })), edges: [], variants: [...paths.values()], resources: { resources: [] }, traces } as unknown as MineraExport;
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null })));
  };
  it("says what comes of the cases right after the first news where it is far apart", () => {
    const { shown } = lines((old) => old ? 0.9 : 0.05, (month) => month < "2025-08" ? 2 : 6), said = shown.map(({ text }) => plainText(text)), at = said.findIndex((text) => /Age “(old|new)”/.test(text) && /Rejected|Repaired|Closed/.test(text));
    expect(said[0]).toMatch(/^Since /);
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThanOrEqual(2);
  });
});

describe("whose approval is followed by a failure later on", () => {
  const NAMES = ["Created", "Approved", "Scheduled", "Implemented", "Rolled back", "Closed"], START = Date.UTC(2025, 0, 6, 8), WHO = ["R. Voss", "N. Iyer", "P. Holm"];
  /** 900 changes; `back`: how likely one is rolled back, by who approved it and which kind it is. */
  const said = (back: (who: string, risky: boolean) => number, risky: (who: string, chance: () => number) => boolean = (_, chance) => chance() < 0.3, seed = 4) => {
    const chance = dealer(seed), traces = Array.from({ length: 900 }, (_, index) => {
      const who = WHO[Math.floor(3 * chance())], kind = risky(who, chance), steps: [number, string][] = [[0, "Ops 1"], [1, who], [2, `Ops ${1 + Math.floor(3 * chance())}`], [3, `Ops ${1 + Math.floor(3 * chance())}`]];
      if (chance() < back(who, kind)) steps.push([4, "Ops 2"], [3, "Ops 2"]);
      let at = START + index * HOUR;
      return { case_id: `CHG-${index}`, attributes: { Risk: kind ? "high" : "low" }, events: [...steps, [5, "Ops 3"] as [number, string]].map(([activity, resource]) => ({ activity, resource, timestamp: iso(at += (2 + 20 * chance()) * HOUR), attributes: {} })) };
    }) as unknown as Trace[], { table, running } = wholly(logCasesSlices(traces, NAMES));
    return wholly(handsNextSlices(table, running, new Set())).map((item) => plainText(handsNextSentence(item, WHO, NAMES)));
  };
  it("is told, though other steps lie between", () => {
    expect(said((who) => who === "R. Voss" ? 0.25 : 0.05)).toEqual([expect.stringMatching(/^After “Approved” “Rolled back” comes later more often where it is done by R\. Voss \(2\d% of the times\) than by the others \([4-7]%\)\.$/)]);
  });
  it("not where they fail alike, or because one approves the risky ones", () => {
    for (let seed = 0; seed < 8; seed++) {
      expect(said(() => 0.12, undefined, seed)).toEqual([]);
      expect(said((_, risky) => risky ? 0.3 : 0.04, (who, chance) => chance() < (who === "R. Voss" ? 0.8 : 0.2), seed)).toEqual([]);
    }
  });
});

describe("columns", () => {
  const rows = (row: (c: number, s: number, at: number) => string[]) => Array.from({ length: 40 }, (_, c) => Array.from({ length: 4 }, (_, s) => row(100 + c, s, Date.UTC(2025, 2, 3, 8) + c * 5 * HOUR + s * 7 * HOUR))).flat();
  it("Zabbix's clock is the time", () => {
    expect(guessedCsvRoles(["eventid", "clock", "host", "severity", "action"], rows((c, s, at) => [String(c), String(at / 1000), `srv${c % 5}`, "High", ["problem", "acknowledged", "message", "resolved"][s]]))).toMatchObject({ timestampColumn: "clock", activityColumn: "action" });
  });
  it("an operation is the case beside its phases, a step where it says what was done", () => {
    const names = ["Operation", "Phase", "Start", "End", "Staff", "Theatre", "Specialty"], table = rows((c, s, at) => [`OP${String(c).padStart(6, "0")}`, ["Patient in room", "Anaesthesia", "Surgery", "Cleaning"][s], iso(at), iso(at + HOUR), ["Nurse Abel", "Dr. Weber", "Dr. Ito", "Cleaning team"][s], `OR ${c % 4}`, ["General", "Eye"][c % 2]]);
    expect(guessedCsvRoles(names, table)).toMatchObject({ caseColumn: "Operation", activityColumn: "Phase", timestampColumn: "End", resourceColumn: "Staff" });
    const lathe = rows((c, s, at) => [`WO-${c}`, ["OP 10", "OP 20", "OP 30", "OP 40"][s], ["Turning", "Milling", "Drilling", "Milling"][s], iso(at)]);
    expect(guessedCsvRoles(["Work order", "Operation", "Phase", "End"], lathe).caseColumn).toBe("Work order");
  });
  it("kintone's 更新者 is who did it", () => {
    expect(guessedCsvRoles(["レコード番号", "ステータス", "更新日時", "更新者"], rows((c, s, at) => [String(c), ["未処理", "確認中", "承認済", "完了"][s], iso(at).slice(0, 16).replace("T", " "), ["佐藤", "鈴木", "高橋", "田中"][(c + s) % 4]]))).toMatchObject({ caseColumn: "レコード番号", activityColumn: "ステータス", timestampColumn: "更新日時", resourceColumn: "更新者" });
  });
});
