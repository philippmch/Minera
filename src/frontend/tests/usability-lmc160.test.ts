// Round LM-C160: tables that name each row's time zone in a column of its own.
import { describe, expect, it } from "vitest";
import { fileWithRowZones, fileWithRowZonesTurned, rowZonesOf, rowZonesText, zoneOf } from "../src/csv-row-zones";
import { workingSeconds } from "../src/business-hours";
import { caseColumnSlices } from "../src/case-columns";
import { keepLeftOutColumns } from "../src/opened-log-file";
import { shareChangeSentence, type ShareChange } from "../src/share-changes";
import { plainText } from "../src/log-parts";
import { logClock } from "../src/log-clock";
import { casesOfLogSlices } from "../src/flat-cases";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { workCalendarSlices } from "../src/work-calendar";
import { onlyOffsets, zonedTimeText } from "../src/zoned-times";

const HOUR = 3_600_000, START = Date.UTC(2026, 1, 2);
/** The clock of a place as a table shows it. */
const wall = (time: number, zone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "medium" }).format(time);
const table = (header: string, rows: readonly string[]) => new File([`${header}\n${rows.join("\n")}\n`], "log.csv", { type: "text/csv" });
const read = async (file: File) => { const text = await file.text(); return fileWithRowZones(file, text.slice(0, 1 << 16), text.length > 1 << 16); };
const rowsOf = async (file: File) => (await file.text()).trim().split("\n").slice(1).map((row) => row.split(","));
/** Steps an hour apart, each at the next of the places, in the order they were done. */
const PLACES = ["Europe/Berlin", "America/Denver", "Asia/Manila"];
const steps = Array.from({ length: 60 }, (_, index) => ({ id: `SD-${Math.floor(index / 4)}`, step: `Step ${index % 4}`, time: START + index * 53 * HOUR / 10, zone: PLACES[index % 3] }));

describe("the zone a cell names", () => {
  it("knows places, offsets, letters and the names of Windows and Rails", () => {
    expect(zoneOf("Europe/Berlin")).toEqual({ place: "Europe/Berlin" });
    for (const [text, minutes] of [["+05:30", 330], ["-0800", -480], ["UTC-3", -180], ["GMT+02:00", 120], ["-5", -300], ["5.5", 330], ["CEST", 120], ["Z", 0]] as const) expect(zoneOf(text)).toEqual({ fixed: minutes });
    for (const text of ["ET", "Eastern Standard Time", "Eastern Time (US & Canada)", "(UTC-05:00) Eastern Time (US & Canada)"]) expect(zoneOf(text)).toEqual({ place: "America/New_York" });
    expect(zoneOf("W. Europe Standard Time")).toEqual({ place: "Europe/Berlin" });
    for (const text of ["", "Berlin office", "120", "Zone 3", "17:42"]) expect(zoneOf(text)).toBeNull();
  });
});

