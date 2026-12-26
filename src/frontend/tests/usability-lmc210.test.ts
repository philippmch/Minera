// Round LM-C210: a low rating is told with the step that led to it, and one change of a wait is told once.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { guessedCsvRoles, stepEachRowText } from "../src/components/CsvColumnPicker";
import { guessCsvRoles } from "../src/csv-column-guess";
import { UTC_CLOCK } from "../src/log-clock";
import { changesInBrief, furtherTimes, logChangeSlices, wholeChangeSentence, type LogChanges } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { numberSentence, numberStandOutSlices } from "../src/numbers-by-value";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 8);

describe("who did a step", () => {
  const people = ["Dana Hill", "Omar Said", "Lea Voss"], when = (at: number) => `${String(at + 1).padStart(2, "0")}.03.2026 09:${10 + at}`;
  /** Four cases of three steps each. */
  const guess = (header: readonly string[], row: (index: number, step: number, at: number) => readonly string[]) =>
    guessCsvRoles([...header], Array.from({ length: 12 }, (_, at) => [...row(Math.floor(at / 3), at % 3, at)])).resourceColumn;
  it("stands beside the employee whose leave it is", () => {
    expect(guess(["Antrags-ID", "Mitarbeiter", "Aktion", "Zeitstempel", "Ausgeführt von"], (index, step, at) => [`${4400 + index}`, people[index % 3], ["Beantragt", "Genehmigt", "Gebucht"][step], when(at), people[(index + step) % 3]])).toBe("Ausgeführt von");
  });
  it("is a grader, and in Portuguese a servant, but no server", () => {
    expect(guess(["Submission ID", "Workflow State", "Updated At", "Grader"], (index, step, at) => [`${610 + index}`, ["submitted", "in review", "graded"][step], when(at), step ? people[index % 3] : ""])).toBe("Grader");
    const files = (values: readonly string[]) => guess(["Nº do protocolo", "Andamento", "Data/Hora", "Servidor", "Setor"], (index, step, at) => [`2026.${index + 55}`, ["Aberto", "Em análise", "Deferido"][step], when(at), values[step], ["Obras", "Saúde"][at % 2]]);
    expect(files(people)).toBe("Servidor");
    expect(files(["srv-01", "srv-02", "srv-03"])).not.toBe("Servidor");
  });
});

describe("a user who has a case", () => {
  const roles = (users: (rental: number, step: number) => string, column = "user_id") => guessedCsvRoles(["rental_id", "event_name", "event_ts", column, "city"],
    Array.from({ length: 200 }, (_, at) => { const rental = Math.floor(at / 4), step = at % 4; return [`r_${880 + rental}`, ["reserved", "unlocked", "returned", "paid"][step], new Date(START + at * HOUR).toISOString(), users(rental, step), ["Leeds", "York"][rental % 2]]; })).resourceColumn;
  it("is its customer where nearly every case has another", () => {
    expect(roles((rental) => `u${rental % 40}`)).toBeUndefined();
    expect(roles((rental) => `u${rental % 40}`, "userId")).toBeUndefined();
  });
  it("does the steps where a few have all cases, several work on one, or the column says so", () => {
    expect(roles((rental) => `u${rental % 6}`)).toBe("user_id");
    expect(roles((rental, step) => `u${rental + step}`)).toBe("user_id");
    expect(roles((rental) => `u${rental % 40}`, "assigned_user")).toBe("assigned_user");
  });
});

describe("a rating and what led to it", () => {
  /** Visits, some of which nobody came to; most are rated afterwards, or a call follows the low ones. */
  const visits = (unlucky: "before" | "after") => {
    const roll = dice(210), names = ["Booked", "No show", "Visited", "Rated", "Called back"];
    const traces = Array.from({ length: 900 }, (_, index) => {
      const bad = roll() < 0.15, rated = roll() < 0.6, stars = bad ? 1 + Math.floor(2 * roll()) : 4 + Math.floor(2 * roll());
      const steps = [0, ...(bad && unlucky === "before" ? [1, 0] : []), 2, ...(rated ? [3] : []), ...(bad && rated && unlucky === "after" ? [4] : [])];
      return { case_id: `V${index}`, attributes: { Region: ["North", "South", "West"][Math.floor(3 * roll())], ...(rated ? { rating: String(stars) } : {}) },
        events: steps.map((activity, at) => ({ activity, timestamp: new Date(START + (index + at) * HOUR).toISOString(), attributes: {} })) };
    }) as unknown as Trace[];
    return wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), names)).map((item) => plainText(numberSentence(item)));
  };
  it("names the step that came before it, though no other case is rated as low", () => {
    expect(visits("before")).toEqual([expect.stringMatching(/^Cases going through “No show” have a lower rating: on average 1\.\d, the others 4\.\d\.$/u)]);
  });
  it("does not name one that is done because of it", () => {
    expect(visits("after")).toEqual([]);
  });
});

