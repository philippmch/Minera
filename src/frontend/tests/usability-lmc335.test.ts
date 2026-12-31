// Round LM-C335: what eight exports not looked at before showed: a restaurant's bookings, reviews handed out side by side, a container's journeys, an integration's steps.
import { describe, expect, it } from "vitest";
import { logCasesSlices } from "../src/over-time";
import { calendarSeconds } from "../src/timing-overview";
import { agreedName } from "../src/agreed-times";
import { amountKind } from "../src/case-amounts";
import { logCsvText, logSheet } from "../src/log-csv";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { handedOutNamed, leftLyingSentence, leftLyingSlices, leftLyingTable, LYING_PART } from "../src/left-lying";
import { plainText } from "../src/log-parts";
import { ownStepsSentence } from "../src/own-steps";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices, reportTableSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const words = (seconds: number) => `${(seconds / 3600).toFixed(1)} hours`;

interface Step { step: number; at: number; who?: string; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[]) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, who, own }) => ({ activity: step, resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: { ...own } })) }) as unknown as Trace;

/** What the report finds in a log. */
function found(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } };
  const request = { data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never, findings = wholly(reportFindingSlices(request));
  return { ...findings, sheets: () => wholly(reportTableSlices(request, findings, new Set(["waits"]) as never)) };
}
const shortLines = (names: readonly string[], traces: readonly Trace[]) => inShort(found(names, traces)).shown.map(({ text }) => plainText(text as never));

describe("round LM-C335: a restaurant's bookings", () => {
  const NAMES = ["Reservation ID", "Restaurant", "Created At", "Reserved For", "Cancelled At", "Arrived At", "Seated At", "Paid At", "Left At", "Status"];
  const stamp = (time: number | null) => time === null ? "" : new Date(time).toISOString().slice(0, 16).replace("T", " ");
  const bookings = (away = "No Show", count = 200) => { const next = dice(11); return Array.from({ length: count }, (_, id) => {
    const due = MONDAY + 30 * DAY + Math.floor(id / 10) * DAY + (18 * 60 + 15 * (id % 10)) * MINUTE, made = due - Math.round((1 + 9 * next()) * DAY / MINUTE) * MINUTE, state = id % 10 === 3 ? away : id % 10 === 7 ? "Cancelled" : "Completed";
    let time = due + Math.round(12 * next() - 6) * MINUTE;
    const later = (minutes: number) => state === "Completed" ? stamp(time += Math.round(minutes * (0.5 + next())) * MINUTE) : "";
    return [`R${id}`, ["Riverside", "Harbour"][id % 2], stamp(made), stamp(due), state === "Cancelled" ? stamp(made + Math.round((due - made) / 2 / MINUTE) * MINUTE) : "", later(1), later(7), later(80), later(7), state];
  }); };
  const read = (rows: string[][], pick?: string[]) => {
    const columns = milestoneColumns(NAMES, rows)!, steps = pick ?? columns.dates.filter(({ step }) => step).map(({ name }) => name), text = [NAMES, ...rows].map((row) => row.join(",")).join("\n");
    const plan = milestonePlan(NAMES, columns, steps), [head, ...lines] = withMilestoneSteps(text, ",", plan).trim().split("\n").map((line) => line.split(","));
    const [own, step, time] = [head.indexOf("Reservation ID"), head.indexOf(plan.stepName), head.indexOf(plan.timeName)], ways = new Map<string, [string, string][]>();
    for (const line of lines) ways.set(line[own], [...ways.get(line[own]) ?? [], [line[step], line[time]]]);
    return { columns, steps, ways, told: milestoneText(columns, steps) };
  };
  it("are no way through the hour they are for", () => {
    const { steps, ways } = read(bookings());
    expect(steps).toEqual(["Created At", "Cancelled At", "Arrived At", "Seated At", "Paid At", "Left At"]);
    expect(ways.get("R0")!.map(([step]) => step)).toEqual(["Created", "Arrived", "Seated", "Paid", "Left"]);
    expect(ways.get("R7")!.map(([step]) => step)).toEqual(["Created", "Cancelled"]);
  });
  it("of a party that never came end so, at the hour they were expected", () => {
    const rows = bookings(), { ways, told } = read(rows);
    expect(ways.get("R3")).toEqual([["Created", expect.stringContaining(rows[3][2])], ["No Show", expect.stringContaining(rows[3][3])]]);
    expect([...ways.values()].filter((way) => way.some(([step]) => step === "No Show"))).toHaveLength(20);
    expect(told).toContain("Rows with Status “No Show” have a step of that name, at “Reserved For”.");
  });
  it("are called off by the date of that alone, whatever their status is", () => expect(read(bookings().map((row) => row[9] === "Cancelled" ? [...row.slice(0, 9), "Closed"] : row)).steps).not.toContain("Reserved For"));
  it("of which something is known after that hour go on as they are", () => {
    const { ways } = read(bookings().map((row, id) => id === 13 ? [...row.slice(0, 7), row[3].replace(" ", " 23:59").slice(0, 16), "", "No Show"] : row));
    expect(ways.get("R13")!.map(([step]) => step)).toEqual(["Created", "Paid"]);
    expect(ways.get("R3")!.map(([step]) => step)).toEqual(["Created", "No Show"]);
  });
  it("say nothing of the kind where nobody stayed away, or where that hour is picked as a step", () => {
    expect(read(bookings("Completed")).columns.away).toBeUndefined();
    const picked = read(bookings(), ["Created At", "Reserved For", "Arrived At", "Left At"]);
    expect(picked.told).not.toContain("have a step of that name, at “Reserved For”");
    expect(picked.ways.get("R3")!.filter(([step]) => step === "No Show").length).toBeLessThan(2);
  });
  it("whose hour most never came to, without a word why, keep it as a step", () => {
    const rows = bookings("Completed").map((row, id) => id % 10 < 5 ? [...row.slice(0, 5), "", "", "", "", "Completed"] : row);
    expect(read(rows).steps).toContain("Reserved For");
    // And where hardly anybody came at all, whatever is said of them.
    expect(read(bookings().map((row, id) => id % 10 < 7 ? [...row.slice(0, 4), "", "", "", "", "", "No Show"] : row)).steps).toContain("Reserved For");
  });
  it("name that hour in other languages, too", () => {
    expect(["Reserved For", "Booked for", "Reserviert für", "Gebucht für", "Réservé pour", "Reservado para", "Gereserveerd voor"].filter((name) => !agreedName(name))).toEqual([]);
    expect(["Gebucht", "Reserved by", "Booked at"].filter(agreedName)).toEqual([]);
  });
});

