// Round LM-C176: a range of a number that only says what kind of case it is, also where the kind decides the step wholly and where two things come together; a first line that is not told twice; and what "In short" tells where it has room.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { amountKind } from "../src/case-amounts";
import { causeSentence, combinedCauseSlices, saysPartOf, type CombinedCause } from "../src/combined-causes";
import { compareCases, comparisonSentences } from "../src/compare";
import { casesOfLogSlices } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { asShown } from "../src/xlsx-cells";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2, 8);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const iso = (time: number) => new Date(time).toISOString();
const trace = (index: number, attributes: Record<string, string>, steps: readonly number[], by: (step: number) => string | undefined = () => undefined) =>
  ({ case_id: `C-${index}`, attributes, events: steps.map((activity, at) => ({ activity, resource: by(activity), timestamp: iso(START + index * HOUR + at * DAY), attributes: {} })) }) as unknown as Trace;
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const short = (traces: Trace[], names: readonly string[]) => inShort(wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));

describe("round LM-C176: an amount that only says what kind of case it is", () => {
  const NAMES = ["Booked", "Serviced", "Repaired", "Paid"];
  const jobs = (decide: (kind: string, price: number, next: () => number) => boolean, column: (kind: string, repaired: boolean) => Record<string, string>) => {
    const next = randomly(9);
    return Array.from({ length: 1200 }, (_, index) => {
      const kind = ["Inspection", "Inspection", "Accident"][Math.floor(next() * 3)], price = Math.round((kind === "Accident" ? 900 : 400) * (0.5 + next())), repaired = decide(kind, price, next);
      return trace(index, { ...column(kind, repaired), Price: String(price) }, [0, repaired ? 2 : 1, 3]);
    });
  };
  const labels = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces))).map(({ label }) => label).join("; ");
  it("is not told where every case of the kind is repaired and no other", () => {
    expect(labels(jobs((kind) => kind === "Accident", (Kind) => ({ Kind })))).not.toContain("Price");
  });
  it("is told where a column only says that the step was taken", () => {
    expect(labels(jobs((_, price, next) => next() < (price > 600 ? 0.8 : 0.1), (_, repaired) => ({ "Repair needed": repaired ? "yes" : "no" })))).toContain("Price");
  });
});

describe("round LM-C176: two things together that only say what kind of case it is", () => {
  const NAMES = ["Booked", "Arrived", "Room service", "Left"], PRICE: Record<string, number> = { Standard: 95, Superior: 140, Suite: 310 };
  const stays = (orders: (room: string, nights: number, price: number) => number, room: boolean) => {
    const next = randomly(5);
    return Array.from({ length: 3000 }, (_, index) => {
      const kind = next() < 0.6 ? "Standard" : next() < 0.75 ? "Superior" : "Suite", nights = [1, 1, 2, 2, 3, 4, 7][Math.floor(next() * 7)], price = Math.round(nights * PRICE[kind] * (0.85 + 0.4 * next()));
      return trace(index, { ...(room ? { Room: kind } : {}), Nights: String(nights), Price: String(price) }, next() < orders(kind, nights, price) ? [0, 1, 2, 3] : [0, 1, 3]);
    });
  };
  const pairs = (traces: Trace[]) => { const cases = wholly(logCasesSlices(traces, NAMES)); return wholly(combinedCauseSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).filter(({ causes }) => causes.length === 2).map((item) => plainText(causeSentence(item, NAMES, longDuration))).join("\n"); };
  const bySuite = (room: string) => room === "Suite" ? 0.45 : 0.12;
  it("are not told beside the kind, but where the log does not name it", () => {
    expect(pairs(stays(bySuite, true))).toBe("");
    expect(pairs(stays(bySuite, false))).toContain("Price");
  });
  it("are told where it is the two themselves", () => {
    expect(pairs(stays((_, nights, price) => nights === 2 && price >= 300 ? 0.7 : 0.1, true))).toMatch(/Nights “2”.*Price|Price.*Nights “2”/);
  });
});

