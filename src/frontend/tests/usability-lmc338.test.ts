// Round LM-C338: what eight exports not looked at before showed: a shop's orders, a server's backups, a mailing's reports, repairs of let flats, a shop's program lines, visitors.
import { describe, expect, it } from "vitest";
import { MET, MISSED } from "../src/case-target";
import { carrierNamed } from "../src/csv-column-guess";
import { ofOneStep } from "../src/components/CsvColumnPicker";
import { fileWithJsonCells } from "../src/csv-json-cells";
import { furtherStep, neverCome, outcomeSays, type OutcomeStandOut } from "../src/outcomes";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { programLogFile } from "../src/program-log";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { earlySlices } from "../src/rule-suggestions";
import { wholly } from "../src/slices";
import { writtenForStep } from "../src/step-naming";
import { outsideNamed } from "../src/system-work";
import { UTC_CLOCK } from "../src/log-clock";
import { keepCheck } from "../src/kept-checks";
import { pathsModelName } from "../src/kept-checks";
import { usualWaySlices, checkUsualWay } from "../src/usual-way";
import { wayCaseSlices } from "../src/usual-lines";
import type { Alignments, MineraExport, ProcessTreeNode, Trace, VariantStat } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);

const trace = (id: number, way: readonly number[], attributes: Record<string, string>, at: (step: number) => Record<string, string> = () => ({})): Trace =>
  ({ case_id: `C-${id}`, attributes, events: way.map((activity, step) => ({ activity, resource: null, timestamp: new Date(MONDAY + id * HOUR + step * 20 * MINUTE).toISOString(), attributes: at(activity) })) }) as unknown as Trace;
const short = (traces: Trace[], names: string[]) => {
  const paths = new Map<string, number>(); for (const { events } of traces) { const way = events.map(({ activity }) => activity).join(); paths.set(way, (paths.get(way) ?? 0) + 1); }
  const all = traces.flatMap(({ events }) => events);
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: all.filter(({ activity }) => activity as unknown as number === at).length, start_count: 1, end_count: 1 })), edges: [], trace_count: traces.length, event_count: all.length, variants: [...paths].map(([way, count]) => ({ count, activities: way.split(",").map(Number) })), resources: { resources: [] } };
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));
};

describe("round LM-C338: a value that only writes a step down", () => {
  const NAMES = ["Ordered", "Paid", "Shipped", "Delivered", "Refund"], usual = [0, 1, 2, 3], back = [0, 1, 2, 3, 4];
  const table = (traces: Trace[]) => wholly(logCasesSlices(traces, NAMES)).table;
  const met = (traces: Trace[]) => Uint8Array.from(traces, ({ events }) => events.length === 4 ? MET : MISSED);
  const orders = Array.from({ length: 200 }, (_, id) => trace(id, id % 5 ? usual : back, { status: id % 5 ? "Done" : "Refunded", land: id % 5 && id % 7 ? "ES" : "PT" }, (step) => step === 4 ? { note: "Keyboard" } : { note: "" }));
  const echo = writtenForStep(orders, table(orders), met(orders));
  it("is known by its cases, those with the step or those without it", () => {
    expect(echo((index) => index % 5 === 0, "case:status", "Refunded")).toBe(true);
    expect(echo((index) => index % 5 !== 0, "case:status", "Done")).toBe(true);
    expect(echo((index) => index % 5 === 0 || index % 7 === 0, "case:land", "PT")).toBe(false);
  });
  it("is known where it stands at the unusual step alone, for some of its cases", () => {
    const some = (index: number) => index % 15 === 0;
    expect(echo(some, "event:note", "Keyboard")).toBe(true);
    expect(echo(some, "case:note", "Keyboard")).toBe(false);
    const paid = Array.from({ length: 200 }, (_, id) => trace(id, id % 5 ? usual : back, {}, (step) => step === 1 && id % 15 === 0 ? { note: "Card" } : { note: "" }));
    expect(writtenForStep(paid, table(paid), met(paid))(some, "event:note", "Card")).toBe(false);
  });
});

