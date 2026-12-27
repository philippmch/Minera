// Round OU: big logs of lenders, cabs, courts and others.
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns, readsAsDate } from "../src/attribute-breakdown";
import { changeTime, plainTime } from "../src/csv-activity-join";
import { guessCsvRoles } from "../src/csv-column-guess";
import { fileWithRowNumbers, rowColumnOf, rowsAreRides } from "../src/csv-each-row";
import { dateStepColumns, fileWithMilestoneSteps, fileWithNumberedSteps, stepNameOf, withMilestoneSteps, type MilestonePlan, type RowsAgain } from "../src/csv-milestones";
import { fileWithOldDates, oldDateColumns, oldDatesText } from "../src/csv-old-dates";
import { fileWithStepTexts } from "../src/csv-step-texts";
import { logClock } from "../src/log-clock";
import { addressColumns, domainOf, fileWithMailDomains, mailDomainsText } from "../src/mail-domains";
import { wholly } from "../src/slices";
import { stepDetailSlices } from "../src/step-details";
import { useHelpers, type HelperThread } from "../src/table-work";
import { helperAnswers } from "../src/table-jobs";
import type { Trace } from "../src/types";
import { hasMonths, weekUnits } from "../src/week-times";

/** Numbers below `most` in no order, the same each time. */
const drawn = (seed: number) => (most: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * most); };
const two = (value: number) => String(value).padStart(2, "0");

describe("a lender's months (round OU)", () => {
  const names = ["LOAN_IDENTIFIER", "MONTHLY_REPORTING_PERIOD", "SERVICER_NAME", "CURRENT_ACTUAL_UPB", "REMAINING_MONTHS", "MATURITY_DATE", "CURRENT_LOAN_DELINQUENCY_STATUS", "STATE"];
  const rows = Array.from({ length: 240 }, (_, at) => {
    const loan = Math.floor(at / 12), month = at % 12;
    return [`1000${loan * 7919}`, `${two(1 + month)}2024`, ["Coastal", "Lakeview", "Rocket"][loan % 3], `${200_000 - month * 731}.00`, `${340 - month}`, `${two(1 + loan % 12)}2053`, String(loan % 4 === 0 ? Math.max(0, month - 6) : 0), ["TX", "CA", "OH", "FL"][loan % 4]];
  });
  it("say when each row is of, and the loan's own months stay months", async () => {
    expect(oldDateColumns(names, rows)).toEqual([{ at: 1, kind: "month" }, { at: 5, kind: "other-month" }]);
    const file = new File([[names, ...rows].map((row) => row.join("|")).join("\n") + "\n"], "loans.txt"), text = await file.text();
    const written = await fileWithOldDates(file, text, false), lines = (await written!.text()).split("\n");
    expect(lines[1].split("|")).toEqual(["10000", "2024-01-01", "Coastal", "200000.00", "340", "2053-01", "0", "TX"]);
    expect(oldDatesText(written)).toBe("“MONTHLY_REPORTING_PERIOD” holds months, each read as its first day: “012024” is read as 2024-01-01.");
  });
  it("are left where a column has the day", () => {
    expect(oldDateColumns([...names, "Paid on"], rows.map((row, at) => [...row, `2024-03-${two(1 + at % 28)}`]))).toEqual([]);
    // A number of six digits under another name is none.
    expect(oldDateColumns(["Loan", "Amount"], rows.map((row) => [row[0], row[1]]))).toEqual([]);
  });
  it("the status is the step, not where the house stands or who collects", () => {
    const read = rows.map((row) => [row[0], `${row[1].slice(2)}-${row[1].slice(0, 2)}-01`, ...row.slice(2)]);
    expect(guessCsvRoles(names, read)).toMatchObject({ caseColumn: "LOAN_IDENTIFIER", activityColumn: "CURRENT_LOAN_DELINQUENCY_STATUS", timestampColumn: "MONTHLY_REPORTING_PERIOD" });
    // A state that says what became of the row is still a step.
    expect(guessCsvRoles(["ticket_id", "state", "updated"], rows.map((row, at) => [row[0], ["New", "In progress", "Closed"][at % 3], `2024-03-${two(1 + at % 28)} 10:00`]))).toMatchObject({ activityColumn: "state" });
  });
  it("a month alone is read as a date of the case", () => {
    expect(["2053-08", "2024-13", "2053-8"].map(readsAsDate)).toEqual([true, false, false]);
  });
  const traces = (attributes: (loan: number, month: number) => Record<string, string>, months = 12): Trace[] => Array.from({ length: 40 }, (_, loan) => ({ case_id: `L${loan}`, events: Array.from({ length: months }, (_, month) =>
    ({ activity: month === 6 && loan % 2 ? 1 : 0, timestamp: new Date(Date.UTC(2024, month, 1)).toISOString(), attributes: attributes(loan, month) })) })) as unknown as Trace[];
  it("codes are not told apart by what stays the same all through a case", () => {
    const names = ["0", "1"], servicer = traces((loan) => ({ SERVICER_NAME: ["Coastal", "Lakeview"][loan % 2] }));
    expect(wholly(stepDetailSlices(servicer, names))).toBeNull();
  });
  it("months left are told of no more than the age", () => {
    const own = (key: string, value: (month: number, loan: number) => number) => attributeBreakdowns(traces((loan, month) => ({ [key]: String(value(month, loan)) }))).some((entry) => entry.key === key && entry.values.length > 0);
    expect(own("MONTHS_LEFT", (month, loan) => 340 + loan - month)).toBe(own("AGE", (month, loan) => loan + month));
  });
  it("have no weekday", () => {
    const clock = logClock([]), monthly = Float64Array.from({ length: 400 }, (_, at) => Date.UTC(2024, at % 24, 1)), daily = Float64Array.from({ length: 400 }, (_, at) => Date.UTC(2024, 0, 1 + at));
    expect(weekUnits({ ends: monthly }, clock)).toEqual([]);
    expect(hasMonths({ ends: monthly })).toBe(false);
    expect(weekUnits({ ends: daily }, clock)).toEqual(["day"]);
    expect(hasMonths({ ends: daily })).toBe(true);
  });
});

