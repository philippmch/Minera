// Round LM-C313: what an object-centric log says of itself, one type of object as a log with those it goes with, and dated steps named by what came of them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestOcelFlatten, requestOcelTypeText } from "../src/api";
import { csvHeaderNames } from "../src/app-logic";
import { namedOnes } from "../src/combined-causes";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { outcomeName } from "../src/csv-step-outcomes";
import { countedLog, linesBetween, linesOfType, readFlatLog, severalOf, type OcelLine } from "../src/ocel-in-short";
import { stepsToRead, typesToTell } from "../src/ocel-in-short-help";

const HOUR = 3_600_000, BEGIN = Date.parse("2024-01-01T08:00:00Z");
const at = (hours: number) => new Date(BEGIN + hours * HOUR).toISOString();
const said = (line: OcelLine) => line.map((run) => typeof run === "string" ? run : run.b).join("");

interface Step { id: string; step: string; hours: number; who?: string }
/** The XES the server writes of one type's objects. */
const xes = (cases: readonly { id: string; attributes?: Record<string, string>; steps: readonly Step[] }[]) => `<?xml version="1.0"?><log xes.version="1.0"><global scope="event"><string key="concept:name" value="__INVALID__"/></global>${cases.map(({ id, attributes = {}, steps }) =>
  `<trace><string key="concept:name" value="${id}"/><string key="ocel:type" value="x"/>${Object.entries(attributes).map(([key, value]) => `<string key="${key}" value="${value}"/>`).join("")}${steps.map((one) =>
    `<event><string key="ocel:eid" value="${one.id}"/><string key="concept:name" value="${one.step}"/><date key="time:timestamp" value="${at(one.hours)}"/>${one.who ? `<string key="org:resource" value="${one.who}"/>` : ""}</event>`).join("")}</trace>`).join("")}</log>`;

// Sixty orders of two items each; the second item is picked six hours after the first, and they are packed together. Orders by phone get no invoice.
const orders = Array.from({ length: 60 }, (_, k) => ({ k, from: k * 10, phone: k % 5 === 0 }));
const orderLog = readFlatLog("orders", xes(orders.map(({ k, from, phone }) => ({ id: `o${k}`, attributes: { code: phone ? "7" : "8", channel: phone ? "Phone" : "Web", price: String(40 + k % 7) }, steps: [{ id: `p${k}`, step: "place order", hours: from, who: "Ana" }, { id: `k${k}`, step: "pack", hours: from + 10 }, ...(phone ? [] : [{ id: `v${k}`, step: "bill", hours: from + 12 }])] }))));
const itemLog = readFlatLog("items", xes(orders.flatMap(({ k, from }) => [2, 8].map((after, place) => ({ id: `i${k}-${place}`, steps: [{ id: `p${k}`, step: "place order", hours: from }, { id: `g${k}-${place}`, step: "pick", hours: from + after }, { id: `k${k}`, step: "pack", hours: from + 10 }] })))));
const invoiceLog = readFlatLog("invoices", xes(orders.filter(({ phone }) => !phone).map(({ k, from }) => ({ id: `v${k}`, steps: [{ id: `v${k}`, step: "bill", hours: from + 12 }, { id: `y${k}`, step: "pay", hours: from + 20 }] }))));

