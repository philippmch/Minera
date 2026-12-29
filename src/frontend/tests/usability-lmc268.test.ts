// Round LM-C268: logs of a theatre list, card disputes, a translation agency and a brewery: a step the next shift goes on with, rows a status calls
// off, planned times beside the real ones, "Fertig" as the time a step was done, and what a filter's own cases need not be told.
import { describe, expect, it } from "vitest";
import { UTC_CLOCK } from "../src/log-clock";
import { caseDateSlices } from "../src/case-dates";
import { compareSlices, comparisonSentences } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { fileWithSpellsTogether, goesOnWith, shiftChanges, workedSpellSlices } from "../src/csv-worked-spells";
import { stepsReadTogether } from "../src/csv-step-marks";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { onlyLate, onPlanSentence, onPlanSlices } from "../src/on-plan";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const MINUTE = HOUR / 60, iso = (time: number) => new Date(time).toISOString();

describe("round LM-C268: steps handed over at a change of shift", () => {
  const spell = (step: string, who: string, start: number, end: number) => ({ step, who, start: start * HOUR, end: end * HOUR });
  const always = () => true;

  it("goes on with another's step only where it was handed over", () => {
    const rows = [spell("Boil", "Ida", 11, 14), spell("Boil", "Bo", 14.1, 16), spell("Cool", "Bo", 16, 17)];
    expect([...goesOnWith(rows)]).toEqual([0, 1, 2]);
    expect([...goesOnWith(rows, always)]).toEqual([0, 0, 2]);
    expect([...goesOnWith(rows, () => false)]).toEqual([0, 1, 2]);
    // Cooled in between: boiled again. And two at once are two steps.
    expect([...goesOnWith([rows[0], spell("Cool", "Cem", 14, 15), spell("Boil", "Bo", 15, 16)], always)]).toEqual([0, 1, 2]);
    expect([...goesOnWith([rows[0], spell("Boil", "Bo", 13, 16)], always)]).toEqual([0, 1]);
  });

  /** When a step was stopped and gone on with by another: at 5:00, 13:00 and 21:00, but for the given part of them. */
  const pairs = (elsewhere: number) => { const draw = dice(31); return Array.from({ length: 160 }, (_, at): [number, number] => { const time = START + at * DAY + (draw() < elsewhere ? 24 * draw() : [5, 13, 21][at % 3]) * HOUR + (10 * draw() - 5) * MINUTE; return [time, time + 6 * MINUTE * draw()]; }); };
  it("sees the times at which shifts change, and none where another goes on at any hour", () => {
    const handed = shiftChanges(pairs(0.1))!;
    expect(handed(START + 13 * HOUR, START + 13 * HOUR + 5 * MINUTE)).toBe(true);
    expect(handed(START + 9 * HOUR, START + 9 * HOUR + 5 * MINUTE)).toBe(false);
    expect(shiftChanges(pairs(0.9))).toBeUndefined();
    expect(shiftChanges(pairs(0).slice(0, 12))).toBeUndefined();
  });

  /** Batches of four steps round the clock; what is not over at a change of shift (`changes`: hours of the day) the next one goes on with. */
  const batches = (changes: readonly number[], again = 0) => {
    const draw = dice(11);
    return Array.from({ length: 260 }, (_, id) => {
      let time = START + id * 13 * HOUR + draw() * HOUR, shift = 0;
      const events: unknown[] = [], row = (activity: number, from: number, to: number, who: string) => events.push({ activity, resource: who, timestamp: iso(to), attributes: { start_timestamp: iso(from) } });
      for (const step of [0, 1, 2, 3]) {
        const until = time + (1 + 3 * draw()) * HOUR;
        for (let from = time; from < until;) {
          const day = Math.floor(from / DAY) * DAY, change = [...changes, ...changes.map((hour) => hour + 24)].map((hour) => day + hour * HOUR).find((at) => at > from + 10 * MINUTE) ?? Infinity;
          row(step, from, Math.min(until, change), `P${shift % 7}`);
          if (change < until) shift++;
          from = Math.min(until, change) + (change < until ? 4 * MINUTE : 0);
        }
        time = until + 20 * MINUTE;
        if (draw() < again) { row(step, time, time + HOUR, `Q${Math.floor(9 * draw())}`); time += 1.4 * HOUR; }
      }
      return { case_id: `B${id}`, attributes: {}, events } as unknown as Trace;
    });
  };
  it("offers to read them as one, not where another checks a step again at any hour", () => {
    const found = wholly(workedSpellSlices(batches([5, 13, 21])));
    expect(found).toMatchObject({ begun: "start_timestamp" });
    expect(found!.handed).toBeGreaterThan(0.1 * found!.rows);
    expect(found!.again).toBe(found!.handed);
    expect(wholly(workedSpellSlices(batches([], 0.3)))).toBeNull();
    expect(wholly(workedSpellSlices(batches([])))).toBeNull();
  });
  it("gives a step of two shifts to whoever worked longest on it, with the other beside", async () => {
    const lines = ["Batch,Step,Operator,On,Off,Litres"], two = (hour: number) => String(hour).padStart(2, "0");
    for (let day = 1; day <= 28; day++) lines.push(`B${day},Boil,Ida,2025-02-${two(day)} 09:00,2025-02-${two(day)} 13:00,50`, `B${day},Boil,Bo,2025-02-${two(day)} 13:06,2025-02-${two(day)} 14:36,50`, `B${day},Cool,Bo,2025-02-${two(day)} 15:00,2025-02-${two(day)} 16:00,50`);
    const apart = new File([`${lines.join("\n")}\n`], "batches.csv"), written = await fileWithSpellsTogether(apart, ",", { caseColumn: "Batch", activityColumn: "Step", timestampColumn: "Off", resourceColumn: "Operator" }, "On", apart);
    const out = (await written.text()).trim().split("\n");
    expect(out[0]).toBe("Batch,Step,Operator,On,Off,Litres,Operator (also),on hold (hours)");
    expect(out).toHaveLength(57);
    expect(out).toContain("B7,Boil,Ida,2025-02-07 09:00,2025-02-07 14:36,50,Bo,0.1");
    expect(out).toContain("B7,Cool,Bo,2025-02-07 15:00,2025-02-07 16:00,50,,0");
    expect(stepsReadTogether(written)!.text).toContain("“Operator (also)”");
  });
});

