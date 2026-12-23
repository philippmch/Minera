// Round LM-C109: rules the cases should keep, set in words, with the cases that break them; and exports no round had tried.
import { afterEach, describe, expect, it } from "vitest";
import { analysisBlob, readAnalysisFile } from "../src/analysis-file";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { atLeastByChance, breaches, brokenMostOften, brokenOverTimeSlices, brokenSentences, brokenSince, ruleTables, smallShare } from "../src/broken-rules";
import { carryCaseRules, caseRulesOf, followRules, readRules, resetCaseRules, ruleNumber, ruleReady, ruleResultSlices, ruleWords, sameRule, setCaseRules, type CaseRule } from "../src/case-rules";
import { followTargets, MISSED, NOT_FOR, type TargetSetting } from "../src/case-target";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { csvHeaderNames } from "../src/app-logic";
import { csvNeedsColumnChoice, guessCsvRoles, looksLikeDate } from "../src/csv-column-guess";
import { writtenTimeText } from "../src/csv-date-time";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithWrittenChanges, writtenChanges } from "../src/csv-written-changes";
import { setupPhrases } from "../src/log-setups";
import { UTC_CLOCK } from "../src/log-clock";
import { caseEndingSlices } from "../src/open-cases";
import { logCasesSlices } from "../src/over-time";
import { newSuggestions, roundest, suggestedRuleSlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 1440, NAMES = ["Registered", "Approved", "Second approval", "Paid"];
type Step = readonly [activity: number, minute: number, who?: string];
const trace = (id: string, steps: readonly Step[], attributes: Record<string, string> = {}): Trace => ({ case_id: id, attributes: {},
  events: [...steps].sort((a, b) => a[1] - b[1]).map(([activity, minute, resource]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 6) + minute * 60_000).toISOString(), ...(resource ? { resource } : {}), attributes })) }) as unknown as Trace;
const results = (traces: readonly Trace[], rules: readonly CaseRule[], names: readonly string[] = NAMES, cut: readonly string[] = []) => { const { table, running } = wholly(logCasesSlices(traces, names)); return { table, running, found: wholly(ruleResultSlices(traces, table, running, rules, cut)) }; };
/** The cases that break a rule, none of them still running. */
const broken = (traces: readonly Trace[], rule: CaseRule) => wholly(ruleResultSlices(traces, wholly(logCasesSlices(traces, NAMES)).table, new Uint8Array(traces.length), [rule]))[0].broken.map((index) => traces[index].case_id);

/** 600 invoices: every 40th paid before it is approved, every 50th entered and approved by Moreau, those from 10,000 with a second approval but for a few, one entered twice. */
const people = ["Adler", "Braun", "Costa", "Dietz"];
const invoices = Array.from({ length: 600 }, (_, index) => {
  const at = index * 600, amount = index % 6 === 0 ? 10_000 + index * 10 : 200 + index * 7, early = index % 40 === 7, second = amount >= 10_000 && index % 90 !== 30, same = index % 50 === 3;
  return trace(`I${index}`, [[0, at, same ? "Moreau" : people[index % 4]], [1, at + (early ? 9 : 2) * DAY, same || index % 10 === 1 ? "Moreau" : people[(index + 1) % 4]], ...(second ? [[2, at + 3 * DAY, "Head"] as const] : []), [3, at + 6 * DAY, "Treasury"]],
    { Amount: `${amount}.50`, "Invoice number": `RE-${70_000 + (index === 301 ? 300 : index)}` });
});

