// Round LM-C326: eight exports of programs not looked at before: a fire department's calls, Drive's log of a team, a council's planning register, orders on an
// exchange, customs declarations, Workday's transactions, a plant's alarms and roadside jobs.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { endGrouping, type Grouping } from "../src/case-groups";
import { caseAmountSlices } from "../src/case-amounts";
import { codeWords, fileWithCodeWords } from "../src/code-words";
import { guessCsvRoles } from "../src/csv-column-guess";
import { casesOfLogSlices } from "../src/flat-cases";
import { groupOverview } from "../src/group-overview";
import { endBoardSlices } from "../src/how-they-end";
import { kindWaySlices, kindWaysSentence } from "../src/kind-ways";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { onPlanSlices } from "../src/on-plan";
import { logCasesSlices } from "../src/over-time";
import { atLevel, fileWithPathParts, isPathColumn, pathColumns, pathPartsText } from "../src/path-parts";
import { inShort, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { resultKind } from "../src/step-results";
import type { MineraExport, Trace } from "../src/types";
import { originKey, originWords, valueOriginSlices } from "../src/value-origins";
import { isRefusal } from "../src/verdict-words";

/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), iso = (time: number) => new Date(time).toISOString(), day = (time: number) => iso(time).slice(0, 10);
const text = (names: readonly string[], rows: readonly string[][]) => `${[names, ...rows].map((row) => row.join(",")).join("\n")}\n`;
type Step = readonly [step: number, at: number, more?: Record<string, string>];
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}): Trace => ({ case_id: `c${id}`, attributes: {}, events: steps.map(([activity, at, more]) => ({ activity, timestamp: iso(at), resource: null, attributes: { ...attributes, ...more } })) }) as unknown as Trace;
const findings = (traces: readonly Trace[], names: readonly string[]) => {
  const variants = new Map<string, number>();
  for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
  const data = { dataset: "log", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0),
    resources: { resources: [] }, variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
};
const briefly = (found: ReportFindings) => inShort(found).shown.map((item) => plainText(item.text));

const FIX = ["TransactTime", "OrderID", "ClOrdID", "ExecType", "OrdStatus", "Symbol"];
const orders = Array.from({ length: 30 }, (_, id) => ["A", "0", "1", id % 9 ? "2" : "8"].map((status, at) => [iso(START + id * HOUR + at * MINUTE), `ORD${100 + id}`, `CL${id}`, status === "1" || status === "2" ? "F" : status, status, ["VOD.L", "BP.L"][id % 2]])).flat();
const PATHS = ["Filler 1", "Filler 2", "Capper", "Labeler"].flatMap((machine) => ["Jam", "Low Level", "Overload"].map((alarm) => `Bottling/${machine}/${alarm}`));
const ALARM = ["eventid", "eventtype", "eventtime", "displaypath", "eventflags"];
const alarms = Array.from({ length: 60 }, (_, id) => ["0", "2", "1"].map((type, at) => [`ev-${1000 + id}`, type, iso(START + id * HOUR + at * MINUTE), PATHS[Math.floor(noise(id, 4) * PATHS.length)], "0"])).flat();

describe("round LM-C326: codes of an exchange and of a plant", () => {
  it("what an order has come to is written in words, not what the message was about", () => {
    const found = codeWords(FIX, orders)!;
    expect(FIX[found.at]).toBe("OrdStatus");
  });
  it("and the file opens with them as its steps", async () => {
    const all = text(FIX, orders), said = await (await fileWithCodeWords(new File([all], "exec.csv"), all, false))!.text();
    expect(said).toContain("OrdStatus (in words)");
    for (const word of ["Being checked", "New", "Partially filled", "Filled", "Rejected"]) expect(said).toContain(word);
  });
  it("an alarm comes, is acknowledged and goes", async () => {
    const all = text(ALARM, alarms), said = await (await fileWithCodeWords(new File([all], "alarm_events.csv"), all, false))!.text();
    for (const word of ["Active", "Acknowledged", "Cleared"]) expect(said).toContain(word);
  });
  it("but event types of another program and a shop's order status stay as they are", () => {
    const names = ["eventid", "eventtype", "eventtime", "user"];
    expect(codeWords(names, alarms.map((row) => row.slice(0, 4)))).toBeNull();
    expect(codeWords(["Time", "Order", "OrdStatus", "Product"], orders.map((row) => [row[0], row[1], row[4], row[5]]))).toBeNull();
  });
});

