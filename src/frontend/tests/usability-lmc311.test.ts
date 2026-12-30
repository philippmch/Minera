// Round LM-C311: hotel bookings, records of several kinds, lists of things that happened once, storms, and studies whose dates are on few rows.
import { describe, expect, it } from "vitest";
import { bookingColumns, bookingsText, fileWithBookings, keepBookings, stepsOfBooking } from "../src/bookings";
import { carriedOverSlices } from "../src/carried-over";
import { caseSpanSlices } from "../src/case-groups";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { milestoneColumns } from "../src/csv-milestones";
import { guessedVisits } from "../src/csv-visits";
import { noWayText, oneDayEachText } from "../src/figures-only";
import type { FlatCases } from "../src/flat-cases";
import { fileWithKindTimes, KIND_TIME, kindTimes, kindTimesText, withoutKindTimes } from "../src/kinds-time";
import { wholly } from "../src/slices";
import { sampleStartColumn } from "../src/step-durations";
import { heardAfter, lastSeenColumn, stillWatched } from "../src/watched-until";

const file = (text: string, name = "table.csv") => new File([text], name);
const csv = (rows: readonly (readonly (string | number)[])[]) => rows.map((row) => row.join(",")).join("\n");
const lines = async (opened: File | null) => (await opened!.text()).trim().split("\n");
const day = (at: number, from = "2024-01-01") => new Date(Date.parse(from) + at * 86_400_000).toISOString().slice(0, 10);
const steps = (names: readonly string[], rows: readonly string[][]) => { const found = milestoneColumns(names, rows); return found && { of: found.caseColumn, steps: found.dates.filter((date) => date.step).map(({ name }) => name) }; };

describe("round LM-C311: a hotel's bookings", () => {
  const KAGGLE = ["hotel", "is_canceled", "lead_time", "arrival_date_year", "arrival_date_month", "arrival_date_week_number", "arrival_date_day_of_month", "stays_in_weekend_nights", "stays_in_week_nights", "adults", "reservation_status", "reservation_status_date"];
  const stay = (id: number): (string | number)[] => ["Resort Hotel", 0, 10 + id, 2015, "July", 27, 1 + id, 1, 2, 2, "Check-Out", day(3 + id, "2015-07-01")];
  const rows: (string | number)[][] = [...Array.from({ length: 10 }, (_, id) => stay(id)), ["City Hotel", 1, 30, 2015, "July", 27, 20, 0, 2, 2, "Canceled", "2015-07-05"], ["City Hotel", 1, 4, 2015, "July", 27, 20, 0, 2, 2, "No-Show", "2015-07-20"]];
  it("has the day of booking, and what became of it, as steps", async () => {
    const text = csv([KAGGLE, ...rows]), opened = await fileWithBookings(file(text), text, false), read = await lines(opened);
    expect(read[0]).toBe("Booking,hotel,is_canceled,lead_time,stays_in_weekend_nights,stays_in_week_nights,adults,reservation_status,Booking step,Booking step date");
    const of = (id: number) => read.filter((line) => line.startsWith(`${id},`)).map((line) => line.split(",").slice(-2).join(" "));
    expect(of(1)).toEqual(["Booked 2015-06-21", "Arrived 2015-07-01", "Checked out 2015-07-04"]);
    expect(of(11)).toEqual(["Booked 2015-06-20", "Cancelled 2015-07-05"]);
    expect(of(12)).toEqual(["Booked 2015-07-16", "Did not arrive 2015-07-20"]);
    expect(bookingsText(opened)).toMatch(/“lead_time” says how many days ahead.*“Cancelled” instead, on the day in “reservation_status_date”/);
    const kept = file("x"); keepBookings(opened!, kept);
    expect(bookingsText(kept)).toBe(bookingsText(opened));
    const [names, ...cells] = read.map((line) => line.split(","));
    expect(guessedCsvRoles(names, cells)).toMatchObject({ caseColumn: "Booking", activityColumn: "Booking step", timestampColumn: "Booking step date" });
    expect(milestoneColumns(names, cells)).toBeNull();
  });
  it("goes by the booking's own number, and says nothing of a day it does not know", () => {
    const names = ["Booking_ID", "no_of_weekend_nights", "no_of_week_nights", "lead_time", "arrival_year", "arrival_month", "arrival_date", "booking_status"], own = Array.from({ length: 12 }, (_, id) => [`INN${id}`, "1", "0", "5", "2017", "10", String(1 + id), id % 2 ? "Canceled" : "Not_Canceled"]);
    const found = bookingColumns(names, own)!;
    expect(found).toMatchObject({ id: 0, ahead: 3, comes: [4, 5, 6], nights: [1, 2], status: 7 });
    expect(stepsOfBooking(own[0], found, false)).toEqual([["Booked", "2017-09-26"], ["Arrived", "2017-10-01"], ["Checked out", "2017-10-02"]]);
    expect(stepsOfBooking(own[1], found, false)).toEqual([["Booked", "2017-09-27"]]);
    expect(stepsOfBooking(["X", "1", "0", "5", "2017", "", "", ""], found, false)).toEqual([]);
  });
  it("leaves a supplier's lead times and a booking's several rows alone", () => {
    expect(bookingColumns(["order", "lead_time", "order_date", "delivery_date"], Array.from({ length: 12 }, (_, id) => [`O${id}`, "5", day(id), day(id + 5)]))).toBeNull();
    expect(bookingColumns(["booking_id", "lead_time", "arrival_date", "room"], Array.from({ length: 12 }, (_, id) => [`B${id >> 1}`, "5", day(id), "A"]))).toBeNull();
  });
});

