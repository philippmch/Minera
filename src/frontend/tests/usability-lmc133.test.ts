// Round LM-C133: exports of three dozen more programs, orders listed item by item, and Compare saying each thing once.
import { describe, expect, it } from "vitest";
import { caseAmountSlices } from "../src/case-amounts";
import { RUNNING } from "../src/case-target";
import { compareSlices, comparisonSentences } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { dayClocks, dayClocksText, fileWithDayClocks, hoursClock } from "../src/csv-day-clocks";
import { milestoneColumns, stepNames } from "../src/csv-milestones";
import { fileWithOldDates, oldDatesText } from "../src/csv-old-dates";
import { stepBeside } from "../src/csv-step-beside";
import { fileWithStepLinesTogether, sampledStepLines } from "../src/csv-step-lines";
import { fileWithStepTexts, stepTexts, stepTextsText } from "../src/csv-step-texts";
import { casesOfLogSlices } from "../src/flat-cases";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const file = (text: string, name = "log.csv") => new File([text], name, { type: "text/csv" });
const table = (lines: readonly (readonly (string | number)[])[]) => lines.map((line) => line.join(",")).join("\n") + "\n";
const text = (rows: readonly (readonly (string | number)[])[]) => rows.map((row) => row.map(String));
const day = (at: number) => `2025-03-${String(at % 28 + 1).padStart(2, "0")}`;

describe("hours written as decimals (round LM-C133)", () => {
  it.each([["8.25", false, "08:15"], ["13,75", false, "13:45"], ["24.00", false, "00:00"], ["8.30", true, "08:30"], ["8.75", true, null], ["25.10", false, null], ["825", false, null]] as const)("%s (minutes: %s) is %s", (value, minutes, as) => expect(hoursClock(value, minutes)).toBe(as));

  const names = ["Job", "Operation", "Clock In Date", "Clock In", "Clock Out", "Weight"];
  const rows = (parts: readonly string[]) => Array.from({ length: 24 }, (_, at) => [`J${at % 6}`, ["Saw", "Mill", "Deburr"][at % 3], day(at), `${7 + at % 9}.${parts[at % 4]}`, `${8 + at % 9}.${parts[(at + 1) % 4]}`, `${7 + at % 9}.25`]);
  it("are times of day in the columns that say so, quarters or minutes by what the column holds", async () => {
    expect(dayClocks(names, rows(["00", "25", "50", "75"]))!.hours).toEqual([{ at: 3, minutes: false }, { at: 4, minutes: false }]);
    expect(dayClocks(names, rows(["00", "15", "30", "45"]))!.hours).toEqual([{ at: 3, minutes: true }, { at: 4, minutes: true }]);
    const sample = table([names, ...rows(["00", "25", "50", "75"])]), made = await fileWithDayClocks(file(sample), sample, false);
    expect((await made!.text()).split("\n")[2]).toBe("J1,Mill,2025-03-02,08:15,09:30,8.25");
    expect(dayClocksText(made)).toContain("“8.25” is read as 08:15");
  });
});

describe("a time of day ahead of its date (round LM-C133)", () => {
  it("is turned round, with its zone", async () => {
    const sample = table([["Time", "Action type"], ...Array.from({ length: 12 }, (_, at) => [`${8 + at}:57:29 CET ${day(at)}`, "Run bot"])]), made = await fileWithOldDates(file(sample), sample, false);
    expect((await made!.text()).split("\n")[1]).toBe("2025-03-01 8:57:29 CET,Run bot");
    expect(oldDatesText(made)).toContain("time of day ahead of the date");
  });
});

describe("texts that name who did it (round LM-C133)", () => {
  const people = ["Tom Reiter", "Ines Falk", "Omar Said"];
  const log = (say: (step: string, who: string) => string) => table([["incident", "summary", "created_at", "agent"], ...Array.from({ length: 15 }, (_, id) => [
    [id, "Triggered through the API.", `${day(id)}T08:00:00Z`, "API"], ...["Notified", "Acknowledged", "Resolved"].map((step, at) => [id, say(step, people[(id + at) % 3]), `${day(id)}T09:${10 + at}:00Z`, people[(id + at) % 3]]),
  ]).flat()]);
  it("are read without the names, but not without what is always the same", async () => {
    const sample = log((step, who) => step === "Notified" ? `Notified ${who} by phone.` : `${step} by ${who}.`), made = await fileWithStepTexts(file(sample), sample, false);
    expect(stepTexts(made)).toMatchObject({ column: "summary (step)", texts: 10, steps: 4, persons: true });
    expect(new Set((await made!.text()).trim().split("\n").slice(1).map((line) => line.split(",")[2]))).toEqual(new Set(["Triggered through the API.", "Notified … by phone", "Acknowledged", "Resolved"]));
    expect(stepTextsText(made)).toContain("say 4 kinds of step and who did each");
  });
  it("and steps that name nobody stay as they are", async () => {
    const sample = log((step) => step);
    expect(await fileWithStepTexts(file(sample), sample, false)).toBeNull();
  });
});

