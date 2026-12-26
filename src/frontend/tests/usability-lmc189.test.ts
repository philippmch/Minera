import { describe, expect, it } from "vitest";
import { stepsReadTogether } from "../src/csv-step-marks";
import { endTogetherSentence, type EndTogether } from "../src/ends-together";
import { endedOtherwiseWords } from "../src/ended-otherwise";
import { plainText } from "../src/log-parts";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { statusSteps, xesWithStatusSteps } from "../src/xes-status-steps";

const text = (key: string, value: string) => `<string key="${key}" value="${value}"/>`;
const event = (name: string, day: number, said: Record<string, string> = {}, clock = "09:00") =>
  `<event>${text("concept:name", name)}${Object.entries(said).map(([key, value]) => text(key, value)).join("")}<date key="time:timestamp" value="2026-03-${String(day).padStart(2, "0")}T${clock}:00.000+01:00"/></event>`;
const trace = (id: string, events: string[], own = "") => `<trace>${text("concept:name", id)}${own}${events.join("")}</trace>`;
const logFile = (traces: string[], name = "tickets.xes") => new File([`<?xml version="1.0"?><log>${traces.join("\n")}</log>`], name);
const namesOf = (trace: string) => [...trace.matchAll(/<event>[\s\S]*?key="concept:name" value="([^"]*)"/g)].map((match) => match[1]);

describe("round LM-C189: an XES log of status changes", () => {
  const moved = (from: string, to: string, day: number, clock?: string) => event("Status changed", day, { from_state: from, to_state: to, team: "Desk" }, clock);
  const ways = (own = "") => Array.from({ length: 6 }, (_, at) => trace(`T${at}`, [moved("New", "Assigned", 2), moved("Assigned", "In progress", 3), moved("In progress", "Closed", 5 + at)], own));

  it("has the states as its steps, the first one put in, and a way back", async () => {
    const file = logFile(ways()), read = (await xesWithStatusSteps(file, file))!, written = await read.text();
    expect(namesOf(written.split("<trace>")[1])).toEqual(["New", "Assigned", "In progress", "Closed"]);
    expect(stepsReadTogether(read)).toMatchObject({ apart: file, back: "Read them as “Status changed”" });
    expect(stepsReadTogether(read)!.text).toBe("Every event is called “Status changed”, so each is read as the state it went to (“to_state”). 6 cases begin with the state the first change left (“from_state”), such as “New”; the file does not say since when.");
  });

  it("puts the first state at the date the case was created, where a trace has one", async () => {
    const file = logFile(ways('<date key="created" value="2026-03-01T08:00:00.000+01:00"/><date key="last_change" value="2026-02-01T08:00:00.000+01:00"/>')), read = (await xesWithStatusSteps(file, file))!;
    expect(await read.text()).toContain('<event><string key="concept:name" value="New"/><date key="time:timestamp" value="2026-03-01T08:00:00.000+01:00"/></event>');
    expect(stepsReadTogether(read)!.text).toContain("such as “New”.");
  });

  it("keeps the names of the other events, and puts nothing before a case that says how it began", async () => {
    const file = logFile(ways().map((one) => one.replace("<event>", `${event("Created", 1)}<event>`).replace("</trace>", `${event("Comment added", 20)}</trace>`)));
    const read = (await xesWithStatusSteps(file, file))!;
    expect(namesOf((await read.text()).split("<trace>")[1])).toEqual(["Created", "Assigned", "In progress", "Closed", "Comment added"]);
    expect(stepsReadTogether(read)!.text).toBe("Events called “Status changed” are read as the state they went to (“to_state”).");
  });

  it("begins with the change no other one of the same moment led to", async () => {
    const file = logFile([...ways(), trace("X", [moved("Assigned", "In progress", 2), moved("New", "Assigned", 2)])]), read = (await xesWithStatusSteps(file, file))!;
    expect(namesOf((await read.text()).split("<trace>").at(-1)!)).toEqual(["In progress", "New", "Assigned"]);
  });

  it("is told by the state alone where nothing says what was left", () => {
    const only = ["Open", "Waiting", "Done"], traces = Array.from({ length: 4 }, (_, at) => trace(`T${at}`, only.map((status, day) => event("update", 1 + day, { new_status: status, category: at % 2 ? "Mail" : "Phone" }))));
    expect(statusSteps(traces)).toEqual({ name: "update", to: "new_status", from: null });
  });

  it("leaves logs alone whose names say what happened, or that have no state", () => {
    const steps = ["Register", "Check", "Decide", "Pay"];
    expect(statusSteps(ways().map((_, at) => trace(`T${at}`, steps.map((name, day) => event(name, 1 + day, { status: name, from: steps[day - 1] ?? "" })))))).toBeNull();
    // One step a case does again and again, with what stays the same in a case.
    expect(statusSteps(Array.from({ length: 8 }, (_, at) => trace(`T${at}`, [1, 2, 3, 4].map((day) => event("Inspection", day, { category: at % 2 ? "A" : "B", kind: at % 2 ? "A" : "B", state: at % 2 ? "NY" : "CA" })))))).toBeNull();
    expect(statusSteps([])).toBeNull();
  });
});

