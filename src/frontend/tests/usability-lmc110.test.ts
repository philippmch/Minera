// Round LM-C110: how two groups of cases, or all of them, keep the rules set; a time clock's punches by the shift; exports no round had tried.
import { describe, expect, it } from "vitest";
import { brokenApart } from "../src/broken-rules";
import { besideAtFirst, brokenGroup, groupingSlices, groupSides, keptGroup, manyGroups, RULES, type CaseGroup } from "../src/case-groups";
import { ruleResultSlices, type CaseRule, type RuleResult } from "../src/case-rules";
import { compareSlices, comparisonSentences, comparisonTables, type Comparison, type Pair } from "../src/compare";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { milestoneColumns } from "../src/csv-milestones";
import { aboutTexts } from "../src/csv-step-texts";
import { guessedVisits } from "../src/csv-visits";
import { joinLogSlices } from "../src/flat-cases";
import { groupOverview, overviewSentences, overviewTables } from "../src/group-overview";
import { UTC_CLOCK } from "../src/log-clock";
import { begunCaseSlices } from "../src/open-cases";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 1440, NAMES = ["Registered", "Approved", "Paid"];
type Step = readonly [activity: number, minute: number, who?: string];
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}): Trace => ({ case_id: id, attributes: {},
  events: [...steps].sort((a, b) => a[1] - b[1]).map(([activity, minute, resource]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 6) + minute * 60_000).toISOString(), ...(resource ? { resource } : {}), attributes })) }) as unknown as Trace;

