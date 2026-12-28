// Round LM-C267: four logs of a town hall, a shipyard, a pharmacy and a law firm: a rush at some hours that is over the same day, a short wait that takes
// far longer since a month, a change that is one with its part's, a value that only goes with a missing one, and steps worked on in several spells.
import { describe, expect, it } from "vitest";
import { fileWithSpellsTogether, goesOnWith, workedSpellSlices } from "../src/csv-worked-spells";
import { stepsReadTogether } from "../src/csv-step-marks";
import { plainText } from "../src/log-parts";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
/** `then`: when a step is done (ms), from when the one before it was. */
type Step = readonly [activity: string, then: number | ((before: number) => number), who?: string];
/** 3,000 cases over 300 days; a step comes the hours given after the one before it, more or less. */
const log = (caseOf: (draw: () => number, late: boolean) => { steps: readonly Step[]; columns: Record<string, string> }, begins: (day: number, draw: () => number) => number = (day, draw) => day + 24 * HOUR * draw()) => {
  const draw = dice(23), names: string[] = [];
  const traces = Array.from({ length: 3000 }, (_, id) => {
    const day = START + DAY * Math.floor(300 * draw());
    let time = begins(day, draw);
    const { steps, columns } = caseOf(draw, day >= START + 190 * DAY);
    return { case_id: `C${id}`, attributes: {}, events: steps.map(([name, then, resource]) => {
      if (!names.includes(name)) names.push(name);
      time = typeof then === "number" ? time + then * HOUR * (0.5 + draw()) : then(time);
      return { activity: names.indexOf(name), resource: resource ?? null, timestamp: new Date(time).toISOString(), attributes: columns };
    }) } as unknown as Trace;
  });
  return { traces, names };
};
/** Every line of the report. */
const reportOf = ({ traces, names }: ReturnType<typeof log>) => {
  const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0 })), edges = new Map<string, { source: number; target: number; count: number }>(), paths = new Map<string, number>(), people = new Map<string, number>();
  let events = 0;
  for (const { events: own } of traces) {
    own.forEach(({ activity, resource }, at) => {
      events++; activities[activity].count++;
      if (resource) people.set(resource, (people.get(resource) ?? 0) + 1);
      if (!at) return;
      const source = own[at - 1].activity, key = `${source}>${activity}`, edge = edges.get(key) ?? { source, target: activity, count: 0 };
      edge.count++; edges.set(key, edge);
    });
    activities[own[0].activity].start_count++; activities[own.at(-1)!.activity].end_count++;
    const path = own.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1);
  }
  const data = { dataset: "log", activities, edges: [...edges.values()], trace_count: traces.length, event_count: events, variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })), resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) } } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : []));
};
const hourOf = (time: number) => new Date(time).getUTCHours();

describe("round LM-C267: hours of the day", () => {
  /** Packed at any hour of a day of two shifts and checked `busy` hours later between 13:00 and 17:00, else half an hour later; one in eight is left for the next day. */
  const packed = (busy: number) => log((draw) => ({ columns: {}, steps: [["Ordered", 0], ["Packed", (before) => { const day = Math.floor(before / DAY) * DAY; return day + (30 + 14 * draw()) * HOUR; }],
    ["Checked", (before) => before + (draw() < 0.13 ? 20 : (hourOf(before) >= 13 && hourOf(before) < 17 ? busy : 0.5) * (0.6 + 0.8 * draw())) * HOUR], ["Sent", 30]] }));

  it("tells a rush whose waits are over the same day, some of them after a night", () => {
    const line = reportOf(packed(2.6)).find((text) => /^From “Packed” to “Checked” it typically takes .* where “Packed” is between/.test(text));
    expect(line).toMatch(/2\.\d hours where “Packed” is between 1[23]:00 and 1[678]:00, (2\d|3\d) minutes at other times/);
  });
  it("tells none where every hour is alike, nor that the night waits for the morning", () => {
    expect(reportOf(packed(0.5)).filter((text) => /“Packed” is between/.test(text))).toEqual([]);
    // Asked at any hour, answered from 8:00 to 18:00 an hour or two after.
    const lines = reportOf(log((draw) => ({ columns: {}, steps: [["Asked", 0], ["Answered", (before) => { const at = before + (0.5 + 2 * draw()) * HOUR, hour = hourOf(at), day = Math.floor(at / DAY) * DAY; return hour < 8 ? day + (8 + 2 * draw()) * HOUR : hour >= 18 ? day + (32 + 2 * draw()) * HOUR : at; }], ["Closed", 50]] })));
    expect(lines.filter((text) => /“Asked” is between (0|1|2|3|4):00/.test(text))).toEqual([]);
  });
  it("says no step comes instead of another at some hours where it only follows within the hour", () => {
    // What was typed wrongly is put right within the hour; a quarter wait for the doctor and go out at eight the next morning.
    const lines = reportOf(log((draw) => ({ columns: {}, steps: [["Taken in", 0], ...(draw() < 0.25 ? [["Claimed", (before: number) => (Math.floor(before / DAY) + 1) * DAY + 8 * HOUR + 600_000 * draw()] as const] : draw() < 0.2 ? [["Corrected", 0.4], ["Claimed", 0.2]] as const : [["Claimed", 0.2] as const]), ["Filled", 3], ["Picked up", 40]] })));
    expect(lines.filter((text) => /“Corrected” comes instead of “Claimed”/.test(text))).toEqual([]);
  });
});

