// Round LM-C309: trips of bikes, taxis and company cars, visits that have a number of their own, tables of figures and of readings.
import { describe, expect, it } from "vitest";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { EACH_DAY, guessedVisits } from "../src/csv-visits";
import { figuresOnlyText } from "../src/figures-only";
import { dayAfter, ELSEWHERE, fileWithTrips, tripColumns, tripRoles, tripsText } from "../src/trips";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, MONDAY = Date.UTC(2025, 0, 6);
const clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const table = (csv: string, delimiter = ",") => { const [head, ...rows] = csvRecords(csv, false, 100_000).map((record) => csvHeaderNames(record, delimiter)); return { head, rows }; };
const written = (rows: readonly (readonly string[])[], delimiter = ",") => rows.map((row) => row.join(delimiter)).join("\n") + "\n";
const fileOf = (rows: readonly (readonly string[])[], name = "trips.csv", delimiter = ",") => new File([written(rows, delimiter)], name);

describe("round LM-C309: tables of trips", () => {
  const STATIONS = ["Grove St", "Hamilton Park", "City Hall", "Newport", "Warren St"];
  /** Trips from station to station, three hours apart. */
  const trips = (() => { const luck = dice(3091); return Array.from({ length: 60 }, (_, id) => { const at = MONDAY + id * 3 * HOUR; return { id, from: Math.floor(luck() * 5), to: Math.floor(luck() * 5), start: at, end: at + (4 + Math.floor(luck() * 30)) * MINUTE, vehicle: id % 4 }; }); })();
  const RIDES = ["ride_id", "rideable_type", "started_at", "ended_at", "start_station_name", "start_station_id", "end_station_name", "end_station_id", "start_lat", "start_lng", "end_lat", "end_lng", "member_casual"];
  const rides = trips.map(({ id, from, to, start, end }) => [`R${1000 + id}`, "classic_bike", clock(start), clock(end), STATIONS[from], `JC${from}`, id === 7 ? "" : STATIONS[to], id === 7 ? "" : `JC${to}`, `40.${700 + from}`, `-74.${100 + from}`, `40.${700 + to}`, `-74.${100 + to}`, id % 3 ? "member" : "casual"]);

  it("gives a ride a row where it began and one where it ended, with what is said of each place", async () => {
    const file = await fileWithTrips(fileOf([RIDES, ...rides]), written([RIDES, ...rides]), false), { head, rows } = table(await file!.text());
    expect(head).toEqual(["ride_id", "rideable_type", "member_casual", "station id", "lat", "lng", "Trip place", "Trip time"]);
    expect(rows).toHaveLength(120);
    expect(rows.slice(0, 2)).toEqual([["R1000", "classic_bike", "casual", rides[0][5], rides[0][8], rides[0][9], rides[0][4], rides[0][2]], ["R1000", "classic_bike", "casual", rides[0][7], rides[0][10], rides[0][11], rides[0][6], rides[0][3]]]);
    expect(rows[15][6]).toBe(ELSEWHERE);
    expect(guessedCsvRoles(head, rows)).toEqual({ caseColumn: "ride_id", activityColumn: "Trip place", timestampColumn: "Trip time" });
    expect(tripsText(file)).toContain("Each row is a trip from “start_station_name” to “end_station_name”.");
  });

  it("numbers the trips of a taxi's table, which has no number for them", async () => {
    const names = ["VendorID", "tpep_pickup_datetime", "tpep_dropoff_datetime", "passenger_count", "PULocationID", "DOLocationID", "payment_type", "fare_amount"], own = trips.map(({ id, from, to, start, end }) => [String(1 + id % 2), clock(start), clock(end), "1", String(100 + from), String(100 + to), "1", `${5 + id % 9}.5`]);
    const { head, rows } = table(await (await fileWithTrips(fileOf([names, ...own]), written([names, ...own]), false))!.text());
    expect(head).toEqual(["Trip", "VendorID", "passenger_count", "payment_type", "fare_amount", "Trip place", "Trip time"]);
    expect(rows.map((row) => row[0]).slice(0, 4)).toEqual(["1", "1", "2", "2"]);
    expect(rows[1].slice(-2)).toEqual([own[0][5], own[0][2]]);
  });

  it("takes a rider's trips as the cases, and a company car's way from place to place", () => {
    const names = ["Vehicle", "Departure", "Arrival", "From", "To", "Kilometres"], own = trips.map(({ from, to, start, end, vehicle }) => [`HH-MK ${100 + vehicle}`, clock(start), clock(end), STATIONS[from], STATIONS[to], "12"]);
    expect(guessedCsvRoles(names, own)).toMatchObject({ caseColumn: "Vehicle", activityColumn: "To", timestampColumn: "Arrival" });
    expect(tripColumns([...names, "Passengers"], own.map((row) => [...row, "2"]))?.vehicle).toBeUndefined();
  });

  it("parts a company car's way by its days", async () => {
    const names = ["Vehicle", "Departure", "Arrival", "From", "To", "Kilometres"], own = trips.map(({ from, to, start, end, vehicle }) => [`HH-MK ${100 + vehicle}`, clock(start), clock(end), STATIONS[from], STATIONS[to], "12"]);
    const found = await guessedVisits(fileOf([names, ...own]), ",", names, own, guessedCsvRoles(names, own), { time: "Arrival", start: "Departure" } as never, guessedCsvRoles);
    expect(found).toMatchObject({ of: "Vehicle", pause: EACH_DAY, roles: { caseColumn: "Vehicle", activityColumn: "To" } });
  });

  it("joins the day of a log book with its times, over midnight too", async () => {
    const names = ["Datum", "Fahrzeug", "Fahrer", "Abfahrt", "Ankunft", "Von", "Nach", "km"], own = trips.map(({ id, from, to, vehicle }) => [id === 5 ? "31.12.2025" : `${String(1 + id % 28).padStart(2, "0")}.03.2025`, `HH-MK ${100 + vehicle}`, ["Kern", "Voss", "Demir", "Harms"][vehicle], id === 5 ? "23:40" : "08:05", id === 5 ? "00:20" : "08:50", STATIONS[from], STATIONS[to], "12"]);
    const file = await fileWithTrips(fileOf([names, ...own], "Fahrtenbuch.csv", ";"), written([names, ...own], ";"), false), { head, rows } = table(await file!.text(), ";");
    expect(head).toEqual(["Fahrzeug", "Fahrer", "Abfahrt", "Ankunft", "Von", "Nach", "km"]);
    expect(rows[0].slice(2, 4)).toEqual(["01.03.2025 08:05", "01.03.2025 08:50"]);
    expect(rows[5].slice(2, 4)).toEqual(["31.12.2025 23:40", "01.01.2026 00:20"]);
    expect(tripRoles(head, rows)).toEqual({ caseColumn: "Fahrzeug", activityColumn: "Nach", timestampColumn: "Ankunft" });
    expect(guessedCsvRoles(head, rows)).toMatchObject({ caseColumn: "Fahrzeug", activityColumn: "Nach", timestampColumn: "Ankunft" });
  });

  it("writes the next day as the day is written", () => {
    expect([dayAfter("31.12.2025", true), dayAfter("12/31/2025", false), dayAfter("31/12/25", true), dayAfter("2024-02-28", false), dayAfter("28.2.2025", true)]).toEqual(["01.01.2026", "01/01/2026", "01/01/26", "2024-02-29", "01.3.2025"]);
  });

  it("leaves a table alone whose rows are no trips between the same places", () => {
    const change = (names: readonly string[], rows: readonly (readonly string[])[]) => tripColumns(names, rows);
    const with_ = (column: string, value: (row: readonly string[], at: number) => string) => change(RIDES, rides.map((row, at) => row.map((own, place) => RIDES[place] === column ? value(row, at) : own)));
    expect(change(RIDES, rides)).not.toBeNull();
    // Three airports, and wherever their flights go.
    expect(with_("end_station_name", (_, at) => `Airport ${at}`)?.places).toEqual(["start_station_id", "end_station_id"]);
    expect(change(RIDES.filter((name) => !name.endsWith("_id") || name === "ride_id"), rides.map((row, at) => row.filter((_, place) => !RIDES[place].endsWith("_id") || place === 0).map((own, place) => place === 5 ? `Airport ${at}` : own)))).toBeNull();
    // There and back again between two places.
    expect(change(RIDES.filter((_, place) => place < 6 || place > 7 || place === 6), rides.map((row, at) => row.filter((_, place) => place < 6 || place > 7 || place === 6).map((own, place) => place === 4 ? STATIONS[at % 2] : place === 6 ? STATIONS[1 - at % 2] : own)))).toBeNull();
    // It ends before it begins.
    expect(with_("ended_at", (row) => clock(Date.parse(`${row[2]}Z`) - HOUR))).toBeNull();
    // Asked for and accepted: steps of their own.
    expect(change([...RIDES, "requested_at"], rides.map((row) => [...row, row[2]]))).toBeNull();
    expect(change([...RIDES, "Status"], rides.map((row, at) => [...row, at % 2 ? "Completed" : "Cancelled"]))).toBeNull();
    // The legs of a consignment.
    expect(change(["Shipment ID", ...RIDES.slice(1)], rides.map((row, at) => [`S${Math.floor(at / 3)}`, ...row.slice(1)]))).toBeNull();
  });
});

