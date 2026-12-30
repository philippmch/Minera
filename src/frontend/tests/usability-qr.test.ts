// Round QR: what many of the slow cases with one reason share, the reasons of two groups side by side, newer events against the open log's rules and targets.
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import type { CaseRule } from "../src/case-rules";
import { caseSpanSlices } from "../src/case-groups";
import { caseTargets, type TargetSetting } from "../src/case-target";
import { UTC_CLOCK } from "../src/log-clock";
import { newerCases, newerTableCases, newerTables, newerXesCases, type NewerCase, type NewerTable } from "../src/newer-events";
import { columnsToKeep, keptTables, newerKeptSlices } from "../src/newer-kept";
import { casePeriodSlices } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { slowBesideIntro, slowBesideSlices, slowCaseSlices, slowSharedSlices, slowSharedWords } from "../src/slow-where";
import type { MineraExport, Trace } from "../src/types";
import { SHEET_WORDS } from "../src/workbook-cover";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8), STEPS = ["Received", "Checked", "Estimate", "Paid"];
const trace = (id: string, path: readonly (readonly [step: number, days: number, who?: string])[], day: number, region: string): Trace => {
  let at = START + day * DAY;
  return { case_id: id, events: path.map(([activity, days, who = "Ann"]) => ({ activity, timestamp: new Date(at += days * DAY).toISOString(), resource: who, attributes: { Region: region } })) };
};
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
const REGIONS = ["North", "South", "East", "Coast"];
const read = (traces: readonly Trace[]) => {
  const cases = wholly(logCasesSlices(traces, STEPS)), { seconds } = wholly(caseSpanSlices(cases.table, calendarSeconds)), found = wholly(slowCaseSlices(cases, seconds, calendarSeconds));
  return { cases, seconds, found, shared: found && wholly(slowSharedSlices(cases, found, wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds, cases.later)))) };
};

describe("what many of the slow cases with one reason share", () => {
  // Cases of the coast wait 15 to 25 days for their estimate where the others wait 2 to 4.
  const log = Array.from({ length: 400 }, (_, at) => { const region = at % 8 === 3 ? "Coast" : REGIONS[at % 3]; return trace(`C${at}`, [[0, 0], [1, 1], [2, region === "Coast" ? 15 + at % 11 : 2 + at % 5 / 2], [3, 1]], at / 4, region); });
  it("names the region they are of, with its share among the others", () => {
    const { found, shared } = read(log), at = found!.reasons.findIndex((reason) => reason.kind === "wait" && reason.step === 2);
    expect(slowSharedWords(found!.reasons[at], shared![at]).join("; ")).toMatch(/Region “Coast”: 100%, otherwise \d%/);
  });
  it("finds nothing where region and time have nothing to do with it", () => {
    let seed = 11, told = 0;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let log = 0; log < 12; log++) {
      const { shared } = read(Array.from({ length: 300 }, (_, at) => { const region = REGIONS[Math.floor(random() * 4)], slow = random() < .1 ? 12 : 0, wait = 2 + 3 * random(); return trace(`C${at}`, [[0, 0], [1, 1], [2, wait + slow], [3, 1]], random() * 200, region); }));
      told += shared?.reduce((sum, one) => sum + (one ? 1 : 0), 0) ?? 0;
    }
    expect(told).toBeLessThanOrEqual(1);
  });
});