describe("round LM-C176: the first lines of a log", () => {
  it("do not say of who did a step what is said of the column it stands in", () => {
    const pair = { causes: [{ kind: "value", key: "rate", words: "“Flexible”" }, { kind: "value", key: "source", words: "“Booking.com”" }], ids: new Int32Array(), comes: { step: 4, cases: 100, held: 40, others: 900, othersHeld: 80 } } as unknown as CombinedCause;
    expect(saysPartOf(pair, 4, { name: "booking.com" })).toBe(true);
    expect(saysPartOf(pair, 4, { name: "Direct" })).toBe(false);
    expect(saysPartOf(pair, 3, { name: "booking.com" })).toBe(false);
  });
  it("tell once that a step is done, and done again, more often with one value", () => {
    const next = randomly(6), traces = Array.from({ length: 1100 }, (_, index) => {
      const Part = ["Payments", "Login", "Search", "Admin"][Math.floor(next() * 4)], steps = [0, 1];
      while (next() < (Part === "Payments" ? 0.4 : 0.08) && steps.length < 12) steps.push(2, 1);
      return trace(index, { Part }, [...steps, 3]);
    });
    const lines = short(traces, ["Open", "In test", "Reopened", "Done"]).filter((line) => line.includes("Payments") && line.includes("“Reopened”"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/go through “Reopened”/);
  });
  it("tell a second value's step where there is room", () => {
    const next = randomly(8), traces = Array.from({ length: 1500 }, (_, index) => {
      const Type = ["Book", "Book", "Comic", "DVD"][Math.floor(next() * 4)], Reader = ["Child", "Adult", "Student"][Math.floor(next() * 3)];
      return trace(index, { Type, Reader }, [0, ...(next() < (Reader === "Student" ? 0.35 : 0.14) ? [1] : []), ...(next() < (Type === "DVD" ? 0.42 : 0.12) ? [2] : []), 3]);
    });
    const lines = short(traces, ["Lent", "Renewed", "Reminded", "Returned"]).join("\n");
    expect(lines).toMatch(/Type “DVD” go through “Reminded”/);
    expect(lines).toMatch(/Reader “Student” go through “Renewed”/);
  });
  it("do not begin with a kind of case that goes without a step", () => {
    // Round LM-C175's rule: that inspections of young cars need no parts is how a workshop works.
    const next = randomly(12), traces = Array.from({ length: 1400 }, (_, index) => {
      const Job = next() < 0.5 ? "Inspection" : "Repair", Car = next() < 0.5 ? "Young" : "Old", parts = next() < (Job === "Inspection" && Car === "Young" ? 0 : 0.6);
      return trace(index, { Job, Car }, parts ? [0, 1, 2] : [0, 2]);
    }), lines = short(traces, ["Taken in", "Parts ordered", "Done"]), at = lines.findIndex((line) => line.includes("Job “Inspection”") && line.includes("Car “Young”"));
    expect(at).toBeGreaterThan(lines.findIndex((line) => line.includes("most common path") || line.includes("the same other path")));
  });
  it("leave to the report that one case in fifty needs nobody", () => {
    const next = randomly(7), traces = Array.from({ length: 1000 }, (_, index) => trace(index, {}, [0, 1, 2], (step) => step === 1 && index % 50 ? ["Ann Lee", "Bo Kim", "Cy Roth"][Math.floor(next() * 3)] : "system"));
    expect(short(traces, ["Asked", "Checked", "Sent"]).join("\n")).not.toContain("without a person");
  });
  it("tell a pair's end once, beside those with either alone", () => {
    const next = randomly(14), traces = Array.from({ length: 2400 }, (_, index) => {
      const Rate = next() < 0.5 ? "Flexible" : "Fixed", Source = ["Portal", "Phone", "Website"][Math.floor(next() * 3)], left = next() < (Rate === "Flexible" && Source === "Portal" ? 0.45 : Rate === "Flexible" ? 0.12 : 0.03);
      return trace(index, { Rate, Source }, left ? [0, 1, 4] : [0, 1, 2, 3]);
    }), lines = short(traces, ["Booked", "Confirmed", "Arrived", "Paid", "Cancelled"]);
    expect(lines.filter((line) => line.includes("“Flexible”") && line.includes("“Portal”"))).toHaveLength(1);
    expect(lines.find((line) => line.includes("“Portal”"))).toMatch(/with Rate “Flexible” and Source “Portal” .+with only the first of the two it is/);
  });
  it("tell at which hours the longest wait of all is longer", () => {
    const next = randomly(15), traces = Array.from({ length: 1200 }, (_, index) => {
      const start = START + Math.floor(index / 4) * DAY + Math.floor(next() * 24) * HOUR, hour = new Date(start + HOUR).getUTCHours(), wait = (hour >= 18 || hour < 6 ? 5 : 1) * (0.6 + 0.8 * next());
      return { case_id: `L-${index}`, attributes: {}, events: [start, start + HOUR, start + HOUR + wait * HOUR, start + HOUR + (wait + 0.2) * HOUR].map((time, activity) => ({ activity, timestamp: iso(time), attributes: {} })) } as unknown as Trace;
    });
    expect(short(traces, ["Drawn", "Analysed", "Validated", "Sent"]).join("\n")).toMatch(/From “Analysed” to “Validated” it typically takes .* where “Analysed” is between/);
  });
});

describe("round LM-C176: two groups of cases beside each other", () => {
  const NAMES = ["Asked", "Tested", "Answered"];
  const said = (traces: Trace[], first: (index: number) => boolean, words: string, keptBy?: string[]) => {
    const compared = compareCases(wholly(casesOfLogSlices(traces, NAMES)), Uint8Array.from(traces, (_, index) => first(index) ? 1 : 2), calendarSeconds)!;
    return comparisonSentences(compared, [{ short: "Shown", words }, { short: "The others", words: "the other cases" }], { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%`, keptBy }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")).join("\n");
  };
  it("do not say that a step is never repeated by those who never come to it", () => {
    const traces = Array.from({ length: 400 }, (_, index) => trace(index, {}, index % 2 ? [0, 2] : index % 4 ? [0, 1, 1, 2] : [0, 1, 2]));
    expect(said(traces, (index) => index % 2 === 1, "the cases shown")).not.toContain("more than once");
    const both = Array.from({ length: 400 }, (_, index) => trace(index, {}, index % 2 ? [0, 1, 2] : [0, 1, 1, 2]));
    expect(said(both, (index) => index % 2 === 1, "the cases shown")).toContain("more than once");
  });
  it("do not repeat the value the cases were kept by as who did a step", () => {
    const traces = Array.from({ length: 600 }, (_, index) => trace(index, {}, [0, 1, 2], (step) => step === 0 ? index % 3 && index % 5 ? "Phone" : "portal" : ["Ann Lee", "Bo Kim"][index % 2]));
    const kept = (index: number) => index % 3 === 0;
    expect(said(traces, kept, "the cases shown")).toContain("Portal does “Asked”");
    expect(said(traces, kept, "the cases shown", ["Source is “Portal”"])).not.toContain("does “Asked”");
    expect(said(traces, kept, "cases with Source “Portal”")).not.toContain("does “Asked”");
  });
});

describe("round LM-C176: a number that is the wait itself", () => {
  const NAMES = ["Booked", "Arrived", "Left"];
  const waits = (days: (nights: number, next: () => number) => number) => {
    const next = randomly(21), traces = Array.from({ length: 1500 }, (_, index) => {
      const nights = [1, 1, 2, 2, 3, 4, 7][Math.floor(next() * 7)], start = START + index * HOUR, arrived = start + (5 + 20 * next()) * DAY;
      return { case_id: `B-${index}`, attributes: { Nights: String(nights) }, events: [start, arrived, arrived + days(nights, next) * DAY].map((time, activity) => ({ activity, timestamp: iso(time), attributes: {} })) } as unknown as Trace;
    });
    return waitStandOuts(traces, attributeBreakdowns(traces), NAMES).map(({ key, step }) => `${key} ${step}`);
  };
  it("is no reason for it: seven nights from the arrival to the departure", () => {
    expect(waits((nights, next) => nights - 0.2 + 0.1 * next())).toEqual([]);
  });
  it("is told where it only makes the wait longer", () => {
    expect(waits((nights, next) => (nights === 7 ? 6 : 2) * (0.4 + 1.2 * next()))).toContain("Nights 2");
  });
});

describe("round LM-C176: numbers of a table", () => {
  it("read as Excel shows them", () => {
    for (const [stored, shown] of [["9.1038599999999992", "9.10386"], ["0.30000000000000004", "0.3"], ["-71.489999999999995", "-71.49"], ["104.49", "104.49"], ["12345678901234567890", "12345678901234567890"], ["1.0000000000000001E-5", "1.0000000000000001E-5"]]) expect(asShown(stored)).toBe(shown);
  });
  it("that name a place or a build are no amounts to add up", () => {
    for (const name of ["Build", "Breitengrad", "Längengrad", "Release"]) expect([name, amountKind(name)]).toEqual([name, null]);
    expect(amountKind("Build cost")).toBe(2);
  });
});