describe("rows that are rides (round OU)", () => {
  const names = ["VendorID", "tpep_pickup_datetime", "tpep_dropoff_datetime", "PULocationID", "DOLocationID", "fare_amount"], draw = drawn(5);
  const rows = Array.from({ length: 200 }, (_, at) => { const from = Date.UTC(2024, 0, 1) + at * 47_000, to = from + (3 + draw(40)) * 61_000, text = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " "); return [String(1 + draw(2)), text(from), text(to), String(1 + draw(263)), String(1 + draw(263)), `${5 + draw(40)}.50`]; });
  const steps = ["tpep_pickup_datetime", "tpep_dropoff_datetime"];
  it("each is a case of its own", () => {
    expect(rowsAreRides(names, rows, steps, false)).toBe(true);
    expect(dateStepColumns(names, rows)).toMatchObject({ caseColumn: null, eachRow: true });
    expect(steps.map(stepNameOf)).toEqual(["Pickup", "Dropoff"]);
  });
  it("but not where a column calls them or the dates are others", () => {
    expect(rowsAreRides(["Booking ID", ...names], rows.map((row, at) => [`B${at >> 1}`, ...row]), steps, false)).toBe(false);
    expect(rowsAreRides(names.map((name) => name.replace("pickup", "created").replace("dropoff", "changed")), rows, ["tpep_created_datetime", "tpep_changed_datetime"], false)).toBe(false);
    expect(rowsAreRides(names, rows.map((row) => [row[0], row[2], row[1], ...row.slice(3)]), steps, false)).toBe(false);
  });
});

