// Round QO: a copy of the log to share, the cases most like one of them, split steps named by what is around them, newer events held against the log.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TransformationHub, WITH_EVERY_SETTING } from "../src/components/TransformationHub";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseSpanSlices } from "../src/case-groups";
import { alikeFacts, alikeSlices, apartFrom, askedCase, CommonSteps, endingWords, firstToAsk } from "../src/like-case";
import { isSharedCopy } from "../src/log-csv";
import { logCasesSlices } from "../src/over-time";
import { continued, newerCases, newerColumns, newerOddities, oddityWords } from "../src/newer-events";
import { copyProfileSlices, keyCsv, movedTime, proposedPlan, rarePathCases, rounded, sharedCopySlices, shownInCopy, stillNamed } from "../src/share-copy";
import { wholly } from "../src/slices";
import { renamedLog, splitNames, type SplitRow } from "../src/split-names";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8);
const STEPS = ["Received", "Checked", "Approved", "Paid", "Rejected", "Reminder"];
const trace = (id: string, path: number[], day = 0, attributes?: Trace["attributes"], who = "Ann"): Trace => ({ case_id: id, attributes, events: path.map((activity, at) => ({ activity, timestamp: new Date(START + (day + at) * DAY).toISOString(), resource: who })) });

describe("a copy to share", () => {
  const people = ["Ann Berg", "Ben Kohl", "Cem Oral"];
  const traces = Array.from({ length: 40 }, (_, at) => trace(`INV-${7000 + at}`, at === 7 ? [0, 1, 4] : [0, 1, 2, 3], at, { region: at === 3 ? "Atlantis" : ["North", "South"][at % 2], amount: String(100 + at * 13), email: `a${at}@example.com` }, people[at % 3]));
  const profile = wholly(copyProfileSlices(traces, STEPS)), plan = proposedPlan(profile, -28), copy = wholly(sharedCopySlices(traces, STEPS, null, profile, plan)), text = JSON.stringify([...copy.traces]);
  it("has no name, no case number and no address in it, and the same steps", () => {
    for (const said of ["INV-70", "Ann Berg", "Ben Kohl", "@example.com", "Atlantis"]) expect(text, said).not.toContain(said);
    expect(copy.traces).toHaveLength(40);
    expect(copy.traces[7].events.map(({ activity }) => copy.activityNames[activity])).toEqual(["Received", "Checked", "Rejected"]);
    // The same person is the same number everywhere.
    expect(copy.traces[0].events[0].resource).toBe(copy.traces[3].events[1].resource);
    expect(copy.traces[0].events[0].resource).not.toBe(copy.traces[1].events[0].resource);
  });
  it("keeps every duration, moved by whole weeks", () => {
    const moved = Date.parse(traces[5].events[0].timestamp) - Date.parse(copy.traces[5].events[0].timestamp);
    expect(moved).toBe(28 * DAY);
    expect(Date.parse(copy.traces[5].events[3].timestamp) - Date.parse(copy.traces[5].events[0].timestamp)).toBe(3 * DAY);
    expect(new Date(copy.traces[5].events[0].timestamp).getUTCDay()).toBe(new Date(traces[5].events[0].timestamp).getUTCDay());
  });
  it("comes with a key that leads back", () => {
    const key = keyCsv(copy.key), first = copy.traces[0].case_id;
    expect(key).toContain("28 days earlier");
    expect(key).toMatch(new RegExp(`INV-7000,"?${first}"?`));
  });
  it("tells how many cases can be known by their path", () => {
    expect(rarePathCases(profile)).toBe(1);
    expect(wholly(sharedCopySlices(traces, STEPS, null, profile, { ...plan, commonPathsOnly: true })).traces).toHaveLength(39);
  });
  it("shows before it is made what each column becomes", () => {
    const shown = profile.columns.map((column) => shownInCopy(column, plan, profile));
    expect(shown.join(" ")).not.toMatch(/INV-|Berg|Kohl|@/);
    expect(stillNamed(profile, plan, STEPS)).toEqual([]);
  });
  it("rounds amounts and moves times in the writing they have", () => {
    expect([rounded("391.78"), rounded("217000.00")]).toEqual(["390", "220000"]);
    expect(movedTime("2025-03-03 08:15:00", -7)).toBe("2025-02-24 08:15:00");
  });
  it("is known by its name, so that nobody is asked to compare it with the log it was made of", () => {
    expect([isSharedCopy("claims - to share.csv"), isSharedCopy("claims.csv")]).toEqual([true, false]);
  });
});

/** The longest common order of two rows, the slow way. */
function slowly(a: readonly number[], b: readonly number[]): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (const step of a) { let corner = 0; for (let at = 1; at <= b.length; at++) { const up = row[at]; row[at] = step === b[at - 1] ? corner + 1 : Math.max(up, row[at - 1]); corner = up; } }
  return row[b.length];
}

