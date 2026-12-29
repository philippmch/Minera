// Round LM-C297: steps past their day that nobody has done, the tab's name, Back to where one was reading, and views on paper.
import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { overdueRowsText } from "../src/components/UntimedRowsNotice";
import { lonelyCases } from "../src/csv-guess-rows";
import { withoutHeldUp, type HeldUp } from "../src/held-up";
import type { LogChanges } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { overdueCases, overdueSentence, overdueSlices } from "../src/overdue";
import { overdueRows } from "../src/overdue-rows";
import { overdueTaskSlices, taskStepsText } from "../src/overdue-tasks";
import { logCasesSlices } from "../src/over-time";
import { pageTitle } from "../src/page-title";
import { liesDown, showWhole } from "../src/print-page";
import { repeatsBySlices } from "../src/repeats-by-kind";
import { backAt } from "../src/scroll-back";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
const DAY = 86_400_000, START = Date.UTC(2025, 0, 6), iso = (time: number) => new Date(time).toISOString(), day = (time: number) => iso(time).slice(0, 10);

describe("round LM-C297: the tab's name", () => {
  it("has the log first, then the view, and what is being worked out", () => {
    expect(pageTitle({ log: null, view: null, busy: null })).toBe("Minera");
    expect(pageTitle({ log: "repairs.csv", view: "Timing", busy: null })).toBe("repairs.csv · Timing – Minera");
    expect(pageTitle({ log: "repairs.csv", view: "Timing", busy: "Opening claims.csv…" })).toBe("Opening claims.csv… – Minera");
    expect(pageTitle({ log: "x".repeat(80), view: null, busy: null })).toBe(`${"x".repeat(59)}… – Minera`);
  });
});

describe("round LM-C297: Back to where one was", () => {
  const page = () => { const own = { height: 300, at: 0, time: 0, went: [] as number[] }; return { own, page: { height: () => own.height, at: () => own.at, now: () => own.time, go: (down: number) => { own.went.push(down); own.at = down; } } }; };
  it("waits for the page to be long enough, and follows it while it grows", () => {
    const { own, page: shown } = page(), look = backAt(shown, 1500, 4000);
    expect(look()).toBe(true); expect(own.went).toEqual([]);
    own.time = 500; own.height = 2400; expect(look()).toBe(true); expect(own.went).toEqual([1500]);
    // Something above was drawn: the browser moved what is shown.
    own.time = 700; own.height = 2700; own.at = 1200; expect(look()).toBe(true); expect(own.at).toBe(1500);
    own.time = 1500; expect(look()).toBe(false);
  });
  it("leaves alone who has gone elsewhere since, and a page that stays short", () => {
    const one = page(), look = backAt(one.page, 1500, 4000);
    one.own.height = 2400; look(); one.own.at = 200; one.own.time = 100;
    expect(look()).toBe(false); expect(one.own.at).toBe(200);
    const two = page(), again = backAt(two.page, 1500, 4000);
    again(); two.own.time = 3000; expect(again()).toBe(true); two.own.time = 4100; expect(again()).toBe(false); expect(two.own.went).toEqual([]);
  });
});

describe("round LM-C297: a map on paper", () => {
  const map = (view: string, box: { x: number; y: number; width: number; height: number } | null) => { const own = { view }; return { own, drawing: { getAttribute: () => own.view, setAttribute: (_: string, value: string) => { own.view = value; }, getBBox: () => { if (!box) throw new Error("not on the screen"); return box; } } }; };
  it("is shown whole and then as it was", () => {
    const near = map("100 100 50 50", { x: 0, y: 10, width: 400, height: 900 }), hidden = map("0 0 5 5", null), empty = map("0 0 7 7", { x: 0, y: 0, width: 0, height: 0 }), back = showWhole([near.drawing, hidden.drawing, empty.drawing]);
    expect([near.own.view, hidden.own.view, empty.own.view]).toEqual(["-12 -2 424 924", "0 0 5 5", "0 0 7 7"]);
    back(); expect(near.own.view).toBe("100 100 50 50");
  });
  it("lies on its side where it is wide", () => {
    expect([map("0 0 900 300", null), map("0 0 300 900", null), map("0 0 330 300", null)].map(({ drawing }) => liesDown(drawing))).toEqual([true, false, false]);
    expect(liesDown(null)).toBe(false);
  });
});