describe("round LM-C335: tasks handed out side by side", () => {
  const NAMES = ["Intake", "Finance Review", "Security Review", "Legal Review", "Signature"], iso = (time: number) => new Date(time).toISOString();
  /** Three reviews are asked for at once; the legal one lies for `legal` days, the others for one. */
  const contracts = (legal: number, { column = "Assigned On", beside = true, dayOnly = false, others = 1, late = 0, blank = 0 } = {}) => { const next = dice(7); return Array.from({ length: 200 }, (_, id) => {
    let now = MONDAY + id * 7 * HOUR;
    const task = (step: number, came: number, days: number): Step => { const begun = came + days * DAY * (0.6 + 0.8 * next()), at = begun + HOUR * (1 + next()); return { step, at, own: { [column]: next() < blank ? "" : dayOnly ? iso(came).slice(0, 10) : iso(next() < late ? begun + HOUR : came), start_timestamp: iso(begun) } }; };
    const intake = task(0, now, others / 10); now = intake.at;
    const reviews: Step[] = [];
    for (const step of [1, 2, 3]) { const one = task(step, now, step === 3 ? legal : others); reviews.push(one); if (!beside) now = one.at; }
    reviews.sort((a, b) => a.at - b.at);
    return trace(id, [intake, ...reviews, task(4, reviews[2].at, 1)]);
  }); };
  const lying = (traces: readonly Trace[]) => wholly(leftLyingSlices(wholly(logCasesSlices(traces, NAMES)).table, calendarSeconds));
  it("are told by how long each lies, from when it came in", () => {
    const told = lying(contracts(4))!;
    expect(told.label).toBe("Assigned On");
    expect(told.steps[0]).toMatchObject({ step: 3, times: 200 });
    expect(told.steps.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1);
    expect(told.odd!.step).toBe(3);
    expect(told.odd!.median / 86_400).toBeGreaterThan(3.5);
    expect(told.odd!.median / 86_400).toBeLessThan(4.5);
    expect(plainText(leftLyingSentence(told, NAMES, words)!)).toMatch(/^“Legal Review” lies longest before anybody begins it: typically [\d.]+ hours from “Assigned On” to its start, the other steps [\d.]+ hours\.$/);
    expect(leftLyingTable(told, NAMES, true)).toMatchObject({ about: "How long each task lies from “Assigned On” to its start, in working hours", rows: expect.arrayContaining([expect.arrayContaining(["Legal Review", 200])]) });
  });
  it("name none where all lie about as long", () => {
    const told = lying(contracts(1.1))!;
    expect(told.steps).toHaveLength(5);
    expect([told.odd, leftLyingSentence(told, NAMES, words)]).toEqual([null, null]);
  });
  it("are left to the waits between the steps where they come one after the other, and where only the day is known", () => {
    expect(lying(contracts(4, { beside: false }))).toBeNull();
    // Every one lies for two days at least, so that each day is before its start.
    expect(lying(contracts(80, { others: 20 }))).not.toBeNull();
    expect(lying(contracts(80, { others: 20, dayOnly: true }))).toBeNull();
    expect(lying(contracts(4, { column: "Changed On" }))).toBeNull();
  });
  it("are not where the column often says a time after the start, or is often empty", () => {
    expect([lying(contracts(4, { late: 0.02, blank: 0.1 })) === null, lying(contracts(4, { late: 0.15 })), lying(contracts(4, { blank: 0.5 }))]).toEqual([false, null, null]);
  });
  it("stand in In short instead of the wait for whichever ended last, and in the report", () => {
    const traces = contracts(4), lines = shortLines(NAMES, traces);
    expect(lines.filter((line) => line.includes("lies longest before anybody begins it"))).toHaveLength(1);
    expect(lines.filter((line) => /spend most time between .* and “Legal Review”/.test(line))).toEqual([]);
    expect(reportSections(found(NAMES, traces)).flatMap(({ blocks }) => blocks).filter((block) => block.kind === "subheading" && block.text === LYING_PART)).toHaveLength(1);
    expect(found(NAMES, traces).sheets().map(({ name }) => name)).toContain("Tasks before their start");
  });
  it("know such a column by its name", () => {
    expect(["Received at", "Assigned On", "assignedAt", "Allocated date", "Zugewiesen am", "Date d'affectation", "Asignado el"].map(handedOutNamed)).toEqual([true, true, true, true, true, false, true]);
    expect(["Assigned To", "Assigned by", "Assigned Group", "Planned assigned date", "Zugewiesen an"].filter(handedOutNamed)).toEqual([]);
  });
});

