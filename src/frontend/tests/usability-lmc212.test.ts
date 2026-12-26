// Round LM-C212: the wait for a customer's answer is left out of the tables of waits, one thing is told once, and waits with room for them stand among a log's first lines.
import { describe, expect, it } from "vitest";
import { answersLast, answersNote, ownWaits } from "../src/asked-after";
import { attributeBreakdowns, durationStandOuts, stepStandOuts, withoutOnesOfValues } from "../src/attribute-breakdown";
import { caseGapSlices } from "../src/case-columns";
import { guessCsvRoles } from "../src/csv-column-guess";
import { plainText } from "../src/log-parts";
import { missingValueSlices } from "../src/missing-values";
import { ownerEndSlices } from "../src/owner-cases";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { waitTable } from "../src/stat-tables";
import { stepStays, stepStaySlices } from "../src/step-stays";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, START = Date.UTC(2026, 0, 5, 8);
/** A case of [step, hours after the one before]. */
const caseOf = (index: number, steps: readonly (readonly [number, number])[], attributes: Record<string, string> = {}) => {
  let time = START + index * HOUR;
  return { case_id: `C${index}`, attributes, events: steps.map(([activity, hours]) => ({ activity, timestamp: new Date(time += hours * HOUR).toISOString(), attributes: {} })) } as unknown as Trace;
};
/** The findings of a log, with the waits between its steps as the server gives them. */
function findingsOf(traces: readonly Trace[], names: readonly string[]) {
  const paths = traces.map(({ events }) => events.map(({ activity }) => activity)), counts = new Map<string, number>(), pairs = new Map<string, number[]>();
  for (const path of paths) counts.set(path.join(), (counts.get(path.join()) ?? 0) + 1);
  for (const { events } of traces) for (let at = 1; at < events.length; at++) { const key = `${events[at - 1].activity},${events[at].activity}`; pairs.set(key, [...pairs.get(key) ?? [], (Date.parse(events[at].timestamp!) - Date.parse(events[at - 1].timestamp!)) / 1000]); }
  const edges = [...pairs].map(([key, times]) => { const [source, target] = key.split(",").map(Number), sorted = [...times].sort((a, b) => a - b), total = times.reduce((sum, one) => sum + one, 0); return { source, target, stats: { count: times.length, median: sorted[sorted.length >> 1], mean: total / times.length, total } }; });
  const variants = [...counts].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ activities: path.split(",").map(Number), count }));
  const data = { trace_count: traces.length, event_count: paths.flat().length, activities: names.map((name, step) => ({ name, count: paths.flat().filter((own) => own === step).length, start_count: 0, end_count: 0, rework_cases: 0 })), variants, performance: { edges } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }));
}

describe("the wait for a customer's answer", () => {
  const roll = dice(212), names = ["placed", "delivered", "customer_rated", "cancelled", "complaint"];
  /** Delivered within the hour, rated by six in ten some three hours later, and one in ten with a complaint in between. */
  const orders = Array.from({ length: 500 }, (_, index) => index % 20 === 0 ? caseOf(index, [[0, 0], [3, 0.1]]) : caseOf(index, [[0, 0], [1, 0.5 + 0.2 * roll()], ...(index % 10 === 1 ? [[4, 1]] as const : []), ...(roll() < 0.6 ? [[2, 2.5 + roll()]] as const : [])]));
  const waits = [{ from: "delivered", to: "customer_rated", count: 60, median: 7200, mean: 7200, total: 750, share: 0.75 }, { from: "placed", to: "delivered", count: 100, median: 60, mean: 60, total: 200, share: 0.2 }, { from: "delivered", to: "complaint", count: 5, median: 60, mean: 60, total: 50, share: 0.05 }];

  it("is none of the waits, whose shares are of what is left", () => {
    const { waits: own, answers } = ownWaits(waits, ["customer_rated"], 8);
    expect(own.map(({ to, share }) => [to, share])).toEqual([["delivered", 0.8], ["complaint", 0.2]]);
    expect(answersNote(answers, (seconds) => `${seconds / 3600} hours`)).toBe("The wait for “customer_rated” (typically 2 hours) is up to the customer and left out here.");
    expect(ownWaits(waits, undefined, 2)).toEqual({ waits: waits.slice(0, 2), answers: [] });
    // Where a log has no other waits, they are what there is.
    expect(ownWaits(waits.slice(0, 1), ["customer_rated"])).toEqual({ waits: waits.slice(0, 1), answers: [] });
  });
  it("stands last in the download, without a share", () => {
    const rows = [...waitTable(answersLast(waits, ["customer_rated"]), false).rows];
    expect(rows.map((row) => [row[1], row[5]])).toEqual([["delivered", 0.8], ["complaint", 0.2], ["customer_rated", "customer's answer"]]);
  });
  it("is no time cases stay at the step before", () => {
    const whole = stepStays(names, orders), own = wholly(stepStaySlices(names, orders, undefined, undefined, ["customer_rated"]));
    expect(whole[0].activity).toBe("delivered");
    expect(own.map(({ activity }) => activity)).toEqual(["placed", "delivered"]);
    // Only those that went on to the complaint stayed; the others ended there.
    expect(own[1]).toMatchObject({ count: 50, max: 3600 });
    expect(own[1].last + own[1].count).toBe(475);
  });
  it("is not what the report's tables begin with", () => {
    const sections = reportSections(findingsOf(orders, names)), blocks = sections.find(({ id }) => id === "waits")!.blocks, said = JSON.stringify(blocks);
    expect(said).toContain("is up to the customer and left out here.");
    for (const block of blocks) if (block.kind === "table") expect(JSON.stringify(block.rows)).not.toContain("customer_rated");
  });
});

