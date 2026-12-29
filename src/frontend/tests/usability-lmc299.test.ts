// Round LM-C299: times run on in digits, when a record was made, books closed month by month, and cases with steps in the file that nobody has done yet.
import { afterEach, describe, expect, it } from "vitest";
import { caseColumnSlices, ROWS_COUNT } from "../src/case-columns";
import { standingWords, type StepStanding } from "../src/case-worth";
import { undoneRowsText } from "../src/components/UntimedRowsNotice";
import { guessedCaseBeside } from "../src/csv-case-join";
import { dashedDate, milestoneColumns } from "../src/csv-milestones";
import { endBoardSentences, type EndBoard } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { caseEndings } from "../src/open-cases";
import { overdueRows, stillOpenIn } from "../src/overdue-rows";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { openByRows, showStillOpen, shownStillOpen } from "../src/still-open";
import { turnedDownSlices } from "../src/turned-down";
import type { Trace } from "../src/types";
import { windowWords } from "../src/week-times";

const DAY = 86_400_000, HOUR = DAY / 24, START = Date.UTC(2025, 0, 6, 8);
const digits = (time: number, length = 12) => new Date(time).toISOString().replace(/\D/g, "").slice(0, length), text = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const steps = (names: readonly string[], rows: readonly string[][]) => milestoneColumns(names, rows)?.dates.map((date) => `${date.name}${date.step ? "" : ` (${date.why})`}`) ?? null;

describe("round LM-C299: times run on in digits", () => {
  it("are read with their time of day", () => {
    expect(["202505222235", "20250522223507", "20250522", "202513222235", "202505222535", "2025052222"].map(dashedDate)).toEqual(["2025-05-22 22:35:00", "2025-05-22 22:35:07", "2025-05-22", null, null, null]);
  });
  const exams = (length: number) => Array.from({ length: 40 }, (_, id) => { const at = START + id * 7 * HOUR; return [String(7_000_000 + id), ["CT", "MRI"][id % 2], digits(at, length), digits(at + (30 + id % 5) * HOUR, length), id % 9 ? digits(at + 40 * HOUR, length) : ""]; });
  it("make the steps of a list of exams", () => {
    for (const length of [12, 14]) expect(steps(["ACCESSION_NO", "MODALITY", "ORDERED_DTTM", "ARRIVED_DTTM", "SIGNED_DTTM"], exams(length))).toEqual(["ORDERED_DTTM", "ARRIVED_DTTM", "SIGNED_DTTM"]);
  });
  it("are not numbers made of the day and a count", () => {
    const numbered = exams(14).map((row, id) => [...row, `${row[2].slice(0, 8)}${String(id % 30 + 1).padStart(4, "0")}`]);
    expect(steps(["ACCESSION_NO", "MODALITY", "ORDERED_DTTM", "ARRIVED_DTTM", "SIGNED_DTTM", "BATCH"], numbered)).toEqual(["ORDERED_DTTM", "ARRIVED_DTTM", "SIGNED_DTTM"]);
  });
});

describe("round LM-C299: a list of IT changes", () => {
  const names = ["number", "sys_created_on", "approval_set", "start_date", "end_date", "work_start", "work_end", "closed_at"];
  const rows = (approved: number) => Array.from({ length: 40 }, (_, id) => { const at = START + id * 9 * HOUR, own = [0, approved, approved + 48, approved + 50, approved + 48.2, approved + 49, approved + 90]; return [`CHG${30_000 + id}`, ...own.map((hours) => text(at + hours * HOUR))]; });
  it("begins when the change was made, and has the hours planned as a plan beside those worked", () => {
    expect(steps(names, rows(30))).toEqual(["sys_created_on", "approval_set", "start_date (plan)", "end_date (plan)", "work_start", "work_end", "closed_at"]);
  });
  it("keeps the system's date apart where the next one is the same moment, or comes before", () => {
    expect(steps(names, rows(0.01))?.[0]).toBe("sys_created_on (system)");
    expect(steps(names, rows(-30))?.[0]).toBe("sys_created_on (system)");
    // Of one record in eight that was only entered afterwards.
    const late = rows(-30);
    expect(steps(names, rows(30).map((row, at) => at % 8 ? row : late[at]))?.[0]).toBe("sys_created_on (system)");
  });
  it("has start and end as steps where nothing says when the work was done", () => {
    const without = (row: readonly string[]) => row.filter((_, at) => at !== 5 && at !== 6);
    expect(steps(without(names), rows(30).map(without))).toEqual(["sys_created_on", "approval_set", "start_date", "end_date", "closed_at"]);
  });
});