describe("round LM-C311: records of several kinds with a time column each", () => {
  const NAMES = ["resourceType", "id", "patientId", "effectiveDateTime", "issued", "onsetDateTime", "recordedDate", "occurrenceDateTime", "period.start", "period.end", "birthDate", "deceasedDateTime"];
  const row = (id: number): string[] => {
    const who = `P${id % 6}`, at = `${day(id)}T08:00:00`, end = `${day(id)}T09:00:00`, own = (kind: string, cells: Record<string, string>) => NAMES.map((name) => ({ resourceType: kind, id: `r${id}`, patientId: who, ...cells } as Record<string, string>)[name] ?? "");
    return [own("Encounter", { "period.start": at, "period.end": end }), own("Observation", { effectiveDateTime: at, issued: end }), own("Condition", { recordedDate: end, onsetDateTime: at }), own("Immunization", { occurrenceDateTime: at }), own("Patient", { birthDate: "1980-01-01", deceasedDateTime: at })][id % 5];
  };
  const rows = Array.from({ length: 60 }, (_, id) => row(id));
  it("writes each row's own time into one column", async () => {
    expect(kindTimes(NAMES, rows)?.columns.slice(0, 4)).toEqual(["effectiveDateTime", "onsetDateTime", "occurrenceDateTime", "period.start"]);
    const text = csv([NAMES, ...rows]), opened = await fileWithKindTimes(file(text), text, false), read = (await opened!.text()).trimEnd().split("\n").map((line) => line.split(","));
    expect(read[0].at(-1)).toBe(KIND_TIME);
    expect(read.slice(1, 6).map((cells) => cells.at(-1))).toEqual(["2024-01-01T08:00:00", "2024-01-02T08:00:00", "2024-01-03T08:00:00", "2024-01-04T08:00:00", ""]);
    expect(kindTimesText(opened)).toMatch(/Each “resourceType”.*and 3 more.*read as one, “Event time”/);
    expect(guessedCsvRoles(read[0], read.slice(1))).toMatchObject({ caseColumn: "patientId", activityColumn: "resourceType", timestampColumn: KIND_TIME });
    expect(sampleStartColumn(read[0], read.slice(1), KIND_TIME, "patientId")).toBeNull();
    expect(withoutKindTimes(read[0], read.slice(1))?.names).toEqual(["resourceType", "id", "patientId", "birthDate", "deceasedDateTime", KIND_TIME]);
    expect(milestoneColumns(read[0], read.slice(1))).toBeNull();
  });
  it("is no table of orders whose dates come as they go on", () => {
    // What became of each says which dates it has; a kind of row it is not.
    const orders = Array.from({ length: 60 }, (_, id) => ["Standard", "Express", "Pickup"].map((type, at) => id % 3 === at ? [type, `O${id}`, day(id), id % 4 ? day(id + 1) : "", id % 5 ? day(id + 2) : ""] : []).flat());
    expect(kindTimes(["type", "order", "ordered", "packed", "shipped", "note"], orders.map((cells) => [...cells, "x"]))).toBeNull();
    const cut = Array.from({ length: 60 }, (_, id) => { const kind = id % 3, dates = ["", "", ""]; if (id < 42) dates[kind] = day(id); return [["Standard", "Express", "Pickup"][kind], `O${id}`, ...dates, "x"]; });
    expect(kindTimes(["type", "order", "shipped", "refused", "returned", "note"], cut)).toBeNull();
  });
});