describe("round LM-C309: visits with a number of their own", () => {
  const names = ["user_id", "session_id", "event", "timestamp", "platform"], PAGES = ["home", "search", "product_view", "add_to_cart", "checkout"];
  const luck = dice(77), rows = Array.from({ length: 12 }, (_, user) => Array.from({ length: 4 }, (_, visit) => { let at = MONDAY + (visit * 40 + user) * HOUR; return Array.from({ length: 3 + Math.floor(luck() * 3) }, (_, step) => [`user_${user}`, `sess_${user * 4 + visit}`, PAGES[step], clock(at += Math.floor(1 + luck() * 4) * MINUTE), "web"]); }).flat()).flat();
  const guess = (head: readonly string[], own: readonly string[][]) => guessedVisits(fileOf([head, ...own], "clicks.csv"), ",", head, own, guessedCsvRoles(head, own), { time: "timestamp" }, guessedCsvRoles);

  it("takes the visit, and not the pauses of its visitor, for the case", async () => {
    const found = await guess(names, rows);
    expect(found).toMatchObject({ pause: undefined, roles: { caseColumn: "session_id", activityColumn: "event" } });
    expect(found?.roles.resourceColumn).toBeUndefined();
    // A number of its own for every click names no visit.
    expect((await guess(names, rows.map((row, at) => row.map((own, place) => place === 1 ? `sess_${at}` : own))))?.pause).toBeDefined();
  });
  it("goes by the pauses where two visitors share a number", async () => {
    expect((await guess(names, rows.map((row, at) => row.map((own, place) => place === 1 ? `sess_${at % 9}` : own))))?.pause).toBeDefined();
  });
});