describe("a rule", () => {
  const cases = [
    trace("fine", [[0, 0, "Ana"], [1, 10, "Ben"], [3, 20, "Cy"]], { Site: "Lyon", Amount: "50.00" }),
    trace("late", [[0, 0, "Ana"], [3, 10, "Cy"], [1, 20, "Ben"]], { Site: "Lyon", Amount: "20000.00" }),
    trace("never", [[0, 0, "Ana"], [3, 10, "Cy"]], { Site: "Turin", Amount: "9999.00" }),
    trace("alone", [[0, 0, "Ana"], [1, 10, " ana "], [3, 20, "Cy"], [3, 30, "Cy"]], { Site: "Turin", Amount: "50.00" }),
  ];
  it("tells which cases break it", () => {
    expect(broken(cases, { kind: "before", a: "Approved", b: "Paid" })).toEqual(["late", "never"]);
    expect(broken(cases, { kind: "has", a: "Approved", b: "" })).toEqual(["never"]);
    expect(broken(cases, { kind: "after", a: "Approved", b: "Paid" })).toEqual(["late"]);
    expect(broken(cases, { kind: "people", a: "Registered", b: "Approved" })).toEqual(["alone"]);
    expect(broken(cases, { kind: "never", a: "Approved", b: "Paid" })).toEqual(["fine", "late", "alone"]);
    expect(broken(cases, { kind: "once", a: "Paid", b: "" })).toEqual(["alone"]);
    expect(broken(cases, { kind: "unlike", a: "", b: "", columns: ["event:Site", "event:Amount"] })).toEqual([]);
    expect(broken(cases, { kind: "unlike", a: "", b: "", columns: ["event:Amount"] })).toEqual(["fine", "alone"]);
  });
  it("is for some of the cases only", () => {
    expect(broken(cases, { kind: "before", a: "Approved", b: "Paid", when: { column: "event:Site", test: "is", value: "Turin" } })).toEqual(["never"]);
    expect(broken(cases, { kind: "before", a: "Approved", b: "Paid", when: { column: "event:Site", test: "not", value: "Turin" } })).toEqual(["late"]);
    expect(broken(cases, { kind: "before", a: "Approved", b: "Paid", when: { column: "event:Amount", test: "from", value: "10,000" } })).toEqual(["late"]);
    expect(broken(cases, { kind: "before", a: "Approved", b: "Paid", when: { column: "event:Amount", test: "below", value: "10000" } })).toEqual(["never"]);
  });
  it("says so where the log has no such step or column", () => {
    const { found } = results(cases, [{ kind: "before", a: "Checked", b: "Paid" }, { kind: "unlike", a: "", b: "", columns: ["event:Invoice"] }]);
    expect(found.map(({ missing, broken }) => [missing, broken.length])).toEqual([["“Checked”", 0], ["Invoice", 0]]);
  });
  it("does not count a step that may have been done before the log starts", () => {
    const { found: [result] } = results(cases, [{ kind: "before", a: "Approved", b: "Paid" }], NAMES, ["never", "late"]);
    expect([result.broken.map((index) => cases[index].case_id), result.cut, result.met[2]]).toEqual([["late"], 1, NOT_FOR]);
  });
  it("tells what happened in each case, the latest first", () => {
    const { table, found } = results(cases, [{ kind: "before", a: "Approved", b: "Paid" }, { kind: "people", a: "Registered", b: "Approved" }]);
    expect(breaches(found[0], cases, table, longDuration).map(({ index, what, who }) => [cases[index].case_id, what, who]).sort()).toEqual([["late", "“Approved” 10 minutes later", "Cy"], ["never", "no “Approved”", "Cy"]]);
    expect(breaches(found[1], cases, table, longDuration).map(({ what }) => what.toLowerCase().replace(/\s+/g, " ").trim())).toEqual(["both by ana"]);
    const [all, each] = ruleTables(found, cases, table, UTC_CLOCK, longDuration);
    expect([...all.rows].map((row) => row.slice(1, 4))).toEqual([[4, 2, 2], [3, 2, 1]]);
    expect([...each.rows]).toHaveLength(3);
  });
  it("is written in words, read back and compared", () => {
    const rule: CaseRule = { kind: "before", a: "Second approval", b: "Paid", when: { column: "event:Amount", test: "from", value: "10000" } };
    expect(ruleWords(rule)).toBe("“Paid” only after “Second approval”, where Amount is 10,000 or more");
    expect(readRules(JSON.parse(JSON.stringify([rule, { kind: "nonsense" }, null, 3])))).toEqual([rule]);
    expect([ruleNumber("10,000"), ruleNumber("2.5"), ruleNumber("ten"), ruleNumber("1,00")]).toEqual([10_000, 2.5, NaN, NaN]);
    expect(ruleReady({ ...rule, when: { ...rule.when!, value: "a lot" } })).toBe(false);
    expect(sameRule({ kind: "people", a: "x", b: "y" }, { kind: "people", a: "y", b: "x" })).toBe(true);
    expect(sameRule({ kind: "before", a: "x", b: "y" }, { kind: "before", a: "y", b: "x" })).toBe(false);
  });
  it("follows its steps when they are renamed", () => {
    const rules: CaseRule[] = [{ kind: "before", a: "Approved", b: "Paid" }], follow = (name: string) => name === "Approved" ? ["Approved by manager"] : name === "Paid" ? ["Paid", "Paid late"] : [name];
    expect(followRules(rules, follow)).toEqual([{ kind: "before", a: "Approved by manager", b: "Paid" }]);
    expect(followRules(rules, (name) => [name])).toBe(rules);
    const targets = [{ span: ["Approved", "Paid"], value: "3", unit: "days" }] as unknown as TargetSetting[];
    expect(followTargets(targets, follow)[0].span).toEqual(["Approved by manager", "Paid"]);
  });
});