/** 800 invoices of two sites: from Lyon one in ten is paid before it is approved, from Turin one in a hundred; from the 500th on the same person does both in one of eight. */
const invoices = (prefix: string, early = 10) => Array.from({ length: 800 }, (_, index) => {
  const at = index * 600, lyon = index % 2 === 0, late = lyon ? index % (2 * early) === 4 : index % 200 === 7, same = index >= 500 && index % 8 === 3;
  return trace(`${prefix}${index}`, [[0, at, "Ana"], [1, at + (late ? 9 : 2) * DAY, same ? " ANA" : "Ben"], [2, at + 6 * DAY, "Cy"]], { Site: lyon ? "Lyon" : "Turin", Amount: `${100 + index}.00` });
});
const ORDER: CaseRule = { kind: "before", a: "Approved", b: "Paid" }, EYES: CaseRule = { kind: "people", a: "Registered", b: "Approved" };
const own = invoices("I"), log = (traces: readonly Trace[]) => wholly(logCasesSlices(traces, NAMES));
const site = (name: string): CaseGroup => ({ id: name, name: { short: name, words: `cases with Site “${name}”` }, holds: (index) => (index % 2 === 0) === (name === "Lyon") });
const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const compared = (traces: readonly Trace[], rules: readonly CaseRule[], sides: Uint8Array): Comparison => { const { table, running } = log(traces); return wholly(compareSlices(table, sides, calendarSeconds, [], null, null, wholly(ruleResultSlices(traces, table, running, rules))))!; };
const said = (comparison: Comparison, names: Pair<{ short: string; words: string }>) => comparisonSentences(comparison, names, { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map(words);

describe("rules on Compare", () => {
  const sides = groupSides(own.length, site("Lyon"), null).sides, names = [site("Lyon").name, { short: "The others", words: "the other cases" }] as const;
  it("says which group breaks a rule more often, beyond chance", () => {
    const found = compared(own, [ORDER, EYES], sides);
    expect(found.rules.map(({ kept, notable }) => [kept.map(({ met, missed }) => [met + missed, missed]), notable])).toEqual([[[[400, 40], [400, 4]], true], [[[400, 0], [400, 37]], true]]);
    const lines = said(found, names);
    expect(lines).toContain("10% of them break the rule “Paid” only after “Approved”, 1% of the other cases.");
    expect(lines).toContain("None of them break the rule “Registered” and “Approved” by different people, 9.3% of the other cases.");
    const sheet = comparisonTables(found, names).find((table) => table.name === "Rules compared")!;
    expect([...sheet.rows][0]).toEqual(["“Paid” only after “Approved”", 400, 40, 0.1, 400, 4, 0.01, "yes"]);
  });
  it("says so where both break it alike, and nothing where no rule is set or broken", () => {
    const alike = Uint8Array.from(own, (_, index) => index % 40 < 20 ? 1 : 2);
    expect(said(compared(own, [ORDER], alike), names).filter((line) => line.includes("rule"))).toEqual(["They break the rule about as often as the other cases."]);
    expect(said(compared(own, [], sides), names).filter((line) => line.includes("rule"))).toEqual([]);
    expect(said(compared(own, [{ kind: "has", a: "Paid", b: "" }], sides), names).filter((line) => line.includes("rule"))).toEqual([]);
  });
  it("sets every group and every period side by side", () => {
    const { table, running } = log(own), rules = wholly(ruleResultSlices(own, table, running, [ORDER, EYES, { kind: "has", a: "Paid", b: "" }]));
    const overview = groupOverview(table, [site("Lyon"), site("Turin")], calendarSeconds, false, { running, rules })!;
    // A rule nobody breaks takes no column.
    expect(overview.rules).toEqual([ORDER, EYES]);
    expect(overviewSentences(overview, longDuration).map(words)).toContain("Lyon: 10% of its cases break the rule “Paid” only after “Approved”, 1% of the others.");
    expect([...overviewTables(overview, "Site").find((sheet) => sheet.name === "Rules by group")!.rows]).toHaveLength(6);
    const periods = Array.from({ length: 8 }, (_, place): CaseGroup => ({ id: `period:${place}`, name: { short: `P${place}`, words: `P${place}` }, from: `2025-0${place + 1}-01`, holds: (index) => Math.floor(index / 100) === place }));
    expect(overviewSentences(groupOverview(table, periods, calendarSeconds, true, { running, rules })!, longDuration).map(words)).toContain("Since P5 12% of the cases break the rule “Registered” and “Approved” by different people, none before.");
  });
  it("asks more of a difference where few cases break a rule", () => {
    const of = (missed: number, all: number) => ({ met: all - missed, missed });
    expect([brokenApart(of(12, 400), of(2, 1200)), brokenApart(of(4, 400), of(2, 1200)), brokenApart(of(12, 400), of(20, 1200)), brokenApart(of(200, 400), of(400, 1200)), brokenApart(of(0, 0), of(4, 10))]).toEqual([true, false, false, true, false]);
  });
  it("offers the cases that break a rule beside those that keep it", () => {
    const { table, running } = log(own), rules = wholly(ruleResultSlices(own, table, running, [ORDER, { kind: "has", a: "Paid", b: "" }]));
    const grouping = wholly(groupingSlices(own, table, [], { measure: calendarSeconds, clock: UTC_CLOCK, duration: longDuration, since: null, rules })).find((item) => item.id === RULES)!;
    expect(grouping.groups.map(({ id, cases, name }) => [id, cases, name.short])).toEqual([[brokenGroup(ORDER), 44, "“Paid” without “Approved” before it"], [keptGroup(ORDER), 756, "“Paid” only after “Approved”"]]);
    expect([manyGroups(grouping), besideAtFirst(brokenGroup(ORDER)), besideAtFirst("Lyon")]).toEqual([false, keptGroup(ORDER), "others"]);
    const lines = said(compared(own, [ORDER], groupSides(own.length, grouping.groups[0], grouping.groups[1]).sides), [grouping.groups[0].name, grouping.groups[1].name]);
    // That they break it is what they were picked by.
    expect(lines.some((line) => line.includes("break"))).toBe(false);
  });
});

describe("rules of a log kept beside another", () => {
  const rules: CaseRule[] = [ORDER, EYES, { kind: "has", a: "Approved", b: "", when: { column: "event:Site", test: "is", value: "Turin" } }, { kind: "before", a: "Approved", b: "Paid", when: { column: "event:Amount", test: "from", value: "500" } }];
  const kept = (results: readonly RuleResult[]) => results.map(({ rule, broken, missing }) => [rule.kind, broken.length, missing]);
  it("reads them off its table as off its cases, but for documents entered twice", () => {
    const { table, running } = log(own);
    expect(kept(wholly(ruleResultSlices(null, table, running, [...rules, { kind: "unlike", a: "", b: "", columns: ["event:Amount"] }])))).toEqual(kept(wholly(ruleResultSlices(own, table, running, rules))));
    const [eyes] = wholly(ruleResultSlices(null, { ...table, people: undefined }, running, [EYES]));
    expect([eyes.missing, eyes.broken.length]).toEqual(["Who did the steps", 0]);
  });
  it("reads two logs as one, each with its people and the cases under way when it starts", () => {
    const last = invoices("L", 40), a = log(own), b = log(last);
    const joined = wholly(joinLogSlices({ table: a.table, clock: UTC_CLOCK }, { table: { ...b.table, begun: Uint8Array.from(last, (_, index) => Number(index < 3)) }, clock: UTC_CLOCK }));
    const results = wholly(ruleResultSlices(null, joined.table, new Uint8Array(1600), [ORDER, EYES]));
    const each = (result: RuleResult) => [result.broken.filter((index) => index < 800).length, result.broken.filter((index) => index >= 800).length];
    expect(results.map(each)).toEqual([[44, 14], [37, 37]]);
    expect([...joined.table.begun!].reduce((sum, one) => sum + one, 0)).toBe(3);
    expect(wholly(begunCaseSlices(own, NAMES))).toHaveLength(800);
  });
});

describe("exports", () => {
  const punched = (head: string, who: (place: number) => string, days = 20) => {
    const rows: string[][] = [];
    for (let person = 0; person < 6; person++) for (let day = 0; day < days; day++) for (const [step, hour] of [["Clock In", 8], ["Meal Start", 12], ["Meal End", 12.5], ["Clock Out", 16.5]] as const)
      rows.push([who(person), new Date(Date.UTC(2025, 8, 1 + day) + (hour * 60 + (person * 7 + day * 3) % 11) * 60_000).toISOString().slice(0, 16).replace("T", " "), step]);
    return { names: head.split(","), rows };
  };
  it("opens a time clock's punches with a case a shift", async () => {
    const { names, rows } = punched("Employee ID,Punch Time,Punch Type", (place) => String(1000 + place)), file = new File([[names, ...rows].map((row) => row.join(",")).join("\n")], "punches.csv");
    const visits = await guessedVisits(file, ",", names, rows, guessedCsvRoles(names, rows), { time: "Punch Time" }, guessedCsvRoles);
    expect([visits?.of, visits?.pause]).toEqual(["Employee ID", 480]);
    // What an employee is given over the weeks stays one case.
    const other = rows.map(([who, at, step]) => [who, at, step.replace("Clock In", "Laptop handed out").replace("Clock Out", "Training done")]);
    expect((await guessedVisits(new File([[names, ...other].map((row) => row.join(",")).join("\n")], "tasks.csv"), ",", names, other, guessedCsvRoles(names, other), { time: "Punch Time" }, guessedCsvRoles))?.pause).toBeUndefined();
  });
  it("takes “Submittal #” for the case, with its dates as steps", () => {
    const names = ["Submittal #", "Title", "Status", "Ball In Court", "Created At", "Date Sent", "Date Returned"];
    const rows = Array.from({ length: 30 }, (_, index) => [`03 16 ${10 + index}-${index + 1}`, ["Rebar", "Doors"][index % 2], "Closed", ["Dev Patel", "Eva Lind", "Ana Costa"][index % 3], `09/${10 + index % 5}/25`, `09/${16 + index % 5}/25`, `09/${22 + index % 5}/25`]);
    expect(milestoneColumns(names, rows)).toMatchObject({ caseColumn: "Submittal #", dates: [{ step: true }, { step: true }, { step: true }] });
  });
  it("goes by the subscription and the lot, not by each order or the product", () => {
    const orders = Array.from({ length: 60 }, (_, index) => [`A-S${100 + index % 20}`, `O-${5000 + index}`, ["CreateSubscription", "UpdateProduct", "CancelSubscription"][Math.floor(index / 20)], `2025-0${1 + Math.floor(index / 20)}-10`, `2025-0${1 + Math.floor(index / 20)}-08T10:0${index % 10}:00`]);
    expect(guessedCsvRoles(["Subscription Number", "Order Number", "Order Action Type", "Contract Effective Date", "Created Date"], orders)).toMatchObject({ caseColumn: "Subscription Number", activityColumn: "Order Action Type" });
    const lots = Array.from({ length: 120 }, (_, index) => [`LOT${600 + Math.floor(index / 2) % 15}`, `PN-${1 + Math.floor(index / 2) % 5}`, ["Cut", "Bend", "Weld", "Pack"][Math.floor(index / 30)], index % 2 ? "TrackOut" : "TrackIn", `2025-09-${10 + Math.floor(index / 30)} ${10 + Math.floor((index % 30) / 6)}:${10 + index % 6 * 8}:00`]);
    expect(guessedCsvRoles(["Lot", "Product", "Operation", "Transaction", "TxnDate"], lots)).toMatchObject({ caseColumn: "Lot", activityColumn: "Operation" });
  });
  it("reads the steps from “step_title” where “step” only counts them", () => {
    const flows = [["New form entry", "Find contact", "Create deal"], ["New email", "Find contact", "Send message"]];
    const rows = Array.from({ length: 90 }, (_, index) => [`Z${Math.floor(index / 3)}`, String(index % 3 + 1), flows[Math.floor(index / 3) % 2][index % 3], new Date(Date.UTC(2025, 8, 1, 0, index * 7)).toISOString()]);
    expect(guessedCsvRoles(["zap_run_id", "step", "step_title", "timestamp"], rows)).toMatchObject({ caseColumn: "zap_run_id", activityColumn: "step_title" });
    // Texts of their own on every row are notes, not steps.
    expect(guessedCsvRoles(["zap_run_id", "step", "step_text", "timestamp"], rows.map(([run, step, title, at], index) => [run, step, `${title} ${index}`, at])).activityColumn).toBe("step");
  });
  it("takes the record a data capture log's texts name for the case", () => {
    const texts = Array.from({ length: 60 }, (_, index) => `${index < 20 ? "Create" : "Update"} record ${index % 20 + 1}${index < 20 ? "" : ` (week_${index % 7}_arm_1)`}`), about = aboutTexts(texts)!;
    expect([texts[4], texts[27]].map(about)).toEqual(["5", "8"]);
    expect(aboutTexts(texts.map((_, index) => `Reminder sent after ${index % 20 + 1} days`))).toBeNull();
  });
});