describe("round LM-C335: a way that is gone twice", () => {
  const NAMES = ["Loaded", "Departed", "Arrived", "Discharged"];
  /** At sea for sixteen days to the port where the ship is changed, eight from there on; `slow`: how many times as long boxes lie at one of these; `late`: and the second way takes to one port.  */
  const boxes = (slow = 1, late = 1, first = 16) => { const next = dice(23); return Array.from({ length: 400 }, (_, id) => {
    const change = ["MAPTM", "SGSIN", "ESALG", "LKCMB"][Math.floor(next() * 4)], from = ["CNSHA", "CNNGB", "VNSGN"][Math.floor(next() * 3)], to = ["DEHAM", "NLRTM", "BEANR"][Math.floor(next() * 3)];
    let at = MONDAY + id * 5 * HOUR;
    const go = (step: number, days: number, port: string): Step => ({ step, at: at += days * DAY * (0.8 + 0.4 * next()), own: { port } });
    return trace(id, [go(0, 0, from), go(1, 1, from), go(2, first, change), go(3, 1, change), go(0, change === "ESALG" ? 3 * slow : 3, change), go(1, 1, change), go(2, to === "DEHAM" ? 8 * late : 8, to), go(3, 1, to)]);
  }); };
  /** What is found at the steps of each port: the port, the two steps, days there and elsewhere, and which time a case goes that way. */
  const slowPorts = (traces: readonly Trace[]) => (found(NAMES, traces).atOwnSteps ?? []).map(({ value, found: { at } }) => [value, at && [at.from === null ? "" : NAMES[at.from], NAMES[at.to]].join(" to "), at && Math.round(at.mean / 86_400), at && Math.round(at.others / 86_400), at?.nth]);
  it("is held against the same time of other cases", () => {
    expect(slowPorts(boxes())).toEqual([]);
    expect(slowPorts(boxes(3))).toEqual([["ESALG", "Discharged to Loaded", 9, 3, undefined]]);
  });
  it("and says which time it is that takes long", () => {
    const told = found(NAMES, boxes(1, 1.6)).atOwnSteps ?? [];
    expect(slowPorts(boxes(1, 1.6))).toEqual([["DEHAM", "Departed to Arrived", 13, 8, 2]]);
    // Both ways take as long: they are one.
    expect(slowPorts(boxes(1, 1.6, 8))).toEqual([["DEHAM", "Departed to Arrived", expect.any(Number), 8, undefined]]);
    const { way, mean, others, at } = told[0].found;
    expect(plainText(ownStepsSentence({ way, mean, others, times: 100, at: { ...at!, all: true } } as never, "cases with port “DEHAM”", null, false, NAMES, (seconds) => `${Math.round(seconds / 86_400)} days`)!)).toBe("From “Departed” to “Arrived” with port “DEHAM” it takes 13 days on average the second time, with others 8 days.");
  });
});

