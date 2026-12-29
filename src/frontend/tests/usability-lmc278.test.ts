// Round LM-C278: cases that last until something ends them, ends that a column tells, days by which something is to be ready, and findings that only echo another one.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, deadlineName, stepsNamedLike } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping } from "../src/case-groups";
import { runningCaseSlices } from "../src/case-target";
import { combinedCauseSlices } from "../src/combined-causes";
import { plannedColumnName } from "../src/csv-column-guess";
import { casesOfLogSlices, flatCaseSlices } from "../src/flat-cases";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { leavingSlices } from "../src/lasting";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { caseEndingSlices, casesLast } from "../src/open-cases";
import { countedCasesSlices, logCasesSlices } from "../src/over-time";
import { orderChangeSlices } from "../src/share-changes";
import { skippedStepSentence, skippedStepSlices } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { saidByWayBefore } from "../src/way-before";
import { weekTimeSlices } from "../src/week-times";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 9);
type Step = readonly [name: string, at: number];
function logOf(cases: readonly (readonly Step[])[], attributes: (index: number) => Record<string, string> = () => ({})) {
  const names = [...new Set(cases.flatMap((steps) => steps.map(([name]) => name)))];
  return { names, traces: cases.map((steps, index) => ({ case_id: `C${index}`, attributes: attributes(index), events: [...steps].sort((a, b) => a[1] - b[1]).map(([name, at]) => ({ activity: names.indexOf(name), timestamp: new Date(at).toISOString(), attributes: {} })) })) as unknown as Trace[] };
}

describe("round LM-C278: cases that last until something ends them", () => {
  /** 400 policies taken out over a year, paid every 30 days, `leave` of them cancelled at one payment or another; the log ends after 400 days. */
  const policies = (leave: number) => {
    const luck = dice(11), end = START + 400 * DAY;
    return logOf(Array.from({ length: 400 }, () => {
      const steps: Step[] = [["Taken out", START + luck() * 350 * DAY]];
      for (let at = steps[0][1] + 2 * DAY; at <= end; at += (29 + 2 * luck()) * DAY) { if (steps.length > 1 && luck() < leave) { steps.push(["Cancelled", at]); break; } steps.push(["Premium paid", at]); }
      return steps;
    }));
  };
  it("are told as still going on, not as ended with the last payment", () => {
    const { traces, names } = policies(0.04), endings = wholly(caseEndingSlices(traces, names));
    expect(casesLast(endings)).toBe(true);
    expect(endings.open!.end!.lasting).toEqual(["Premium paid"]);
    const { table, running } = wholly(logCasesSlices(traces, names)), grouping = endGrouping(table, running)!;
    expect(grouping.lasting).toBe(true);
    const said = endBoardSentences(wholly(endBoardSlices(table, running, grouping, [], UTC_CLOCK, calendarSeconds))!, names).map(plainText);
    expect(said[0]).toMatch(/^\d+% of the cases still go on when the log ends, and \d+% have ended with “Cancelled”\. Of cases as long in it \d+% are over within /);
    // Asked which steps they take, those that go on count as well.
    expect(wholly(countedCasesSlices(traces, names)).running.every((state) => state !== 1)).toBe(true);
  });
  it("are not found where cases end with a step some do again", () => {
    const luck = dice(3), { traces, names } = logOf(Array.from({ length: 300 }, () => { const at = START + luck() * 300 * DAY; return [["Ordered", at], ["Paid", at + DAY], ...(luck() < 0.2 ? [["Paid", at + 20 * DAY] as Step] : [])] as Step[]; }));
    expect(casesLast(wholly(caseEndingSlices(traces, names)))).toBe(false);
  });
  it("count how many are over by when as of those that had been there so long", () => {
    // Half of them leave on day 10; the others are looked at for 20 days or 200.
    const cases = Array.from({ length: 200 }, (_, at): Step[] => at % 2 ? [["In", START + (at % 4 === 1 ? 180 : 0) * DAY]] : [["In", START], ["Out", START + 10 * DAY]]);
    const { traces, names } = logOf([...cases, [["In", START], ["Out", START + 200 * DAY]]]), table = wholly(flatCaseSlices(traces, names)), out = (index: number) => table.offsets[index + 1] - table.offsets[index] === 2;
    const [month] = wholly(leavingSlices(table, out, (index) => !out(index)));
    expect(month.within).toBe("a month");
    expect(month.share).toBeCloseTo(100 / 201, 2);
  });
});