describe("round LM-C326: paths", () => {
  it("have what stands at each level as a column", () => {
    const [found] = pathColumns(ALARM, alarms);
    expect(ALARM[found.at]).toBe("displaypath");
    expect(found.levels.map(({ level }) => level)).toEqual([2, "last"]);
    expect(found.levels.map((level) => atLevel("Bottling/Filler 2/Jam", found.between, level))).toEqual(["Filler 2", "Jam"]);
  });
  it("are added to the file, once, and never taken for its steps", async () => {
    const all = text(ALARM, alarms), file = (await fileWithPathParts(new File([all], "alarms.csv"), all, false))!, read = await file.text(), [names, ...rows] = read.trim().split("\n").map((line) => line.split(","));
    expect(names).toEqual([...ALARM, "displaypath level 2", "displaypath last part"]);
    expect(rows).toHaveLength(alarms.length);
    expect(rows.every((row) => row[3] === `Bottling/${row[5]}/${row[6]}`)).toBe(true);
    expect(pathPartsText(file)).toContain("displaypath");
    expect(isPathColumn("displaypath level 2", names)).toBe(true);
    expect(isPathColumn("Support level 2", names)).toBe(false);
    expect(Object.values(guessCsvRoles(names, rows)).filter((name) => typeof name === "string" && /level 2|last part/.test(name))).toEqual([]);
    expect(await fileWithPathParts(file, read, false)).toBeNull();
  });
  it("are read once where they go deeper", async () => {
    const deep = alarms.map((row, index) => row.map((own, at) => at === 3 ? `Works/Hall ${1 + Math.floor(2 * noise(index, 1))}/Line ${1 + Math.floor(3 * noise(index, 2))}/${["Jam", "Stop"][Math.floor(2 * noise(index, 3))]}` : own));
    const all = text(ALARM, deep), read = await (await fileWithPathParts(new File([all], "alarms.csv"), all, false))!.text();
    expect(read.split("\n")[0].split(",").slice(ALARM.length)).toEqual(["displaypath level 2", "displaypath level 3", "displaypath last part"]);
    expect(await fileWithPathParts(new File([read], "alarms.csv"), read, false)).toBeNull();
  });
  it("are none in addresses, days, numbers of documents and names of steps", () => {
    const other = (cell: (index: number) => string) => pathColumns(ALARM, alarms.map((row, index) => row.map((own, at) => at === 3 ? cell(index) : own)));
    expect(other((index) => `https://shop.example/${index % 9}/basket`)).toEqual([]);
    expect(other((index) => `${1 + index % 12}/${1 + index % 28}/2026`)).toEqual([]);
    expect(other((index) => `INV/2026/${index}`)).toEqual([]);
    expect(other((index) => `https://${["shop", "help"][index % 2]}.example/${["basket", "order", "account", "search", "login"][index % 5]}`)).toEqual([]);
    expect(other((index) => `Files/${["Legal", "Sales", "Works"][Math.floor(3 * noise(index, 6))]}/letter ${index}`)).toEqual([]);
    const steps = ["Order/Create", "Order/Check", "Order/Approve", "Invoice/Create", "Invoice/Check", "Invoice/Pay", "Parcel/Pack", "Parcel/Send", "Parcel/Track"];
    expect(pathColumns(["Case ID", "Activity", "Timestamp"], Array.from({ length: 30 }, (_, id) => steps.map((step, at) => [`C${id}`, step, iso(START + id * HOUR + at * MINUTE)])).flat())).toEqual([]);
  });
});

const KINDS = ["Hire", "Job posting", "Pay change"], KIND_STEPS = ["Started", "Manager approval", "Onboarding", "Recruiter review", "Finance approval", "Revised"];
const processes = (own: (id: number) => number) => Array.from({ length: 300 }, (_, id) => {
  const at = START + id * 5 * HOUR, org = ["Sales", "Works", "Legal"][Math.floor(id / 3) % 3], again = noise(id, 7) < (org === "Works" ? 0.4 : 0.04), steps: Step[] = [[0, at], [1, at + (4 + 5 * noise(id)) * HOUR]];
  if (again) steps.push([5, at + 11 * HOUR], [1, at + 14 * HOUR]);
  return trace(id, [...steps, [own(id), at + (20 + 9 * noise(id, 2)) * HOUR]], { Type: KINDS[id % 3], Organization: org });
});

