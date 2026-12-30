// Round RH: two object-centric logs compared in sentences, one object with all that happened to it, a part of a log to keep by ticking it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OcelExecutionWorkspace } from "../src/components/OcelExecutionWorkspace";
import { OcelKeepPart } from "../src/components/OcelKeepPart";
import { OcelPreparationWorkspace } from "../src/components/OcelPreparationWorkspace";
import { OcelWorkspaceHub } from "../src/components/OcelWorkspaceHub";
import { compareAll, compareKindSlices, plainKind } from "../src/ocel-compare";
import { readFlatLog } from "../src/ocel-in-short";
import { foundObjects, objectStory, withWhatBelongs } from "../src/ocel-object";
import { ocelOverview } from "../src/ocel-overview";
import { DEFAULT_OCEL_FILTER, missingForPart, ocelPreparationFilterQuery, type OcelFilterForm } from "../src/ocel-preparation";
import { wholly } from "../src/slices";
import type { OcelDiscoveryResult } from "../src/types";
import { valueByLogSentence } from "../src/value-by-log";

const HOUR = 3_600_000, DAY = 24;
interface Step { id: string; step: string; hours: number; who?: string }
const logOf = (type: string, begin: string, cases: readonly { id: string; attributes?: Record<string, string>; steps: readonly Step[] }[]) => {
  const at = (hours: number) => new Date(Date.parse(begin) + hours * HOUR).toISOString().replace(".000Z", "Z");
  return readFlatLog(type, `<log>${cases.map(({ id, attributes = {}, steps }) => `<trace><string key="concept:name" value="${id}"/>${Object.entries(attributes).map(([key, value]) => `<string key="${key}" value="${value}"/>`).join("")}${steps.map((one) =>
    `<event><string key="ocel:eid" value="${one.id}"/><string key="concept:name" value="${one.step}"/><date key="time:timestamp" value="${at(one.hours)}"/>${one.who ? `<string key="org:resource" value="${one.who}"/>` : ""}</event>`).join("")}</trace>`).join("")}</log>`);
};
const many = (n: number) => Array.from({ length: n }, (_, k) => k), textOf = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");

describe("round RH: two object-centric logs", () => {
  // Parcels: delivered two days after they are sent, five in the later log; there a third is not scanned and all are weighed.
  const parcels = (type: string, begin: string, wait: number, later: boolean, slow = 0) => logOf(type, begin, many(150).map((k) => ({ id: `x-${k}`, attributes: { carrier: k % 4 ? "DHL" : "GLS" }, steps: [
    { id: `a${k}`, step: "pack", hours: k * 4 }, ...(later && k % 3 === 0 ? [] : [{ id: `b${k}`, step: "scan", hours: k * 4 + 1 }]), ...(later ? [{ id: `w${k}`, step: "weigh", hours: k * 4 + 2 }] : []),
    { id: `c${k}`, step: "send", hours: k * 4 + 5 }, { id: `d${k}`, step: "deliver", hours: k * 4 + 5 + wait * DAY + (k * 7) % 11 + (k % 4 ? 0 : slow) }] })));
  const before = parcels("Parcel", "2024-01-01T08:00:00Z", 2, false), after = parcels("parcel", "2024-03-01T08:00:00Z", 5, true), all = compareAll([before], [after]);
  const compared = wholly(compareKindSlices({ type: "Parcel", names: ["march", "january"], logs: [after, before], told: all.only.flat() })), said = compared.lines.map(textOf);
  it("finds the later one, and the steps only one of them has", () => {
    expect(all.otherFirst).toBe(true);
    expect(all.only).toEqual([[], ["weigh"]]);
    expect(new Date(all.spans[0]![0]).toISOString()).toBe("2024-01-01T08:00:00.000Z");
    expect(compareAll([after], [before]).otherFirst).toBe(false);
  });
  it("says what takes longer and where, and which step is left out", () => {
    expect(compared.alike).toBe(false);
    expect(compared.took!.map((seconds) => Math.round(seconds / 86_400))).toEqual([5, 2]);
    expect(said[0]).toMatch(/^The Parcels of “march” typically take 5\.\d days, the Parcels of “january” 2\.\d days\.$/);
    expect(said.join(" ")).toContain("between “send” and “deliver”");
    expect(said.join(" ")).toMatch(/6[67]% of them go through “scan”, 100% of the Parcels of “january”/);
  });
  it("tells a new step once, not again of every kind", () => { expect(said.join(" ")).not.toContain("“weigh”"); });
  it("speaks of the kind, not of cases", () => {
    const one = wholly(compareKindSlices({ type: "Parcel", names: ["march", "january"], logs: [parcels("Parcel", "2024-03-01T08:00:00Z", 2, false, 100), before], told: [] })).lines.map(textOf).join(" ");
    expect(one).toMatch(/Since march Parcels with carrier “(?:GLS|DHL)” take 4\.\d days (?:longer|less) than the others in the same log, about as long before\./);
    expect(`${one} ${said.join(" ")}`).not.toMatch(/\bcases\b/i);
  });
  it("finds two halves of one process alike", () => {
    const same = wholly(compareKindSlices({ type: "Parcel", names: ["b", "a"], logs: [parcels("Parcel", "2024-03-01T08:00:00Z", 2, false), before], told: [] }));
    expect([same.alike, same.lines.map(textOf).filter((line) => line.includes("%"))]).toEqual([true, []]);
  });
  it("knows a kind that is spelled another way", () => { expect(plainKind(" Purchase_Order ")).toBe(plainKind("purchase order")); });
  it("names the other log where there are but two", () => {
    const one = { column: "carrier", value: "GLS", logs: [], at: 1, gap: [5 * 86_400, 0] as const, reasons: [] };
    const line = (logs: string[]) => textOf(valueByLogSentence(one as never, logs, false, [], (seconds) => `${seconds / 86_400} days`, 86_400));
    expect(line(["a", "b"])).toBe("In b cases with carrier “GLS” take 5 days longer than the others in the same log, about as long in a.");
    expect(line(["a", "b", "c"])).toMatch(/about as long in the other logs\.$/);
  });
});

