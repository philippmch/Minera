// Round LM-C322: seven exports of programs not looked at before: a kitchen display, a token's transfers, a security team's alerts, a building site's defects,
// a conveyancer's sales, a hospital's scans. Tables sorted by a code, sales that fell through, and weeks that only had other cases.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { saysWhether } from "../src/case-columns";
import { caseTargets, countTarget, withDueTarget, withSpanTarget } from "../src/case-target";
import { fileWithCodeGroups } from "../src/code-groups";
import { guessCsvRoles } from "../src/csv-column-guess";
import { fileWithLastOutcomes } from "../src/csv-last-outcomes";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithStepTexts, stepTextsText } from "../src/csv-step-texts";
import { strongInShort, type EndBoard } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { outcomeSlices } from "../src/log-findings";
import { comesWords } from "../src/outcomes";
import { logCasesSlices, periodOverviewSlices, targetsOfLogSlices } from "../src/over-time";
import { inShortParts, type SummaryItem } from "../src/report";
import { rowsAcross } from "../src/rows-across";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import { withoutDoneBefore } from "../src/turned-orders";
import type { Trace } from "../src/types";
import { isGivenUp, isVerdict } from "../src/verdict-words";

/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => ((id * 7919 + salt * 104_729) % 1009) / 1009;
const csv = (names: readonly string[], rows: readonly (readonly (string | number)[])[]) => [names, ...rows].map((row) => row.join(",")).join("\n");
const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8), iso = (time: number) => new Date(time).toISOString();

describe("round LM-C322: which columns a table is opened by", () => {
  it("no wallet and no hash is a step", () => {
    const names = ["Transaction Hash", "DateTime (UTC)", "From", "To", "TokenID", "Method"], address = (id: number) => `0x${(id * 7919 + 4_000_000_007).toString(16).padStart(40, "a1b2c3d4e5")}`;
    const rows = Array.from({ length: 120 }, (_, id) => [`0x${(id * 104_729 + 9_000_000_011).toString(16).padStart(64, "f0e1d2c3")}`, iso(START + id * 3_600_000), address(id % 9), address((id + 1) % 9), String(id % 40), ["Mint", "Transfer", "Match Orders"][Math.floor(id / 40)]]);
    const roles = guessCsvRoles(names, rows);
    expect(roles.activityColumn).toBe("Method");
    expect(roles.caseColumn).toBe("TokenID");
  });

  const clock = (minutes: number) => { const seconds = Math.round(minutes * 60) % 86_400; return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, "0")).join(":"); };
  /** What a kitchen made: three dishes a check, begun together. */
  const dishes = (after: (id: number) => number) => Array.from({ length: 150 }, (_, id) => {
    const check = Math.floor(id / 3), at = 1050 + (check % 25) * 6 + after(id), fired = at + 1 + 4 * noise(id), ready = fired + 8 + 6 * noise(id, 2);
    return [`05/${String(4 + Math.floor(check / 25)).padStart(2, "0")}/26`, String(1001 + check), String(1 + check % 30), ["Theo", "Mina", "Luis"][check % 3], ["Ribeye", "Tiramisu", "Risotto", "Burger"][Math.floor(4 * noise(id, 3))], ["Grill", "Cold", "Saute"][Math.floor(3 * noise(id, 4))], clock(at), clock(fired), clock(ready), clock(ready + 2)];
  });
  const KITCHEN = ["Business Date", "Check #", "Table", "Server", "Item", "Station", "Ordered", "Fired", "Ready", "Served"];
  it("each dish of a kitchen display is a case of its own", () => {
    const found = milestoneColumns(KITCHEN, dishes(() => 0));
    expect(found?.eachRow).toBe(true);
    expect(found?.dates.filter((date) => date.step).map((date) => date.name)).toEqual(["Ordered", "Fired", "Ready", "Served"]);
  });
  it("but not where the rows of one check follow each other", () => {
    expect(milestoneColumns(KITCHEN, dishes((id) => id % 3 * 60))?.eachRow ?? false).toBe(false);
  });
});

