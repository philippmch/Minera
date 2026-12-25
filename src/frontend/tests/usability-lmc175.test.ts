// Round LM-C175: addresses by a view's name, "all" and "none", lists of new employees, an amount that only says what kind of case it is, the ending that is to be explained, dates called "Decide before", a target told once, and a column that holds the step before.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, deadlineName } from "../src/attribute-breakdown";
import { endGrouping, FILTER_NAMES, type Grouping } from "../src/case-groups";
import { caseTargets, targetGoal, targetLateHead, targetLimit, type CaseTarget } from "../src/case-target";
import { clusterFeatureLabel } from "../src/cluster-overview";
import { compareSlices } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { handsNextSentence } from "../src/hands-next";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { furtherValues, outcomeStandOutSlices, type OutcomeStandOut } from "../src/outcomes";
import { logCasesSlices, targetsOfLogSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { parseRoute, unknownRoute } from "../src/routing";
import { shareOrAll } from "../src/share-words";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2, 8);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const iso = (time: number) => new Date(time).toISOString();

describe("round LM-C175: addresses", () => {
  it("name a view as the page does", () => {
    for (const [hash, id] of [["#/view/map", "dfg"], ["#/view/process-map", "dfg"], ["#/view/Process%20models", "model"], ["#/view/models", "model"], ["#/view/dfg", "dfg"], ["#/view/log", "log"]]) expect(parseRoute(hash)).toEqual({ kind: "view", id });
  });
  it("of no page are told from the start page's", () => {
    for (const hash of ["#/view/nope", "#/tool/nope", "#/something"]) expect(unknownRoute(hash)).toBe(true);
    for (const hash of ["", "#", "#/", "#/view/map", "#/view/timing"]) expect(unknownRoute(hash)).toBe(false);
  });
});

describe("round LM-C175: words", () => {
  it("say all and none of the cases", () => {
    expect([shareOrAll(5, 5, true), shareOrAll(5, 5), shareOrAll(0, 5, true), shareOrAll(0, 5), shareOrAll(2, 5)]).toEqual(["All", "all", "None", "none", "40%"]);
  });
  it("tell whose step it is that another comes after", () => {
    const item = { step: 0, then: 1, people: [{ name: "wolff", times: 31, of: 100 }], others: { times: 4, of: 100 } } as never;
    expect(plainText(handsNextSentence(item, ["Wolff"], ["Probefahrt", "Nacharbeit"]))).toBe("After “Probefahrt” by Wolff (31% of the times), “Nacharbeit” comes next more often than after the others (4%).");
  });
  it("name further ranges without a second preposition", () => {
    expect(furtherValues({ more: [{ label: "of 1,300 or more", held: 40, cases: 100 }] } as unknown as OutcomeStandOut)).toBe("; also with 1,300 or more (40%)");
  });
  it("leave out the prefix a file gives a column", () => {
    expect(clusterFeatureLabel("event:org:resource@IAM bot")).toBe("resource is IAM bot");
  });
});

describe("round LM-C175: a list of new employees", () => {
  const STEPS = ["Contract signed", "Laptop ordered", "Account created", "First day", "Probation review"];
  const rows = (people: number, office: boolean) => Array.from({ length: people }, (_, who) => STEPS.map((step, at) => [`Emp ${who + 1}`, step, iso(START + (who * 37 % 150 + at * 9) * DAY).slice(0, 10), ...office ? [who % 2 ? "Berlin" : "Lyon"] : []])).flat();
  it("has the employees as its cases and their milestones as the steps", () => {
    expect(guessCsvRoles(["Employee", "Milestone", "Date", "Office"], rows(24, true))).toMatchObject({ caseColumn: "Employee", activityColumn: "Milestone" });
    expect(guessCsvRoles(["Employee", "Step", "Date"], rows(24, false))).toMatchObject({ caseColumn: "Employee", activityColumn: "Step" });
  });
  it("is not what a few people did all day", () => {
    const next = randomly(3), done = Array.from({ length: 300 }, (_, at) => [`Emp ${1 + Math.floor(next() * 6)}`, STEPS[Math.floor(next() * 5)], iso(START + at * HOUR)]);
    expect(guessCsvRoles(["Employee", "Step", "Date"], done).caseColumn).not.toBe("Employee");
  });
});

describe("round LM-C175: an amount that only says what kind of case it is", () => {
  const NAMES = ["Booked", "Parts ordered", "Done"];
  /** Jobs whose price depends on their kind; parts are needed by kind alone, or by price alone. */
  const jobs = (byKind: boolean): Trace[] => {
    const next = randomly(9);
    return Array.from({ length: 1500 }, (_, index) => {
      const kind = ["Inspection", "Repair", "Tyres"][Math.floor(next() * 3)], price = Math.round((kind === "Repair" ? 700 : 350) * (0.5 + next()));
      const parts = next() < (byKind ? kind === "Repair" ? 0.75 : 0.15 : price > 600 ? 0.75 : 0.15);
      return { case_id: `J-${index}`, attributes: { Kind: kind, Price: String(price) }, events: (parts ? [0, 1, 2] : [0, 2]).map((activity, at) => ({ activity, timestamp: iso(START + index * HOUR + at * DAY), attributes: {} })) } as unknown as Trace;
    });
  };
  const labels = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces))).map(({ label }) => label).join("; ");
  it("is not told where the kind explains it", () => {
    expect(labels(jobs(true))).toContain("Kind “Repair”");
    expect(labels(jobs(true))).not.toContain("Price");
  });
  it("is told where it is the price itself", () => {
    expect(labels(jobs(false))).toContain("Price");
  });
});