describe("one change of a wait", () => {
  const NAMES = ["Received", "Visit", "Assessed", "Decided"];
  /** Four cases a day; from July on the assessment of those of 85 or more takes twice as long, or that of all cases. */
  const read = (whose: "old" | "all") => {
    const roll = dice(85), traces = Array.from({ length: 1400 }, (_, index) => {
      const day = Math.floor(index / 4), age = 65 + Math.floor(35 * roll()), slow = day >= 177 && (whose === "all" || age >= 85);
      let at = START + day * DAY + index % 4 * HOUR;
      return { case_id: `C${index}`, attributes: { Age: String(age) }, events: [0, 2, 8 * (slow ? 2 : 1), 2].map((days, activity) => ({ activity, attributes: {}, timestamp: new Date(at += days * (0.6 + 0.8 * roll()) * DAY).toISOString() })) };
    }) as unknown as Trace[];
    const log = wholly(logCasesSlices(traces, NAMES)), periods = wholly(periodOverviewSlices(log, UTC_CLOCK, calendarSeconds));
    const changes = wholly(logChangeSlices(traces, log, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods));
    return { periods, changes, brief: changesInBrief(periods, changes, NAMES, longDuration).map(({ text }) => plainText(text)), whole: wholeChangeSentence(periods, changes, NAMES, longDuration) };
  };
  it("is one line where it lies in one part of the cases", () => {
    const { brief } = read("old");
    expect(brief).toHaveLength(1);
    expect(brief[0]).toMatch(/^Since Jul 2026 cases take .* longer.* cases with Age of 8\d or more/u);
  });
  it("is told of all cases where all of them wait longer", () => {
    const { brief } = read("all");
    expect(brief[0]).toMatch(/^Since Jul 2026 cases take .* longer/u);
    expect(brief.join(" ")).not.toContain("Age");
  });

  it("is that of the part it lies in, with what it makes of all cases, where only the part's wait is told", () => {
    const { periods, changes } = read("all"), reason = periods!.change!.reasons[0], time = periods!.times[reason.time] ?? periods!.waits[reason.time - periods!.times.length];
    const names = periods!.rows.map((row) => ({ name: row.name.short, cases: 100, median: 8 * 86_400, usable: true })), at = periods!.change!.row, days = 86_400;
    const band = (min: number) => ({ id: `case:Age|${min}`, name: { short: `${min} or more`, words: `cases with Age of ${min} or more` }, band: { min, max: 99 }, holds: () => true });
    const wait = { value: { kind: "time", from: time.from, to: time.to }, group: band(85), since: periods!.rows[at].name, from: "2026-07-01", cases: [300, Math.round(0.9 * periods!.change!.cases[1])], median: [8 * days, 16 * days], others: [8 * days, 8 * days], also: [], periods: names, at };
    const only = { ...changes, parts: [], steps: [], kinds: [], whole: [], only: undefined, times: [wait] } as unknown as LogChanges;
    const brief = changesInBrief(periods, only, NAMES, longDuration).map(({ text }) => plainText(text));
    expect(brief).toHaveLength(1);
    expect(brief[0]).toMatch(/^Since Jul 2026 cases with Age of 85 or more typically spend 16 days between “Visit” and “Assessed”, 8 days before\. That makes cases take .* longer: .* on average, .* before\.$/u);
    expect(plainText(wholeChangeSentence(periods, only, NAMES, longDuration)!)).toMatch(/Most of that comes from cases with Age of 85 or more\.$/u);
    // The same wait of a range that is cut at another number.
    const part = { group: band(90), at, mean: [12 * days, 20 * days], reasons: [{ from: time.from, to: time.to }] };
    expect(furtherTimes(periods, { ...only, parts: [part] } as unknown as LogChanges)).toEqual([]);
    expect(furtherTimes(periods, { ...only, parts: [{ ...part, mean: [20 * days, 12 * days] }] } as unknown as LogChanges)).toHaveLength(1);
  });
});

describe("a step column with another value on every row", () => {
  const names = ["Order", "Step", "Remark", "Date"], steps = ["Received", "Packed", "Shipped", "Delivered"];
  const rows = Array.from({ length: 80 }, (_, i) => [`O-${100 + Math.floor(i / 4)}`, steps[i % 4], `called ${i} times about box ${i * 7}`, `2026-03-${String(1 + i % 28).padStart(2, "0")}`]);
  it("is told when chosen, with the column to take", () => {
    expect(stepEachRowText(names, rows, "Remark", "Order")).toBe("“Remark” has another value on nearly every row, and each would become a step of its own. Choose the column that says what happened, such as “Step”.");
  });
  it("names no other where the guess has none", () => {
    const few = rows.map(([order, , remark, date]) => [order, remark, date]);
    expect(stepEachRowText(["Order", "Remark", "Date"], few, "Remark", "Order")).toMatch(/Choose the column that says what happened\.$/u);
  });
  it("is not told of steps that come back, nor of a handful of rows", () => {
    expect(stepEachRowText(names, rows, "Step", "Order")).toBeNull();
    expect(stepEachRowText(names, rows.slice(0, 12), "Remark", "Order")).toBeNull();
  });
});