describe("round LM-C326: several processes in one log", () => {
  const ways = (traces: readonly Trace[]) => wholly(kindWaySlices(wholly(logCasesSlices(traces, KIND_STEPS, null))));
  it("are named with the steps only they have", () => {
    const found = ways(processes((id) => 2 + id % 3))!;
    expect(found.label).toBe("Type");
    expect(plainText(kindWaysSentence(found, KIND_STEPS))).toContain("“Onboarding” only with “Hire”");
  });
  it("not by a step few of them do", () => { expect(ways(processes((id) => noise(id, 9) < 0.4 ? 2 + id % 3 : 1))).toBeNull(); });
  it("not where all kinds take the same steps", () => { expect(ways(processes((id) => 2 + Math.floor(noise(id, 3) * 3)))).toBeNull(); });
  it("and leave the first page to what differs otherwise", () => {
    const found = findings(processes((id) => noise(id, 9) < 0.08 ? 5 : 2 + id % 3), KIND_STEPS), lines = briefly(found), each = /with Type “[^”]*” (?:end with|go through)/;
    expect(briefly({ ...found, kindWays: null }).some((line) => each.test(line))).toBe(true);
    expect(lines.filter((line) => line.startsWith("The log holds several processes"))).toHaveLength(1);
    expect(lines.some((line) => line.includes("“Works”") && line.includes("“Revised”"))).toBe(true);
    expect(lines.filter((line) => each.test(line))).toEqual([]);
  }, 60_000);
  it("nor is it told once more among how the cases end", () => {
    const traces = processes((id) => noise(id, 9) < 0.08 ? 5 : 2 + id % 3), table = wholly(casesOfLogSlices(traces, KIND_STEPS)), running = new Uint8Array(traces.length), ends = endGrouping(table, running)!;
    const by: Grouping = { id: "column Type", label: "Type", column: true, groups: KINDS.map((value) => ({ id: value, name: { short: value, words: `cases with Type “${value}”` }, holds: (index: number) => traces[index].events[0].attributes!.Type === value })) } as never;
    const board = wholly(endBoardSlices(table, running, ends, [by], UTC_CLOCK, calendarSeconds)), found = { ...findings(traces, KIND_STEPS), overview: { value: { ...groupOverview(table, ends.groups, calendarSeconds)!, board }, label: "how they end" } };
    const each = /with Type “[^”]*” end with/;
    expect(briefly({ ...found, kindWays: null }).some((line) => each.test(line))).toBe(true);
    expect(briefly(found).filter((line) => each.test(line))).toEqual([]);
  }, 60_000);
});