describe("one thing told once", () => {
  it("leaves out the step that the very cases of a value go through", () => {
    const roll = dice(9), names = ["Reported", "Visit", "Paid"];
    const claims = Array.from({ length: 400 }, (_, index) => { const large = index % 5 === 0; return caseOf(index, [[0, 0], ...(large ? [[1, 90 + 20 * roll()]] as const : []), [2, 100 + 60 * roll()]], { Size: large ? "large" : "small" }); });
    const steps = stepStandOuts(claims, names), values = durationStandOuts(claims, attributeBreakdowns(claims), names);
    expect(steps.map(({ label }) => label)).toEqual(["through “Visit”"]);
    expect(values.map(({ label }) => label)).toEqual([expect.stringContaining("large")]);
    expect(withoutOnesOfValues(steps, values)).toEqual([]);
    expect(withoutOnesOfValues(steps, [])).toEqual(steps);
    expect(withoutOnesOfValues(steps, [{ ...values[0], cases: 79 }])).toEqual(steps);
  });
  it("has no gap in a column that only the last step fills", () => {
    const roll = dice(5), rated = Array.from({ length: 300 }, (_, index) => { const last = roll() < 0.6; return caseOf(index, [[0, 0], [1, 1], ...(last ? [[2, 1]] as const : [])], { ...(last ? { stars: String(1 + index % 5) } : {}), ...(index % 3 ? { meter: `M${index % 4}` } : {}) }); });
    const gaps = wholly(caseGapSlices(rated));
    expect([...gaps.keys()]).toEqual(["case:meter"]);
    expect(wholly(missingValueSlices(rated, attributeBreakdowns(rated))).map(({ key }) => key)).toEqual(["meter"]);
  });
});

describe("a log's first lines with room", () => {
  const names = ["Created", "Assigned", "Work started", "Resolved", "Closed"];
  /** Closed by itself after three days; the work of a low priority, and that of the network team, begins late. */
  const requests = (() => {
    const roll = dice(77);
    return Array.from({ length: 1200 }, (_, index) => { const low = roll() < 0.3, network = roll() < 0.25; return caseOf(index, [[0, 0], [1, 2], [2, (low ? 2 : 1) * (network ? 2 : 1) * (15 + 10 * roll())], [3, 20 + 10 * roll()], [4, 100 + 80 * roll()]], { priority: low ? "3 - Low" : "2 - Medium", team: network ? "Network" : ["Identity", "Database", "Workplace"][index % 3] }); });
  })();
  it("say which cases wait longer, though that is little of the time all take", () => {
    const lines = inShort(findingsOf(requests, names)).shown.map(({ text }) => plainText(text)).join("\n");
    expect(lines).toContain("“3 - Low”");
    expect(lines).toContain("“Network”");
  });
});

describe("a parcel tracker's columns", () => {
  const said = (index: number) => ["Label created", `Departed facility in Lyon ${index}`, `Out for delivery with courier ${index}`, `Delivered, signed by A. Meyer ${index}`][index % 4];
  const rows = (first: string) => Array.from({ length: 80 }, (_, index) => [`${first}${index >> 2}`, `2026-03-${String(1 + (index >> 2)).padStart(2, "0")} 1${index % 4}:00:00`, ["InfoReceived", "InTransit", "OutForDelivery", "Delivered"][index % 4], said(index)]);
  it("take the tag for the step, not the sentence to it", () => {
    expect(guessCsvRoles(["tracking_number", "checkpoint_time", "tag", "message"], rows("LX"))).toMatchObject({ caseColumn: "tracking_number", activityColumn: "tag", timestampColumn: "checkpoint_time" });
  });
  it("and who deploys is who did it", () => {
    const deploys = Array.from({ length: 80 }, (_, index) => [String(index >> 2), ["created", "running", "success", "stopped"][index % 4], ["Dana Hill", "Omar Said", "Lea Voss"][index % 3], `2026-03-${String(1 + (index >> 2)).padStart(2, "0")} 1${index % 4}:00:00`]);
    expect(guessCsvRoles(["deployment_id", "status", "deployer", "updated_at"], deploys)).toMatchObject({ activityColumn: "status", resourceColumn: "deployer" });
  });
});

describe("how each one's cases end", () => {
  it("is with what they did, whether or not the customer rates it", () => {
    const names = ["placed", "delivered", "customer_rated", "cancelled"], roll = dice(31);
    const of = (declined: number) => Array.from({ length: 400 }, (_, index) => {
      const one = caseOf(index, roll() < declined ? [[0, 0], [3, 1]] : [[0, 0], [1, 1], ...(roll() < 0.5 ? [[2, 2]] as const : [])]);
      for (const event of one.events) if (event.activity !== 2) event.resource = index % 2 ? "Ann" : "Bo";
      return one;
    });
    const { ends } = wholly(ownerEndSlices({ traces: of(0.2), activities: names } as unknown as Parameters<typeof ownerEndSlices>[0]));
    expect([...ends!.values()].map(({ last }) => last.map(({ step }) => names[step]))).toEqual([["delivered", "cancelled"], ["delivered", "cancelled"]]);
    // Where nearly all are delivered, that tells nobody apart, and the main steps are shown.
    expect(wholly(ownerEndSlices({ traces: of(0.01), activities: names } as unknown as Parameters<typeof ownerEndSlices>[0])).ends).toBeNull();
  });
});