describe("round LM-C267: what changed", () => {
  /** Emptied after a month in all; from day 190 on the lorries of one site are weighed `slow` hours after they arrive, 0.6 before. */
  const weighed = (slow: number) => reportOf(log((draw, late) => { const site = draw() < 0.4 ? "North" : "South"; return { columns: { Site: site }, steps: [["Registered", 0], ["Placed", 60], ["Collected", 600], ["Arrived", 5], ["Weighed", late && site === "North" ? slow : 0.6], ["Invoiced", 200]] }; }));

  it("tells a short wait that takes many times as long, small as it is beside the case", () => {
    expect(weighed(3.8).find((text) => /^Since .*“North” typically spend 3\.\d hours between “Arrived” and “Weighed”, 3\d minutes before/.test(text))).toBeDefined();
  });
  it("says nothing of half as long again", () => {
    expect(weighed(0.9).filter((text) => /between “Arrived” and “Weighed”/.test(text) && /^Since/.test(text))).toEqual([]);
  });

  /** `family` and `others`: how many are adjourned, before and since. */
  const adjourned = (family: readonly [number, number], others: readonly [number, number]) => [...new Set(reportOf(log((draw, late) => { const area = draw() < 0.12 ? "Family" : draw() < 0.5 ? "Property" : "Work"; return { columns: { Area: area }, steps: [["Opened", 0], ["Filed", 100], ...(draw() < (area === "Family" ? family : others)[Number(late)] ? [["Adjourned", 300] as const] : []), ["Heard", 200], ["Closed", 100]] }; })).filter((text) => /^Since .* go through “Adjourned”/.test(text)))];

  it("tells a change of all cases and of the part it shows most in once", () => {
    const lines = adjourned([0.08, 0.45], [0.03, 0.11]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Since \S+ 2025 1\d% of the cases go through “Adjourned”, \d% before\. That is above all among the cases with Area “Family”: 4\d% of them, \d% before\./);
  });
  it("tells the part's own where the others stay as they were", () => {
    const lines = adjourned([0.1, 0.8], [0.1, 0.1]);
    expect(lines.join()).toMatch(/of the cases with Area “Family” go through “Adjourned”/);
    expect(lines.join()).not.toContain("above all");
  });
  it("names no part where all changed alike", () => {
    const lines = adjourned([0.05, 0.2], [0.05, 0.2]);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join()).not.toContain("above all");
  });
});