describe("round LM-C311: lists of things that happened once", () => {
  const stops = Array.from({ length: 40 }, (_, id) => [`17-${1000 + id}`, `2017-01-01T0${id % 10}:${10 + id}:00Z`, ["suspicious", "traffic"][id % 2], ["Whittier", "Downtown West", "Hawthorne"][id % 3]]);
  const NAMES = ["idNum", "date", "problem", "neighborhood"], times = stops.map((row) => row[1]);
  it("does not take a neighbourhood for a case", () => {
    expect(noWayText(NAMES, stops, { caseColumn: "neighborhood", activityColumn: "problem" }, times)).toMatch(/happened once. “neighborhood” is what many of them have in common/);
    expect(noWayText(["idNum", "date", "problem", "vehicle"], stops, { caseColumn: "vehicle", activityColumn: "problem" }, times)).toBeNull();
    // What a region's status was, month by month, is a way.
    expect(noWayText(["idNum", "date", "status", "region"], stops, { caseColumn: "region", activityColumn: "status" }, times)).toBeNull();
  });
  it("says so of orders whose lines all have one time", () => {
    const pizzas = Array.from({ length: 60 }, (_, id) => [`2015-${id >> 1}`, "2015-01-01", `11:${String(id >> 1).padStart(2, "0")}:36`, ["hawaiian", "bbq_ckn"][id % 2]]), at = pizzas.map((row) => `${row[1]} ${row[2]}`), roles = { caseColumn: "id", activityColumn: "name" };
    expect(noWayText(["id", "date", "time", "name"], pizzas, roles, at)).toMatch(/All rows of a “id” have one and the same time.*what belongs together \(“name”\)/);
    // By the day alone nothing is known of their order, and steps a minute apart are steps.
    expect(noWayText(["id", "date", "time", "name"], pizzas, roles, pizzas.map((row) => row[1]))).toBeNull();
    expect(noWayText(["id", "date", "time", "name"], pizzas, roles, at.map((time, id) => time.replace("36", String(10 + id % 40))))).toBeNull();
  });
  it("says so of birds that were caught once, with few of them twice", () => {
    const birds = Array.from({ length: 100 }, (_, id) => [`877-${id === 99 ? 0 : id}`, day(id), ["RT", "SS"][id % 2]]);
    expect(oneDayEachText(["BandNumber", "date", "Species"], birds, { caseColumn: "BandNumber", activityColumn: "Species" })).toMatch(/“Species” does not/);
  });
});

