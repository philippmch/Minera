// Round LM-C211: what the customer is asked comes after the end, and small logs say who keeps cases waiting.
import { describe, expect, it } from "vitest";
import { asksCustomer } from "../src/asked-after";
import { attributeBreakdowns, stepStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { endGrouping } from "../src/case-groups";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseTarget, countTarget, runningCaseSlices, targetResultSlices } from "../src/case-target";
import { guessCsvRoles } from "../src/csv-column-guess";
import { casesOfLogSlices } from "../src/flat-cases";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { caseEndings, measuresAnswers } from "../src/open-cases";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 8);

/** Orders that are delivered, six in ten of which are rated an hour later (`last`), and a few cancelled. */
function orders(last = "customer_rated", after?: string) {
  const roll = dice(211), names = ["placed", "delivered", last, "cancelled", ...(after ? [after] : [])];
  const traces = Array.from({ length: 600 }, (_, index) => {
    const cancelled = roll() < 0.06, rated = !cancelled && roll() < 0.6;
    const steps = cancelled ? [[0, 0], [3, 6]] : [[0, 0], [1, 30 + 10 * roll()], ...(rated ? [[2, 90 + 40 * roll()], ...(after ? [[4, 200]] : [])] : [])];
    return { case_id: `O${index}`, attributes: {}, events: steps.map(([activity, at]) => ({ activity, timestamp: new Date(START + index * HOUR + at * MINUTE).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  return { traces, names, rated: traces.filter(({ events }) => events.some(({ activity }) => activity === 2)).length };
}

describe("what the customer is asked once the case is done", () => {
  it("is told by the step's name, in several languages", () => {
    for (const name of ["customer_rated", "Rated by tenant", "Survey answered", "CSAT received", "CustomerFeedback", "Bewertung abgegeben", "Avis client", "Encuesta respondida", "Review posted", "Klanttevredenheid"]) expect(asksCustomer(name), name).toBe(true);
    for (const name of ["Credit rating", "Site survey", "Review", "Reviewed", "Under review", "Interview feedback", "Rate agreed", "Generated", "Delivered", "Risk rating set"]) expect(asksCustomer(name), name).toBe(false);
  });
  it("leaves no order unfinished whose customer said nothing", () => {
    const { traces, names, rated } = orders(), { stopped, open, asked } = caseEndings(traces, names);
    expect(stopped).toBeNull();
    expect(open).toBeNull();
    expect(asked).toMatchObject({ asked: ["customer_rated"], done: ["delivered"], cases: rated, total: 600 });
    expect(asked!.doneMedian! / 60).toBeLessThan(40);
    expect(asked!.median! / 60).toBeGreaterThan(40);
    expect(measuresAnswers(asked!)).toBe(true);
  });
  it("is no end of its own on Compare, and no reason for longer cases", () => {
    const { traces, names } = orders(), table = wholly(casesOfLogSlices(traces, names));
    expect(endGrouping(table, wholly(runningCaseSlices(table)))!.groups.map(({ name }) => name.short)).toEqual(["delivered", "cancelled"]);
    expect(stepStandOuts(traces, names).map(({ label }) => label).filter((label) => label.includes("customer_rated"))).toEqual([]);
  });
  it("does not make an order late that was delivered in time", () => {
    const { traces, names, rated } = orders(), table = wholly(casesOfLogSlices(traces, names)), hours = { on: false } as never;
    const within = caseTarget({ amount: "45", unit: "minutes" }, hours)!, answered = caseTarget({ amount: "45", unit: "minutes", span: ["placed", "customer_rated"] }, hours)!;
    const [whole, span] = wholly(targetResultSlices(table, [within, answered], calendarSeconds, wholly(runningCaseSlices(table))));
    expect(countTarget(whole)).toMatchObject({ met: 600, missed: 0 });
    expect(countTarget(span)).toMatchObject({ met: 0, missed: rated });
  });
  it("is asked of no other step, and of none that work follows on", () => {
    const paid = orders("paid");
    expect(caseEndings(paid.traces, paid.names).asked).toBeUndefined();
    expect(caseEndings(paid.traces, paid.names).stopped!.ids.length).toBeGreaterThan(200);
    const refunded = orders("customer_rated", "refund");
    expect(caseEndings(refunded.traces, refunded.names).asked).toBeUndefined();
  });
});

describe("an end few cases come to", () => {
  /** Every case takes one of `paths`, the first of each hundred the first ones. */
  const table = (names: string[], paths: (index: number) => number[], cases = 600) => wholly(casesOfLogSlices(Array.from({ length: cases }, (_, index) => ({ case_id: `P${index}`, attributes: {},
    events: paths(index).map((activity, at) => ({ activity, timestamp: new Date(START + index * HOUR + at * 20 * MINUTE).toISOString(), attributes: {} })) })) as unknown as Trace[], names));
  it("counts as one too where the customer is asked after it as after the usual one", () => {
    const parcels = table(["sent", "delivered", "replaced", "rated"], (index) => [0, ...(index % 100 < 6 ? [2] : [1]), ...(index % 2 ? [3] : [])]);
    expect(endGrouping(parcels, wholly(runningCaseSlices(parcels)))!.groups.map(({ name, cases }) => [name.short, cases])).toEqual([["delivered", 564], ["replaced", 36]]);
  });
  it("is told, but not that all cases that are over end alike", () => {
    const told = (log: ReturnType<typeof table>, running: Uint8Array) => { const ends = endGrouping(log, running)!; return endBoardSentences(wholly(endBoardSlices(log, running, ends, [], UTC_CLOCK, calendarSeconds)), log.names); };
    const alike = table(["asked", "answered"], (index) => index < 599 ? [0, 1] : [0]), running = wholly(runningCaseSlices(alike));
    expect(running.filter(Boolean).length).toBeGreaterThan(0);
    expect(told(alike, running)).toEqual([]);
    const two = table(["asked", "answered", "refused"], (index) => index < 599 ? [0, index % 10 ? 1 : 2] : [0]);
    expect(told(two, wholly(runningCaseSlices(two))).length).toBeGreaterThan(0);
  });
});

describe("who keeps cases waiting", () => {
  /** Theses with the days until each is marked, by professor. */
  const theses = (cases: number, days: (professor: number, roll: () => number) => number, professors = 4) => {
    const roll = dice(2), names = ["Submitted", "Graded"];
    const traces = Array.from({ length: cases }, (_, index) => {
      const professor = index % professors, begin = START + index * 2 * DAY;
      return { case_id: `S${index}`, attributes: { Supervisor: ["Nagy", "Olsen", "Weiss", "Adeyemi"][professor] }, events: [[0, begin], [1, begin + Math.round(days(professor, roll)) * DAY]].map(([activity, at]) => ({ activity, timestamp: new Date(at).toISOString(), attributes: {} })) };
    }) as unknown as Trace[];
    return waitStandOuts(traces, attributeBreakdowns(traces), names);
  };
  const skewed = (typical: number, roll: () => number) => typical * Math.exp(0.75 * Math.sqrt(-2 * Math.log(roll())) * Math.cos(2 * Math.PI * roll()));
  it("is said of 25 cases of a hundred that take from three days to three months", () => {
    expect(theses(100, (professor, roll) => skewed(professor === 0 ? 30 : 11, roll)).map(({ value }) => value)).toEqual(["Nagy"]);
  });
  it("is not said where they take as long as the others", () => {
    expect(theses(100, (_, roll) => skewed(14, roll))).toEqual([]);
  });
  it("is said of the slower of two with about as many cases, and else of the smaller", () => {
    const [slow] = theses(201, (professor, roll) => skewed(professor === 1 ? 30 : 11, roll), 2);
    expect(slow).toMatchObject({ value: "Olsen", cases: 100, others: 101 });
    const [quick] = theses(200, (professor, roll) => skewed(professor === 0 ? 11 : 30, roll), 2);
    expect(quick.value).toBe("Olsen");
  });
});

describe("who waits on a table", () => {
  const guess = (servers: readonly string[]) => guessCsvRoles(["Check No", "Event", "Event Time", "Server", "Table"], Array.from({ length: 12 }, (_, at) =>
    [`${7000 + Math.floor(at / 3)}`, ["Seated", "Ordered", "Paid"][at % 3], `2026-03-0${1 + Math.floor(at / 3)} 19:${10 + at}:00`, servers[Math.floor(at / 3) % servers.length], `T${at % 5}`])).resourceColumn;
  it("is a server with a person's name, not a computer", () => {
    expect(guess(["Maria Gomez", "Tom Reed", "Ana Ruiz"])).toBe("Server");
    expect(guess(["web-01", "web-02", "db-01"])).not.toBe("Server");
  });
});