describe("round LM-C267: values that go with a missing one", () => {
  /** `asked`: how many are asked back, of the calls and of the others, with an address and without. */
  const complaints = (asked: (call: boolean, address: boolean) => number) => reportOf(log((draw) => {
    const call = draw() < 0.35, address = draw() >= (call ? 0.4 : 0.02);
    return { columns: { Channel: call ? "Phone" : draw() < 0.5 ? "Web" : "Desk", ...(address ? { Address: `Street ${Math.floor(1 + 900 * draw())}` } : {}) }, steps: [["Reported", 0], ...(draw() < asked(call, address) ? [["Asked back", 30] as const] : []), ["Assigned", 20], ["Done", 100]] };
  })).filter((text) => /Phone/.test(text) && /“Asked back”/.test(text));

  it("says nothing of the calls where it is those without an address that are asked back", () => {
    expect(complaints((_, address) => address ? 0.08 : 0.5)).toEqual([]);
  });
  it("tells of the calls where they are asked back with an address as well", () => {
    expect(complaints((call) => call ? 0.35 : 0.08).join()).toMatch(/3\d%/);
  });
  it("tells who is taken to hospital, though the hospital is only noted of those", () => {
    const lines = reportOf(log((draw) => { const fall = draw() < 0.4, taken = draw() < (fall ? 0.55 : 0.8); return { columns: { Code: fall ? "Fall" : draw() < 0.5 ? "Chest pain" : "Accident", ...(taken ? { Hospital: draw() < 0.5 ? "St. Mary" : "City" } : {}) }, steps: [["Called", 0], ["On scene", 0.3], ...(taken ? [["Handed over", 0.6] as const] : []), ["Free again", 0.5]] }; }));
    expect(lines.some((text) => /Fall/.test(text) && /“Handed over”/.test(text))).toBe(true);
  });
});