describe("round LM-C299: books closed month by month", () => {
  const TASKS = ["Accruals", "Bank reconciliation", "Fixed assets", "Management review"], names = ["Entity", "Period", "Task", "Preparer", "Completed"];
  const rows = ["Germany", "France", "Brazil", "Poland", "Japan", "India"].flatMap((entity, place) => Array.from({ length: 11 }, (_, month) => TASKS.map((task, at) => [entity, `2025-${String(month + 1).padStart(2, "0")}`, task, ["Kim", "Costa"][place % 2], text(Date.UTC(2025, month + 1, 2 + at, 9))])).flat());
  const file = new File([[names, ...rows].map((row) => row.join(",")).join("\n")], "close.csv"), roles = { caseColumn: "Entity", activityColumn: "Task", resourceColumn: "Preparer" };
  it("are a case for each month of each company", async () => {
    expect(await guessedCaseBeside(file, ",", names, rows.slice(0, 200), roles, { time: "Completed" } as never)).toBe("Period");
  });
  it("but the month beside a case that lasts for months parts nothing", async () => {
    const long = Array.from({ length: 30 }, (_, id) => ["Asked", "Checked", "Approved", "Paid", "Closed"].map((task, at) => [`C${id}`, `2025-${String(id % 6 + at + 1).padStart(2, "0")}`, task, "Kim", text(Date.UTC(2025, id % 6 + at, 3))])).flat();
    expect(await guessedCaseBeside(new File([[names, ...long].map((row) => row.join(",")).join("\n")], "long.csv"), ",", names, long, roles, { time: "Completed" } as never)).toBeNull();
  });
});