describe("round LM-C313: an object-centric log in short", () => {
  it("reads the log one type opens as", () => {
    const log = readFlatLog("orders", xes([{ id: "A &amp; B", attributes: { "customers region": "North &#38; East" }, steps: [{ id: "e1", step: "place &quot;order&quot;", hours: 0, who: "Ana" }, { id: "e2", step: "pack", hours: 2 }] }, { id: "empty", steps: [] }]));
    expect(log.traces).toHaveLength(1);
    expect(log.traces[0].case_id).toBe("A & B");
    expect(log.traces[0].attributes).toEqual({ "customers region": "North & East" });
    expect(log.names).toEqual(['place "order"', "pack"]);
    expect(log.traces[0].events.map(({ resource }) => resource)).toEqual(["Ana", undefined]);
    expect(log.ids).toEqual([["e1", "e2"]]);
  });
  it("counts what the findings ask for as the server does", () => {
    const data = countedLog(orderLog);
    expect(data).toMatchObject({ trace_count: 60, event_count: 168 });
    expect(data.activities.map(({ name, count, start_count, end_count }) => [name, count, start_count, end_count])).toEqual([["place order", 60, 60, 0], ["pack", 60, 0, 12], ["bill", 48, 0, 48]]);
    expect(data.variants.map(({ count }) => count)).toEqual([48, 12]);
    expect(data.performance!.edges[0].stats).toMatchObject({ count: 60, median: 36_000 });
    expect(data.resources!.resources).toEqual([{ name: "Ana", event_count: 60 }]);
  });
  it("says of a type what its own log would say, three lines and how it usually goes", () => {
    const many = Array.from({ length: 300 }, (_, k) => ({ k, phone: k % 4 === 0 })), found = linesOfType(readFlatLog("orders", xes(many.map(({ k, phone }) => ({ id: `o${k}`, attributes: { channel: phone ? "Phone" : "Web" }, steps: ["order", "pack", ...(phone && k % 8 ? ["ask back"] : []), "bill"].map((step, place) => ({ id: `${step}${k}`, step, hours: k * 5 + place * 6 + k * 7 % 5 })) })))));
    expect(found).toMatchObject({ type: "orders", objects: 300 });
    expect(found.lines.length).toBeGreaterThan(0);
    expect(found.lines.length).toBeLessThanOrEqual(4);
    expect(found.lines.map(({ usual }) => usual)).toEqual([...found.lines.map(({ usual }) => usual)].sort());
    expect(found.lines[0].usual).toBe(false);
    expect(said(found.lines[0].text)).toContain("Phone");
    expect(found.lines.map(({ text }) => said(text)).join("\n")).toMatch(/8[78]% of the cases take the most common path/);
  });
  it("says what waits for the last of several, and which objects never get another", () => {
    const lines = linesBetween([orderLog, itemLog, invoiceLog]).map(({ text }) => said(text));
    expect(lines).toContain("“pack” waits for the last of its items: it brings 2 of them together on average, and the first has typically waited 6 hours when the last is ready.");
    expect(lines[0]).toMatch(/^20% of the orders have none of the invoices \(12 of 60\); the others mostly get theirs within 12 hours\. Of those with channel “Phone” it is 100%, of the rest 0%\.$/);
    // Said of the items already.
    expect(lines.filter((line) => /^At “pack”/.test(line))).toEqual([]);
    // An invoice is never without its order, and items never without theirs.
    expect(lines.filter((line) => /have none of/.test(line))).toHaveLength(1);
  });
  it("counts only those that were waiting", () => {
    const boxes = readFlatLog("boxes", xes(orders.flatMap(({ k, from }) => [{ id: `n${k}`, steps: [{ id: `k${k}`, step: "pack", hours: from + 10 }, { id: `z${k}`, step: "send", hours: from + 11 }] }, ...[2, 8].map((after, place) => ({ id: `b${k}-${place}`, steps: [{ id: `f${k}-${place}`, step: "fold", hours: from + after }, { id: `k${k}`, step: "pack", hours: from + 10 }] }))])));
    expect(linesBetween([orderLog, boxes]).map(({ text }) => said(text)).join("\n")).toContain("“pack” waits for the last of its boxes: it brings 2 of them together");
  });
  it("says which of two is there last only where it mostly is", () => {
    const pair = (late: (k: number) => boolean) => ["carts", "trucks"].map((type, own) => readFlatLog(type, xes(orders.map(({ k, from }) => ({ id: `${type}${k}`, steps: [{ id: `${type}-a${k}`, step: `call ${type}`, hours: from + (own === Number(late(k)) ? 1 : 7) }, { id: `l${k}`, step: "load", hours: from + 9 }] })))));
    expect(linesBetween(pair(() => false)).map(({ text }) => said(text))).toEqual(["At “load” the carts wait for the trucks: in 100% of the cases they are ready first, typically 6 hours earlier."]);
    expect(linesBetween(pair((k) => k % 2 === 0))).toEqual([]);
  });
  it("says when the others have theirs from the start", () => {
    const log = readFlatLog("orders", xes(orders.map(({ k, from, phone }) => ({ id: `o${k}`, steps: [{ id: `p${k}`, step: phone ? "call" : "order", hours: from }, { id: `q${k}`, step: "close", hours: from + 5 }] })))), carts = readFlatLog("carts", xes(orders.filter(({ phone }) => !phone).map(({ k, from }) => ({ id: `c${k}`, steps: [{ id: `p${k}`, step: "order", hours: from }] }))));
    expect(linesBetween([log, carts]).map(({ text }) => said(text))).toEqual(["20% of the orders have none of the carts (12 of 60); the others mostly have theirs from the start."]);
  });
  it("does not call it missing where the log ends first", () => {
    const late = orders.map(({ k, from }) => ({ k, from, billed: k < 50 })), log = readFlatLog("orders", xes(late.map(({ k, from, billed }) => ({ id: `o${k}`, steps: [{ id: `p${k}`, step: "place order", hours: from }, ...(billed ? [{ id: `v${k}`, step: "bill", hours: from + 100 }] : [])] })))), bills = readFlatLog("invoices", xes(late.filter(({ billed }) => billed).map(({ k, from }) => ({ id: `v${k}`, steps: [{ id: `v${k}`, step: "bill", hours: from + 100 }] }))));
    expect(linesBetween([log, bills]).map(({ text }) => said(text)).filter((line) => /have none of/.test(line))).toEqual([]);
  });
  it("leaves out types that everything goes with", () => {
    expect(linesBetween([orderLog, itemLog, invoiceLog], ["items", "invoices"])).toEqual([]);
    const row = (type: string, objects: number, eventsPerObject: number) => ({ type, objects, eventsPerObject }) as never;
    const types = [row("customers", 3, 1333), row("employees", 18, 758), row("items", 7670, 1.4), row("orders", 2000, 3.2), row("packages", 320, 3.25), row("products", 20, 0)];
    expect(typesToTell({ types }).map(({ type }) => type)).toEqual(["orders", "packages"]);
    expect(stepsToRead([row("orders", 2000, 3.5), row("packages", 100, 2)])).toBe(7200);
  });
  it("calls several objects by their type", () => {
    expect(["purchase_order", "customers", "delivery", "box", "Vehicle", "day", "staff", "注文"].map(severalOf)).toEqual(["purchase orders", "customers", "deliveries", "boxes", "Vehicles", "days", "staff", "注文"]);
  });
  it("tells no reason by ranges of ids", () => {
    expect(namedOnes(Array.from({ length: 199 }, () => ({ cases: 2 })))).toBe(true);
    expect(namedOnes(Array.from({ length: 52 }, () => ({ cases: 40 })))).toBe(false);
    expect(namedOnes(Array.from({ length: 8 }, () => ({ cases: 4 })))).toBe(false);
  });
});