describe("a table with a row per step, by helpers (round OU)", () => {
  const thread = (): HelperThread => {
    const helper: HelperThread = { postMessage: (message) => { setTimeout(() => answers(message)); }, terminate: () => {}, onmessage: null, onerror: null, onmessageerror: null };
    const answers = helperAnswers((answer) => helper.onmessage?.({ data: answer } as MessageEvent));
    return helper;
  };
  afterEach(() => useHelpers(null));
  const plan = (column: string): MilestonePlan => ({ caseColumn: column, steps: ["Picked", "Dropped"], dayFirst: false, stepName: "Activity", timeName: "Timestamp" }) as MilestonePlan;
  const draw = drawn(11), lines = Array.from({ length: 70_000 }, (_, at) => at % 9_001 === 7 ? ",,," : at % 7_013 === 5 ? `2024-01-01 10:00:00,"a, ""b"""` : at % 501 === 3 ? ",,Ann,9" : `2024-0${1 + draw(9)}-01 1${draw(10)}:00:00,2024-0${1 + draw(9)}-01 12:00:00,${["Ann", "Bo"][draw(2)]},${draw(90)}.5`);
  const file = new File([`Picked,Dropped,Who,Fare\n${lines.join("\n")}\n`], "rides.csv");
  it("numbers the rows and writes their steps in one go, as one after the other", async () => {
    const numbered = await fileWithRowNumbers(file, ","), one: RowsAgain = { again: 0 }, both: RowsAgain = { again: 0 };
    expect(numbered.column).toBe(await rowColumnOf(file, ","));
    const text = await numbered.file.text(), rows = text.split("\n");
    expect(rows.slice(0, 3)).toEqual(["Picked,Dropped,Who,Fare,Row", `${lines[0]},Row 1`, `${lines[1]},Row 2`]);
    expect(rows[8]).toBe(",,,");
    expect(rows.at(-2)).toMatch(new RegExp(`Row ${lines.filter((line) => line !== ",,,").length}$`));
    const apart = await (await fileWithMilestoneSteps(numbered.file, ",", plan("Row"), one)).text(), alone = await (await fileWithNumberedSteps(file, ",", plan("Row"), both)).text();
    expect(alone === apart).toBe(true);
    useHelpers(thread, 4, 0);
    expect(await (await fileWithRowNumbers(file, ",")).file.text() === text).toBe(true);
    const helped: RowsAgain = { again: 0 };
    expect(await (await fileWithNumberedSteps(file, ",", plan("Row"), helped)).text() === apart).toBe(true);
    expect([one.undated, both.undated, helped.undated]).toEqual(Array(3).fill(one.undated));
    expect(one.undated).toBeGreaterThan(100);
  }, 30_000);
  it("rows without quotes or notes are written as those with them", () => {
    const names = ["Id", "Ordered", "Packed", "Sent", "City"], own = drawn(3), kinds = [
      () => `2024-0${1 + own(3)}-0${1 + own(9)} 1${own(10)}:${10 + own(50)}:00`, () => `0${1 + own(3)}/0${1 + own(9)}/2024 0${1 + own(9)}:30:00 ${own(2) ? "AM" : "PM"}`, () => `0${1 + own(9)}.0${1 + own(3)}.2024`, () => "", () => "n/a", () => "1900-01-01", () => "20240305", () => "2024-02-0"];
    for (let table = 0; table < 60; table++) {
      const rows = Array.from({ length: 12 }, () => [`A${own(8)}`, ...[0, 1, 2].map(() => kinds[own(table % 2 ? 2 : kinds.length)]()), ["Oslo", "Bern"][own(2)]]);
      const steps: MilestonePlan = { caseColumn: "Id", steps: ["Ordered", "Packed", "Sent"], dayFirst: table % 3 === 0, stepName: "Activity", timeName: "Timestamp", ...(table % 4 === 1 ? { pairs: [{ name: "Packed", start: "Packed", end: "Sent" }], startName: "Start" } : {}), ...(table % 5 === 1 ? { dayOnly: ["Ordered"] } : {}) } as MilestonePlan;
      // A quote in a column that is not needed sends the row the other way.
      const plain = withMilestoneSteps([names, ...rows].map((row) => row.join(",")).join("\n"), ",", steps), quoted = withMilestoneSteps([names, ...rows].map((row, at) => (at ? [...row.slice(0, 4), `"${row[4]}"`] : row).join(",")).join("\n"), ",", steps);
      expect(plain).toBe(quoted);
    }
  });
  it("reads the usual ways to write a time digit by digit as by their forms", () => {
    const written: [string, boolean, number][] = [["2024-02-18 10:00:05", false, Date.UTC(2024, 1, 18, 10, 0, 5)], ["2024-02-18T10:00:05.125", false, Date.UTC(2024, 1, 18, 10, 0, 5, 125)], ["02/18/2024 12:00:05 AM", false, Date.UTC(2024, 1, 18, 0, 0, 5)],
      ["02/03/2024 01:15 pm", true, Date.UTC(2024, 2, 2, 13, 15)], ["18.02.2024 10:30", false, Date.UTC(2024, 1, 18, 10, 30)], ["18-02-2024", false, Date.UTC(2024, 1, 18)]];
    for (const [text, dayFirst, time] of written) { expect(plainTime(text, dayFirst)).toBe(time); expect(changeTime(` ${text}`, dayFirst)).toBe(time); }
    for (const text of ["2024-02-18", "18.02/2024", "2/18/2024 10:00", "2024-02-18 10:00:0x", "18.02.2024 10:30 XM", "18.02.2024 10:30:"]) expect(plainTime(text)).toBeNaN();
  });
});