describe("times on the clock of each row's zone", () => {
  it("are written with their offsets, so that the steps are as far apart as they were", async () => {
    const file = table("Ticket,Action,Changed,Time zone", steps.map(({ id, step, time, zone }) => [id, step, wall(time, zone), zone].join(","))), result = (await read(file))!;
    expect((await rowsOf(result)).map((row) => Date.parse(row[2]))).toEqual(steps.map(({ time }) => time));
    expect(rowZonesText(result)).toBe("The times in “Changed” are read on the clock of the time zone each row names in “Time zone”: “2026-02-02 01:00:00” with “Europe/Berlin” is UTC+01:00. So a wait between two places is as long as it was.");
    // Read once, and still known after the file is written again.
    expect(await read(result)).toBeNull();
    expect(rowZonesOf(keepLeftOutColumns(result, new File(["x"], "y.csv")))?.applied).toBe(true);
  });
  it("can be read as written and back again", async () => {
    const file = table("Ticket,Action,Changed,Time zone", steps.map(({ id, step, time, zone }) => [id, step, wall(time, zone), zone].join(","))), result = (await read(file))!;
    const plain = await fileWithRowZonesTurned(result, ",");
    expect((await rowsOf(plain))[1][2]).toBe(wall(steps[1].time, steps[1].zone).replace(" ", "T") + "Z");
    // After a reload nothing but the file is left.
    expect(await read(new File([await plain.text()], "log.csv"))).toBeNull();
    expect(rowZonesText(plain)).toBe("The times in “Changed” are read as written, all on one clock, though “Time zone” names several time zones.");
    expect(await read(plain)).toBeNull();
    expect(rowZonesOf(keepLeftOutColumns(result, plain))?.applied).toBe(false);
    expect(await (await fileWithRowZonesTurned(plain, ",")).text()).toBe(await result.text());
  });
  it("join a day and a time of day first, and read a start and an end", async () => {
    const offsets = ["+01:00", "-07:00", "+08:00"], split = (time: number, zone: string) => wall(time, zone).split(" ");
    const days = (await read(table("AWB,Milestone,Date,Time,UTC offset", steps.map(({ id, step, time, zone }, index) => [id, step, ...split(time, zone), offsets[index % 3]].join(",")))))!;
    expect((await rowsOf(days)).map((row) => Date.parse(row[2]))).toEqual(steps.map(({ time }) => time));
    const both = (await read(table("Order,Task,Started,Finished,TZ", steps.map(({ id, step, time, zone }) => [id, step, wall(time, zone), wall(time + HOUR, zone), zone].join(",")))))!;
    expect((await rowsOf(both)).every((row) => Date.parse(row[3]) - Date.parse(row[2]) === HOUR)).toBe(true);
  });
  it("go by the zone named like them", async () => {
    const trips = (await read(table("Trip,Step,Departure time,Departure time zone,Arrival time,Arrival time zone", steps.map(({ id, step, time, zone }, index) => { const to = PLACES[(index + 1) % 3]; return [id, step, wall(time, zone), zone, wall(time + 9 * HOUR, to), to].join(","); }))))!;
    expect((await rowsOf(trips)).every((row) => Date.parse(row[4]) - Date.parse(row[2]) === 9 * HOUR)).toBe(true);
  });
  it("take EST for the clock of New York where no row says EDT", async () => {
    const rows = ["2026-01-05 09:00", "2026-07-06 09:00", "2026-07-07 09:00", "2026-07-08 09:00"].map((time, index) => `C${index},Call,${time},${index % 2 ? "EST" : "PST"}`);
    expect((await rowsOf((await read(table("Case,Step,Time,Timezone", rows)))!)).map((row) => row[2].slice(-6))).toEqual(["-08:00", "-04:00", "-07:00", "-04:00"]);
  });
});