describe("round LM-C338: who does not go the usual way", () => {
  const NAMES = ["Ordered", "Paid", "Shipped", "Delivered", "Refund"], usual = [0, 1, 2, 3], back = [0, 1, 2, 3, 4], next = dice(3);
  /** Shoes come back more often than the rest; "Refunded" is written down for all that do. */
  const orders = Array.from({ length: 600 }, (_, id) => { const shoes = id % 4 === 0, again = next() < (shoes ? 0.4 : 0.04); return trace(id, again ? back : usual, { status: again ? "Refunded" : "Done", kind: shoes ? "Shoes" : ["Bags", "Hats", "Coats"][id % 3] }); });
  const odd = orders.filter(({ events }) => events.length === 5).length, variants = [{ activities: usual, count: 600 - odd }, { activities: back, count: odd }] as VariantStat[], logged = wholly(logCasesSlices(orders, NAMES));
  it("is told by what sets them apart, not by what is written down for it", () => {
    const tree = { operator: "sequence", children: usual.map((activity) => ({ operator: "activity", activity })) } as unknown as ProcessTreeNode;
    expect(wholly(wayCaseSlices(tree, variants, orders, logged, UTC_CLOCK))!.often).toMatchObject({ value: "Shoes" });
  });
  it("is told so in the report", async () => {
    const sync = (activity: number) => ({ type: "sync", activity }), activities = NAMES.map((name) => ({ name, count: 600, start_count: 0, end_count: 0 }));
    const data = { source_id: "lmc338", trace_count: 600, activities, variants, traces: orders } as unknown as MineraExport;
    const aligned = { computed: true, trace_count: 600, variants: variants.map(({ activities: way, count }) => ({ activities: way, count, fitness: 1, cost: 0, moves: way.map((activity) => activity === 4 ? { type: "log", activity } : sync(activity)) })) } as unknown as Alignments;
    keepCheck(data, { step: "result", minerId: "imported", methodId: "alignments", imported: { activities } as never, importedName: pathsModelName("should be.bpmn"), importedFile: "should be.bpmn", importedGeneration: 1 });
    const found = await checkUsualWay(data, { onCheckModel: () => Promise.reject(new Error("no")), onRequestAlignment: () => Promise.resolve(aligned) }, new AbortController().signal);
    const { section } = wholly(usualWaySlices(found, { traces: orders, names: NAMES, logEnd: null, clock: UTC_CLOCK, diagram: null }));
    expect(JSON.stringify(section.blocks)).toContain("Shoes");
    expect(JSON.stringify(section.blocks)).not.toContain("Refunded");
  });
});

describe("round LM-C338: what a step nearly all come to is missing for", () => {
  const item = (held: number, cases: number, othersHeld: number, others: number, more: object = {}) => ({ held, cases, othersHeld, others, step: 1, ...more }) as unknown as OutcomeStandOut;
  const names = ["Signed In", "Signed Out", "Badge returned"];
  it("is said by those that never come to it", () => {
    expect(outcomeSays(item(113, 180, 499, 520), names)).toEqual({ share: "37%", deed: "never come to “Signed Out”", others: "4%", more: true });
    expect(outcomeSays(item(113, 180, 499, 520, { twin: 2 }), names).deed).toBe("never come to “Badge returned”");
  });
  it("is said as before where few of the others come to it, all do, or it is about more than coming to it", () => {
    expect(neverCome(item(113, 180, 400, 520))).toBe(false);
    expect(neverCome(item(113, 180, 520, 520))).toBe(false);
    expect(neverCome(item(1, 180, 499, 520))).toBe(false);
    expect(neverCome(item(178, 180, 499, 520))).toBe(false);
    for (const more of [{ after: 1 }, { before: 0 }, { limit: {} }, { moved: true }, { within: {} }, { more: [1] }]) expect(neverCome(item(113, 180, 499, 520, more))).toBe(false);
  });
  it("is said of a further step the same way round", () => {
    const also = (held: number, othersHeld: number, step = 2) => furtherStep(item(113, 180, 499, 520, { further: { step, held, othersHeld } }), names);
    expect(also(90, 390)).toBe("; and 50% never come to “Badge returned”, 25% of the others");
    expect(furtherStep(item(113, 180, 499, 520, { further: { step: 0, twin: 2, held: 90, othersHeld: 390 } }), names)).toContain("“Badge returned”");
    expect(also(90, 130)).toBe("; and 50% go through “Badge returned”, 25% of the others");
    expect(furtherStep(item(113, 180, 400, 520, { further: { step: 2, held: 90, othersHeld: 390 } }), names)).toBe("; and 50% go through “Badge returned”, 75% of the others");
    expect(furtherStep(item(113, 180, 499, 520), names)).toBe("");
  });
  it("is said so on the first page", () => {
    const next = dice(7), visits = Array.from({ length: 700 }, (_, id) => { const kind = ["Contractor", "Interview", "Guest", "Supplier"][Math.floor(next() * 4)], out = next() > (kind === "Contractor" ? 0.37 : 0.04);
      return trace(id, out ? [0, 1, 2] : [0, 1], { "Visitor Type": kind }); });
    const line = short(visits, ["Signed In", "Met host", "Signed Out"]).find((text) => text.includes("Contractor"));
    expect(line).toMatch(/^\d+% of the cases with Visitor Type “Contractor” never come to “Signed Out”, \d% of the others\./);
  });
});