describe("round LM-C322: a table sorted by its codes", () => {
  const names = ["MRN", "Status", "Warennummer"], goods = Array.from({ length: 2000 }, (_, id) => `${[39, 61, 84, 85][Math.floor(id / 500)]}${String(100_000 + Math.floor(899_999 * noise(id)))}`);
  const text = csv(names, goods.map((code, id) => [`M${id}`, "Sent", code]));
  it("has its groups though its first rows are all of one", async () => {
    const written = await fileWithCodeGroups(new File([text], "sorted.csv"), text, false);
    const lines = (await written!.text()).trimEnd().split("\n");
    expect(lines[0]).toBe("MRN,Status,Warennummer,Warennummer group");
    expect(lines[1].endsWith(",39…")).toBe(true);
    expect(lines.at(-1)!.endsWith(",85…")).toBe(true);
  });
  it("is read at several places where it is large, whole rows only", async () => {
    const small = await rowsAcross(new File([text], "sorted.csv"), ",", 3);
    expect(new Set(small.map((row) => row[2].slice(0, 2)))).toEqual(new Set(["39", "61", "84", "85"]));
    const wide = csv([...names, "Note"], Array.from({ length: 2000 }, (_, id) => [`M${id}`, "Sent", `${10 + Math.floor(id / 200)}000000`, "x".repeat(600)]));
    const rows = await rowsAcross(new File([wide], "large.csv"), ",", 4);
    expect(rows.length).toBeLessThanOrEqual(1000);
    expect(rows.every((row) => /^M\d+$/.test(row[0]) && row[3].length === 600)).toBe(true);
    expect(new Set(rows.map((row) => row[2].slice(0, 2))).size).toBeGreaterThanOrEqual(5);
  });
});

describe("round LM-C322: steps that name what another column says", () => {
  const FIRMS = ["Dry Walls Ltd", "Brook Plumbing", "Volt Electrical", "Clear Glazing"], NAMES = ["Item", "Subcontractor", "Activity", "When", "By"];
  const defects = (assigned: (id: number) => string) => Array.from({ length: 80 }, (_, id) => { const firm = FIRMS[Math.floor(4 * noise(id))], at = START + id * 5 * 3_600_000; return [[`#${id}`, firm, "Created", iso(at), "P. Osei"], [`#${id}`, firm, `Assigned to ${assigned(id) || firm}`, iso(at + DAY), "P. Osei"], [`#${id}`, firm, "Verified", iso(at + 4 * DAY), "K. Lamb"]]; }).flat();
  const stepsOf = async (rows: string[][]) => { const text = csv(NAMES, rows), written = await fileWithStepTexts(new File([text], "snags.csv"), text, false); return { written, text: written && await written.text() }; };
  it("are one step", async () => {
    const { written, text } = await stepsOf(defects(() => ""));
    expect(stepTextsText(written)).toContain("end with the “Subcontractor” of their row");
    const at = text!.split("\n")[0].split(",").indexOf("Activity (step)");
    expect(new Set(text!.trimEnd().split("\n").slice(1).map((line) => line.split(",")[at]))).toEqual(new Set(["Created", "Assigned", "Verified"]));
  });
  it("stay as they are where some are handed to another", async () => {
    expect((await stepsOf(defects((id) => id % 5 ? "" : "Someone Else"))).written).toBeNull();
  });
});

describe("round LM-C322: how an alert was closed", () => {
  it("is its last step", async () => {
    const names = ["Number", "Status", "Time", "Classification"], rows = Array.from({ length: 90 }, (_, id) => { const at = START + id * 3_600_000; return [[String(2200 + id), "New", iso(at), ""], [String(2200 + id), "Active", iso(at + 1_800_000), ""], [String(2200 + id), "Closed", iso(at + 9_000_000), ["TruePositive", "FalsePositive", "BenignPositive"][Math.floor(3 * noise(id))]]]; }).flat();
    const file = new File([csv(names, rows)], "incidents.csv"), written = await fileWithLastOutcomes(file, ",", { id: "Number", step: "Status", time: "Time" }, rows, file);
    expect(written).not.toBeNull();
    expect(await written!.text()).toMatch(/FalsePositive.*\n/);
    // A kind of goods is no end of anything.
    const kinds = rows.map((row) => [...row.slice(0, 3), row[3] && "Hazardous"]);
    expect(await fileWithLastOutcomes(new File([csv(names, kinds)], "goods.csv"), ",", { id: "Number", step: "Status", time: "Time" }, kinds, file)).toBeNull();
  });
  it("reads as an end", () => {
    for (const word of ["TruePositive", "False positive", "benign_positive", "Fallen through"]) expect(isVerdict(word), word).toBe(true);
    expect(isGivenUp("Fell through")).toBe(true);
    for (const name of ["Remake", "Rework", "Escalated"]) { expect(saysWhether(name, ["Y"]), name).toBe(true); expect(saysWhether(name, ["Grill", "Cold"]), name).toBe(false); }
  });
});