describe("rules kept", () => {
  afterEach(() => { resetCaseRules(); });
  const rule: CaseRule = { kind: "has", a: "Approved", b: "" };
  it("belong to their log and go to the next one where it has none", () => {
    setCaseRules("march.csv", [rule]);
    carryCaseRules("march.csv", "april.csv");
    expect(caseRulesOf("april.csv")).toEqual([rule]);
    setCaseRules("april.csv", []);
    expect([caseRulesOf("april.csv").length, caseRulesOf("march.csv").length]).toEqual([0, 1]);
  });
  it("are in a saved analysis, and named in the offer to set the next log up", async () => {
    const file = new File(["case_id,activity,timestamp\n1,Approved,2025-01-01\n"], "a.csv");
    const saved = await analysisBlob({ file, filters: null, route: null, targets: [], rules: [rule], workingHours: null, compare: null, report: null } as unknown as Parameters<typeof analysisBlob>[0]);
    expect((await readAnalysisFile(new File([saved], "a - analysis.zip")))!.rules).toEqual([rule]);
    expect(setupPhrases({ targets: [], rules: [rule], compare: null })).toEqual(["rule: Every case has “Approved”"]);
    expect(setupPhrases({ targets: [], rules: [rule, rule, rule], compare: null })).toEqual(["3 rules"]);
  });
});