describe("round LM-C326: where a cause comes from", () => {
  const NAMES = ["Declared", "Released"], FROM = ["Chine", "Turquie", "Italie", "Maroc"];
  const origins = (red: (from: string, id: number) => boolean, more: (red: boolean, id: number) => Record<string, string> = () => ({})) => {
    const traces = Array.from({ length: 800 }, (_, id) => { const from = FROM[id % 4], is = red(from, id), at = START + id * HOUR; return trace(id, [[0, at], [1, at + (is ? 48 : 5) * HOUR]], { Circuit: is ? "Rouge" : "Vert", Pays: from, ...more(is, id) }); });
    const table = wholly(casesOfLogSlices(traces, NAMES)); return wholly(valueOriginSlices(table, [{ key: "Circuit", value: "Rouge" }]));
  };
  it("is said beside it", () => {
    const found = origins((from, id) => noise(id) < (from === "Chine" ? 0.45 : 0.1));
    expect(found.get(originKey("Circuit", "Rouge"))).toMatchObject({ label: "Pays", value: "Chine" });
    expect(originWords(found, "Circuit", "Rouge")).toMatch(/^ \d+% of the cases with Pays “Chine” have Circuit “Rouge”, \d+% of the others\.$/);
    expect(originWords(found, "Circuit", "Vert")).toBe("");
    expect(originWords(undefined, "Circuit", "Rouge")).toBe("");
  });
  it("not where nobody is sent there more often", () => { expect(origins((_, id) => noise(id) < 0.2).size).toBe(0); });
  it("nor by luck, among many columns of a small log", () => {
    const traces = Array.from({ length: 90 }, (_, id) => trace(id, [[0, START + id * HOUR], [1, START + (id + 5) * HOUR]], { Circuit: noise(id, 104) < 0.2 ? "Rouge" : "Vert", ...Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`Mark ${at}`, `m${Math.floor(6 * noise(id, 20 + at))}`])) }));
    expect(wholly(valueOriginSlices(wholly(casesOfLogSlices(traces, NAMES)), [{ key: "Circuit", value: "Rouge" }])).size).toBe(0);
  });
  it("nor where it is only somewhat more often", () => { expect(origins((from, id) => noise(id) < (from === "Chine" ? 0.7 : 0.42)).size).toBe(0); });
  it("nor a column that says the same by another name", () => {
    expect(origins((_, id) => noise(id) < 0.2, (red, id) => ({ Code: (red ? noise(id, 5) < 0.86 : noise(id, 5) < 0.045) ? "R" : "V" })).size).toBe(0);
    expect(origins((_, id) => noise(id) < 0.2, (red, id) => ({ Lane: (red ? noise(id, 5) < 0.7 : noise(id, 5) < 0.03) ? "rouge" : "vert" })).size).toBe(0);
  });
});

describe("round LM-C326: lines that said something false or nothing", () => {
  const amounts = (more: (id: number) => Record<string, string>) => wholly(caseAmountSlices(Array.from({ length: 60 }, (_, id) => trace(id, [0, 1, 2].map((step) => [step, START + id * HOUR + step * MINUTE, more(id)] as const))), ["New", "Partly", "Filled"])).columns.map(({ label }) => label);
  it("the price of one share is not added up, that of an order is", () => {
    const price = (id: number) => (10 + 90 * noise(id)).toFixed(2);
    expect(amounts((id) => ({ OrderQty: String(100 * (1 + id % 30)), Price: price(id) }))).toEqual(["OrderQty"]);
    expect(amounts((id) => ({ OrderQty: String(100 * (1 + id % 30)), "Total price": price(id) }))).toContain("Total price");
    expect(amounts((id) => ({ Price: price(id) }))).toEqual(["Price"]);
    expect(amounts((id) => ({ "Zipcode of Incident": String(94100 + id % 25) }))).toEqual([]);
  });
  it("what is filled by then is no reason to be filled next", () => {
    const columns = attributeBreakdowns(Array.from({ length: 60 }, (_, id) => trace(id, [0, 1, 2].map((step) => [step, START + id * HOUR + step * MINUTE, { CumQty: String(Math.floor(900 * noise(id, 3)) + Math.floor(300 * step * noise(id, step))), LastQty: String(100 + id % 30) }] as const))));
    expect(columns.map(({ key, restates }) => [key, restates]).sort()).toEqual([["CumQty", "result"], ["LastQty", undefined]]);
  });
  it("neighbours are heard until a day, which no step is held to", () => {
    const planned = (label: string) => wholly(onPlanSlices(wholly(casesOfLogSlices(Array.from({ length: 300 }, (_, id) => {
      const at = START + id * 5 * HOUR; return trace(id, [[0, at], [1, at + (21 + (id % 5 ? -3 : 3) - noise(id)) * DAY], [2, at + (50 + 9 * noise(id, 2)) * DAY]], { [label]: day(at + 21 * DAY) });
    }), ["Received", "Site visit", "Decided"])))).map((plan) => plan.label);
    expect(planned("Neighbour Consultation Expiry Date")).toEqual([]);
    expect(planned("Offer Expiry Date")).toEqual(["Offer Expiry Date"]);
  });
  it("what is sent back did not go well", () => {
    expect(resultKind("Sent Back")).toBe("bad");
    expect(isRefusal("Sent back")).toBe(true);
    expect(resultKind("Back in stock")).toBeNull();
  });
});