describe("round LM-C322: sales that fell through", () => {
  const NAMES = ["Instructed", "Enquiries", "Completed"];
  /** 120 sales due after 30 days: a quarter fell through, one in ten of the others is late. */
  const sales = (word: string) => Array.from({ length: 120 }, (_, id) => {
    const at = START + id * DAY, fell = id % 4 === 0, days = id % 10 === 1 ? 40 : 25, last = [0, 10, days];
    return { case_id: `S-${id}`, attributes: { "Target completion": iso(at + 30 * DAY).slice(0, 10), Status: fell ? word : "Completed" }, events: (fell ? [0, 1] : [0, 1, 2]).map((activity) => ({ activity, timestamp: iso(at + last[activity] * DAY), attributes: {} })) };
  }) as unknown as Trace[];
  const count = (word: string, targets: ReturnType<typeof withDueTarget>) => {
    const log = wholly(logCasesSlices(sales(word), NAMES, START + 400 * DAY));
    return countTarget(wholly(targetsOfLogSlices(log, caseTargets(targets, null), calendarSeconds))[0]);
  };
  const due = withDueTarget([], "case:Target completion", "Completed"), span = withSpanTarget([], "Instructed", "Completed", { amount: "30", unit: "days" });
  it("are not late for the completion they never came to", () => {
    expect(count("Fallen through", due)).toEqual({ met: 78, missed: 12 });
    expect(count("Fallen through", span)).toEqual({ met: 78, missed: 12 });
  });
  it("while those nobody gave up are", () => {
    expect(count("Awaiting buyer", due).missed).toBeGreaterThan(30);
    expect(count("Awaiting buyer", span).missed).toBeGreaterThan(30);
  });
});

describe("round LM-C322: why two steps are the other way round", () => {
  const NAMES = ["Instructed", "Offer", "Enquiries", "Completed"];
  const cases = (slow: number) => Array.from({ length: 400 }, (_, id) => {
    const at = START + id * DAY / 2, lender = ["Halcyon", "Northway", "Severn", "Castle"][Math.floor(4 * noise(id, 5))], offer = (lender === "Halcyon" ? slow : 14) * (0.8 + 0.5 * noise(id, 2)), enquiries = 22 * (0.9 + 0.4 * noise(id, 3));
    return { case_id: `C-${id}`, attributes: { Lender: lender }, events: ([[0, 0], [1, offer], [2, enquiries], [3, 60]] as const).map(([activity, days]) => ({ activity, timestamp: iso(at + days * DAY), attributes: {} })).sort((a, b) => a.timestamp < b.timestamp ? -1 : 1) };
  }) as unknown as Trace[];
  it("names the step that comes later there, and how much", () => {
    const traces = cases(34), found = wholly(outcomeSlices({ traces, breakdowns: attributeBreakdowns(traces), activities: NAMES })).find(({ before }) => before !== undefined)!;
    expect(found.label).toBe("Lender “Halcyon”");
    expect(comesWords(found, NAMES, longDuration)).toMatch(/^; “Offer” typically comes 3\d(\.\d)? days after the start there, 1\d(\.\d)? days with the others$/);
    expect(comesWords({}, NAMES, longDuration)).toBe("");
  });
  it("and does not say that those which did a step before do not go on to it", () => {
    // Half the enquiries come before the offer, nearly all of the slow lender's.
    const traces = cases(34).map((trace, id) => ({ ...trace, events: trace.events.filter(({ activity }) => activity !== 1 || id % 5) })) as Trace[];
    const found = wholly(outcomeSlices({ traces, breakdowns: attributeBreakdowns(traces), activities: NAMES }));
    expect(found.filter(({ after }) => after)).toEqual([]);
    expect(found.some(({ before }) => before !== undefined)).toBe(true);
    const log = wholly(logCasesSlices(traces, NAMES)), lender = attributeBreakdowns(traces).find(({ key }) => key === "Lender")!, row = lender.values.find(({ value }) => value === "Halcyon")!;
    const own = (shares: { held: number; othersHeld: number }, step: number) => ({ key: "Lender", level: lender.level, row, label: "Lender “Halcyon”", step, cases: 80, others: 240, ...shares, after: { step: 1, cases: 80, others: 240, ...shares } });
    const kept = (step: number) => wholly(withoutDoneBefore(traces, log, attributeBreakdowns(traces), [own({ held: 4, othersHeld: 200 }, step)])).length;
    expect(kept(2)).toBe(0);
  });
});