describe("round LM-C267: a step worked on in several spells", () => {
  const spell = (step: string, who: string, start: number, end: number) => ({ step, who, start: start * HOUR, end: end * HOUR });

  it("goes on with a step after a break or a night, by the same person and with nothing else begun in between", () => {
    expect([...goesOnWith([spell("Weld", "Ida", 7, 11), spell("Weld", "Ida", 12, 16), spell("Weld", "Ida", 31, 33)])]).toEqual([0, 0, 0]);
    // Two at once are two steps, each with its own breaks.
    expect([...goesOnWith([spell("Weld", "Ida", 7, 11), spell("Weld", "Bo", 8, 11.5), spell("Weld", "Ida", 12, 16), spell("Weld", "Bo", 12.5, 17)])]).toEqual([0, 1, 0, 1]);
    // It was tested in between: welded again.
    expect([...goesOnWith([spell("Weld", "Ida", 7, 11), spell("Test", "Cem", 11, 12), spell("Weld", "Ida", 13, 16)])]).toEqual([0, 1, 2]);
    expect([...goesOnWith([spell("Weld", "Ida", 7, 11), spell("Weld", "Ida", 400, 403)])]).toEqual([0, 1]);
    expect([...goesOnWith([spell("Weld", "Ida", 7, 11), spell("Weld", "Ida", 9, 12)])]).toEqual([0, 1]);
  });

  /** Jobs of three steps with their starts; a step is stopped for lunch as often as `breaks` says. */
  const jobs = (breaks: (step: number) => number) => {
    const draw = dice(5);
    return Array.from({ length: 200 }, (_, id) => {
      let time = START + id * DAY + 7 * HOUR;
      const events: unknown[] = [], work = (activity: number, hours: number) => { const start = new Date(time).toISOString(); time += hours * HOUR; events.push({ activity, resource: `P${id % 4}`, timestamp: new Date(time).toISOString(), attributes: { start_timestamp: start } }); };
      for (const step of [0, 1, 2]) { work(step, 2); time += HOUR; if (draw() < breaks(step)) { work(step, 1.5); time += HOUR; } }
      return { case_id: `J${id}`, attributes: {}, events } as unknown as Trace;
    });
  };
  it("finds logs written so, not a step that is tried again or logs without starts", () => {
    const found = wholly(workedSpellSlices(jobs(() => 0.5)));
    expect(found).toMatchObject({ begun: "start_timestamp" });
    expect(found!.again / found!.rows).toBeCloseTo(1 / 3, 1);
    expect(wholly(workedSpellSlices(jobs((step) => step === 1 ? 0.9 : 0)))).toBeNull();
    expect(wholly(workedSpellSlices(jobs(() => 0)))).toBeNull();
    expect(wholly(workedSpellSlices(jobs(() => 0.5).map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: {} })) })) as unknown as Trace[]))).toBeNull();
  });

  const read = async (text: string, columns: Record<string, string>, begun: string, delimiter = ",") => {
    const apart = new File([text], "jobs.csv"), written = await fileWithSpellsTogether(apart, delimiter, columns, begun, apart);
    return { apart, written, lines: (await written.text()).trim().split("\n") };
  };
  it("writes a step as one row, with the time between as time on hold and its hours added up", async () => {
    const { lines, written, apart } = await read(`Job,Operation,Worker,On,Off,Hours,Planned hours,Note
J1,Cut,Ida,2025-03-03 07:00,2025-03-03 11:00,4,9,
J2,Cut,Bo,2025-03-03 08:00,2025-03-03 09:00,1,1,
J1,Cut,Ida,2025-03-03 11:30,2025-03-03 15:00,3.5,9,"Blade, new"
J1,Weld,Bo,2025-03-04 07:00,2025-03-04 08:15,1.25,2,
J1,Cut,Ida,2025-03-05 07:00,2025-03-05 08:00,1,9,
`, { caseColumn: "Job", activityColumn: "Operation", timestampColumn: "Off", resourceColumn: "Worker" }, "On");
    expect(lines[0]).toBe("Job,Operation,Worker,On,Off,Hours,Planned hours,Note,on hold (hours)");
    expect([...lines.slice(1)].sort()).toEqual([
      'J1,Cut,Ida,2025-03-03 07:00,2025-03-03 15:00,7.5,9,"Blade, new",0.5',
      "J1,Cut,Ida,2025-03-05 07:00,2025-03-05 08:00,1,9,,0",
      "J1,Weld,Bo,2025-03-04 07:00,2025-03-04 08:15,1.25,2,,0",
      "J2,Cut,Bo,2025-03-03 08:00,2025-03-03 09:00,1,1,,0",
    ]);
    const kept = stepsReadTogether(written)!;
    expect(kept.apart).toBe(apart);
    expect(kept.text).toContain("4 steps from 5 rows");
    expect(kept.text).toContain("“Hours” is added up");
  });
  it("reads days first and decimal commas, and leaves a row without a time as it is", async () => {
    const { lines } = await read(`Auftrag;Arbeitsgang;Beginn;Ende;Stunden
A1;Drehen;03.02.2025 07:00;03.02.2025 11:00;4,0
A1;Drehen;04.02.2025 07:00;04.02.2025 09:15;2,25
A1;Prüfen;05.02.2025 07:00;;
A2;Drehen;13.02.2025 07:00;13.02.2025 08:30;1,5
`, { caseColumn: "Auftrag", activityColumn: "Arbeitsgang", timestampColumn: "Ende" }, "Beginn", ";");
    expect(lines).toHaveLength(4);
    expect(lines).toContain("A1;Drehen;03.02.2025 07:00;04.02.2025 09:15;6.25;20");
    expect(lines.some((line) => line.startsWith("A1;Prüfen;05.02.2025 07:00;;"))).toBe(true);
  });
  it("does not say that a step takes longer with more hours clocked or more time on hold", () => {
    const draw = dice(9), names = ["Set up", "Weld", "Paint"];
    const traces = Array.from({ length: 1500 }, (_, id) => {
      let time = START + id * 4 * HOUR;
      const steel = draw() < 0.3 ? "Duplex" : "Mild";
      return { case_id: `J${id}`, attributes: {}, events: names.map((_name, activity) => {
        time += HOUR * (1 + draw());
        const hours = (activity === 1 && steel === "Duplex" ? 9 : 3) * (0.6 + 0.8 * draw()), held = draw() < 0.4 ? 14 : draw() < 0.5 ? 0.5 : 0, start = new Date(time).toISOString();
        time += (hours + held) * HOUR;
        return { activity, resource: `P${Math.floor(5 * draw())}`, timestamp: new Date(time).toISOString(), attributes: { start_timestamp: start, Hours: hours.toFixed(2), Material: steel, "on hold (hours)": String(held) } };
      }) } as unknown as Trace;
    });
    const lines = reportOf({ traces, names }).filter((text) => /“(Weld|Paint|Set up)” typically takes/.test(text));
    expect(lines.filter((text) => /on hold \(hours\)|Hours of/.test(text))).toEqual([]);
    expect(lines.some((text) => /Duplex/.test(text))).toBe(true);
  });
});