describe("round RH: one object", () => {
  // An order of two items goes out in one parcel; clerks are in everything. The parcel of order 7 comes back once.
  const slow = (k: number) => k === 7 ? 300 : k === 9 ? 6 : 0;
  const orders = logOf("orders", "2024-01-01T08:00:00Z", many(40).map((k) => ({ id: `o-${k}`, attributes: { channel: "Web" }, steps: [{ id: `p${k}`, step: "place order", hours: k, who: "Ann" }, { id: `k${k}`, step: "pack", hours: k + 10 + slow(k) }, { id: `m${k}`, step: "pay", hours: k + 90 + slow(k) }] })));
  const items = logOf("items", "2024-01-01T08:00:00Z", many(40).flatMap((k) => ["a", "b"].map((one) => ({ id: `i-${k}${one}`, steps: [{ id: `p${k}`, step: "place order", hours: k }, { id: `k${k}`, step: "pack", hours: k + 10 + slow(k) }] }))));
  const parcels = logOf("parcels", "2024-01-01T08:00:00Z", many(40).map((k) => ({ id: `x-${k}`, steps: [{ id: `k${k}`, step: "pack", hours: k + 10 + slow(k) }, ...(k === 7 ? [{ id: "f7", step: "failed delivery", hours: 330 }] : []), { id: `d${k}`, step: "deliver", hours: k + 40 + slow(k) }] })));
  const clerks = logOf("clerks", "2024-01-01T08:00:00Z", [{ id: "Ann", steps: many(40).map((k) => ({ id: `p${k}`, step: "place order", hours: k })) }]);
  const logs = [orders, items, parcels, clerks], story = objectStory(logs, { type: "orders", id: "o-7" }, ["clerks"])!;
  it("is found by its id, or by a part of it, the exact one first", () => {
    expect(foundObjects(logs, " O-7 ").found.map(({ id }) => id)).toEqual(["o-7"]);
    expect(foundObjects([logOf("boxes", "2024-01-01T08:00:00Z", ["31", "12", "1"].map((id) => ({ id, steps: [{ id: `e${id}`, step: "load", hours: 1 }] })))], "1").found.map(({ id }) => id)).toEqual(["1", "12", "31"]);
    expect(foundObjects(logs, "7").found.every(({ id }) => id.includes("7"))).toBe(true);
    expect([foundObjects(logs, "o-").found.length, foundObjects(logs, "o-").more]).toEqual([12, 28]);
    expect(foundObjects(logs, "  ")).toEqual({ found: [], more: 0 });
  });
  it("tells its own steps and those of its parcel between them", () => {
    expect(story.steps.map(({ step, own }) => [step, own])).toEqual([["place order", true], ["pack", true], ["failed delivery", false], ["deliver", false], ["pay", true]]);
    expect(story.beside.map(({ id }) => id).sort()).toEqual(["i-7a", "i-7b", "x-7"]);
    expect(story.values).toEqual([["channel", "Web"]]);
  });
  it("says where it waited far longer than others", () => {
    expect(story.steps.filter(({ usual }) => usual !== undefined).map(({ step, waited, usual }) => [step, waited! / 3600, usual! / 3600])).toEqual([["pack", 310, 10]]);
    // Six hours more are not far more.
    for (const id of ["o-8", "o-9"]) expect(objectStory(logs, { type: "orders", id }, ["clerks"])!.steps.some(({ usual }) => usual !== undefined)).toBe(false);
  });
  it("brings no steps of the clerk who is in all of them, and none for the clerk", () => {
    expect(story.steps[0].with.find(({ type }) => type === "clerks")!.ids).toEqual(["Ann"]);
    expect(objectStory(logs, { type: "clerks", id: "Ann" }, ["clerks"])!.steps.every(({ own }) => own)).toBe(true);
    // A clerk not known as such has more orders than belong to one object.
    expect(objectStory(logs, { type: "clerks", id: "Ann" }, [])!.crowded.map(({ type }) => type)).toContain("orders");
  });
  it("is none where there is none", () => { expect(objectStory(logs, { type: "orders", id: "o-99" }, [])).toBeNull(); });
  it("is kept with what belongs to it, and says which ids are not in the log", () => {
    expect(withWhatBelongs(logs, ["o-7", "nope"], ["clerks"])).toEqual({ ids: ["o-7", "i-7a", "i-7b", "x-7"], missing: ["nope"] });
    expect(withWhatBelongs(logs, ["Ann"], ["clerks"])).toEqual({ ids: ["Ann"], missing: [] });
    expect(withWhatBelongs(logs, ["Ann"], []).ids).toEqual(["Ann"]);
  });
});