describe("round LM-C313: one type of object as a log", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("is asked for with what its objects go with, only where it is opened", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(String(url)); return new Response(xes([]), { status: 200 }); }));
    const log = new File(["{}"], "shop.json");
    await requestOcelFlatten(log, { object_type: "orders" }, true).catch(() => null);
    await requestOcelFlatten(log, { object_type: "orders" }).catch(() => null);
    await requestOcelTypeText(log, "orders & items", new AbortController().signal);
    const flat = asked.filter((url) => url.includes("/api/ocel/flatten"));
    expect(flat[0]).toContain("related_objects=true");
    expect(flat[0]).toContain("keep=true");
    expect(flat[1]).not.toContain("related_objects");
    expect(flat[2]).toContain("related_objects=true");
    expect(flat[2]).toContain("orders+%26+items");
  });
});

describe("round LM-C313: a step named by what came of it", () => {
  const HEAD = ["Paper ID", "Topic", "Date Submitted", "Date of Decision", "Decision", "Paid Date", "Paid by"], ends = ["Accept", "Reject", "Reject without Review"];
  const day = (after: number) => new Date(BEGIN + after * 24 * HOUR).toISOString().slice(0, 10);
  const rows = Array.from({ length: 30 }, (_, k) => [`P-${k + 1}`, k % 2 ? "Bees" : "Ants", day(k), k === 29 ? "" : day(k + 20 + k % 7), k === 29 ? "" : k === 28 ? "n/a" : ends[k % 3], k % 3 ? "" : day(k + 40), k % 3 ? "" : k % 2 ? "Card" : "Cash"]);
  const read = (names = HEAD, cells = rows) => milestoneColumns(names, cells)!;
  const outcomes = (names = HEAD, cells = rows) => Object.fromEntries(read(names, cells).dates.flatMap(({ name, outcome }) => outcome ? [[name, outcome]] : []));

  it("finds the column that says it, and no other", () => {
    expect(outcomes()).toEqual({ "Date of Decision": "Decision" });
    const called = (date: string, column: string) => outcomes(HEAD.map((name) => name === "Date of Decision" ? date : name === "Decision" ? column : name));
    expect(called("Inspection Date", "Inspection Result")).toEqual({ "Inspection Date": "Inspection Result" });
    expect(called("Inspection Date", "Inspection Type")).toEqual({});
    expect(called("Inspection Date", "Decision")).toEqual({});
    expect(called("Payment Date", "Payment")).toEqual({});
    expect(called("Inspection Date", "Inspection Letter Result")).toEqual({});
  });
  it("wants a few texts that come again", () => {
    const told = (value: (k: number) => string) => outcomes(HEAD, rows.map((row, k) => row.map((cell, place) => place === 4 && cell ? value(k) : cell)));
    expect(told((k) => k % 2 ? "Yes" : "No")).toEqual({ "Date of Decision": "Decision" });
    expect(told((k) => `Decision text ${k}`)).toEqual({});
    expect(told((k) => String(k % 3))).toEqual({});
    expect(told(() => "Accept")).toEqual({});
    expect(told((k) => `Text ${"abcdefghi"[k % 9]}`)).toEqual({});
    expect(told((k) => k % 3 ? "" : k % 2 ? "Accept" : "Reject")).toEqual({});
  });
  it.each([["plain rows", rows], ["a cell in quotes", rows.map((row) => row.map((cell, place) => place === 1 ? `"${cell}, small"` : cell))]])("writes it into the step's name: %s", (_, cells) => {
    const columns = read(), steps = ["Date Submitted", "Date of Decision", "Paid Date"], text = [HEAD, ...cells].map((row) => row.join(",")).join("\n");
    const lines = withMilestoneSteps(text, ",", milestonePlan(HEAD, columns, steps, "Paper ID")).trim().split("\n").map((line) => csvHeaderNames(line, ",")), step = lines[0].indexOf("Activity"), stepsOf = (id: string) => lines.filter(([of]) => of === id).map((line) => line[step]);
    expect(stepsOf("P-1")).toEqual(["Submitted", "Decision: Accept", "Paid"]);
    expect(stepsOf("P-3")).toEqual(["Submitted", "Decision: Reject without Review"]);
    expect(stepsOf("P-29")).toEqual(["Submitted", "Decision"]);
    expect(stepsOf("P-30")).toEqual(["Submitted"]);
  });
  it("says so where the columns are chosen", () => {
    expect(milestoneText(read(), ["Date Submitted", "Date of Decision"])).toContain("“Decision: …” from “Date of Decision”, with what “Decision” says");
    expect(outcomeName("Decision", " Accept ")).toBe("Decision: Accept");
    expect(outcomeName("Decision", "-")).toBe("Decision");
  });
});