/** Actions of a case, each due some days after it began; those of `late` cases are not done by the end, months after their day. */
const NAMES = ["Containment", "Corrective action"], LAST = START + 330 * DAY;
const actions = (late: number, { status = true, cancelled = false, starts = true } = {}) => Array.from({ length: 200 }, (_, id) => {
  const at = START + id * DAY, open = id < late, more = { Site: open && id % 5 ? "Leeds" : ["Bath", "York", "Hull"][id % 3] };
  const step = (activity: number, planned: number, took: number, undone: boolean) => ({ activity, resource: null, timestamp: iso(undone ? at : at + took * DAY), attributes: { ...more, "Due date": day(at + planned * DAY), ...(status ? { Status: undone ? cancelled ? "Cancelled" : "Open" : "Done" } : {}), ...(starts && !undone ? { start_timestamp: iso(at) } : {}) } });
  return { case_id: `A${id}`, attributes: {}, events: [step(0, 5, 3, false), step(1, 30, 25, open)].sort((a, b) => a.timestamp < b.timestamp ? -1 : 1) } as unknown as Trace;
}).concat([{ case_id: "Z", attributes: {}, events: [{ activity: 0, resource: null, timestamp: iso(LAST), attributes: { Site: "York", ...(status ? { Status: "Open" } : {}), "Due date": day(LAST + 9 * DAY), ...(starts ? { start_timestamp: iso(LAST - DAY) } : {}) } }] } as unknown as Trace]);
const casesOf = (traces: Trace[], names = NAMES) => wholly(logCasesSlices(traces, names));

describe("round LM-C297: steps past their day that nobody has done", () => {
  it("are told with how many, since when, which and whose they are", () => {
    const cases = casesOf(actions(40)), [found, ...more] = wholly(overdueSlices(cases, [], []));
    expect(more).toEqual([]);
    expect(plainText(overdueSentence(found))).toMatch(/^40 steps of 40 cases are overdue as the log ends: their “Due date” has passed, typically \d+ days ago, and nobody has done them yet\. All are “Corrective action”\. 32 of these cases are cases with Site “Leeds”\.$/);
    expect(overdueCases(found)).toBe("cases with a step that is not done though its “Due date” has passed");
    // The one that waits longest first.
    expect(cases.table.ids[found.ids[0]]).toBe("A0");
  });
  it("are not those that were called off, a handful, or most of them", () => {
    const tasks = (traces: Trace[]) => wholly(overdueTaskSlices(casesOf(traces)));
    expect(tasks(actions(40))).toHaveLength(1);
    expect(tasks(actions(40, { cancelled: true }))).toEqual([]);
    expect(tasks(actions(4))).toEqual([]);
    expect(tasks(actions(180))).toEqual([]);
    // Where nothing says what is not done yet, the steps of the cases still running all have been.
    const bare = actions(0, { status: false, starts: false }).map((one, id) => id < 180 ? one : { ...one, events: one.events.slice(0, 1).map((event) => ({ ...event, timestamp: iso(LAST - (id - 179) * DAY / 2), attributes: { ...event.attributes, "Due date": day(START) } })) });
    expect(casesOf(bare).running.filter(Boolean).length).toBeGreaterThan(8);
    expect(tasks(bare)).toEqual([]);
  });
  it("name up to three steps", () => {
    const steps = (...many: number[]) => taskStepsText({ tasks: many.reduce((a, b) => a + b, 0), steps: many.map((tasks, at) => ({ name: "ABCDE"[at], tasks })) });
    expect([steps(9), steps(8, 1), steps(4, 3), steps(5, 4, 3, 2)]).toEqual([" All are “A”.", " Most are “A” (8).", " They are “A” (4) and “B” (3).", " The most are “A” (5), “B” (4) and “C” (3)."]);
  });
});

describe("round LM-C297: rows left out that are overdue", () => {
  const table = (word = "Open", planned = "Due date") => new File([["No,Action,Status,Closed on," + planned, ...Array.from({ length: 60 }, (_, id) => { const open = id % 6 === 0; return `N${id},${id % 4 ? "Fix" : "Check"},${open ? id === 0 ? "Cancelled" : word : "Closed"},${open ? "" : day(START + (id + 9) * DAY)},${day(START + (id === 54 ? 400 : id) * DAY)}`; })].join("\n")], "actions.csv");
  const roles = { caseColumn: "No", activityColumn: "Action", timestampColumn: "Closed on" }, end = START + 100 * DAY, of = (file: File, own = roles) => overdueRows(file, ",", own, UTC_CLOCK, end);
  it("are counted without what was cancelled and what is not due yet", async () => {
    const found = await of(table());
    expect(found).toMatchObject({ label: "Due date", tasks: 8, cases: ["N6", "N12", "N18", "N24", "N30", "N36", "N42", "N48"], steps: [{ name: "Fix", tasks: 4 }, { name: "Check", tasks: 4 }] });
    expect(overdueRowsText(found!)).toMatch(/^ 8 of them are overdue as the log ends: their “Due date” has passed, typically \d+ days ago, and nobody has done them yet\. They are “Fix” \(4\) and “Check” \(4\)\.$/);
  });
  it("are none without a planned day, or where the column is the time itself", async () => {
    expect(await of(table("Open", "Seen on"))).toBeNull();
    expect(await of(table(), { ...roles, timestampColumn: "Due date" })).toBeNull();
  });
});

