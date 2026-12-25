// Round LM-C177: cases that are only shorter because more of them are cancelled, which is told once, beside a filter as well; a value that is missing together with another column; and a column of how many tickets that is no case.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOutTable, durationStandOuts, type DurationStandOut } from "../src/attribute-breakdown";
import { summarizeClusters } from "../src/cluster-overview";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { compareCases, comparisonSentences } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { endBehind, endedOtherwiseSlices, endedOtherwiseWords } from "../src/ended-otherwise";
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

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2, 8);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** A case of steps, each so many days after the one before. */
const trace = (index: number, attributes: Record<string, string>, steps: readonly (readonly [step: number, days: number])[]) => {
  let time = START + index * HOUR;
  return { case_id: `C-${index}`, attributes, events: steps.map(([activity, days]) => ({ activity, timestamp: new Date(time += days * DAY).toISOString(), attributes: {} })) } as unknown as Trace;
};
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const short = (traces: Trace[], names: readonly string[]) => inShort(wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));

const STAY = ["Booked", "Check-in", "Check-out", "Paid", "Cancelled"];
/** Bookings of a hotel: those of the portal are cancelled more often, or, with `quicker`, come sooner as well. */
const bookings = (quicker = false) => {
  const next = randomly(3);
  return Array.from({ length: 2000 }, (_, index) => {
    const Source = ["Portal", "Phone", "Website"][Math.floor(next() * 3)], ahead = (10 + 20 * next()) * (quicker && Source === "Portal" ? 0.4 : 1);
    return trace(index, { Source }, next() < (Source === "Portal" ? 0.42 : 0.08) ? [[0, 0], [4, ahead * 0.4]] : [[0, 0], [1, ahead], [2, 1 + 4 * next()], [3, 0.2]]);
  });
};

describe("round LM-C177: cases that only end another way", () => {
  const longer = (traces: Trace[]): DurationStandOut[] => {
    const breakdowns = attributeBreakdowns(traces), took = traces.map(({ events }) => (Date.parse(events.at(-1)!.timestamp!) - Date.parse(events[0].timestamp!)) / 1000);
    return wholly(endedOtherwiseSlices(durationStandOuts(traces, breakdowns, STAY), breakdowns, () => logCasesSlices(traces, STAY), traces, (index) => took[index]));
  };
  it("are shorter as more of them are cancelled", () => {
    const items = longer(bookings()), portal = items.find(({ value }) => value === "Portal")!;
    expect(portal.ends).toMatchObject({ step: 4, name: "Cancelled" });
    expect(endedOtherwiseWords(portal.ends!)).toMatch(/^as more of them end with “Cancelled” \(4\d%, \d% of the others\)$/);
    expect(JSON.stringify(durationStandOutTable(items))).toContain("as more of them end with “Cancelled”");
  });
  it("are shorter by themselves where those that are not cancelled are, too", () => {
    const items = longer(bookings(true)), portal = items.find(({ value }) => value === "Portal")!;
    expect(portal.ends).toBeUndefined();
    expect(JSON.stringify(durationStandOutTable(items))).not.toContain("as more of them");
  });
  it("are found by the places of the durations, not by a few cases", () => {
    // Half of either side's ends take 10 and 90 in the order; the first side has more of the short ones.
    expect(endBehind({ cases: [80, 20], sum: [800, 1800] }, { cases: [20, 80], sum: [200, 7200] })).not.toBeNull();
    expect(endBehind({ cases: [50, 50], sum: [500, 2500] }, { cases: [50, 50], sum: [2500, 4500] })).toBeNull();
    expect(endBehind({ cases: [3, 1], sum: [30, 90] }, { cases: [20, 80], sum: [200, 7200] })).toBeNull();
  });
});

describe("round LM-C177: nights that are the stay itself", () => {
  const stays = (days: (nights: number, next: () => number) => number) => {
    const next = randomly(22), traces = Array.from({ length: 1500 }, (_, index) => {
      const nights = [1, 1, 2, 2, 3, 4, 7][Math.floor(next() * 7)];
      return trace(index, { Nights: String(nights), Price: String(Math.round(nights * 100 * (0.9 + 0.2 * next()))) }, [[0, 0], [1, 1 + 3 * next()], [2, days(nights, next)]]);
    });
    return durationStandOuts(traces, attributeBreakdowns(traces), ["Booked", "Arrived", "Left"]).map(({ key }) => key);
  };
  it("do not make a booking take longer, nor does their price", () => {
    expect(stays((nights, next) => nights - 0.2 + 0.1 * next())).toEqual([]);
  });
  it("do where they are not the time itself", () => {
    expect(stays((nights, next) => (nights === 7 ? 9 : 2) * (0.4 + 1.2 * next()))).toContain("Nights");
  });
});