describe("cases like one of them", () => {
  it("counts the steps two cases have in common in the same order", () => {
    let seed = 7;
    const next = (to: number) => { seed = (seed * 48271) % 2147483647; return seed % to; };
    for (const length of [1, 5, 31, 32, 33, 64, 90, 130]) for (let time = 0; time < 12; time++) {
      const a = Array.from({ length }, () => next(5)), b = Array.from({ length: 1 + next(120) }, () => next(6)), common = new CommonSteps(a), told: number[] = [];
      expect(common.with(b, 0, b.length)).toBe(slowly(a, b));
      common.with(b, 0, b.length, (_, both) => told.push(both));
      expect(told).toEqual(b.map((_, at) => slowly(a, b.slice(0, at + 1))));
    }
  });
  const traces = [
    trace("A", [0, 1, 2, 3], 0), trace("B", [0, 1, 2, 3], 9), trace("C", [0, 1, 2, 3], 2), trace("D", [0, 1, 5, 2, 3], 3), trace("E", [0, 1, 4], 4),
    ...Array.from({ length: 30 }, (_, at) => trace(`F${at}`, [0, 1, 2, 3], 20 + at)), trace("Z", [0, 1], 53),
  ];
  const cases = wholly(logCasesSlices(traces, STEPS)), spans = wholly(caseSpanSlices(cases.table, calendarSeconds));
  it("names the same way first, of those the nearest in time, and says what sets the others apart", () => {
    const found = wholly(alikeSlices(cases, 0));
    expect(found.running).toBe(false);
    expect(found.cases.slice(0, 2).map(({ index }) => traces[index].case_id)).toEqual(["C", "B"]);
    expect(found.same).toBe(32);
    const other = found.cases.find(({ index }) => traces[index].case_id === "D")!;
    expect(other.alike).toBeCloseTo(8 / 9);
    expect(apartFrom(cases.table, 0, other)).toEqual({ without: [], also: ["Reminder"] });
    // A case that still runs tells nothing of how such cases end.
    expect(found.cases.some(({ index }) => traces[index].case_id === "Z")).toBe(false);
    const facts = alikeFacts(cases, spans.seconds, found);
    expect(facts.median).toBe(3 * 86400);
    expect(facts.ends[0]).toEqual({ step: "Paid", cases: 33 });
  });
  it("tells of a case still running what came next in those that had come as far", () => {
    const last = traces.length - 1, found = wholly(alikeSlices(cases, last)), facts = alikeFacts(cases, spans.seconds, found);
    expect(found.running).toBe(true);
    expect(found.same).toBe(35);
    expect(facts.next.map(({ step, cases }) => [step, cases]).sort((a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0])))).toEqual([["Approved", 33], ["Rejected", 1], ["Reminder", 1]]);
    expect(facts.median).toBe(2 * 86400);
  });
  it("finds a case however it is typed", () => {
    expect(askedCase(["CLM-1", "CLM-12", "X"], " clm-1 ").index).toBe(0);
    expect(askedCase(["CLM-1", "CLM-12", "X"], "clm").holding).toEqual(["CLM-1", "CLM-12"]);
    expect(askedCase(["CLM-1", "CLM-12", "X"], "12").index).toBe(1);
    expect(askedCase(["CLM-1"], "nothing")).toEqual({ index: -1, holding: [] });
    expect(traces[firstToAsk(cases, spans.seconds)].case_id).toBe("D");
  });
  it("puts endings in words", () => {
    expect(endingWords([{ step: "Paid", cases: 61 }, { step: "Rejected", cases: 3 }])).toBe("“Paid” (61) or “Rejected” (3)");
    expect(endingWords([{ step: "", cases: 2 }], "nothing more")).toBe("nothing more (2)");
  });
});

describe("steps of one name told apart", () => {
  const rows = (cases: string[][][]): SplitRow[] => cases.flatMap((steps, case_index) => steps.map(([input, output = input], event_index) => ({ case_index, event_index, input, output })));
  it("are named by what is around them", () => {
    const { names, steps } = splitNames(rows([[["Received"], ["Checked", "Checked_0"], ["Paid"]], [["Received"], ["Checked", "Checked_0"], ["Returned"], ["Checked", "Checked_1"], ["Paid"]]]));
    expect([...names]).toEqual([["Checked_0", "Checked (after Received)"], ["Checked_1", "Checked (after Returned)"]]);
    expect(steps[0].places.map(({ events }) => events)).toEqual([2, 1]);
  });
  it("by the step after them where those before are the same, and keep their numbers where neither tells", () => {
    expect([...splitNames(rows([[["A"], ["B", "B_0"], ["C"]], [["A"], ["B", "B_1"], ["D"]]])).names.values()]).toEqual(["B (before C)", "B (before D)"]);
    expect(splitNames(rows([[["A"], ["B", "B_0"], ["C"]], [["A"], ["B", "B_1"], ["C"]]])).names.size).toBe(0);
    // The first cases of a big log know one of the places alone.
    expect(splitNames(rows([[["B", "B_0"], ["C"]]])).names.size).toBe(0);
  });
  it("are renamed in the log, and nothing else is", async () => {
    const names = new Map([["B_1", "B (after A)"], ["B_10", 'B (after "C", D)']]);
    expect(await (await renamedLog(new Blob(["id,step,note\nB_1x,B_1,no\n1,B_10,B_1 it is\n"], { type: "text/csv" }), names, "step")).text()).toBe('id,step,note\nB_1x,B (after A),no\n1,"B (after ""C"", D)",B_1 it is\n');
    const xes = await renamedLog(new Blob(['<event><string key="concept:name" value="B_1"/><string key="note" value="B_1"/></event>']), names, "concept:name");
    expect(await xes.text()).toBe('<event><string key="concept:name" value="B (after A)"/><string key="note" value="B_1"/></event>');
    const many = Array.from({ length: 90_000 }, (_, at) => `${at},B_${at % 2 ? 10 : 1},x\n`).join("");
    expect(await (await renamedLog(new Blob([many], { type: "text/csv" }), names, "step")).text()).not.toMatch(/B_1/);
  });
});