describe("round LM-C322: weeks that only had other cases", () => {
  const NAMES = ["Ordered", "Arrived", "Final"];
  /** Ten scans a day for 24 weeks: an MRI waits for 11 days, all others for one or two. `few`: how many of them are MRIs in weeks 13 and 14, `quicker`: how much sooner all are done then. */
  const read = (few: number, quicker = 1) => {
    const traces = Array.from({ length: 24 * 7 * 10 }, (_, id) => {
      const day = Math.floor(id / 10), week = Math.floor(day / 7), spell = week === 12 || week === 13, mri = noise(id, 7) < (spell ? few : 0.3), at = START + day * DAY + (id % 10) * 1_200_000;
      const wait = (mri ? 11 : 1.5) * (0.8 + 0.4 * noise(id, 2)) * (spell ? quicker : 1);
      return { case_id: `E-${id}`, attributes: { Modality: mri ? "MRI" : ["CT", "US", "XR"][Math.floor(3 * noise(id, 4))] }, events: [0, wait, wait + 0.5].map((days, activity) => ({ activity, timestamp: iso(at + days * DAY), attributes: {} })) };
    }) as unknown as Trace[];
    const cases = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
    return wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
  };
  it("were no quicker: that they had fewer of the slow ones is told", () => {
    const { spells, passed } = read(0.05);
    expect(spells ?? []).toEqual([]);
    expect(passed).toHaveLength(1);
  });
  it("but are told where the same cases were", () => { expect(read(0.3, 0.3).spells ?? []).not.toEqual([]); });
});

describe("round LM-C322: whose cases end otherwise", () => {
  it("stands with what stands out, not with how it usually goes", () => {
    const line = (at: object, text: string): SummaryItem => ({ at: { view: "compare", kind: "end", ...at } as SummaryItem["at"], text: [text] });
    const all = line({}, "44% end with “TruePositive”."), some = line({ apart: true }, "73% of the cases with Title “Impossible travel” end with “FalsePositive”, 25% of the others.");
    expect(inShortParts([all, some])).toEqual({ usual: [all], apart: [some] });
  });
  it("is told far up where the shares are far apart, though they are no three times as high", () => {
    const value = (words: string, cases: number[]) => ({ column: "Title", name: words, words: `cases with Title ${words}`, over: 1000, cases, apart: [0, 1], others: { over: 1000, cases: [750, 250] } });
    const board = (wrong: number) => ({ ends: [{ id: "a", name: "TruePositive", step: 1 }, { id: "b", name: "FalsePositive", step: 2 }], all: { name: "All cases", over: 2000, cases: [1750 - wrong, 250 + wrong] }, running: 0, periods: [], changes: [], values: [value("“Travel”", [1000 - wrong, wrong]), value("“Mail”", [750, 250])], told: [[0, 1]], together: [], tooLong: null }) as unknown as EndBoard;
    expect(strongInShort(board(730))).toEqual([false, true]);
    expect(strongInShort(board(600))).toEqual([false, false]);
  });
});