describe("the reasons of two groups side by side", () => {
  it("says of which share of each group's slow cases each reason holds", () => {
    const log = Array.from({ length: 600 }, (_, at) => { const coast = at % 2 === 0, slow = at % 10 < 2; return trace(`C${at}`, [[0, 0], [1, slow && !coast ? 20 + at % 7 : 1 + at % 3 / 4], [2, slow && coast ? 20 + at % 7 : 2 + at % 5 / 4], [3, 1]], at / 4, coast ? "Coast" : "North"); });
    const { cases } = read(log), sides = Uint8Array.from(log, (_, at) => at % 2 ? 2 : 1), beside = wholly(slowBesideSlices(cases, sides, calendarSeconds, null))!;
    expect(beside.rows.map(({ words: said, cases: [a, b], notable }) => [said, a > 20, b > 20, notable]).slice(0, 2).sort()).toEqual([["The wait for “Checked”", false, true, true], ["The wait for “Estimate”", true, false, true]]);
    expect(slowBesideIntro(beside, [{ words: "cases of the coast" }, { words: "the other cases" }], words)).toMatch(/^The tenth of the cases that took longest, over .* days: \d+ cases of the coast \(\d+%.*\) and \d+ of the other cases/);
  });
  it("is silent where a group has few slow cases", () => {
    const log = Array.from({ length: 200 }, (_, at) => trace(`C${at}`, [[0, 0], [1, 1], [2, at % 10 ? 2 : 20 + at % 7], [3, 1]], at / 4, "North"));
    expect(wholly(slowBesideSlices(read(log).cases, Uint8Array.from(log, (_, at) => at < 20 ? 1 : 2), calendarSeconds, null))).toBeNull();
  });
});