describe("round LM-C299: steps in the file that nobody has done yet", () => {
  afterEach(() => showStillOpen(null));
  const roles = { caseColumn: "No", activityColumn: "Action", timestampColumn: "Closed on" }, end = START + 200 * DAY, ACTIONS = ["Contain", "Analyse", "Correct"];
  /** Cases of three steps, ten days apart; every sixth has its last one still open. */
  const isOpen = (id: number) => id % 6 === 0, planned = (id: number, at: number) => START + (id + 10 * at + 2) * DAY;
  const file = (status: string | null, due = "Due date") => new File([[`No,Action,${status ?? "Note"},Closed on,${due}`, ...Array.from({ length: 60 }, (_, id) => ACTIONS.map((action, at) => { const open = isOpen(id) && at === 2; return `N${id},${action},${status ? open ? "Open" : "Closed" : ""},${open ? "" : text(START + (id + 10 * at) * DAY)},${text(planned(id, at)).slice(0, 10)}`; })).flat()].join("\n")], "actions.csv");
  const traces = Array.from({ length: 60 }, (_, id) => ({ case_id: `N${id}`, attributes: {}, events: ACTIONS.flatMap((_, activity) => isOpen(id) && activity === 2 ? [] : [{ activity, resource: null, timestamp: new Date(START + (id + 10 * activity) * DAY).toISOString(), attributes: {} }]) })) as unknown as Trace[];
  const open = Array.from({ length: 60 }, (_, id) => id).filter(isOpen).map((id) => `N${id}`);

  it("are found by the status of the steps, or by a planned day", async () => {
    expect(await stillOpenIn(file("Status"), ",", roles, UTC_CLOCK, end)).toEqual({ ids: open, until: open.map(() => null), end, rows: open.length });
    expect((await stillOpenIn(file("Status", "Seen on"), ",", roles, UTC_CLOCK, end))?.ids).toEqual(open);
    const byDay = await stillOpenIn(file(null), ",", roles, UTC_CLOCK, end);
    expect(byDay?.ids).toEqual(open);
    expect(byDay?.until[1]).toBe((Math.floor(planned(6, 2) / DAY) + 1) * DAY - 1);
    expect(await stillOpenIn(file(null, "Seen on"), ",", roles, UTC_CLOCK, end)).toBeNull();
    // The notice of what is overdue reads the same rows.
    expect((await overdueRows(file("Status"), ",", roles, UTC_CLOCK, end))?.tasks).toBe(open.length);
  });

  it("keep their cases running, however long ago their last step was", async () => {
    const before = caseEndings(traces, ACTIONS);
    expect(before.stopped?.ids.length).toBeGreaterThan(5);
    showStillOpen(await stillOpenIn(file("Status"), ",", roles, UTC_CLOCK, end));
    const after = caseEndings(traces, ACTIONS);
    expect(after.stopped).toBeNull();
    expect(after.open?.end).toMatchObject({ ids: open, openRows: open.length, steps: [] });
    expect(after.open?.end?.unended).toBeUndefined();
  });

  it("say nothing of a later export, nor of a case that went on after the day planned", () => {
    showStillOpen({ ids: ["A", "B"], until: [null, 50], end: 100 });
    expect([...openByRows(["A", "B", "C"], (index) => [90, 40, 10][index], 100)!]).toEqual([1, 1, 0]);
    expect([...openByRows(["A", "B"], () => 60, 100)!]).toEqual([1, 0]);
    expect(openByRows(["B"], () => 60, 100)).toBeNull();
    expect(openByRows(["A"], () => 90, 101)).toBeNull();
    const now = shownStillOpen();
    showStillOpen({ ids: ["A", "B"], until: [null, 50], end: 100 });
    expect(shownStillOpen()).toBe(now);
  });
});

describe("round LM-C299: how many rows a step was put together of", () => {
  it("is the app's own count, and no kind of case", () => {
    const traces = Array.from({ length: 12 }, (_, id) => ({ case_id: `C${id}`, attributes: {}, events: [0, 1].map((activity) => ({ activity, resource: null, timestamp: new Date(START + (id + activity) * DAY).toISOString(), attributes: { [ROWS_COUNT]: String(1 + id % 2), "items (count)": String(1 + id % 2) } })) })) as unknown as Trace[];
    expect([...wholly(caseColumnSlices(traces)).values()].map(({ label }) => label)).toEqual(["items (count)"]);
  });
});