describe("rules a log keeps already", () => {
  const { table, running } = wholly(logCasesSlices(invoices, NAMES));
  const found = wholly(suggestedRuleSlices(invoices, table, running));
  it("are found with their exceptions", () => {
    const told = found.map(({ rule }) => ruleWords(rule));
    expect(told).toContain("“Registered” and “Approved” by different people");
    expect(told).toContain("“Paid” only after “Approved”");
    expect(told).toContain("No two cases with the same Invoice number");
    expect(told).toContain("“Paid” only after “Second approval”, where Amount is 10,000 or more");
    expect(found.every(({ kept }) => kept.missed > 0 && kept.missed <= 0.15 * (kept.met + kept.missed))).toBe(true);
  });
  it("are not offered again once set", () => {
    expect(newSuggestions(found, [])).toHaveLength(found.length);
    expect(newSuggestions(found, found.slice(0, 1))).toHaveLength(found.length - 1);
  });
  it("say nothing of a log without exceptions, or of the same amount twice", () => {
    const plain = Array.from({ length: 100 }, (_, index) => trace(`P${index}`, [[0, index * 60], [1, index * 60 + 10], [3, index * 60 + 20]], { Amount: `${1000 + (index === 50 ? 49 : index)}` }));
    const flat = wholly(logCasesSlices(plain, NAMES));
    expect(wholly(suggestedRuleSlices(plain, flat.table, flat.running))).toEqual([]);
  });
  it("leave out the cases whose beginning is not in the log", () => {
    // The first 40 of 400 cases were under way when the export starts: they have no registration.
    const late = Array.from({ length: 400 }, (_, index) => trace(`C${index}`, [...(index < 40 ? [] : [[0, (index - 40) * 300] as const]), [1, (index - 40) * 300 + 4 * DAY + (index < 40 ? 12_000 : 0)], [3, (index - 40) * 300 + 6 * DAY + (index < 40 ? 12_000 : 0)]]));
    const flat = wholly(logCasesSlices(late, NAMES)), cut = wholly(caseEndingSlices(late, NAMES)).open?.start?.ids ?? [];
    for (const { kept } of wholly(suggestedRuleSlices(late, flat.table, flat.running, cut))) expect(kept.missed).toBeLessThanOrEqual(0.1 * (kept.met + kept.missed));
  });
  it("name round bounds", () => {
    expect([roundest(9_912, 10_034), roundest(480, 530), roundest(0.12, 0.31)]).toEqual([10_000, 500, 0.3]);
  });
});

describe("why a rule is broken", () => {
  const { table, found: [people] } = results(invoices, [{ kind: "people", a: "Registered", b: "Approved" }]);
  it("names who it is most often", () => {
    const often = brokenMostOften(people, invoices, table)!;
    expect([often.label, often.value, often.broken, often.others.broken]).toEqual(["“Approved” by", "Moreau", 12, 0]);
    expect(attributeBreakdowns(invoices).length).toBeGreaterThan(0);
  });
  it("names since when, and only where chance does not explain it", () => {
    const month = (cases: number, broken: number) => ({ cases, broken });
    expect(brokenSince([month(200, 1), month(200, 0), month(200, 2), month(200, 11), month(200, 12), month(200, 9)])).toBe(3);
    expect(brokenSince([month(200, 4), month(200, 6), month(200, 5), month(200, 3), month(200, 6), month(200, 5)])).toBeNull();
    expect(atLeastByChance(0, 10, 0.5)).toBeCloseTo(1);
    expect(atLeastByChance(10, 10, 0.5)).toBeCloseTo(1 / 1024);
    const later = invoices.map((item, index) => index > 400 && index % 9 === 0 ? { ...item, events: item.events.filter((event) => event.activity !== 1) } : item) as Trace[];
    const { table, found: [result] } = results(later, [{ kind: "has", a: "Approved", b: "" }]);
    expect(result.broken.every((index) => result.met[index] === MISSED)).toBe(true);
    expect(JSON.stringify(brokenSentences(result, null, wholly(brokenOverTimeSlices(result, table, UTC_CLOCK))))).toMatch(/More since /);
  });
  it("writes small shares with a decimal", () => {
    expect([smallShare(1, 73), smallShare(1, 2000), smallShare(24, 200), smallShare(0, 5), smallShare(1999, 2000), smallShare(9999, 10_000)]).toEqual(["1.4%", "0.05%", "12%", "none", "over 99.9%", "over 99.9%"]);
  });
});