describe("round LM-C278: a step that is an end for the cases with a value", () => {
  /** Visits of insured animals are claimed for after they are paid, the others are not; `back` of all come back for a recheck. */
  const visits = (back: number, column: string) => {
    const luck = dice(7), insured = (index: number) => index % 5 < 3;
    return logOf(Array.from({ length: 600 }, (_, index) => {
      const at = START + index * 12 * HOUR, steps: Step[] = [["Seen", at], ["Paid", at + HOUR]];
      if (luck() < back) steps.push(["Recheck", at + 6 * DAY]);
      if (insured(index)) steps.push(["Claim sent", at + DAY], ["Claim paid", at + 8 * DAY]);
      return steps;
    }), (index) => ({ [column]: insured(index) ? index % 2 ? "Fidelis" : "PetSure" : "None" }));
  };
  it("is not asked about", () => {
    for (const back of [0, 0.2]) {
      const { traces, names } = visits(back, "Insurer");
      expect(wholly(caseEndingSlices(traces, names)).stopped, String(back)).toBeNull();
      const states = wholly(runningCaseSlices(wholly(casesOfLogSlices(traces, names))));
      expect([...states].filter((state) => state === 2)).toHaveLength(0);
    }
  });
  it("nor where such cases have no value, unless it may only be filled in later", () => {
    // One in ten leaves without being seen; their insurer is known all the same, the number of a claim is not.
    const { traces, names } = visits(0.2, "Insurer"), left = names.push("Left") - 1, column = (key: string, known: (index: number, gone: boolean) => boolean) => traces.map((trace, index) => {
      const gone = index % 10 === 0;
      return { ...trace, attributes: known(index, gone) ? { [key]: index % 2 ? "Fidelis" : "PetSure" } : {}, events: gone ? [trace.events[0], { ...trace.events[1], activity: left }] : trace.events };
    }) as unknown as Trace[];
    expect(wholly(caseEndingSlices(column("Insurer", (index) => index % 5 < 3), names)).stopped).toBeNull();
    expect(wholly(caseEndingSlices(column("Claimed from", (index, gone) => !gone && index % 5 < 3), names)).stopped!.ids.length).toBeGreaterThan(150);
  });
  it("is where the column says how far a case has come", () => {
    const { traces, names } = visits(0, "Status");
    expect(wholly(caseEndingSlices(traces, names)).stopped!.ids.length).toBeGreaterThan(200);
  });
});

describe("round LM-C278: a day by which something is to be ready", () => {
  it("is a deadline in Nordic files as well", () => {
    for (const name of ["Klart senast", "Svar senest", "Leverans senast", "Määräaika"]) { expect(plannedColumnName(name), name).toBe(true); expect(deadlineName(name), name).toBe(true); }
    for (const name of ["Senast ändrad", "Senest opdateret", "Åtgärdad"]) expect(plannedColumnName(name), name).toBe(false);
  });
  it("is met by the step that says so, not by the end of the case", () => {
    const met = (date: string, steps: string[]) => stepsNamedLike(date, steps)?.flatMap((is, at) => is ? [steps[at]] : []) ?? null;
    expect(met("Klart senast", ["Anmäld", "Besök", "Åtgärdad", "Fakturerad"])).toEqual(["Åtgärdad"]);
    expect(met("Promised for", ["Ordered", "Lenses cut", "Ready", "Collected"])).toEqual(["Ready"]);
    // A due date says nothing of what is to be ready.
    expect(met("Due date", ["Ordered", "Ready", "Collected"])).toBeNull();
    expect(met("Promised delivery", ["Ready", "Shipped"])).toEqual(["Shipped"]);
  });
});

