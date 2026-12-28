// Round LM-C266: what goes with a step that stopped, repeats and declined plans that only some cases can come to, a detour one does before the step
// they are known by, and three sentences that were true and said the wrong thing.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
type Step = readonly [activity: string, hours: number, who?: string];
/** 3,000 cases over 300 days; a step comes the hours given after the one before it, more or less. */
const log = (caseOf: (draw: () => number, late: boolean) => { steps: readonly Step[]; columns: Record<string, string> }) => {
  const draw = dice(17), names: string[] = [];
  const traces = Array.from({ length: 3000 }, (_, id) => {
    let time = START + 300 * DAY * draw();
    const { steps, columns } = caseOf(draw, time > START + 200 * DAY);
    return { case_id: `C${id}`, attributes: {}, events: steps.map(([name, hours, resource]) => {
      if (!names.includes(name)) names.push(name);
      return { activity: names.indexOf(name), resource: resource ?? null, timestamp: new Date(time += hours * HOUR * (0.5 + draw())).toISOString(), attributes: columns };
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
const share = (text: string | undefined, which = 0) => Number([...(text ?? "").matchAll(/(\d+)%/g)][which]?.[1]);

describe("round LM-C266: what goes with a step that stopped or began", () => {
  /** Reminders stop after 200 days; `missed`: how many miss their appointment, with a reminder and without. */
  const visits = (missed: (reminded: boolean) => number) => log((draw, late) => {
    const reminded = draw() < (late ? 0.01 : 0.85);
    return { columns: {}, steps: [["Booked", 1], ...(reminded ? [["Reminder", 90], ["Shown in", 24]] as const : [["Shown in", 114]] as const), ...(draw() < missed(reminded) ? [["Missed", 1] as const] : []), ["Treated", 300], ["Paid", 300]] };
  });
  const since = (lines: readonly string[]) => lines.find((line) => /go through “Reminder”/.test(line));

  it("tells what comes more often since", () => {
    const line = since(reportOf(visits((reminded) => reminded ? 0.05 : 0.2)));
    expect(line).toMatch(/Since then \d+% go through “Missed”, \d+% before\./);
  });
  it("says nothing of a step that comes as often as before", () => {
    const line = since(reportOf(visits(() => 0.1)));
    expect(line).toBeDefined();
    expect(line).not.toContain("Since then");
  });

  it("holds the time of a new step against cases that come as far", () => {
    // Nine in ten are turned down after a day; the others are hired after two months, since day 200 with a check of three days before the offer.
    const lines = reportOf(log((draw, late) => ({ columns: {}, steps: draw() < 0.8 ? [["Applied", 1], ["Screened", 24], ["Rejected", 5]] : [["Applied", 1], ["Screened", 24], ["Interview", 700], ...(late ? [["Check", 72] as const] : []), ["Offer", 48], ["Hired", 700]] })));
    const line = lines.find((text) => /go through “Check”/.test(text));
    expect(line).toBeDefined();
    // The others take a day and a half: "take 60 days longer" was said of the check.
    expect(line).not.toMatch(/\d\d(\.\d)? days longer/);
  });
});

describe("round LM-C266: what only some cases can come to", () => {
  /** One in six gets to a second interview; `again`: how many of these have two, by where the job is; `far`: how many get there. */
  const applicants = (again: (place: string) => number, far: (place: string) => number) => log((draw) => {
    const place = ["Remote", "Office", "Hybrid"][Math.floor(3 * draw())], comes = draw() < far(place);
    return { columns: { Workplace: place }, steps: [["Applied", 1], ["Screened", 24], ...(comes ? [["First interview", 100], ["Second interview", 100], ...(draw() < again(place) ? [["Second interview", 100] as const] : []), ["Offer", 40]] as const : [["Rejected", 10] as const])] };
  });
  const twice = (lines: readonly string[]) => lines.filter((line) => /that come to “Second interview” do it more than once/.test(line));

  it("is asked of those that do", () => {
    const [line] = twice(reportOf(applicants((place) => place === "Remote" ? 0.32 : 0.06, () => 0.17)));
    expect(line).toMatch(/Workplace “Remote”/);
    expect(share(line)).toBeGreaterThan(20);
    expect(share(line, 1)).toBeLessThan(12);
  });
  it("is not told of a kind that only comes there more often", () => {
    expect(twice(reportOf(applicants(() => 0.15, (place) => place === "Remote" ? 0.4 : 0.1)))).toEqual([]);
  });

  it("tells whose plans are declined where the steps after are laid out by the same column", () => {
    const lines = reportOf(log((draw) => {
      const kind = ["Filling", "Filling", "Filling", "Root canal", "Root canal", "Hygiene", "Hygiene", "Hygiene", "Crown", "Crown", "Crown", "Implant"][Math.floor(12 * draw())], lab = kind === "Crown" || kind === "Implant";
      return { columns: { Treatment: kind }, steps: draw() < (kind === "Implant" ? 0.45 : 0.13) ? [["Plan", 1], ["Declined", 60]] : [["Plan", 1], ["Accepted", 30], ...(lab ? [["Impression", 20], ["Sent to lab", 5], ["Back from lab", 200]] as const : []), ["Treated", 200], ["Paid", 300]] };
    }));
    expect(lines.some((line) => /Treatment “Implant” end with “Declined”/.test(line) && share(line) > 35)).toBe(true);
  });
});

describe("round LM-C266: the same hands and the same steps", () => {
  it("counts what a press goes through before the step it is known by", () => {
    const lines = reportOf(log((draw) => {
      const press = `Press ${1 + Math.floor(4 * draw())}`, paper = ["Coated", "Recycled", "Matte"][Math.floor(3 * draw())];
      return { columns: { Paper: paper }, steps: [["Order", 1, "Office"], ["Preflight", 5, "Ivy"], ...(draw() < (press === "Press 2" && paper === "Recycled" ? 0.36 : 0.03) ? [["Paper jam", 9, press] as const] : []), ["Printing", 2, press], ["Packed", 9, "Shipping"], ["Shipped", 9, "Shipping"]] };
    }));
    const line = lines.find((text) => /Paper “Recycled” where Press 2 does “Printing” go through “Paper jam”/.test(text));
    expect(line).toContain("with only one of the two it is");
    expect(share(line)).toBeGreaterThan(25);
  });

  it("tells how often one finds it so, not only that it is so again", () => {
    const lines = reportOf(log((draw) => {
      const lorry = `Lorry ${1 + Math.floor(5 * draw())}`, shut: Step[] = [];
      while (draw() < (lorry === "Lorry 3" ? 0.2 : 0.04)) shut.push(["No access", 40, lorry]);
      return { columns: {}, steps: [["Ordered", 1, "Office"], ["Called for", 100, "Customer"], ...shut, ["Picked up", 60, lorry], ["Weighed", 2, "Tip"], ["Billed", 30, "Office"]] };
    }));
    expect(lines.some((line) => /^After “Called for” Lorry 3 does “No access” in \d+% of the cases/.test(line))).toBe(true);
    expect(lines.filter((line) => /“No access” is done again right away more often after Lorry 3/.test(line))).toEqual([]);
  });

  it("tells what follows where two steps are left out together", () => {
    const lines = reportOf(log((draw) => {
      const proof = draw() < 0.82;
      return { columns: {}, steps: [["Order", 1], ["Preflight", 5], ...(proof ? [["Proof sent", 2], ["Proof approved", 20]] as const : []), ["Printing", 9], ["Packed", 9], ["Shipped", 9], ...(draw() < (proof ? 0.05 : 0.3) ? [["Complaint", 90] as const] : []), ["Invoiced", 40]] };
    }));
    expect(lines.some((line) => /^Where “Proof approved” is left out before “Printing”, \d+% of the cases go on to “Complaint”, otherwise \d+%\.$/.test(line))).toBe(true);
  });
});