describe("round LM-C335: a few seconds in a case of hours", () => {
  const NAMES = ["CreateShipment", "PostInvoice"];
  const orders = (slow: number) => { const next = dice(5); return Array.from({ length: 400 }, (_, id) => {
    const tenant = ["acme-eu", "bolt-us", "corsa-uk", "delta-fr"][Math.floor(next() * 4)], begun = MONDAY + id * 23 * MINUTE, own = (from: number) => ({ tenant, start_timestamp: new Date(from).toISOString() });
    const shipped = begun + 2500 * (0.7 + 0.6 * next()), posting = shipped + 5 * HOUR * (0.7 + 0.6 * next()), posted = posting + (tenant === "acme-eu" ? slow : 3) * SECOND * (0.7 + 0.6 * next());
    return trace(id, [{ step: 0, at: Math.round(shipped), own: own(begun) }, { step: 1, at: Math.round(posted), own: own(Math.round(posting)) }]);
  }); };
  it("are told where one client's take many times as long, not where they take a second more", () => {
    expect(shortLines(NAMES, orders(41)).filter((line) => line.includes("“PostInvoice” typically takes longer with tenant “acme-eu”"))).toHaveLength(1);
    expect(shortLines(NAMES, orders(4)).filter((line) => line.includes("acme-eu"))).toEqual([]);
  });
});

describe("round LM-C335: a start with thousandths of a second", () => {
  const runs = (zone: string, start: string) => Array.from({ length: 30 }, (_, id) => ({ case_id: `O${id}`, attributes: {}, events: [0, 1].map((step) => ({ activity: step, resource: null, timestamp: `2026-01-22 07:4${step}:00.536${zone}`, attributes: { START_TS_: `2026-01-22 07:4${step}:${start}${zone}` } })) })) as unknown as Trace[];
  it("is saved with them, as the ends are", () => {
    for (const zone of ["", "Z", "+01:00"]) expect(logCsvText(runs(zone, "00.020"), ["Post", "Notify"]).split("\n")[1]).toContain(`2026-01-22 07:40:00.020${zone}`);
    expect(JSON.stringify([...logSheet(runs("", "00.020"), ["Post", "Notify"]).rows][0])).toContain(JSON.stringify(Date.UTC(2026, 0, 22, 7, 40, 0, 20)));
  });
  it("and a whole second without any", () => expect(logCsvText(runs("", "00.000"), ["Post", "Notify"]).split("\n")[1]).toMatch(/,2026-01-22 07:40:00\r?$/));
});

describe("round LM-C335: the value of a reference", () => it("is no amount", () => {
  expect(["documentReferenceValue", "Reference Value", "Referenz Wert", "barcode_value", "Identifier value"].map(amountKind)).toEqual([null, null, null, null, null]);
  expect(["Order Value", "Invoice value", "Claim Value", "Auftragswert"].filter((name) => amountKind(name) === null)).toEqual([]);
}));
