// Round RG: a question about an object-centric log goes to an assistant with what Minera found, and with every step of the objects it names.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MOST_TOLD } from "../src/ask-log";
import { OcelWorkspaceHub } from "../src/components/OcelWorkspaceHub";
import { ocelAsked, ocelKnown, ocelQuestions, objectsNamed, type OcelQuestion } from "../src/ocel-ask";
import { readFlatLog } from "../src/ocel-in-short";
import { typesToTell } from "../src/ocel-in-short-help";
import type { OcelOverview } from "../src/ocel-overview";
import { amountKind } from "../src/case-amounts";
import { QueryWorkspace } from "../src/components/QueryWorkspace";
import { withNames } from "../src/names-apart";
import type { OcelDiscoveryResult } from "../src/types";

const HOUR = 3_600_000, BEGIN = Date.parse("2024-01-01T08:00:00Z"), at = (hours: number) => new Date(BEGIN + hours * HOUR).toISOString().replace(".000Z", "Z");
interface Step { id: string; step: string; hours: number; who?: string }
const xes = (cases: readonly { id: string; attributes?: Record<string, string>; steps: readonly Step[] }[]) => `<log>${cases.map(({ id, attributes = {}, steps }) =>
  `<trace><string key="concept:name" value="${id}"/>${Object.entries(attributes).map(([key, value]) => `<string key="${key}" value="${value}"/>`).join("")}${steps.map((one) =>
    `<event><string key="ocel:eid" value="${one.id}"/><string key="concept:name" value="${one.step}"/><date key="time:timestamp" value="${at(one.hours)}"/>${one.who ? `<string key="org:resource" value="${one.who}"/>` : ""}</event>`).join("")}</trace>`).join("")}</log>`;
const PEOPLE = ["Ann Berg", "Cem Oral", "Dora Li"], many = Array.from({ length: 30 }, (_, k) => k);
// Each order has two items and one parcel; items and parcel share "pack" and "deliver", the order only "pack".
const orders = readFlatLog("orders", xes(many.map((k) => ({ id: `o-${k}`, attributes: { channel: k % 3 ? "Web" : "Phone", email: `c${k}@example.com` }, steps: [{ id: `p${k}`, step: "place order", hours: k, who: PEOPLE[k % 3] }, { id: `k${k}`, step: "pack", hours: k + 10, who: PEOPLE[(k + 1) % 3] }] }))));
const items = readFlatLog("items", xes(many.flatMap((k) => ["a", "b"].map((one) => ({ id: `i-${k}${one}`, steps: [{ id: `p${k}`, step: "place order", hours: k, who: PEOPLE[k % 3] }, { id: `k${k}`, step: "pack", hours: k + 10, who: PEOPLE[(k + 1) % 3] }, { id: `d${k}`, step: "deliver", hours: k + 40 }] })))));
const parcels = readFlatLog("parcels", xes(many.map((k) => ({ id: `x-${k}`, steps: [{ id: `k${k}`, step: "pack", hours: k + 10, who: PEOPLE[(k + 1) % 3] }, { id: `d${k}`, step: "deliver", hours: k + 40 }] }))));
const logs = [orders, items, parcels];
const asked = (question: string, more: Partial<OcelQuestion> = {}): OcelQuestion => ({ question, about: "Object-centric log with 90 events", parts: ["## In short\n\n- Cem Oral packs most parcels"], named: false, before: [], marks: {}, ...more });