describe("round LM-C278: what only echoes an earlier step or another day", () => {
  /** Visits: one in four has an operation, is paid for in the evening and looked at again; `late`: the evening itself brings them back. */
  const visits = (late: boolean) => {
    const luck = dice(19);
    return logOf(Array.from({ length: 1600 }, (_, index) => {
      const at = START + Math.floor(index / 8) * DAY + (index % 8) * HOUR / 4, operated = luck() < 0.25, evening = late ? luck() < 0.3 : operated ? luck() < 0.9 : luck() < 0.1, paid = at + (evening ? 9 : 2) * HOUR + luck() * HOUR;
      const steps: Step[] = [["Checked in", at], ...(operated ? [["Operation", at + HOUR] as Step] : []), ["Paid", paid]];
      if (luck() < (late ? evening ? 0.6 : 0.1 : operated ? 0.8 : 0.05)) steps.push(["Recheck", paid + 7 * DAY]);
      return steps;
    }));
  };
  const byPaid = (late: boolean) => { const { traces, names } = visits(late); return wholly(weekTimeSlices(wholly(logCasesSlices(traces, names)), UTC_CLOCK, calendarSeconds)).filter((item) => item.kind === "step" && item.at !== undefined && names[item.at] === "Paid"); };
  it("is not told of the hour of the later one", () => { expect(byPaid(false)).toEqual([]); });
  it("but it is where the hour makes the difference", () => { expect(byPaid(true).length).toBeGreaterThan(0); });

  it("is told by the step before that says most of it", () => {
    // Ten cases of each kind: with and without A before B, told of or not, going on or not.
    const names = ["A", "B"], cases = Array.from({ length: 200 }, (_, at) => at), withA = (index: number) => index % 2 === 0;
    const offsets = new Int32Array(201), steps: number[] = [], at: number[] = [];
    for (const index of cases) { if (withA(index)) steps.push(0); at.push(steps.length); steps.push(1); offsets[index + 1] = steps.length; }
    const table = { names, offsets, steps: Uint16Array.from(steps) } as unknown as Parameters<typeof saidByWayBefore>[0], own = cases.map((index) => Number(withA(index) ? index % 10 !== 0 : index % 10 === 1));
    expect(saidByWayBefore(table, cases, at, own, cases.map((index) => Number(withA(index))))).toBe(true);
    expect(saidByWayBefore(table, cases, at, own, own)).toBe(false);
    // Not where the step itself is the one told of.
    expect(saidByWayBefore(table, cases, at, own, cases.map((index) => Number(withA(index))), 0)).toBe(false);
  });

  /** Loans returned after four days, or five at the first desk: what comes back on a Monday lies for three; `kind`: only what the second desk had asked for on a Thursday does. */
  const loans = (kind: boolean) => {
    const luck = dice(29);
    return logOf(Array.from({ length: 2000 }, (_, index) => {
      const asked = START + (index % 350) * DAY + luck() * 6 * HOUR, back = asked + (index % 3 ? 5 : 4) * DAY, day = new Date(back).getUTCDay(), started = new Date(asked).getUTCDay();
      const slow = kind ? started === 4 && index % 3 === 0 : day === 1;
      return [["Asked for", asked], ["Returned", back], ["Shelved", back + (slow ? 3 * DAY : 0.8 * DAY) * (0.8 + 0.4 * luck())]] as Step[];
    }), (index) => ({ Desk: index % 3 ? "One" : "Two" }));
  };
  const waited = (kind: boolean) => {
    const { traces, names } = loans(kind), cases = wholly(logCasesSlices(traces, names));
    return wholly(combinedCauseSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds)).filter(({ causes, waits }) => waits && causes.some((cause) => cause.kind === "day"));
  };
  it("is not told of the day the case began on where the wait goes by the day it began on", () => {
    expect(waited(false)).toEqual([]);
    expect(waited(true).length).toBeGreaterThan(0);
  });
});