describe("newer events against the open log's rules and targets", () => {
  const HEAD = "Case,Step,Time,User,Region,Amount", at = (day: number) => new Date(START + day * DAY).toISOString().slice(0, 19).replace("T", " ");
  type Row = readonly [id: string, step: string, day: number, who: string, region: string, amount: string];
  const old: Row[] = Array.from({ length: 60 }, (_, index): Row[] => { const id = `A${index}`, region = index % 2 ? "North" : "Coast", amount = String(100 * (index % 9)); return [[id, "Received", index, "Ann", region, amount], [id, "Checked", index + 1, "Bo", region, amount], ...index === 59 ? [] : [[id, "Paid", index + 3, "Cy", region, amount] as Row]]; }).flat();
  // A1 broke the rule in the open log already.
  old.splice(old.findIndex(([id, step]) => id === "A1" && step === "Checked"), 1);
  const names = ["Received", "Checked", "Paid"], traces: Trace[] = [...new Set(old.map(([id]) => id))].map((id) => ({ case_id: id, events: old.filter((row) => row[0] === id).map(([, step, day, resource, Region, Amount]) => ({ activity: names.indexOf(step), timestamp: at(day), resource, attributes: { Region, Amount } })) }));
  const data = { activities: names.map((name, index) => ({ name, start_count: index ? 0 : 60 })) } as unknown as MineraExport;
  const fresh: Row[] = [
    // The one still open there is paid late; B1 is paid unchecked, B2 checked and paid by one person, B3 has the amount and region of an old case, B4 is good.
    ["A59", "Paid", 75, "Cy", "North", "500"], ["A1", "Paid", 70, "Cy", "North", "100"],
    ["B1", "Received", 66, "Ann", "North", "7000"], ["B1", "Paid", 67, "Cy", "North", "7000"],
    ["B2", "Received", 66, "Ann", "North", "7100"], ["B2", "Checked", 67, "Bo", "North", "7100"], ["B2", "Paid", 68, "Bo", "North", "7100"],
    ["B3", "Received", 66, "Ann", "Coast", "800"], ["B3", "Checked", 67, "Bo", "Coast", "800"], ["B3", "Paid", 68, "Cy", "Coast", "800"],
    ["B4", "Received", 70, "Ann", "North", "7300"], ["B4", "Checked", 71, "Bo", "North", "7300"], ["B4", "Paid", 72, "Cy", "North", "7300"],
  ];
  const csv = [HEAD, ...fresh.map(([id, step, day, ...more]) => [id, step, at(day), ...more].join(","))].join("\n"), roles = { caseColumn: "Case", activityColumn: "Step", timestampColumn: "Time", resourceColumn: "User" };
  const rules: CaseRule[] = [{ kind: "before", a: "Checked", b: "Paid" }, { kind: "people", a: "Checked", b: "Paid" }, { kind: "unlike", a: "", b: "", columns: ["event:Amount", "event:Region"], when: { column: "event:Region", test: "is", value: "Coast" } }];
  const targets = caseTargets([{ amount: "5", unit: "days", span: ["Received", "Paid"] } satisfies TargetSetting], null), columns = columnsToKeep(rules, targets, traces);
  const held = (cases: readonly NewerCase[], own = rules, more = columns) => wholly(newerKeptSlices(cases, more, data, traces, { rules: own, targets, measure: calendarSeconds, clock: UTC_CLOCK, words }));

  it("asks the file for who did a step and the columns the rules and targets name, and without any only for who did it", () => {
    expect(columns).toEqual(["who", "lifecycle", "event:Amount", "event:Region"]);
    expect(columnsToKeep([], [], traces)).toEqual(["who"]);
  });
  it("tells the cases that go against them now and did not before, and how", async () => {
    const table = await newerTableCases(new File([csv], "new.csv"), roles, undefined, columns) as NewerTable, kept = held(table.cases);
    expect(Object.fromEntries(kept.broken.map(({ id, known, what }) => [id, [known, ...what.map(({ how }) => how)]]))).toEqual({
      B1: [false, "no “Checked”"], B2: [false, "both by Bo"], B3: [false, expect.stringMatching(/^800, Coast: as A8/)], A59: [true, "16 days"],
    });
    expect(kept.already).toBe(1);
    const [before, people, unlike, inTime] = kept.each;
    expect(before).toMatchObject({ words: "“Paid” only after “Checked”", rule: true, now: { met: 4, missed: 1 }, before: { missed: 1 }, missing: null });
    expect(people.now).toEqual({ met: 3, missed: 1 });
    expect(unlike.now.missed).toBe(1);
    // A1 got there in the open log, late neither there nor here: it is held to the first time only.
    expect(inTime).toMatchObject({ rule: false, toStep: true, now: { missed: 1 }, waiting: 0 });
    const [sheet] = newerTables({ odd: [] }, [], "old.csv", keptTables(kept, "old.csv")), rows = [...sheet.rows as Iterable<unknown[]>];
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(["A59", "“Received” to “Paid” within 5 days", "16 days", "Paid", "yes"]);
    expect(SHEET_WORDS[sheet.name]).toBeTruthy();
  });
  it("reads the same out of an XES file, and names a step neither has", async () => {
    const ids = [...new Set(fresh.map(([id]) => id))], xes = `<log>${ids.map((id) => { const own = fresh.filter((row) => row[0] === id); return `<trace><string key="concept:name" value="${id}"/><string key="Region" value="${own[0][4]}"/>${own.map(([, step, day, who,, amount]) => `<event><string key="concept:name" value="${step}"/><date key="time:timestamp" value="${at(day).replace(" ", "T")}Z"/><string key="org:resource" value="${who}"/><float key="Amount" value="${amount}"/></event>`).join("")}</trace>`; }).join("")}</log>`;
    const kept = held(await newerXesCases(new File([xes], "new.xes"), undefined, columns), [...rules, { kind: "has", a: "Signed", b: "" }]);
    expect(kept.broken.map(({ id }) => id).sort()).toEqual(["A59", "B1", "B2", "B3"]);
    expect(kept.each[3].missing).toBe("“Signed”");
  });
  it("counts a case that waits past its time beside those that got there", () => {
    const rows = [["C1", "Received", at(60)], ["C2", "Received", at(75)]], cases = newerCases({ name: "new.csv", names: ["Case", "Step", "Time"], rows }, roles);
    const kept = held(cases, [], []);
    expect(kept.each[0]).toMatchObject({ waiting: 1, now: { met: 0, missed: 0 } });
    expect(kept.broken).toEqual([{ id: "C1", known: false, last: "Received", what: [{ words: "“Received” to “Paid” within 5 days", how: "15 days so far" }] }]);
  });
});