describe("round LM-C297: the columns of a city's inspections", () => {
  const names = ["CAMIS", "DBA", "BORO", "INSPECTION DATE", "ACTION", "VIOLATION CODE", "SCORE", "RECORD DATE", "INSPECTION TYPE"];
  const rows = Array.from({ length: 400 }, (_, id) => [String(50_000_000 + (id * 7919) % 380), ["CITY DELI", "LUCKY CAFE", "UNCLE SAM GRILL"][id % 3], ["Bronx", "Queens"][id % 2], `${String(id * 5 % 12 + 1).padStart(2, "0")}/${String(id * 11 % 28 + 1).padStart(2, "0")}/2025`, id % 25 ? "Violations were cited in the following area(s)." : "Establishment Closed by DOHMH.", ["02G", "04L", "06C", "08A", "10F"][id % 5], String(id * 13 % 60), "12/12/2025", id >= 380 ? "Cycle Inspection / Re-inspection" : "Cycle Inspection / Initial Inspection"]);
  it("are the restaurant's number, though nothing calls it one", () => {
    expect(lonelyCases(names, rows)).toEqual([0]);
    // With a column that is called for a case, or codes of any length, nothing else is looked for.
    expect(lonelyCases(["CAMIS", "Case ID"], rows.map(([own], id) => [own, String(id % 9)]))).toEqual([]);
    expect(lonelyCases(["Text"], rows.map((_, id) => [`${"n".repeat(2 + id % 7)}${1000 + id}`]))).toEqual([]);
  });
  it("have the kind of the inspection as the step, not what nearly all of them came to", () => {
    const again = Array.from({ length: 100 }, (_, id) => [0, 1, 2].map((place) => { const row = [...rows[id]]; row[0] = String(50_000_000 + id); row[3] = `0${place * 2 + 1}/${String(id % 28 + 1).padStart(2, "0")}/2025`; row[4] = id % 25 || place ? rows[1][4] : rows[0][4]; row[8] = `Cycle Inspection / ${["Initial", "Re-", "Compliance"][place]} Inspection`; return row; })).flat();
    expect(guessedCsvRoles(names, again)).toMatchObject({ caseColumn: "CAMIS", activityColumn: "INSPECTION TYPE", timestampColumn: "INSPECTION DATE" });
  });
});

describe("round LM-C297: lines that only repeat another", () => {
  it("give no value as the reason for a repeat that the cases got after it", () => {
    const steps = ["Introduced", "Report", "Signed"], bills = (then: (id: number) => string) => Array.from({ length: 300 }, (_, id) => { const twice = id % 2 === 0; return { case_id: `B${id}`, attributes: {}, events: [[0, "House"], [1, then(id)], ...(twice ? [[1, "Senate"], [2, "Governor"]] : [])].map(([activity, Chamber], place) => ({ activity, resource: null, timestamp: iso(START + (id + place * 9) * DAY), attributes: { Chamber } })) } as unknown as Trace; });
    const by = (traces: Trace[]) => wholly(repeatsBySlices(casesOf(traces, steps).table, "Report", traces));
    expect(by(bills(() => "House"))?.label ?? null).not.toBe("Chamber “Governor”");
    expect(by(bills((id) => id % 2 ? "House" : "Governor"))?.label).toBe("Chamber “Governor”");
  });
  it("say of no cases that they are quicker where they are held up", () => {
    const held = [{ step: 1, label: "Site", value: "Leeds" }] as HeldUp[], group = (words: string) => ({ name: { words } }), part = (words: string, mean: [number, number], step = 1) => ({ group: group(words), mean, origins: [{ deed: { kind: "ends", step }, more: true, part: 0.5, of: 1 }] });
    const ends = (step: number, counts: [number, number]) => ({ deed: { kind: "ends", step }, group: group("cases with Site “Leeds”"), cases: [100, 100], held: counts });
    const changes = { parts: [part("cases with Site “Leeds”", [9, 5]), part("cases with Site “Leeds”", [5, 9]), part("cases with Site “Bath”", [9, 5]), part("cases with Site “Leeds”", [9, 5], 0)], ends: [ends(1, [0, 50]), ends(1, [50, 0]), ends(0, [0, 50])], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] } as unknown as LogChanges;
    const left = withoutHeldUp(changes, held);
    expect(left.parts).toEqual(changes.parts.slice(1)); expect(left.ends).toEqual(changes.ends!.slice(1));
    expect(withoutHeldUp(changes, [])).toBe(changes);
  });
});