describe("exports", () => {
  const rows = (count: number, make: (index: number, step: number) => string[], steps: number) => Array.from({ length: count * steps }, (_, at) => make(Math.floor(at / steps), at % steps));
  it("of eBay and TeamCity have dates of their own kind", () => {
    expect([writtenTimeText("Sep-02-25"), writtenTimeText("20250901T123007+0200"), writtenTimeText("20250901T123007")]).toEqual(["2025-09-02T00:00:00", "2025-09-01T12:30:07+02:00", "2025-09-01T12:30:07"]);
    expect(["Sep-02-25", "20250901T123007+0200", "Sep-Team-25", "20250901"].map(looksLikeDate)).toEqual([true, true, false, false]);
    const orders = Array.from({ length: 30 }, (_, index) => [`12-${10_000 + index}`, `Lamp ${index % 5}`, `Sep-${String(1 + index % 28).padStart(2, "0")}-25`, `Sep-${String(1 + index % 28).padStart(2, "0")}-25`, "Oct-02-25"]);
    expect(milestoneColumns(["Order Number", "Item Title", "Sale Date", "Paid On Date", "Shipped On Date"], orders)?.dates.filter(({ step }) => step)).toHaveLength(3);
  });
  it("of an invoicing program go by the order, not by each document's number", () => {
    const names = ["Auftragskennung", "Belegart", "Belegnummer", "Belegdatum", "Bearbeiter"], kinds = ["Angebot", "Auftragsbestätigung", "Lieferschein", "Rechnung"];
    const table = rows(20, (index, step) => [`A${2200 + index}`, kinds[step], `${kinds[step].slice(0, 2)}${7000 + index}`, `0${1 + step}.0${1 + index % 9}.2025`, step % 2 ? "Vogel" : "Kern"], 4);
    expect(guessCsvRoles(names, table).caseColumn).toBe("Auftragskennung");
    expect(guessedCsvRoles(names, table)).toMatchObject({ caseColumn: "Auftragskennung", activityColumn: "Belegart", timestampColumn: "Belegdatum" });
    // A number that comes back is the case, whatever stands beside it.
    expect(guessedCsvRoles(names, table.map(([order, kind, , ...rest], at) => [order, kind, `B${Math.floor(at / 4)}`, ...rest])).caseColumn).toBe("Belegnummer");
    const usual = ["Belegnummer", "Auftragskennung", "Activity", "Timestamp"], events = table.map(([order, kind, number, date]) => [number, order, kind, date]);
    expect(csvNeedsColumnChoice(usual, events)).toBe(true);
  });
  it("of a call flow go by where it went on to", () => {
    const steps = ["Trigger", "greeting", "menu", "agent"];
    const table = rows(20, (index, step) => [`FN${1000 + index}`, step ? "match" : "incomingCall", step ? steps[step - 1] : "", steps[step], `2025-09-0${1 + index % 9}T10:0${step}:00Z`], 4);
    expect(guessCsvRoles(["ExecutionSid", "Name", "TransitionedFrom", "TransitionedTo", "DateCreated"], table).activityColumn).toBe("TransitionedTo");
  });
  it("of a ticket history say \"from New to Assigned\" beside \"Status changed\"", async () => {
    const names = ["Ticket Number", "Action", "Detail", "Date"], details = ["", "from New to Work in Progress", "from Work in Progress to Complete"];
    const table = rows(20, (index, step) => [`T${index}`, step ? "Status changed" : "Ticket Created", details[step], `2025-09-0${1 + index % 9} 10:0${step}:00`], 3);
    expect(writtenChanges(names, table)).toMatchObject({ kind: "beside", field: 1, change: 2 });
    const text = [names, ...table].map((row) => row.join(",")).join("\n"), written = await (await fileWithWrittenChanges(new File([text], "t.csv"), text, false))!.text();
    expect(written.split("\n").slice(0, 4).map((line) => line.split(",").filter((_, at) => at !== 2 && at !== 3).join("|"))).toEqual(["Ticket Number|Field|Old value|New value", "T0|Status||Ticket Created", "T0|Status|New|Work in Progress", "T0|Status|Work in Progress|Complete"]);
    // Not opened by an "Action" that says “Status” on every row.
    expect(csvNeedsColumnChoice(csvHeaderNames(written.split("\n")[0], ","), written.trim().split("\n").slice(1).map((line) => csvHeaderNames(line, ",")))).toBe(true);
    // A way from one place to another is no change.
    expect(writtenChanges(names, table.map(([id, , , date], at) => [id, "Transported", at % 2 ? "from Berlin to Hamburg" : "from Hamburg to Bremen", date]))).toBeNull();
  });
});