describe("round LM-C311: storms and other names given again", () => {
  const NAMES = ["name", "date", "status", "wind", "pressure"];
  const storm = (name: string, from: string, place: number) => Array.from({ length: 12 }, (_, at) => [name, new Date(Date.parse(from) + at * 21_600_000).toISOString().slice(0, 19).replace("T", " "), ["tropical depression", "tropical storm", "hurricane", "tropical storm"][Math.floor(at / 3)], String([25, 25, 25, 30, 30, 30, 45, 45, 45, 30, 30, 25][at] + (place % 3) * 5), String(1013 - (at >> 1))]);
  const rows = ["1979", "1985", "1991"].flatMap((year) => ["Ana", "Bob", "Claudette", "Danny", "Elena", "Fabian"].flatMap((name, at) => storm(name, `${year}-0${at + 4}-02T00:00:00Z`, at)));
  it("takes the storm for the case, not how hard its wind blew", () => {
    expect(guessedCsvRoles(NAMES, rows.slice(0, 72))).toMatchObject({ caseColumn: "name", activityColumn: "status" });
  });
  it("starts a new storm where its name comes back after years", async () => {
    const roles = { caseColumn: "name", activityColumn: "status", timestampColumn: "date" }, visits = (all: string[][]) => guessedVisits(file(csv([NAMES, ...all])), ",", NAMES, all, roles, { time: "date" }, guessedCsvRoles);
    expect(await visits(rows)).toMatchObject({ of: "name", pause: 1440, again: "name", roles });
    expect((await visits(rows.slice(0, 72)))?.pause).toBeUndefined();
    // Shops whose visitors stay away for ever longer times are the same shops.
    const shops = ["Nord", "Mitte", "West", "Ost", "Hafen"].flatMap((name) => [0, 20, 60, 160, 170].map((at, visit) => [name, `${day(at)} 08:00:00`, `Visit ${visit}`, "1", "2"]));
    expect((await visits(shops))?.pause).toBeUndefined();
  });
});