describe("the columns of more programs (round LM-C133)", () => {
  it("calls Calendly's dates by what they are of", () => {
    expect(stepNames(["Start Date & Time", "End Date & Time", "Event Created Date & Time"])).toEqual(["Start Date", "End Date", "Event Created"]);
    expect(stepNames(["Picking Start Date/Time", "Picking End Date/Time", "Shipped Date and Time"])).toEqual(["Picking", "Picking", "Shipped"]);
  });
  it("calls the statuses a service lists by their names", () => {
    expect(stepNames(["attributes.status-timestamps.planned-at", "attributes.status-timestamps.plan-queueable-at"])).toEqual(["Planned", "Plan queueable"]);
  });
  it("knows the items of Oracle's workflow and the work objects of Pega", () => {
    const steps = ["START", "VALIDATE", "END"];
    expect(guessCsvRoles(["ITEM_TYPE", "ITEM_KEY", "ACTIVITY_LABEL", "END_DATE", "NOTIFICATION_ID"], text(Array.from({ length: 30 }, (_, at) => ["APINV", 700 + Math.floor(at / 3), steps[at % 3], `${day(at)} 08:00:00`, 9000 + at]))))
      .toMatchObject({ caseColumn: "ITEM_KEY", activityColumn: "ACTIVITY_LABEL" });
    expect(guessCsvRoles(["pzInsKey", "pxHistoryForReference", "pyMessageKey", "pxTimeCreated", "pxTaskName"], text(Array.from({ length: 30 }, (_, at) => [`H-${at}`, `W-${Math.floor(at / 3)}`, `Did ${steps[at % 3]}`, `${day(at)} 08:00:00`, "Review"]))))
      .toMatchObject({ caseColumn: "pxHistoryForReference", activityColumn: "pyMessageKey" });
  });
  it("takes no “payment” on every row for a person", () => {
    const rows = (who: (at: number) => string) => text(Array.from({ length: 30 }, (_, at) => [who(at), `tr_${Math.floor(at / 3)}`, ["Created", "Authorized", "Paid"][at % 3], `${day(at)} 08:00:00`])), names = ["resource", "case_id", "activity", "timestamp"];
    expect(guessCsvRoles(names, rows(() => "payment")).resourceColumn).toBeUndefined();
    expect(guessCsvRoles(names, rows((at) => ["Ines", "Tom"][at % 2])).resourceColumn).toBe("resource");
  });
  it("reads where a candidate was moved to, not that they were", () => {
    const steps = ["New", "1st Interview", "Offer", "Hire"], names = ["Submission Id", "Event", "Step", "By"];
    const rows = (event: (at: number) => string) => text(Array.from({ length: 40 }, (_, at) => [Math.floor(at / 4), event(at % 4), steps[at % 4], "Ines"]));
    expect(stepBeside(names, rows((at) => at ? "Moved to step" : "Created"), "Event", "Submission Id")).toBe("Step");
    expect(stepBeside(names, rows((at) => ["Applied", "Interviewed", "Offered", "Hired"][at]), "Event", "Submission Id")).not.toBe("Step");
  });
  it("reads a city's requests as asked for and closed, where most are closed", () => {
    const names = ["service_request_id", "status", "service_name", "requested_datetime", "updated_datetime", "address"];
    const rows = (status: string) => text(Array.from({ length: 30 }, (_, at) => [`R${at}`, status, ["Pothole", "Graffiti"][at % 2], `${day(at)}T08:00:00Z`, `2025-04-${String(at % 28 + 1).padStart(2, "0")}T08:00:00Z`, `${at} Main St`]));
    expect(milestoneColumns(names, rows("closed"))).toMatchObject({ caseColumn: "service_request_id", dates: [{ name: "requested_datetime", step: true }, { name: "updated_datetime", step: true }] });
    // Of those still open it is when they last changed: the step is how they stand, not that they were updated (round LM-C359).
    expect(milestoneColumns(names, rows("open"))?.dates.find(({ name }) => name === "updated_datetime")).toMatchObject({ step: true, status: "status" });
  });
});