describe("a column of zones beside times that are not on their clocks", () => {
  const utc = (zoneName: string, timeName = "event_time") => table(`user,event,${timeName},${zoneName}`, steps.map(({ id, step, time, zone }) => [id, step, wall(time, "UTC"), zone].join(",")));
  it("is left alone where only the times as written keep the rows in order", async () => {
    const file = utc("timezone");
    expect(await read(file)).toBeNull();
    expect(rowZonesText(file)).toBe("The times in “event_time” are read as written, all on one clock, though “timezone” names several time zones: the rows are in order only so.");
  });
  it("is left alone where the rows, latest first, say the same", async () => {
    const [header, ...rows] = (await utc("timezone").text()).trim().split("\n");
    expect(await read(table(header, rows.reverse()))).toBeNull();
  });
  it("is left alone where the times are named UTC, or all rows name one place", async () => {
    expect(await read(utc("timezone", "created_utc"))).toBeNull();
    const one = table("a,b,time,timezone", steps.map(({ id, step, time }) => [id, step, wall(time, "Europe/Berlin"), "Europe/Berlin"].join(",")));
    expect(await read(one)).toBeNull();
    expect(rowZonesText(one)).toBeNull();
  });
  it("is left alone as a person's own zone unless the rows say so", async () => {
    // Four rows tell too little.
    const few = table("Id,Step,Time,Customer timezone", steps.slice(0, 4).map(({ id, step, time, zone }) => [id, step, wall(time, zone), zone].join(",")));
    expect(await read(few)).toBeNull();
    expect(rowZonesText(few)).toMatch(/it seems to be a person's own zone\.$/);
    expect(await read(table("Id,Step,Time,Customer timezone", steps.map(({ id, step, time, zone }) => [id, step, wall(time, zone), zone].join(","))))).not.toBeNull();
  });
  it("is no zone at all where it counts something", async () => {
    expect(await read(table("topic,step,time,offset", steps.map(({ id, step, time }, index) => [id, step, wall(time, "UTC"), index].join(","))))).toBeNull();
    expect(await read(table("order,step,time,Delivery zone", steps.map(({ id, step, time }, index) => [id, step, wall(time, "UTC"), index % 9].join(","))))).toBeNull();
  });
});

it("still reads a zone behind the time, across the change of the clocks", () => {
  expect(["2026-03-29 01:59:00 Europe/Berlin", "2026-03-29 03:00:00 Europe/Berlin", "2026-10-25 03:15:00 Europe/Berlin"].map(zonedTimeText)).toEqual(["2026-03-29T01:59:00+01:00", "2026-03-29T03:00:00+02:00", "2026-10-25T03:15:00+01:00"]);
});

describe("a log on the clocks of several places", () => {
  /** Offices of three places, each from 8 to 17 on its own clock, for ten weeks. */
  const offices = [60, -420, 480], day = 24 * HOUR;
  const traces = Array.from({ length: 1500 }, (_, index) => {
    // START is a Monday.
    const offset = offices[index % 3], worked = Math.floor(index / 30), at = START + (Math.floor(worked / 5) * 7 + worked % 5) * day + (8 + (index % 27) / 3) * HOUR - offset * 60_000;
    return { case_id: `C${index}`, attributes: { "UTC offset": offset > 0 ? `+0${offset / 60}:00` : "-07:00", Site: `S${index % 3}` }, events: [{ activity: 0, resource: "", timestamp: new Date(at + offset * 60_000).toISOString().replace("Z", offset === 60 ? "+01:00" : offset === 480 ? "+08:00" : "-07:00"), attributes: {} }] };
  }) as unknown as Trace[];
  it("is worked on around the clock where one place takes over from the other", () => {
    expect(wholly(workCalendarSlices(wholly(casesOfLogSlices(traces, ["Handled"])), logClock(traces)))).toEqual({ hours: null, always: true, daysOff: [] });
    const one = traces.filter((_, index) => index % 3 === 0);
    expect(wholly(workCalendarSlices(wholly(casesOfLogSlices(one, ["Handled"])), logClock(one))).hours).toMatch(/^Mon-Fri 08:00-17:00/);
  });
  it("counts working hours from one place to another on the clock of the first", () => {
    const berlin = Date.UTC(2026, 1, 2, 14), measure = workingSeconds([[0, 1, 2, 3, 4].map((at) => [(at * 24 + 9) * 3600, (at * 24 + 17) * 3600] as const)].flat() as never, (time) => time === berlin ? 60 : -420);
    // 15:00 to 16:30 in Berlin; Denver's clock shows 8:30 by then.
    expect(measure(berlin, berlin + 1.5 * HOUR)).toBe(1.5 * 3600);
  });
  it("does not tell winter from summer by the offsets", () => {
    expect([...wholly(caseColumnSlices(traces)).keys()]).toEqual(["case:Site"]);
    expect([["+01:00", "+02:00"], ["-0500", "-0400"], ["UTC", "UTC+2"]].map(onlyOffsets)).toEqual([true, true, true]);
    expect([["+01:00"], ["-1200", "-350"], ["+5", "+10"], ["Berlin", "+01:00"]].map(onlyOffsets)).toEqual([false, false, false, false]);
  });
});

it("says whose cases take less where two steps are named", () => {
  const change = { deed: { kind: "through", step: 0 }, group: null, since: { words: "cases of June", title: "Since Jun 2026", many: true }, from: "2026-06-01", cases: [100, 100], held: [9, 31], others: null, instead: { step: 1, held: [75, 54] }, periods: [], at: 0, behind: new Int32Array(0), takes: [1_000_000, 1_500_000] } as unknown as ShareChange;
  expect(plainText(shareChangeSentence(change, ["Withdrawn", "Funds released"], longDuration))).toMatch(/still go through “Funds released”, 75% before\. Those with “Withdrawn” take 5\.8 days less: /);
});