describe("round LM-C311: tables of a row for each case", () => {
  it("reads a study's dates though each but the first is on few rows", () => {
    const names = ["id", "stage", "entry.dt", "last.dt", "death.dt", "tx.dt", "varices.dt"], rows = Array.from({ length: 60 }, (_, id) => [String(id), String(1 + id % 4), day(id), day(900 + id), ...[0, 1, 2].map((at) => id % 9 === at ? day(300 + id) : "")]);
    expect(steps(names, rows)).toEqual({ of: "id", steps: ["entry.dt", "death.dt", "tx.dt", "varices.dt"] });
    expect(steps(names, rows.map((row, id) => id > 11 ? [...row.slice(0, 4), "", "", ""] : row))).toBeNull();
  });
  it("knows until when each patient was seen", () => {
    expect(lastSeenColumn(["id", "entry.dt", "last.dt"])).toBe("last.dt");
    expect(["date_last_contact", "Last follow-up", "LastFollowUpDate", "censoring date", "Last Name", "Last update"].filter((name) => lastSeenColumn([name]))).toEqual(["date_last_contact", "Last follow-up", "LastFollowUpDate", "censoring date"]);
    const cases = new Map(Array.from({ length: 12 }, (_, id) => [`P${id}`, id < 4 ? [{ step: "Entry", time: "2020-01-01", until: day(id) }, { step: "Death", time: "2021-01-01", until: day(id) }] : [{ step: "Entry", time: "2020-01-01", until: day(id) }]]));
    expect(heardAfter(new Map([["A", [{ step: "Entry", time: "2020-01-01", until: "2020-03-01" }, { step: "Death", time: "2020-03-01", until: "2020-03-01" }]]]))).toBe(true);
    // A customer's "last visit" as it stood at each step is no end of anything.
    expect(heardAfter(new Map([["A", [{ step: "Order", time: "2020-01-01", until: "2020-01-01" }, { step: "Pay", time: "2020-03-01", until: "2020-01-01" }]]]))).toBe(false);
    expect(stillWatched(cases, 0, true)?.ids).toEqual(Array.from({ length: 8 }, (_, id) => `P${id + 4}`));
  });
  it("reads bride and groom as one marriage, with no birthday for a step", () => {
    const names = ["bookpageID", "appdate", "ceremonydate", "person", "dob", "sign"], half = (person: string) => Array.from({ length: 15 }, (_, id) => [`B230p${500 + id}`, day(id), day(id + 9), person, day(id * 31, person === "Bride" ? "1970-01-01" : "1966-02-02"), ["Aries", "Leo", "Virgo"][id % 3]]);
    expect(steps(names, [...half("Groom"), ...half("Bride")])).toEqual({ of: "bookpageID", steps: ["appdate", "ceremonydate"] });
  });
  it("takes a day written twice for one step", () => {
    const names = ["Number", "Reported", "Date_of_Breach", "breach_start", "Closed"], us = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}/${iso.slice(0, 4)}`, rows = Array.from({ length: 30 }, (_, id) => [String(id), day(id + 20), us(day(id)), day(id), day(id + 60)]);
    expect(steps(names, rows)?.steps).toEqual(["Reported", "Date_of_Breach", "Closed"]);
    // Alike in how they are written, they may be two things done on one day.
    expect(steps(names, rows.map(([id, reported, , start, closed]) => [id, reported, start, start, closed]))?.steps).toContain("breach_start");
  });
  it("takes a shop's order for the case though its customers' orders stand together", () => {
    const names = ["order_id", "user_id", "customer_id", "created_timestamp", "cancelled_timestamp", "closed_timestamp", "processed_timestamp", "fulfillment_status"], rows = Array.from({ length: 24 }, (_, id) => [String(7000 + id), String(100 + (id >> 1)), String(2000 + (id >> 3)), day(id), id % 2 ? day(id + 4) : "", day(id + 5), day(id + 1), ["partial", "fulfilled"][id % 2]]);
    expect(steps(names, rows)).toEqual({ of: "order_id", steps: ["created_timestamp", "cancelled_timestamp", "closed_timestamp", "processed_timestamp"] });
  });
});

describe("round LM-C311: a list chosen by the day of one of its steps", () => {
  const DAY = 86_400_000, from = Date.parse("2016-07-01T00:00:00Z"), random = (seed: number) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  /** Bookings by their arrival within half a year, one in four cancelled at some time before it. */
  const booked = (chosen: boolean, cases = 2000, mean = 60, off = 0.25): FlatCases => {
    const next = random(311), steps: number[] = [], ends: number[] = [], offsets = [0];
    for (let at = 0; at < cases; at++) {
      const lead = Math.floor(-Math.log(1 - next()) * mean) * DAY, day = from + Math.floor(next() * 180) * DAY, start = chosen ? day - lead : day, arrives = start + lead;
      if (next() < off) { steps.push(0, 1); ends.push(start, start + Math.floor(next() * lead / DAY) * DAY); } else { steps.push(0, 2, 3); ends.push(start, arrives, arrives + 2 * DAY); }
      offsets.push(steps.length);
    }
    return { names: ["Booked", "Cancelled", "Arrived", "Checked out"], ids: offsets.slice(1).map(String), offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), ends: Float64Array.from(ends), starts: null } as unknown as FlatCases;
  };
  const found = (table: FlatCases) => wholly(carriedOverSlices(wholly(caseSpanSlices(table, (start, end) => (end - start) / 1000)), table));
  it("tells what was booked before the first arrival apart, though many were cancelled earlier", () => {
    const table = booked(true), chosen = found(table)!;
    expect(chosen).toMatchObject({ by: "Arrived", at: from });
    expect(chosen.cases.length).toBe(Array.from(table.offsets.slice(0, -1), (at) => table.ends[at]).filter((start) => start < from).length);
  });
  it("does not go by the first cancellation where that is another day", () => { expect(found(booked(true, 2000, 60, 0.1))).toMatchObject({ by: "Arrived", at: from }); });
  it("tells few of them only where it is sure", () => { expect(found(booked(true, 150, 10))).toBeNull(); });
  it("sees none in a log of all that was booked from a day on", () => { expect(found(booked(false))).toBeNull(); });
  it("does not take a step that is new for one the cases were chosen by", () => {
    const next = random(7), steps: number[] = [], ends: number[] = [], offsets = [0];
    for (let at = 0; at < 1500; at++) { const start = from + Math.floor(next() * 300) * DAY, sign = start + Math.floor(-Math.log(1 - next()) * 40) * DAY; if (sign >= from + 150 * DAY && (start >= from + 150 * DAY || at % 4 === 0)) { steps.push(0, 1, 2); ends.push(start, sign, sign + 9 * DAY); } else { steps.push(0, 2); ends.push(start, sign + 9 * DAY); } offsets.push(steps.length); }
    expect(found({ names: ["Asked", "Signed online", "Done"], ids: offsets.slice(1).map(String), offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), ends: Float64Array.from(ends), starts: null } as unknown as FlatCases)).toBeNull();
  });
});