describe("round LM-C177: two groups of cases beside each other", () => {
  const said = (traces: Trace[], names: readonly string[], first: (trace: Trace) => boolean) => {
    const compared = compareCases(wholly(casesOfLogSlices(traces, names)), Uint8Array.from(traces, (one) => first(one) ? 1 : 2), calendarSeconds)!;
    return comparisonSentences(compared, [{ short: "Shown", words: "the cases shown" }, { short: "Left out", words: "the cases the filters leave out" }], { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));
  };
  it("say once that more of the one are cancelled", () => {
    const lines = said(bookings(), STAY, ({ attributes }) => attributes!.Source === "Portal");
    expect(lines[0]).toMatch(/, as more of them end with “Cancelled”: 4\d%.*, \d% of the cases the filters leave out\.$/);
    expect(lines.filter((line) => line.includes("“Cancelled”"))).toHaveLength(1);
    expect(lines.join("\n")).not.toMatch(/“Check-in”|“Check-out”|“Paid”/);
  });
  it("still say what those do less often that are not cancelled", () => {
    const next = randomly(17), traces = bookings().map((one) => one.events.length > 2 && next() < (one.attributes!.Source === "Portal" ? 0.1 : 0.6)
      ? { ...one, events: [...one.events, { ...one.events.at(-1)!, activity: 5 }] } : one);
    expect(said(traces, [...STAY, "Reviewed"], ({ attributes }) => attributes!.Source === "Portal").join("\n")).toContain("“Reviewed”");
  });
  it("tell the way around a step that one of them never takes as one", () => {
    const next = randomly(4), names = ["Picked up", "Customs", "Hub", "Delivered"], traces = Array.from({ length: 800 }, (_, index) => {
      const abroad = index % 2 === 0, days = (from: number) => from * (0.7 + 0.6 * next());
      return trace(index, { To: abroad ? "US" : "DE" }, abroad ? [[0, 0], [1, days(1)], [2, days(9)], [3, days(1)]] : [[0, 0], [2, days(5)], [3, days(1)]]);
    });
    const lines = said(traces, names, ({ attributes }) => attributes!.To === "DE").join("\n");
    expect(lines).toMatch(/between “Picked up” and “Hub”/);
    expect(lines).not.toMatch(/less between “Customs” and “Hub”|less between “Picked up” and “Customs”/);
  });
});

describe("round LM-C177: what comes of a value", () => {
  it("is not told again as the step that whoever is turned down does not reach", () => {
    const next = randomly(6), names = ["Applied", "Rated", "Rejected", "Admitted", "Enrolled"], traces = Array.from({ length: 1500 }, (_, index) => {
      const Subject = ["Medicine", "Law", "History"][Math.floor(next() * 3)];
      return trace(index, { Subject }, next() < (Subject === "Medicine" ? 0.75 : 0.3) ? [[0, 0], [1, 2], [2, 1]] : [[0, 0], [1, 2], [3, 1], [4, 3]]);
    });
    const found = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces))).filter(({ label }) => label.includes("Medicine"));
    expect(found.map(({ step }) => names[step])).toEqual(["Rejected"]);
    expect(JSON.stringify(found)).not.toContain("Enrolled");
  });
});

describe("round LM-C177: a value that is missing", () => {
  const NAMES = ["Booked", "Seen", "Billed", "No-show"];
  const visits = (away: (known: boolean, reminded: boolean) => number) => {
    const next = randomly(8);
    return Array.from({ length: 2400 }, (_, index) => {
      const known = next() < 0.5, reminded = next() < 0.6;
      return trace(index, { Patient: known ? "Known" : "New", ...(reminded ? { Reminder: next() < 0.5 ? "SMS" : "Mail" } : {}) }, next() < away(known, reminded) ? [[0, 0], [3, 9]] : [[0, 0], [1, 9], [2, 2]]);
    });
  };
  const told = (traces: Trace[]) => wholly(combinedCauseSlices(traces, wholly(logCasesSlices(traces, NAMES)), attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).map((item) => plainText(causeSentence(item, NAMES, longDuration)));
  const NEW_ONES = (known: boolean, reminded: boolean) => known || reminded ? 0.04 : 0.28;
  it("is told together with the value of another column", () => {
    const lines = told(visits(NEW_ONES)).filter((line) => line.includes("no Reminder"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/Patient “New” and no Reminder go through “No-show”/);
  });
  it("is told by itself where the other column makes no difference", () => {
    const lines = told(visits((_, reminded) => reminded ? 0.04 : 0.28)).filter((line) => line.includes("no Reminder"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("Patient");
  });
  it("is told once in the first lines, not of the new patients alone as well", () => {
    const lines = short(visits(NEW_ONES), NAMES).filter((line) => line.includes("Patient “New”"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("no Reminder");
  });
});

describe("round LM-C177: which column is the case", () => {
  const table = (many: string, count: (index: number) => string) => {
    const next = randomly(2), names = ["ts", "refund_id", "event", "actor", many], rows = Array.from({ length: 60 }, (_, index) => ["requested", "checked", "paid"].map((step, at) =>
      [new Date(START + (index + at * (1 + 20 * next())) * HOUR).toISOString(), `RF${9000 + index}`, step, "ann", count(index)])).flat().sort(([a], [b]) => a < b ? -1 : 1);
    return guessCsvRoles(names, rows).caseColumn;
  };
  it("is never how many tickets, guests or orders there are", () => {
    for (const name of ["tickets", "Number of guests", "order_count", "Anzahl der Tickets"]) expect([name, table(name, (index) => String(1 + index % 4))]).toEqual([name, "refund_id"]);
  });
  it("is one of that name whose values are ids", () => {
    const rows = Array.from({ length: 60 }, (_, index) => [`T-${1000 + Math.floor(index / 3)}`, ["opened", "answered", "closed"][index % 3], new Date(START + index * HOUR).toISOString()]);
    expect(guessCsvRoles(["tickets", "event", "ts"], rows).caseColumn).toBe("tickets");
  });
});

describe("round LM-C177: what sets a group of cases apart", () => {
  it("reads as the filters do", () => {
    const [first] = summarizeClusters({ family: "PROFILE_CLUSTERING", labels: [0, 0, 1, 1], clusters: [[0, 1], [2, 3]], inertia: 0, feature_names: ["trace:system@Salesforce", "event:channel@web"], centroids: [[1, 1], [0, 0]],
      diagnostics: { computed: true, converged: true, trace_count: 4, feature_count: 2, cluster_count: 2, iterations: 1, message: "" } } as never);
    expect(first.more.map(({ label }) => label)).toEqual(["channel “web”", "system “Salesforce”"]);
  });
});