describe("orders listed item by item (round LM-C133)", () => {
  const names = ["Order", "Step", "Date", "User", "Position", "Quantity"], steps = ["Ordered", "Received", "Invoiced"];
  const rows = text(Array.from({ length: 10 }, (_, id) => steps.flatMap((step, at) => Array.from({ length: 1 + id % 3 }, (_, item) => [4500 + id, step, day(id + at), "Ines", (item + 1) * 10, 5 + item]))).flat());
  const keys = ["Order", "Step", "Date", "User"];
  it("are known by the column that numbers the items", () => {
    expect(sampledStepLines(names, rows, keys)).toMatchObject({ item: "Position", sure: true, rows: rows.length, again: rows.length - 30 });
    // The same rows of days with no word of an item: they may as well be events of their own.
    expect(sampledStepLines(["Order", "Step", "Date", "User", "Remark", "Quantity"], rows, keys)).toMatchObject({ item: null, sure: false });
    expect(sampledStepLines(names, rows.filter((row) => row[4] === "10"), keys)).toBeNull();
  });
  it("become one step with the number of items and the sum of what they hold", async () => {
    const whole = file(table([names, ...rows])), made = await fileWithStepLinesTogether(whole, ",", { caseColumn: "Order", activityColumn: "Step", timestampColumn: "Date", resourceColumn: "User" }, whole);
    const [header, ...lines] = (await made.text()).trim().split("\n"), columns = header.split(",");
    expect(lines).toHaveLength(30);
    expect(columns).toContain("Position (count)");
    expect(columns).not.toContain("Position");
    const third = lines.find((line) => line.startsWith("4502,Ordered"))!.split(",");
    expect([third[columns.indexOf("Position (count)")], third[columns.indexOf("Quantity (total)")]]).toEqual(["3", "18"]);
  });
  it("and a plant's number is no amount", () => {
    const traces = rows.map((_, at) => ({ case_id: String(at), attributes: {}, events: [{ activity: 0, timestamp: `${day(at)}T08:00:00Z`, attributes: { Werk: String(1000 + at % 3 * 1000), Betrag: String(100.5 + at) } }] })) as unknown as Trace[];
    expect(wholly(caseAmountSlices(traces, ["Ordered"])).columns.map(({ label }) => label)).not.toContain("Werk");
  });
});

describe("Compare says each thing once (round LM-C133)", () => {
  const NAMES = ["Booked", "Examined", "Impression sent", "Crown received", "Treated", "Paid"], DAY = 86_400_000, words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
  const trace = (at: number, steps: readonly number[], kind: string) => ({ case_id: `P${at}`, attributes: { Kind: kind }, events: steps.map((activity, index) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 6) + at * 3_600_000 + index * DAY * (1 + at % 3)).toISOString(), attributes: { Kind: kind } })) }) as unknown as Trace;
  const compare = (traces: readonly Trace[], first: (at: number) => boolean, running: Uint8Array | null = null) =>
    wholly(compareSlices(wholly(casesOfLogSlices(traces, NAMES)), Uint8Array.from(traces, (_, at) => first(at) ? 1 : 2), calendarSeconds, [], null, null, [], running))!;
  const said = (traces: readonly Trace[], first: (at: number) => boolean) => {
    const compared = compare(traces, first);
    return comparisonSentences(compared, [{ short: "slow", words: "the slow cases" }, { short: "others", words: "the other cases" }], { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map(words);
  };
  it("names the steps only the cases of a kind go through with that kind", () => {
    const crown = (at: number) => at % 4 === 0 ? at % 8 === 0 || at % 12 === 4 : at % 10 === 1;
    const lines = said(Array.from({ length: 800 }, (_, at) => trace(at, crown(at) ? [0, 1, 2, 3, 4, 5] : [0, 1, 4, 5], crown(at) ? "Crown" : "Filling")), (at) => at % 4 === 0);
    expect(lines.filter((line) => line.includes("It is these that go through “Impression sent” and “Crown received”."))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("go through") && line.includes("Crown received"))).toHaveLength(1);
  });
  it("says nothing of a step the others have only not come to yet", () => {
    const open = (at: number) => at % 4 !== 0 && at % 10 === 1, traces = Array.from({ length: 800 }, (_, at) => trace(at, open(at) ? [0, 1, 4] : [0, 1, 4, 5], "Filling"));
    const running = Uint8Array.from(traces, (_, at) => open(at) ? RUNNING : 0);
    const paid = (from: Uint8Array | null) => compare(traces, (at) => at % 4 === 0, from).steps.find(({ step }) => step === 5)!.notable;
    expect([paid(null), paid(running)]).toEqual([true, false]);
  });
});