describe("the domain of an address (round OU)", () => {
  const names = ["SubscriberKey", "EmailAddress", "EventType"], rows = Array.from({ length: 60 }, (_, at) => [`${at}`, `user${at}@${["Mail.example", "corp.example", "old.example"][at % 3]}`, ["Sent", "Open"][at % 2]]);
  it("stands beside it where there are a few of them", async () => {
    expect(["Ann@Mail.example ", "no address", "a@b", ""].map(domainOf)).toEqual(["mail.example", "", "", ""]);
    const text = [names, ...rows, ["99", "", "Sent"]].map((row) => row.join(",")).join("\n"), written = await fileWithMailDomains(new File([text], "mails.csv"), text, false), lines = (await written!.text()).split("\n");
    expect(lines[0]).toBe("SubscriberKey,EmailAddress,EventType,EmailAddress domain");
    expect(lines[1]).toBe("0,user0@Mail.example,Sent,mail.example");
    expect(lines[61]).toBe("99,,Sent,");
    expect(mailDomainsText(written)).toBe("“EmailAddress domain” is added: the part of each e-mail address after the “@”.");
  });
  it("not where a column has them, all are alike or each has its own", () => {
    expect(addressColumns(names, rows)).toEqual([1]);
    expect(addressColumns([...names, "Domain"], rows.map((row) => [...row, "x"]))).toEqual([]);
    expect(addressColumns(names, rows.map((row) => [row[0], `${row[0]}@corp.example`, row[2]]))).toEqual([]);
    expect(addressColumns(names, rows.map((row) => [row[0], `ann@firm${row[0]}.example`, row[2]]))).toEqual([]);
  });
  it("and is neither case, step nor person", () => {
    const head = ["Request", "Requester email", "Step", "At", "Requester email domain"], events = Array.from({ length: 90 }, (_, at) => { const request = Math.floor(at / 3); return [`R-${request}`, `p${request % 12}@${["a.example", "b.example"][request % 2]}`, ["Asked", "Checked", "Done"][at % 3], `2024-03-${two(1 + request % 28)} ${10 + at % 3}:00:00`, ["a.example", "b.example"][request % 2]]; });
    const own = guessCsvRoles(head.slice(0, 4), events.map((row) => row.slice(0, 4)));
    expect(guessCsvRoles(head, events)).toEqual(own);
    expect(own).toMatchObject({ caseColumn: "Request", activityColumn: "Step" });
  });
});

describe("a docket's texts (round OU)", () => {
  it("the point of a firm's name is no other step", async () => {
    const people = ["Acme Corp.", "Hall", "Delta LLC", "Garcia", "Orion Corp.", "Lee", "Moss", "Reed", "Zenith Corp.", "Walker", "Young", "Turner", "Baker", "Adams"], rows = Array.from({ length: 160 }, (_, at) => {
      const who = people[(at * 5 + (at >> 3)) % 14], other = people[(at * 3 + 1 + (at >> 4)) % 14];
      return [`1:24-cv-${100 + (at >> 2)}`, `2024-03-${two(1 + (at >> 2) % 28)}`, [`COMPLAINT against ${who}, filed by ${other}`, `SUMMONS Returned Executed. ${who} served`, `MOTION to Dismiss by ${other}`, `NOTICE of Appearance by ${who} on behalf of ${other}`][at % 4]];
    });
    const text = [["Case", "Filed", "Docket Text"], ...rows].map((row) => row.map((cell) => /,/.test(cell) ? `"${cell}"` : cell).join(",")).join("\n"), written = await fileWithStepTexts(new File([text], "docket.csv"), text, false);
    const served = new Set((await written!.text()).split("\n").filter((line) => line.includes("SUMMONS")).map((line) => line.split(",").at(-1)));
    expect(served.size).toBe(1);
  });
});