describe("round LM-C309: tables of figures", () => {
  const luck = dice(5), SALES = ["Ship Mode", "City", "State", "Postal Code", "Region", "Category", "Sales", "Quantity", "Discount", "Profit"];
  const sales = Array.from({ length: 80 }, (_, at) => [["Standard Class", "First Class"][at % 2], ["Seattle", "Houston", "Troy"][at % 3], ["Washington", "Texas", "New York"][at % 3], ["98103", "77095", "12180"][at % 3], ["West", "Central", "East"][at % 3], ["Furniture", "Technology"][at % 2], (luck() * 900).toFixed(2), String(1 + at % 5), "0.2", (luck() * 90).toFixed(3)]);
  const readings = Array.from({ length: 80 }, (_, at) => [(20 + luck() * 5).toFixed(2), clock(MONDAY + at * 5 * MINUTE), String(200 + Math.floor(luck() * 80))]);

  it("says that nothing in it is an event", () => {
    expect(figuresOnlyText(SALES, sales, true)).toBe("This looks like a table of figures (Sales, Quantity, Discount, Profit), not like a log of events: no column says when something happened, which rows belong together or what was done. If one does, choose it below.");
    expect(figuresOnlyText(["isig", "datetime", "glucose"], readings, false)).toBe("Beside the time in “datetime” this file has readings only (isig, glucose): no column says what happened, or to which patient, machine or order. A log needs that; if a column does say so, choose it below.");
  });
  it("says nothing of a table with a case or a step", () => {
    expect(figuresOnlyText(["Order ID", ...SALES], sales.map((row, at) => [`O${at >> 1}`, ...row]), true)).toBeNull();
    expect(figuresOnlyText(["City", "Region", "Sales"], sales.map((row) => [row[1], row[4], row[6]]), true)).toBeNull();
    expect(figuresOnlyText(["Activity", ...SALES], sales.map((row, at) => [["Pick", "Pack"][at % 2], ...row]), true)).toBeNull();
    expect(figuresOnlyText(["patient", "datetime", "glucose"], readings.map((row, at) => [String(at % 4), row[1], row[0]]), false)).toBeNull();
    expect(figuresOnlyText(["datetime", "note", "glucose"], readings.map((row) => [row[1], "after lunch", row[0]]), false)).toBeNull();
  });
});