describe("round LM-C268: a list of what was planned, and what came of it", () => {
  const HEAD = ["Visit", "Day", "Ward", "Scheduled start", "Scheduled end", "Arrived", "Treated", "Left", "Status"], STEPS = ["Arrived", "Treated", "Left"];
  const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(Math.round(minutes) % 60).padStart(2, "0")}`;
  /** 240 visits, one in eight called off; every 40th is planned from 23:30 to half past midnight. */
  const rows = Array.from({ length: 240 }, (_, at) => {
    const start = at % 40 === 1 ? 23 * 60 + 30 : 8 * 60 + (at * 25) % 540, off = at % 8 === 3, day = `${String(1 + at % 28).padStart(2, "0")}/${String(1 + at % 12).padStart(2, "0")}/2025`;
    return [`V${1000 + at}`, day, ["North", "South", "East"][at % 3], clock(start), clock(start + 60), ...(off ? ["", "", ""] : [clock(start + 3), clock(start + 20), clock(start + 58)]), off ? (at % 16 === 3 ? "Cancelled" : "No show") : "Completed"];
  });
  const columns = milestoneColumns(HEAD, rows)!, lines = withMilestoneSteps([HEAD, ...rows].map((row) => row.join(",")).join("\n"), ",", milestonePlan(HEAD, columns, STEPS)).trim().split("\n");

  it("takes the real times for steps, and a row called off for a step of that name when it was planned", () => {
    expect(columns.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(STEPS);
    expect(columns.calledOff).toMatchObject({ flag: "Status", at: "Scheduled start", day: "Day", values: ["Cancelled", "No show"] });
    const third = lines.filter((line) => line.includes("V1003")), eleventh = lines.filter((line) => line.includes("V1011"));
    expect(third).toHaveLength(1); expect(third[0]).toMatch(/,Cancelled,04\/04\/2025 09:15/);
    expect(eleventh).toHaveLength(1); expect(eleventh[0]).toMatch(/,No show,12\/12\/2025 /);
    expect(lines).toHaveLength(1 + 3 * 210 + 30);
    expect(milestoneText(columns, STEPS)).toContain("whose Status is “Cancelled” or “No show” is a step of that name, at “Scheduled start”");
  });
  it("writes the planned times with their day, past midnight the next one", () => {
    const usual = lines.find((line) => line.includes("V1000"))!, late = lines.find((line) => line.includes("V1001"))!;
    expect(usual).toContain("01/01/2025 08:00"); expect(usual).toContain("01/01/2025 09:00");
    expect(late).toContain("02/02/2025 23:30"); expect(late).toMatch(/03\/02\/2025 00:30/);
  });
  it("makes no step of a status where such rows have their times", () => {
    const done = rows.map((row) => row[5] ? row : [...row.slice(0, 5), "09:00", "09:20", "10:00", row[8]]);
    expect(milestoneColumns(HEAD, done)?.calledOff).toBeUndefined();
  });
});

describe("round LM-C268: planned and real times", () => {
  /** 1,400 visits planned by the quarter of an hour; of the ones of `slow` seven in ten come an hour late, of the others one in ten. */
  const names = ["Arrived", "Treated", "Left"];
  const visits = (slow: string, share = 0.1, days = false) => { const draw = dice(17); return Array.from({ length: 1400 }, (_, id) => {
    const planned = START + Math.floor(300 * draw()) * DAY + (32 + Math.floor(36 * draw())) * 15 * MINUTE, ward = ["North", "South", "East", "West"][id % 4], late = draw() < (ward === slow ? 0.7 : share);
    let time = planned + (late ? 45 + 30 * draw() : 8 * draw()) * MINUTE;
    const attributes = { Ward: ward, "Scheduled start": days ? iso(planned).slice(0, 10) : iso(planned) };
    return { case_id: `V${id}`, attributes: {}, events: names.map((_name, activity) => { const event = { activity, resource: null, timestamp: iso(time), attributes }; time += (15 + 40 * draw()) * MINUTE; return event; }) } as unknown as Trace;
  }); };
  const exported = (traces: readonly Trace[]) => ({ dataset: "log", activities: names.map((name, at) => ({ name, count: traces.length, start_count: at ? 0 : traces.length, end_count: at === 2 ? traces.length : 0 })), edges: [0, 1].map((source) => ({ source, target: source + 1, count: traces.length })), trace_count: traces.length, event_count: 3 * traces.length, variants: [{ count: traces.length, activities: [0, 1, 2] }], resources: { resources: [] } }) as unknown as MineraExport;
  const found = (traces: readonly Trace[], more = {}) => wholly(reportFindingSlices({ data: exported(traces), traces, working: { on: false, text: "" }, map: null, mapNote: null, ...more } as never));
  const report = (traces: readonly Trace[], more = {}) => reportSections(found(traces, more)).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])).filter((line) => line.includes("Scheduled start"));

  it("says how many steps come late, and whose", () => {
    const [line] = report(visits("East"));
    expect(line).toMatch(/^“Arrived” is more than 15 minutes later than “Scheduled start” in 2\d% of the cases, typically by [\d.]+ (?:minutes|hours?)\. With Ward “East” that is (6[5-9]|7\d)%, with the others (8|9|1[0-3])%\.$/);
  });
  it("names nobody where all are late alike, and says nothing of steps in time or of days without hours", () => {
    const [line] = report(visits("", 0.3));
    expect(line).toMatch(/in (2[6-9]|3[0-4])% of the cases/); expect(line).not.toContain(" With ");
    expect(report(visits("", 0.01))).toEqual([]);
    expect(report(visits("East", 0.1, true))).toEqual([]);
  });
  it("does not tell the cases kept because they are late that they are", () => {
    const traces = visits("East"), all = wholly(casesOfLogSlices(traces, names)), dates = wholly(caseDateSlices(traces, UTC_CLOCK, new Float64Array(traces.length).fill(NaN)));
    const [item] = wholly(onPlanSlices({ ...all, dates } as never)), kept = Array.from(item.late, (index) => traces[index]);
    expect(plainText(onPlanSentence(item, names) as never)).toContain("“Arrived” is more than 15 minutes later");
    expect(onlyLate(item)).toBe(false);
    expect(report(kept)[0]).toContain("in 100% of the cases");
    expect(report(kept, { allCases: traces.length, filters: ["the picked cases"] })).toEqual([]);
  });
  it("keeps a planned start as a date that nothing is to be done by", () => {
    const traces = visits("East"), dates = wholly(caseDateSlices(traces, UTC_CLOCK, new Float64Array(traces.length).fill(NaN)));
    expect([...dates.values()]).toEqual([expect.objectContaining({ label: "Scheduled start", begins: true, named: false })]);
  });
});

describe("round LM-C268: the time a step was done", () => {
  const rowsOf = () => Array.from({ length: 40 }, (_, at) => [`P${100 + Math.floor(at / 4)}`, ["Angebot", "Satz", "Lektorat", "Lieferung"][at % 4], ["Kern", "Aydin", "Roth"][at % 3], `2025-03-${String(1 + at % 28).padStart(2, "0")} 08:00`, `2025-03-${String(1 + at % 28).padStart(2, "0")} 15:30`]);
  it.each([["Begonnen", "Fertig"], ["Begonnen", "Fertiggestellt"], ["Angefangen", "Abgeschlossen"], ["Commencé", "Terminé"], ["Iniciado", "Finalizado"]])("is “%s … %s”'s second", (begun, done) => {
    expect(guessCsvRoles(["Auftrag", "Schritt", "Bearbeiter", begun, done], rowsOf()).timestampColumn).toBe(done);
  });
});

describe("round LM-C268: cases a filter keeps", () => {
  const names = ["Ordered", "Printed", "Packed"], draw = dice(41);
  // Four presses, one of them with one job in four; the kept cases are 200 of that press's.
  const traces = Array.from({ length: 1200 }, (_, id) => { const press = `Press ${1 + id % 4}`, packer = draw() < 0.5 ? "Mo" : "Lee"; return { case_id: `J${id}`, attributes: {}, events: [0, 1, 2].map((activity) => ({ activity, resource: [`Clerk ${id % 3}`, press, activity === 2 && id % 4 === 2 && id < 800 && draw() < 0.9 ? "Mo" : packer][activity], timestamp: iso(START + id * HOUR + activity * DAY * (1 + draw())), attributes: {} })) } as unknown as Trace; });
  const table = wholly(casesOfLogSlices(traces, names)), sides = Uint8Array.from(traces, (_, id) => id % 4 === 2 && id < 800 ? 1 : 2);
  const lines = (keptBy?: readonly string[]) => comparisonSentences(wholly(compareSlices(table, sides, calendarSeconds, [], null, null))!, [{ short: "The cases shown", words: "the cases shown" }, { short: "Left out", words: "the cases the filters leave out" }], { duration: longDuration, share: shareText, ...(keptBy ? { keptBy } : {}) } as never).map(plainText).filter((line) => / does “/.test(line));
  it("are not told whose work all of them are, but whose more of them are", () => {
    expect(lines().some((line) => line.startsWith("Press 3 does “Printed” in 100% of them"))).toBe(true);
    const kept = lines(["200 picked cases"]);
    expect(kept.some((line) => line.includes("Press 3"))).toBe(false);
    expect(kept.some((line) => line.startsWith("Mo does “Packed” in 9"))).toBe(true);
  });
});