describe("round LM-C338: what goes out after a refusal", () => {
  const early = (last: string) => { const NAMES = ["Request received", "Authorisation granted", "Authorisation declined", last];
    const traces = Array.from({ length: 400 }, (_, id) => trace(id, [0, id % 10 ? 1 : 2, 3], {})), { table, running } = wholly(logCasesSlices(traces, NAMES));
    return wholly(earlySlices(traces, table, running)); };
  it("is no step ahead of its approval, if it only tells of it", () => {
    expect(early("Response sent")).toBeNull();
    expect(early("Closed")).toBeNull();
  });
  it("is one, if it is paid, begun or shipped", () => {
    for (const last of ["Payment sent", "Work started", "Order shipped", "Goods delivered"]) expect(early(last)?.never).toBe(40);
  });
});

describe("round LM-C338: a program's number, given again by the machine", () => {
  const stamp = (time: number) => new Date(time).toISOString().slice(0, 19) + "+0000";
  const STEPS = ["Starting backup", "Snapshot created", "Compressing archive", "Backup complete"];
  const cases = async (runs: readonly { pid: number; host?: string; at: number; gap?: number }[]) => {
    const lines = runs.flatMap(({ pid, host = "db01", at, gap = 5 * MINUTE }) => STEPS.map((step, place) => ({ time: at + place * gap, line: `${stamp(at + place * gap)} ${host} backup[${pid}]: ${step}` }))).sort((a, b) => a.time - b.time);
    const [head, ...rows] = (await (await programLogFile(new File([lines.map(({ line }) => line).join("\n")], "journal.log"), true))!.text()).trim().split("\n").map((row) => row.split(","));
    expect(head[0]).toBe("case_id");
    const counts = new Map<string, number>(); for (const [id] of rows) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  };
  const nightly = Array.from({ length: 30 }, (_, night) => ({ pid: 4000 + night, at: MONDAY + night * DAY }));
  it("is another run of it, on the same machine or another", async () => {
    const found = await cases([...nightly, { pid: 4003, at: MONDAY + 40 * DAY }, { pid: 4003, at: MONDAY + 50 * DAY }, { pid: 4005, host: "web01", at: MONDAY + 5 * DAY + 2 * MINUTE }]);
    expect(found.size).toBe(33);
    expect([...found.values()].every((count) => count === 4)).toBe(true);
    expect([...found.keys()]).toEqual(expect.arrayContaining(["4003", "4003 (2)", "4003 (3)", "4005", "4005 (2)"]));
  });
  it("is the same run while it goes on, however long a step takes", async () => {
    const found = await cases([...nightly, { pid: 5000, at: MONDAY + 40 * DAY, gap: 9 * HOUR }]);
    expect(found.get("5000")).toBe(4);
    expect(found.size).toBe(31);
    expect((await cases([...nightly, { pid: 5001, at: MONDAY + 41 * DAY }, { pid: 5001, at: MONDAY + 41 * DAY + 30 * MINUTE }])).get("5001")).toBe(8);
  });
});

describe("round LM-C338: columns", () => {
  it("a line's label is not there twice", async () => {
    const LEVELS = ["info", "warn", "error"], read = async (label: (at: number) => string) => {
      const text = `timestamp,fields.level,line\n${Array.from({ length: 30 }, (_, at) => `${MONDAY + at * MINUTE},${label(at)},"level=${LEVELS[at % 3]} trace_id=t${Math.floor(at / 3)} tenant=nordic msg=""request received"""`).join("\n")}\n`;
      return (await (await fileWithJsonCells(new File([text], "Explore-logs.csv"), text, false))!.text()).split("\n")[0]; };
    expect(await read((at) => LEVELS[at % 3])).toBe("timestamp,fields.level,trace_id,tenant,msg");
    expect(await read((at) => LEVELS[(at + 1) % 3])).toBe("timestamp,fields.level,level,trace_id,tenant,msg");
  });
  it("a carrier does one step of an order, a contractor the work", () => {
    for (const name of ["carrier", "Ship Courier", "Spediteur"]) { expect(carrierNamed(name)).toBe(true); expect(ofOneStep(name, "order-id")).toBe(true); expect(ofOneStep(name, name)).toBe(false); }
    expect(ofOneStep("Agent", "order-id")).toBe(false); expect(ofOneStep(undefined, "order-id")).toBe(false);
    for (const name of ["Assigned to", "Contractor", "Carrier contact person"]) expect(carrierNamed(name)).toBe(false);
  });
  it("a landlord stands outside, like a tenant", () => { for (const name of ["Landlord", "Leaseholder", "Vermieter", "Tenant"]) expect(outsideNamed(name)).toBe(true); });
});