describe("round LM-C175: the ending there is something to tell of", () => {
  it("names those that are rejected, not those that never are", () => {
    const NAMES = ["Asked", "Granted", "Rejected"], SYSTEMS = ["SAP", "Data warehouse", "Salesforce", "VPN"], next = randomly(4);
    const of = Array.from({ length: 1200 }, () => Math.floor(next() * 4));
    const { table } = wholly(logCasesSlices(of.map((system, index) => ({ case_id: `R-${index}`, attributes: {}, events: [0, next() < [0.18, 0.2, 0, 0][system] ? 2 : 1].map((activity, day) => ({ activity, timestamp: iso(START + index * HOUR + day * DAY) })) })) as unknown as Trace[], NAMES));
    const systems: Grouping = { id: "case:System", label: "System", column: true, placesOf: (index, into) => into(of[index]), groups: SYSTEMS.map((value, place) => ({ id: value, cases: 0, holds: (index) => of[index] === place, name: { short: value, words: `cases with System “${value}”` } })) };
    const running = new Uint8Array(table.ids.length);
    const lines = endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [systems], UTC_CLOCK, calendarSeconds)), NAMES).map(plainText).slice(1).join("\n");
    expect(lines).toMatch(/of the cases with System “(SAP|Data warehouse)” end with “Rejected”/);
    expect(lines).not.toMatch(/All of the cases/);
  });
});

describe("round LM-C175: dates to be kept", () => {
  it("are known by more of their names", () => {
    for (const name of ["Decide before", "Must be done by", "Zu erledigen bis", "Avant le", "Antes de"]) expect(deadlineName(name)).toBe(true);
    for (const name of ["Approved by", "Created by", "Seen before", "Before"]) expect(deadlineName(name)).toBe(false);
  });
  it("stand in quotes where the name ends in a preposition", () => {
    const due = (label: string) => ({ due: { id: "x", label, step: null }, words: "" }) as unknown as CaseTarget;
    expect([targetGoal, targetLateHead, targetLimit].map((say) => say(due("Decide before")))).toEqual(["by their “Decide before”", "After “Decide before”", "by “Decide before”"]);
    expect(targetGoal(due("Due date"))).toBe("by their Due date");
  });
});

describe("round LM-C175: the log in short", () => {
  const NAMES = ["Received", "Checked", "Granted"];
  const next = randomly(6), traces = Array.from({ length: 800 }, (_, index) => {
    const post = index % 4 === 0;
    let at = START + index * HOUR;
    return { case_id: `P-${index}`, attributes: { Channel: post ? "Post" : "Online" }, events: [0, 1, 2].map((activity) => ({ activity, timestamp: iso(at += activity ? (post ? 5 : 2) * (0.3 + 1.4 * next()) * DAY : 0), attributes: {} })) };
  }) as unknown as Trace[];
  const data = { dataset: "p.csv", trace_count: 800, event_count: 2400, activities: NAMES.map((name, at) => ({ name, count: 800, start_count: at ? 0 : 800, end_count: at === 2 ? 800 : 0, rework_cases: 0 })), edges: [], variants: [{ activities: [0, 1, 2], count: 800 }], resources: { resources: [] }, traces } as unknown as MineraExport;
  const setting = { amount: "8", unit: "days" } as const;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null, targets: [setting] }));
  const kept = /finish within the target of 8 days/;
  it("tells how a target is kept", () => {
    expect(inShort(findings).shown.filter(({ text }) => kept.test(plainText(text)))).toHaveLength(1);
  });
  it("tells it once where it is held against the cases the filters leave out", () => {
    const log = wholly(logCasesSlices(traces, NAMES)), targets = wholly(targetsOfLogSlices(log, caseTargets([setting], null), calendarSeconds));
    const compared = wholly(compareSlices(log.table, Uint8Array.from(traces, (_, index) => index % 4 ? 2 : 1), calendarSeconds, targets))!;
    const lines = inShort({ ...findings, comparison: { compared, names: FILTER_NAMES, given: null, byDuration: false }, duration: longDuration }).shown.map(({ text }) => plainText(text)).filter((line) => kept.test(line));
    expect(lines).toEqual([expect.stringContaining("of the cases the filters leave out")]);
  });
});

describe("round LM-C175: a column that holds the step before", () => {
  const NAMES = ["Waiting", "Approved", "In progress", "Material", "Closed"];
  const orders = (from: (before: number, index: number) => string) => Array.from({ length: 400 }, (_, index) => {
    const steps = index % 3 ? [0, 1, 2, 4] : [0, 1, 2, 3, 2, 4];
    return { case_id: `W-${index}`, attributes: {}, events: steps.map((activity, at) => ({ activity, timestamp: iso(START + index * HOUR + at * DAY), attributes: { "Status From": at ? from(steps[at - 1], index) : "" } })) } as unknown as Trace;
  });
  const entry = (traces: Trace[]) => attributeBreakdowns(traces).find(({ key }) => key === "Status From");
  it("restates the steps", () => {
    expect(entry(orders((before) => NAMES[before]))?.restates).toBe("step");
  });
  it("and one that only goes along with them does not", () => {
    expect(entry(orders((before, index) => (before + index) % 3 ? "Desk A" : "Desk B"))?.restates).toBeUndefined();
  });
});