describe("round LM-C299: words that said the wrong thing", () => {
  it("name days in the middle of a month by their dates", () => {
    const words = (from: number, length: number) => windowWords({ unit: "month", from, length });
    expect([words(0, 4), words(1, 4), words(1, 1), words(9, 2), words(26, 4), words(27, 4), words(29, 4)]).toEqual(["in the first 4 days of a month", "from the 2nd to the 5th of a month", "on the 2nd of a month", "on the 10th or 11th of a month",
      "4 to 1 days before the last of a month", "in the last 4 days of a month", "in the last 2 days of a month or the first 2 days of the next"]);
  });
  it("say of cases with steps nobody has done yet that they have them", () => {
    const row = (more: Partial<StepStanding>) => ({ activity: "Contain", cases: [0, 1, 2, 3], since: [], long: 0, median: 1, max: 1, worth: null, ...more }) as StepStanding;
    expect(standingWords([row({ undone: 4 })])).toBe("have steps in the file that nobody has done yet");
    expect(standingWords([row({ undone: 2, ongoing: 2 })])).toBe("have steps in the file that nobody has done yet, or are at a step that has not ended");
    expect(standingWords([row({ undone: 1, ongoing: 1 })])).toBe("have steps in the file that nobody has done yet, are at a step that has not ended, or have got no further than one most cases go on from,");
    expect(standingWords([row({ ongoing: 3 })])).toBe("are at a step that has not ended, or have got no further than one most cases go on from,");
  });
  it("ask for no time of a step that is still to be done", () => {
    const open = { ids: ["A", "B"], until: [null, null], end: 1 };
    expect(undoneRowsText(3, { ...open, rows: 3 })).toBe(" Nobody has done these steps yet: their 2 cases count as still running.");
    expect(undoneRowsText(5, { ...open, rows: 3 })).toBe(" Nobody has done 3 of them yet: the 2 cases count as still running. Correct the times of the others in the file to include them.");
    expect(undoneRowsText(3, open)).toBeNull();
    expect(undoneRowsText(3, null)).toBeNull();
  });
  it("tell what comes before the closing step where two steps are done in either order", () => {
    const names = ["Created", "Approved", "Work", "Closed"], end = (step: number, alike?: number[]) => ({ id: `ends:${names[step]}`, name: names[step], step, ...(alike && { alike }) });
    const board = (running: boolean) => ({ ends: [end(2, [1, 2]), end(0)], all: { name: "All cases", over: 200, cases: [190, 10] }, running, periods: [], changes: [], values: [], told: [], together: [], closing: "Closed" }) as unknown as EndBoard;
    expect(endBoardSentences(board(false), names).map(plainText)).toEqual(["95% of the cases come to “Closed” from “Approved” and “Work”, and 5% from “Created”."]);
    expect(endBoardSentences(board(true), names).map(plainText)).toEqual(["Of the cases that are over, 95% come to “Closed” from “Approved” and “Work”, and 5% from “Created”."]);
  });
  it("let nobody wait for a patient who did not come", () => {
    const exam = (id: number, came: boolean) => ({ case_id: `C${id}`, attributes: {}, events: [0, 1, 2].slice(0, came ? 3 : 2).map((activity) => ({ activity, resource: null, timestamp: new Date(START + (id + activity) * DAY).toISOString(), attributes: { STATUS: came ? "COMPLETE" : "NO SHOW" } })) }) as unknown as Trace;
    const traces = Array.from({ length: 100 }, (_, id) => exam(id, id % 5 > 0));
    expect([...wholly(turnedDownSlices(traces))!].reduce((sum, over) => sum + over, 0)).toBe(20);
  });
});

describe("round LM-C299: a change of nearly all cases", () => {
  it("is told once, not again of those with the state nearly all of them have", () => {
    let seed = 299; const dice = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647, names = ["Created", "Work", "Closed"];
    const traces = Array.from({ length: 1200 }, (_, id) => {
      const at = START + id * 6.5 * HOUR, state = dice() < 0.91 ? "Closed" : "Archived", own = (at < Date.UTC(2025, 6, 1) ? 9 : state === "Closed" ? 5 : 9) + 3 * dice();
      return { case_id: `C${id}`, attributes: { state }, events: [0, 0.6 * own, own].map((after, activity) => ({ activity, resource: null, timestamp: new Date(at + after * DAY).toISOString(), attributes: {} })) } as unknown as Trace;
    });
    const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: 1200, start_count: at ? 0 : 1200, end_count: at === 2 ? 1200 : 0 })), edges: [{ source: 0, target: 1, count: 1200 }, { source: 1, target: 2, count: 1200 }], trace_count: 1200, event_count: 3600, variants: [{ count: 1200, activities: [0, 1, 2] }], resources: null };
    const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
    const lines = reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])).filter((line) => /^Since Jul/.test(line));
    expect(lines).toEqual([expect.stringMatching(/^Since Jul 2025 cases take \d\.\d days less/)]);
    expect(lines[0]).not.toContain("state");
  });
});