describe("newer events against the log", () => {
  const data = { activities: STEPS.slice(0, 5).map((name, id) => ({ id, name, start_count: id ? 0 : 3 })), edges: [[0, 1], [1, 2], [2, 3], [1, 4]].map(([source, target]) => ({ source, target, count: 3 })) } as unknown as MineraExport;
  const table = (rows: string[]) => ({ name: "new.csv", names: ["no", "what", "when"], rows: rows.map((row) => row.split(",")) });
  const columns = { caseColumn: "no", activityColumn: "what", timestampColumn: "when" };
  it("go on where the log left a case, and name what no case of it does", () => {
    const newer = newerCases(table(["1,Approved,05.03.2025 10:00", "1,Paid,06.03.2025 10:00", "9,Paid,20.03.2025 10:00", "9,Received,21.03.2025 10:00", "9,Escalated,22.03.2025 10:00", "8,Received,20.03.2025 09:00"]), columns);
    const found = newerOddities(newer, data, [trace("1", [0, 1])]);
    expect(found.known).toBe(1);
    expect(found.odd.map(({ id, oddities }) => [id, oddities.map(oddityWords)])).toEqual([["9", ["begins with “Paid”", "“Received” straight after “Paid”", "“Escalated”, a step this log does not have"]]]);
  });
  it("are read in the order of their times, whichever way up the file is", () => {
    expect(newerCases(table(["1,Paid,2025-03-06", "1,Approved,2025-03-05", "1,Checked,2025-03-05"]), columns)[0].steps).toEqual(["Checked", "Approved", "Paid"]);
  });
  it("counts steps both files have once", () => {
    expect(continued(["Received", "Checked"], ["Checked", "Approved"])).toEqual({ steps: ["Received", "Checked", "Approved"], from: 2 });
    expect(continued(["Received", "Checked"], ["Received", "Checked", "Approved"]).steps).toEqual(["Received", "Checked", "Approved"]);
    expect(continued(["Received"], ["Checked"]).steps).toEqual(["Received", "Checked"]);
  });
  it("are read by the columns of the open log, or by what they hold", () => {
    expect(newerColumns(table(["1,Paid,2025-03-06"]), columns)).toEqual(columns);
    const other = { name: "b.csv", names: ["case_id", "activity", "timestamp"], rows: [["1", "Paid", "2025-03-06 10:00"], ["1", "Sent", "2025-03-07 10:00"], ["2", "Paid", "2025-03-08 10:00"]] };
    expect(newerColumns(other, columns)).toEqual({ caseColumn: "case_id", activityColumn: "activity", timestampColumn: "timestamp" });
  });
});

describe("Transform", () => {
  const hub = (initialAim?: string) => renderToStaticMarkup(createElement(TransformationHub, { data: { dataset: "a.csv", trace_count: 3, event_count: 9, variants: [], activities: [], edges: [] } as unknown as MineraExport, available: true, mining: false, onOpenTransformed: () => {}, onAddFiles: () => {}, initialAim }));
  it("does not ask again what was chosen, and heads the page with it", () => {
    for (const title of ["What comes next in each case", "One case for each path", "Which cases waited, and when", "Which event refers to which", "Steps that took far longer than usual"]) {
      const html = hub(title);
      expect(html, title).toContain(`<h2>${title}</h2>`);
      expect(html, title).not.toMatch(/What do you want to (do|make|see)\?/);
    }
  });
  it("has every method with all its settings below, folded", () => {
    const html = hub();
    for (const { title } of WITH_EVERY_SETTING) { expect(html).toContain(title); expect(hub(title), title).toContain("Everything you can make"); }
    expect(hub("Event streams with every method")).toContain("What do you want to do?");
  });
  it("opens the log and another file as one without a table of pairs", () => {
    const html = hub("This log and another file as one");
    expect(html).toContain("Choose files");
    expect(html).not.toContain("relation");
  });
});