describe("round RG: a question about an object-centric log", () => {
  it("has what was found, how each kind of object moves and what is known of it", () => {
    const { text, cases } = ocelAsked(logs, asked("Why are parcels late?", { named: true }));
    expect(cases).toBe(0);
    expect(text).toContain("object-centric event log");
    expect(text).toContain("all the objects named");
    expect(text).toContain("- Cem Oral packs most parcels");
    expect(text).toContain("## How the orders go from step to step\n\n- place order → pack: 30 times");
    expect(text).toContain("## How the parcels go from step to step\n\n- pack → deliver: 30 times");
    expect(text).toContain("## What the log says of the orders");
    expect(text).toContain("channel: “Web” 20 cases, “Phone” 10 cases");
    // Every kind has its steps before the columns of the first.
    expect(text.indexOf("How the parcels go")).toBeLessThan(text.indexOf("What the log says of the orders"));
    expect(text.endsWith("# The question\n\nWhy are parcels late?")).toBe(true);
  });
  it("leaves out who, by one number for one person in every kind", () => {
    const { text, key } = ocelAsked(logs, asked("Why does o-4 take so long?"));
    expect(text).not.toMatch(/Ann Berg|Cem Oral|Dora Li/);
    expect(text).not.toContain("example.com");
    expect(key.map(({ name }) => name).sort()).toEqual(["Cem Oral", "Dora Li"]);
    expect(new Set(key.map(({ alias }) => alias)).size).toBe(2);
    expect(withNames(text, key)).toContain("- Cem Oral packs most parcels");
    expect(ocelAsked(logs, asked("Why does o-4 take so long?", { named: true })).text).toContain("c4@example.com");
  });
  it("gives each of several names in one value its own number, by the shortest name of what they are", () => {
    const suppliers = ["Kessler", "Tamm", "Orlov"], of = (k: number) => suppliers[k % 3];
    const orderLog = readFlatLog("orders", xes(many.map((k) => ({ id: `o-${k}`, attributes: { "items supplier": k % 2 ? `${of(k)}; ${of(k + 1)}` : of(k), "employees role": k % 2 ? "Sales" : "Warehouse" }, steps: [{ id: `p${k}`, step: "place order", hours: k }, { id: `q${k}`, step: "pay", hours: k + 5 }] }))));
    const itemLog = readFlatLog("items", xes(many.map((k) => ({ id: `i-${k}`, attributes: { supplier: of(k) }, steps: [{ id: `p${k}`, step: "place order", hours: k }, { id: `r${k}`, step: "pick", hours: k + 2 }] }))));
    const { text, key } = ocelAsked([orderLog, itemLog], asked("Why was o-1 late?"));
    expect(key.map(({ alias }) => alias).sort()).toEqual(["Supplier 1", "Supplier 2"]);
    expect(text).toContain("items supplier: Supplier 1; Supplier 2");
    expect(text).toContain("employees role: “Warehouse” 15 cases, “Sales” 15 cases");
  });
  it("tells an object's steps, and those of what it shares steps with", () => {
    const { parts, count } = objectsNamed("Why does o-4 take so long?", logs, true);
    expect(count).toBe(1);
    expect(parts[0]).toContain("## orders: o-4, which the question names");
    expect(parts[0]).toContain("- items: i-4a, i-4b\n- parcels: x-4");
    expect(parts.map((part) => part.split("\n")[0])).toEqual(["## orders: o-4, which the question names", "## items: i-4a, which shares steps with o-4", "## items: i-4b, which shares steps with o-4", "## parcels: x-4, which shares steps with o-4"]);
    expect(parts[3]).toContain("| 2024-01-03T04:00:00Z | deliver |");
    // One named itself is not told a second time beside the other.
    expect(objectsNamed("Compare o-4 with x-4.", logs, true).parts.filter((part) => part.startsWith("## parcels: x-4"))).toHaveLength(1);
    expect(objectsNamed("Why?", logs, true)).toEqual({ parts: [], count: 0 });
  });
  it("lists, but does not tell, what there are many of", () => {
    const box = readFlatLog("boxes", xes([{ id: "b-1", steps: [{ id: "all", step: "load", hours: 1 }] }])), things = readFlatLog("things", xes(many.map((k) => ({ id: `t-${k}`, steps: [{ id: "all", step: "load", hours: 1 }] }))));
    const { parts } = objectsNamed("What is in b-1?", [box, things], true);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toContain("t-11 and 18 more");
  });
  it("holds no more than a chat takes", () => { expect(ocelAsked(logs, asked("Why?", { parts: ["## In short\n\nfirst", `## Long\n\n${"x".repeat(MOST_TOLD)}`] })).text).toContain("no room: “Long”"); });
  it("knows the report's text and the values that change", () => {
    const overview: OcelOverview = { events: 90, objects: 120, totalWait: 0, activities: [], waits: [{ type: "parcels", source: "pack", target: "deliver", count: 30, median: 30 * 3600, total: 1 }],
      types: [{ type: "orders", objects: 30, events: 60, eventsPerObject: 2, activities: [], starts: [{ name: "place order", count: 30 }], ends: [{ name: "pack", count: 30 }] }] };
    const { about, parts } = ocelKnown({ name: "shop", overview, found: { between: [{ text: [{ b: "“pack” waits" }, " for the last of its items."] }], types: [] }, written: new Date(2024, 0, 1),
      changing: [{ object_type: "orders", attribute: "price", objects: 30, changed: 12, changes: 14, last_values: [["12", 3]], different_last_values: 25 }] });
    expect(about).toContain("Object-centric log with 90 events and 120 objects");
    expect(parts[0]).toBe("## In short\n\n### Where objects come together\n\n- “pack” waits for the last of its items.");
    expect(parts.join("\n")).toContain("| parcels | pack | deliver | 30 |");
    expect(parts.at(-1)).toContain("## Values that change while an object lives");
  });
  it("does not tell of a kind that only ever has one step", () => {
    const row = (type: string, activities: string[]) => ({ type, objects: 70, events: 700, eventsPerObject: 5, activities: activities.map((name) => ({ name, count: 10 })), starts: [], ends: [] });
    expect(typesToTell({ types: [row("customers", ["place order"]), row("orders", ["place order", "pay"])] }).map(({ type }) => type)).toEqual(["orders"]);
  });
  it("offers questions of its own kinds", () => {
    expect(ocelQuestions(["purchase_order", "invoices"])).toContain("How do the purchase orders and the invoices hang together?");
    expect(ocelQuestions(["orders"]).join()).not.toContain("hang together");
  });
});