describe("round LM-C278: a step left out after another one", () => {
  const visits = () => {
    const luck = dice(43);
    return logOf(Array.from({ length: 2400 }, (_, index) => {
      const at = START + index * 3 * HOUR, operated = luck() < 0.25, tested = operated && luck() < 0.7, booked = operated && luck() < 0.6, steps: Step[] = [["Seen", at]];
      if (tested) steps.push(["Blood test", at + HOUR / 2]);
      if (operated) steps.push(["Operation", at + HOUR]);
      steps.push(["Discharged", at + 3 * HOUR]);
      if (booked) steps.push(["Recheck booked", at + 3.1 * HOUR]);
      steps.push(["Paid", at + 4 * HOUR]);
      if (luck() < (operated ? booked ? 0.05 : 0.3 : 0.02)) steps.push(["Emergency return", at + 4 * DAY]);
      else if (booked) steps.push(["Recheck done", at + 9 * DAY]);
      return steps;
    }));
  };
  it("is told with what it is done after, though most cases never have it", () => {
    const { traces, names } = visits(), cases = wholly(logCasesSlices(traces, names)), found = wholly(skippedStepSlices(cases, null)), said = found.map((item) => plainText(skippedStepSentence(item, names)));
    expect(said.find((line) => line.includes("Emergency return"))).toMatch(/^(?:Where “Recheck booked” is left out|Without “Recheck booked”) after “Operation”, (?:2|3)\d% of the cases go on to “Emergency return”, (?:otherwise|with it) \d%\.$/);
    // Blood is taken before operations alone: that a recheck is booked comes of these.
    expect(found.filter(({ step, extra }) => extra && names[step] === "Blood test")).toEqual([]);
  });
});

describe("round LM-C278: how cases end by a step that belongs to another one", () => {
  it("is told of the other one", () => {
    const luck = dice(83), { traces, names } = logOf(Array.from({ length: 2000 }, (_, index) => {
      const at = START + index * 3 * HOUR, operated = luck() < 0.3, tested = operated && luck() < 0.65, steps: Step[] = [["Seen", at]];
      if (tested) steps.push(["Blood test", at + HOUR / 2]);
      if (operated) steps.push(["Operation", at + HOUR]);
      steps.push([luck() < (operated ? 0.5 : 0.05) ? "Sent on" : "Sent home", at + 3 * HOUR]);
      return steps;
    })), { table, running } = wholly(logCasesSlices(traces, names));
    const said = endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [{ id: "step", label: "Step", column: false, groups: [] } as never], UTC_CLOCK, calendarSeconds))!, names).map(plainText);
    expect(said.some((line) => line.includes("Operation"))).toBe(true);
    expect(said.filter((line) => line.includes("Blood test"))).toEqual([]);
  });
});

describe("round LM-C278: which of two steps comes first", () => {
  /** Policies with a claim within two years and a premium after 200 days (from day 400 on after `later`), over 1,100 days. */
  const policies = (later: number) => {
    const luck = dice(61), end = 1_100 * DAY;
    return logOf(Array.from({ length: 3000 }, (_, index) => {
      const at = index / 3000 * 890 * DAY, pay = at + (at > 400 * DAY ? later : 200) * DAY, claim = at + luck() * 730 * DAY, steps: Step[] = [["Taken out", START + at]];
      if (pay < end) steps.push(["Paid", START + pay]);
      if (claim < end) steps.push(["Claimed", START + claim]);
      return steps;
    }));
  };
  const turned = (later: number) => { const { traces, names } = policies(later), cases = { ...wholly(logCasesSlices(traces, names)) }; cases.running = new Uint8Array(cases.running.length); return wholly(orderChangeSlices(cases, wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds))!)); };
  it("is no change where the later cases have not had the time for the other order", () => { expect(turned(200)).toEqual([]); });
  it("is one where they are paid far sooner", () => { expect(turned(5)).toHaveLength(1); });
});