const randomly = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const BEGIN = Date.UTC(2026, 0, 5);
/** What the report says of a log: its first lines, and every other line below them. */
function linesOf(names: readonly string[], traces: Trace[]): { short: string[]; all: string[] } {
  const paths = new Map<string, number>(), ways = traces.map(({ events }) => events.map(({ activity }) => activity));
  for (const way of ways) paths.set(way.join(), (paths.get(way.join()) ?? 0) + 1);
  const having = (holds: (way: number[]) => boolean) => ways.filter(holds).length;
  const data = {
    dataset: "log.csv", trace_count: traces.length, event_count: ways.flat().length, edges: [],
    activities: names.map((name, step) => ({ name, count: ways.flat().filter((own) => own === step).length, start_count: having((way) => way[0] === step), end_count: having((way) => way.at(-1) === step), rework_cases: having((way) => way.filter((own) => own === step).length > 1) })),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([way, count]) => ({ activities: way.split(",").map(Number), count })),
    performance: { edges: [] }, resources: { resources: [] }, traces,
  } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
  return { short: inShort(findings).shown.map(({ text }) => plainText(text)), all: reportSections(findings).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item as Parameters<typeof plainText>[0])) : [])) };
}

describe("round LM-C189: what has changed in the last months, while the cases of these months still run", () => {
  const STEPS = ["Ordered", "Sent to grid", "Refused", "Confirmed", "Supplied"], END = 300 * 24;
  /** Since day 235 the grid “Ahlen” refuses four in ten; that comes within days, and the end a month or two after. */
  const changes = (): Trace[] => {
    const next = randomly(11);
    return Array.from({ length: 1500 }, (_, index) => {
      const begun = index / 1500 * END, grid = ["Ahlen", "Bonn", "Celle"][Math.floor(next() * 3)]!, refused = next() < (grid === "Ahlen" && begun > 235 * 24 ? 0.45 : 0.06);
      let at = begun;
      const events = [0, 1, ...(refused ? [2, 1] : []), 3, 4].map((activity, place) => ({ activity, at: place ? at += (activity === 4 ? 30 * 24 : 24) * (1 + next()) : at, attributes: activity === 2 ? { reason: next() < 0.9 ? "Too late" : "Meter unknown" } : {} }));
      return { case_id: `E${index}`, attributes: { grid }, events: events.filter((event) => event.at <= END).map(({ activity, at: hours, attributes }) => ({ activity, timestamp: new Date(BEGIN + Math.round(hours * 60) * 60_000).toISOString(), attributes })) };
    }) as unknown as Trace[];
  };

  it("is told as soon as the running cases are past the step, and once", () => {
    const { short, all } = linesOf(STEPS, changes());
    expect(short.join("\n")).toMatch(/Since (Aug|Sep) 2026 \d+% of the cases go through “Refused”, \d% before\. That is among the cases with grid “Ahlen” alone: (3|4|5)\d% of them, \d% before\.$/m);
    // Which of them have a reason is the same once more.
    expect(all.filter((line) => /reason/.test(line))).toEqual([]);
  });
});

describe("round LM-C189: a score given at the end", () => {
  const STEPS = ["Opened", "Replied", "Solved", "Rated"];
  const chats = (low: (late: boolean) => number): Trace[] => {
    const next = randomly(23);
    return Array.from({ length: 1200 }, (_, index) => {
      const slow = next() < 0.3, wait = slow ? 9 + next() * 20 : 0.5 + next() * 6, rated = next() < 0.6;
      let at = index * 2;
      const score = next() < low(slow) ? 1 + Math.floor(next() * 2) : 3 + Math.floor(next() * 3);
      return { case_id: `C${index}`, attributes: {}, events: [0, wait, 1 + next() * 3, ...(rated ? [2 + next()] : [])].map((hours, activity) => ({ activity, timestamp: new Date(BEGIN + Math.round((at += hours) * 60) * 60_000).toISOString(), attributes: activity === 3 ? { score: String(score) } : {} })) };
    }) as unknown as Trace[];
  };

  it("is what came of a long wait, never the reason for it", () => {
    const { all } = linesOf(STEPS, chats((late) => late ? 0.7 : 0.06));
    expect(all.find((line) => line.includes("in 7") || line.includes("“score” is"))).toMatch(/^When “Replied” comes more than \d+ hours after the start, “score” is under 3 in \d\d% of the cases that have one, otherwise in \d%\.$/);
    expect(all.filter((line) => /score (under|of) .*“Replied”/.test(line) && !line.startsWith("When"))).toEqual([]);
  });

  it("is not told where it has nothing to do with the wait", () => {
    expect(linesOf(STEPS, chats(() => 0.2)).all.filter((line) => line.includes("score"))).toEqual([]);
  });
});

describe("round LM-C189: sentences", () => {
  it("say none of the others, not 0%", () => {
    expect(endedOtherwiseWords({ step: 1, name: "Withdrawn", cases: 100, held: 21, others: 300, othersHeld: 0 })).toBe("as more of them end with “Withdrawn” (21%, none of the others)");
  });

  it("say of whom two things together make the difference, and how it is elsewhere", () => {
    const item = (withIt: number): EndTogether => ({ by: "level", other: "age", words: "cases with Level “2”", among: "with Age of 80 or more", without: "the others", end: 0, inside: { withIt: { cases: 100, held: 19 }, others: { cases: 100, held: 60 } }, outside: { withIt: { cases: 100, held: withIt }, others: { cases: 100, held: 79 } } });
    expect(plainText(endTogetherSentence(item(77), "Discharged"))).toBe("60% of the cases with Level “2” end with “Discharged”, unless they have Age of 80 or more (19%). Among all other cases that makes little difference: 79% without it, 77% with it.");
    expect(plainText(endTogetherSentence(item(68), "Discharged"))).toContain("Among all other cases that makes less of a difference: 79% without it, 68% with it.");
  });
});