describe("round RH: a part of a log to keep", () => {
  const form = (change: Partial<OcelFilterForm>): OcelFilterForm => ({ ...DEFAULT_OCEL_FILTER, ...change }), asked = (change: Partial<OcelFilterForm>) => Object.fromEntries(new URLSearchParams(ocelPreparationFilterQuery(form(change))));
  it("asks for steps by their names", () => {
    expect(asked({ variant: "steps", names: '["pay, late","pack"]', positive: false })).toEqual({ variant: "event_attribute", positive: "false", attribute_key: "ocel:activity", attribute_values: "s:pay\\, late,s:pack" });
  });
  it("counts the last day whole", () => {
    expect(asked({ variant: "days", from: "2026-02-01", to: "2026-02-28" })).toEqual({ variant: "timestamp", from: "2026-02-01T00:00:00Z", to: "2026-02-28T23:59:59.999999Z" });
    expect(asked({ variant: "days", from: "2026-02-01" })).toEqual({ variant: "timestamp", from: "2026-02-01T00:00:00Z" });
  });
  it("says what is still missing", () => {
    expect(["object_types", "steps", "objects", "days"].map((variant) => missingForPart(form({ variant: variant as OcelFilterForm["variant"] })))).toEqual(["Tick at least one kind of object first.", "Tick at least one step first.", "Write at least one id first.", "Choose the first or the last day first."]);
    expect(missingForPart(form({ variant: "days", from: "2026-03-01", to: "2026-02-01" }))).toBe("The first day is after the last one.");
    expect([missingForPart(form({ variant: "days", to: "2026-02-01" })), missingForPart(form({ names: '["a"]' })), missingForPart(form({ variant: "events" }))]).toEqual([null, null, null]);
  });
  const part = (change: Partial<OcelFilterForm>, aside?: string[]) => renderToStaticMarkup(createElement(OcelKeepPart, { filter: form(change), kinds: [{ name: "orders", count: 1200 }, { name: "invoices", count: 1 }], steps: many(20).map((k) => ({ name: `step ${k}`, count: 100 - k })), aside, onChange: () => {} }));
  it("shows how many there are of what can be ticked", () => {
    expect(part({ names: '["orders"]' })).toMatch(/checked=""\/>orders · 1,200 objects.*invoices · 1 object</);
    expect(part({ variant: "steps", names: '["step 19"]' }).match(/type="checkbox"/g)).toHaveLength(15);
    expect(part({ variant: "steps" })).toContain("The 14 most frequent of 20 steps.");
  });
  it("offers what belongs to an object only where the kinds are known", () => {
    expect(part({ variant: "objects", level: "own" }, ["clerks"])).toMatch(/Also what belongs to them.*Without clerks/);
    expect(part({ variant: "objects" })).not.toContain("belongs to them");
    expect(part({ variant: "objects", positive: false }, [])).not.toContain("What to keep with them");
  });
  it("comes before the settings for experts", () => {
    const html = renderToStaticMarkup(createElement(OcelPreparationWorkspace, { file: new File(["{}"], "a.json"), busy: false, objectTypes: ["orders"], steps: [{ name: "pay", count: 3 }], onOpen: () => {} }));
    expect(html).toMatch(/Kinds of objects<\/option><option value="steps">Steps<\/option><option value="days">A time frame<\/option>.*<optgroup label="With every setting">/);
    expect(html).not.toMatch(/neighborhood|JSON list<|unbounded/);
  });
});

describe("round RH: the pages", () => {
  const model = { object_types: ["orders"], activities: ["a"], activities_indep: { a: { events: 1 } }, activities_ot: { orders: { a: { events: 1, unique_objects: 2, total_objects: 2 } } }, edges: {} };
  const result = { family: "OCEL_DISCOVERY", variant: "ocdfg", result: model } as unknown as OcelDiscoveryResult, file = new File(["{}"], "shop.json");
  it("compare logs in sentences first, and keep the graphs' fit below", () => {
    const html = renderToStaticMarkup(createElement(OcelExecutionWorkspace, { file, busy: false, overview: ocelOverview(result), onOpen: () => {} }));
    expect(html.indexOf("Choose the other log…")).toBeGreaterThan(0);
    expect(html.indexOf("How well their graphs fit each other")).toBeGreaterThan(html.indexOf("Choose the other log…"));
  });
  it("name themselves in the words of the workspace", () => {
    expect(renderToStaticMarkup(createElement(OcelWorkspaceHub, { result, file, busy: false, onDiscover: () => {} }))).toMatch(/role="tab"[^>]*>Compare and simulate</);
  });
});