describe("round RG: the object-centric page", () => {
  const result = { family: "OCEL_DISCOVERY", variant: "ocdfg", result: { object_types: ["orders"], activities: ["a"], activities_indep: { a: { events: 1 } }, activities_ot: { orders: { a: { events: 1, unique_objects: 2, total_objects: 2 } } }, edges: {} } } as unknown as OcelDiscoveryResult;
  const page = (asking: string | null) => renderToStaticMarkup(createElement(OcelWorkspaceHub, { result, file: new File(["{}"], "shop.json"), busy: false, onDiscover: () => {}, asking, question: "every setting" }));
  it("has the question among its pages", () => { expect(page(null)).toMatch(/role="tab"[^>]*>Ask a model</); });
});

describe("round RG: small things met on the way", () => {
  it("tells six objects beside the named ones step by step, no more", () => {
    // Three orders share steps with six items and three parcels.
    const { parts, count } = objectsNamed("Compare o-3, o-7 and o-12", logs, true);
    expect(count).toBe(3);
    expect(parts.filter((part) => part.includes("which shares steps with"))).toHaveLength(6);
  });
  it("does not add up what people ask for as pay", () => {
    for (const pay of ["Salary expectation", "Salary expectation (EUR)", "Expected salary", "salary_offered"]) expect(amountKind(pay)).toBeNull();
    for (const paid of ["Net salary", "Salary paid", "Payment requested", "Offer amount"]) expect(amountKind(paid)).toBe(2);
  });
  it("names the workbook as picked above a query", () => {
    const html = renderToStaticMarkup(createElement(QueryWorkspace, { dataset: "hiring.xlsx.csv", sourceId: null, sourceOptions: undefined, available: false, mining: false } as never));
    expect(html).toContain("hiring.xlsx<");
    expect(html).not.toContain("xlsx.csv");
  });
});
