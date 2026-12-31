// Round RV: steps written in detail ("Lab: Sodium", "Lab: Glucose" …) read as the few steps they are.
import { createElement, type ContextType, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KeepCommonStepsContext } from "../src/components/CommonStepsOffer";
import { DetailStepsNote, MadeOfSteps } from "../src/components/DetailStepsNote";
import { StepRenameFields } from "../src/components/StepRenameFields";
import { asMerges, detailIn, detailStepSlices, laterDetails, stepsBecome } from "../src/detail-steps";
import { wholly } from "../src/slices";
import { cleanRenames, mergeLookalikes, renamedSteps, renamesPhrase, renameShownStep, takenApart } from "../src/step-names";
import type { MineraExport, Trace } from "../src/types";

type Row = string | [name: string, minutes: number];
/** The same numbers every time. */
function chance(seed: number) { let at = seed; return () => { at = (at * 1103515245 + 12345) % 2147483648; return at / 2147483648; }; }
function some<T>(next: () => number, of: readonly T[], from: number, to: number): T[] {
  const left = [...of], taken: T[] = [], many = from + Math.floor(next() * (to - from + 1));
  while (taken.length < many && left.length) taken.push(left.splice(Math.floor(next() * left.length), 1)[0]);
  return taken;
}
function log(cases: number, path: (next: () => number, index: number) => Row[], columns: (step: string) => Record<string, string> = () => ({})) {
  const next = chance(7), names: string[] = [], of = new Map<string, number>();
  const traces = Array.from({ length: cases }, (_, index) => {
    let time = Date.UTC(2025, 0, 1) + index * 3_600_000;
    return { case_id: `C${index}`, events: path(next, index).map((row) => {
      const [name, minutes] = typeof row === "string" ? [row, 30 + 200 * next()] : row;
      if (!of.has(name)) { of.set(name, names.length); names.push(name); }
      const event = { activity: of.get(name)!, timestamp: new Date(time).toISOString(), attributes: columns(name) };
      time += minutes * 60_000;
      return event;
    }) };
  }) as unknown as Trace[];
  return { traces, names, keys: Object.keys(columns("")) };
}
const found = ({ traces, names, keys }: ReturnType<typeof log>) => wholly(detailStepSlices(traces, names, keys));
const told = (given: ReturnType<typeof log>) => found(given)?.groups.map(({ name, steps }) => [name, steps.length]) ?? null;

const TESTS = ["Sodium", "Potassium", "Glucose", "CRP", "Urea", "Calcium", "TSH", "Iron", "Lipase", "INR"], MEDICINES = ["Aspirin", "Heparin", "Insulin", "Morphine", "Ramipril", "Diazepam"];
const ward = (test: (name: string) => string, medicine: (name: string) => string) => (next: () => number): Row[] =>
  ["Admission", "Triage", ...some(next, TESTS, 2, 6).map(test), ...some(next, MEDICINES, 1, 4).map(medicine), "Ward round", ...some(next, TESTS, 0, 3).map(test), "Letter", "Discharge"];
const WARD = log(300, ward((name) => `Lab: ${name}`, (name) => `Medication: ${name}`));

describe("steps written in detail", () => {
  it("are found however their names say what they are", () => {
    const both = [["Lab", 10], ["Medication", 6]];
    expect(told(WARD)).toEqual(both);
    expect(told(log(300, ward((name) => `${name} (Lab)`, (name) => `${name} [Medication]`)))).toEqual(both);
    expect(told(log(300, ward((name) => `Lab (${name})`, (name) => `Medication - ${name}`)))).toEqual(both);
    expect(told(log(300, ward((name) => `Lab ${name}`, (name) => `Medication ${name}`)))).toEqual(both);
    expect(told(log(300, ward((name) => `LAB_${name}`, (name) => `MED_${name}`)))).toEqual([["LAB", 10], ["MED", 6]]);
  });

  it("are found by a column that says what each is", () => {
    const kinds = log(300, ward((name) => name, (name) => name), (step) => ({ Room: "", Category: TESTS.includes(step) ? "Laboratory" : MEDICINES.includes(step) ? "Medicines" : "Ward" }));
    expect(found(kinds)).toMatchObject({ column: "Category", steps: 21 });
    expect(told(kinds)).toEqual([["Laboratory", 10], ["Medicines", 6]]);
    // One that says now this and now that of a step tells of none.
    let turn = 0;
    expect(told(log(300, ward((name) => name, (name) => name), () => ({ Category: ["Laboratory", "Medicines"][turn++ % 2] })))).toBeNull();
  });

  it("are taken by the narrower kind where most have one", () => {
    expect(told(log(300, (next) => ["Start", "Check in", ...some(next, TESTS, 3, 6).map((name) => `Lab: Blood: ${name}`), ...some(next, MEDICINES, 2, 4).map((name) => `Lab: Urine: ${name}`), "Seen", "Out"])))
      .toEqual([["Lab: Blood", 10], ["Lab: Urine", 6]]);
    // Also where both come in any order.
    const mixed = [...TESTS.map((name) => `Lab: Blood: ${name}`), ...MEDICINES.map((name) => `Lab: Urine: ${name}`)];
    expect(told(log(300, (next) => ["Start", "Check in", ...some(next, mixed, 5, 10), "Seen", "Out"]))).toEqual([["Lab: Blood", 10], ["Lab: Urine", 6]]);
  });

  it("are not those that follow each other", () => {
    const stages = ["SUBMITTED", "CHECKED", "ACCEPTED", "PRICED", "OFFERED", "SIGNED", "REGISTERED", "PAID"];
    expect(told(log(300, (next) => [...stages.map((name) => `A_${name}`), ...["Call", "Mail", "Note", "Scan", "File"].filter(() => next() < 0.7)]))).toBeNull();
    expect(told(log(300, (next) => ["Invoice sent", ...Array.from({ length: 2 + Math.floor(8 * next()) }, (_, at) => `Reminder: ${at + 1}`), "Paid", "Booked", "Closed"]))).toBeNull();
  });

  it("are not the ways a case can go, or end", () => {
    const steps = ["Receive", "Check", "Assess", "Review", "Quote", "Talk", "Plan"];
    expect(told(log(300, (next) => [...steps, `Payment: ${some(next, ["card", "PayPal", "invoice", "cash", "voucher", "cheque", "gift"], 1, 1)[0]}`, "Ship", "Done"]))).toBeNull();
    expect(told(log(300, (next) => [...steps, `Rejected: ${some(next, ["no papers", "too late", "wrong form", "twice", "other", "by law", "by phone", "by mail", "no reason"], 1, 1)[0]}`]))).toBeNull();
    // Of the same first word only, and never two of them in one case.
    expect(told(log(300, (next) => [...steps, `Send ${some(next, ["letter", "mail", "parcel", "form", "offer", "copy", "card", "sample", "key"], 1, 1)[0]}`, "Ship", "Done"]))).toBeNull();
  });

  it("leave out the one that has its place, and take a panel written down in one go", () => {
    const placed = found(log(300, (next) => ["Admission", "Triage", "Lab: ordered", ...some(next, TESTS, 4, 8).map((name) => `Lab: ${name}`), "Ward round", "Letter", "Discharge"]))!;
    expect(placed.groups).toHaveLength(1);
    expect(placed.groups[0].steps).toHaveLength(10);
    expect(placed.groups[0].steps).not.toContain("Lab: ordered");
    // One among many that have no order: all of them together still look unordered.
    const among = found(log(300, (next) => ["Admission", "Triage", "Lab: ordered", ...some(next, [...TESTS, ...MEDICINES], 10, 15).map((name) => `Lab: ${name}`), "Ward round", "Letter", "Discharge"]))!;
    expect(among.groups[0].steps).toHaveLength(16);
    expect(among.groups[0].steps).not.toContain("Lab: ordered");
    const panel = (seconds: number) => log(300, (next) => ["Admission", "Triage", ...some(next, TESTS, 3, 8).sort().map((name): Row => [`Lab: ${name}`, seconds / 60]), ["Seen", 3000], "Ward round", "Letter", "Discharge"]);
    expect(told(panel(2))).toEqual([["Lab", 10]]);
    expect(told(panel(7200))).toBeNull();
  });

  it("are not looked for in a log of few steps, nor told of where little would change", () => {
    expect(told(log(300, (next) => ["Start", ...some(next, TESTS.slice(0, 8), 3, 6).map((name) => `Lab: ${name}`), "End"]))).toBeNull();
    const many = Array.from({ length: 30 }, (_, at) => `Step ${String.fromCharCode(65 + at % 26)}${at}`.replace("Step ", ""));
    expect(told(log(300, (next) => [...many, ...some(next, TESTS.slice(0, 8), 3, 6).map((name) => `Lab: ${name}`), "End"]))).toBeNull();
    // What all of them begin with says nothing.
    expect(told(log(300, (next) => some(next, [...TESTS, ...MEDICINES], 5, 12).map((name) => `com.acme.${name}`)))).toBeNull();
    expect(told(log(300, (next) => [...some(next, [...TESTS, ...MEDICINES], 5, 12).map((name) => `com.acme.${name}`), "End"]))).toBeNull();
  });
});

describe("what comes of it", () => {
  const { groups, steps } = found(WARD)!;
  it("is counted, and merged under the group's name", () => {
    expect(steps).toBe(21);
    expect(stepsBecome(steps, groups)).toBe(7);
    const renames = mergeLookalikes([], WARD.names, asMerges(groups));
    expect(renames).toHaveLength(16);
    expect(new Set(renames.map(([, to]) => to))).toEqual(new Set(["Lab", "Medication"]));
    expect(takenApart(renames, "Lab").every(([, to]) => to === "Medication")).toBe(true);
    expect(renamesPhrase(renames)).toBe("16 steps read as “Lab” and “Medication”");
    expect(renamesPhrase([...renames, ["Letter", "Report"]])).toBe("16 steps read as “Lab” and “Medication”; 1 renamed");
    expect(renamesPhrase([["a", "b"], ["c", "b"]])).toBe("“a”, “c” merged as “b”");
  });
  it("is merged as one step after the other was, whatever was merged before", () => {
    const next = chance(11), names = Array.from({ length: 12 }, (_, at) => `s${at}`), pick = () => names[Math.floor(next() * names.length)];
    for (let round = 0; round < 300; round++) {
      const before = Array.from({ length: Math.floor(4 * next()) }, (): [string, string] => [pick(), next() < 0.5 ? pick() : `t${Math.floor(3 * next())}`]);
      const groups: { names: string[]; target: string; others: number }[] = [];
      let expected: [string, string][] = before;
      for (let group = 0; group < 1 + 3 * next(); group++) {
        const own = some(next, renamedSteps(names, expected), 1, 5), target = next() < 0.5 ? pick() : `t${Math.floor(3 * next())}`;
        groups.push({ names: own, target, others: 0 });
        for (const name of own) if (name !== target) expected = renameShownStep(expected, names, name, target);
      }
      expect(mergeLookalikes(before, names, groups)).toEqual(cleanRenames(expected));
    }
  });
  it("is told short where there are many", () => {
    const pairs = Array.from({ length: 1_400 }, (_, at): [string, string] => [`${at}`, `k${at % 7}`]);
    expect(renamesPhrase(pairs)).toBe("1,400 steps read as 7");
    expect(renamesPhrase([...pairs, ["x", "y"]])).toBe("1,401 steps renamed (7 merged)");
  });
  it("takes in what the next export has more of", () => {
    const last = [...TESTS.map((name) => `Lab: ${name}`)], of = (name: string) => name === "Lab" ? last : [name];
    expect(laterDetails(["Triage", "Lab", "Lab: Zinc", "Lab results seen", "Label"], of)).toEqual([{ name: "Lab", steps: ["Lab: Zinc"], events: 0 }]);
    expect(laterDetails(["Lab", "Zinc (Lab)", "Lab: Zinc"], (name) => name === "Lab" ? TESTS.map((test) => `${test} (Lab)`) : [name])).toEqual([{ name: "Lab", steps: ["Zinc (Lab)"], events: 0 }]);
    // Words alone do not say it, and neither do steps put together by hand under a name of their own.
    expect(laterDetails(["Lab", "Lab results seen"], (name) => name === "Lab" ? TESTS.map((test) => `Lab ${test}`) : [name])).toEqual([]);
    expect(laterDetails(["Lab", "Lab: Zinc"], (name) => name === "Lab" ? last.slice(0, 2) : [name])).toEqual([]);
    expect(laterDetails(["Tests", "Lab: Zinc"], (name) => name === "Tests" ? last : [name])).toEqual([]);
    expect(laterDetails(["Triage", "Lab: Zinc"], (name) => [name])).toEqual([]);
  });
  it("names what a step says beside its group", () => {
    expect(["Lab: Sodium", "Sodium (Lab)", "Lab (Sodium)", "lab_Sodium", "Lab"].map((step) => detailIn(step, "Lab"))).toEqual(["Sodium", "Sodium", "Sodium", "Sodium", "Lab"]);
    expect(detailIn("Labour", "Lab")).toBe("Labour");
    expect(detailIn("CRP (fast)", "Laboratory")).toBe("CRP (fast)");
  });
});

describe("on the page", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, "\"");
  const data = { dataset: "ward.csv", trace_count: WARD.traces.length, event_count: 3_000, activities: WARD.names.map((name) => ({ name, count: 1 })), traces: WARD.traces, edges: [], variants: [] } as unknown as MineraExport;
  const shown = (offer: ContextType<typeof KeepCommonStepsContext>, what: ReactElement = createElement(DetailStepsNote, { data })) => renderToStaticMarkup(createElement(KeepCommonStepsContext.Provider, { value: offer }, what));

  it("offers to read them as one each, and lists what that would be", () => {
    const html = shown({ keep: () => {}, merge: () => {}, busy: false }), said = text(html);
    expect(said).toContain("16 of the 21 steps are 2 steps in detail: “Lab” (10) and “Medication” (6)");
    expect(said).toContain("the log has 7 steps");
    expect(said).toContain("Read them as 2");
    // Both kinds, and (round RW) that a batch of them counts once.
    expect(html.match(/type="checkbox"[^>]*checked/g)).toHaveLength(3);
    expect(said).toMatch(/Lab 10 steps, done [\d,]+ times: [A-Z]\w+, /);
  });
  it("offers nothing where the log cannot be filtered", () => {
    expect(shown({ keep: () => {}, busy: false })).toBe("");
    expect(shown(null)).toBe("");
  });
  it("says which steps came since, and as what they can be read", () => {
    const madeOf = (name: string) => name === "Lab" ? TESTS.map((test) => `Lab: ${test}`) : [name];
    const later = { ...data, dataset: "later.csv", activities: ["Triage", "Lab", "Lab: Zinc", "Lab: Copper"].map((name) => ({ name, count: 1 })) } as unknown as MineraExport;
    expect(text(shown({ keep: () => {}, merge: () => {}, madeOf, busy: false }, createElement(DetailStepsNote, { data: later })))).toBe("2 more steps are “Lab” in detail: Zinc, Copper.Read them as “Lab” tooNot now");
  });
  it("says on the map what a step is made of, with the way back", () => {
    const offer = { keep: () => {}, madeOf: (name: string) => name === "Lab" ? ["Lab: Sodium", "Lab: CRP"] : [name], apart: () => {}, busy: false };
    expect(text(shown(offer, createElement(MadeOfSteps, { name: "Lab" })))).toBe("Made of 2 stepsSodium, CRPTake apart");
    expect(shown(offer, createElement(MadeOfSteps, { name: "Triage" }))).toBe("");
  });
  it("is one row of the filters, not one for each step", () => {
    const renames: [string, string][] = [...TESTS.map((name): [string, string] => [`Lab: ${name}`, "Lab"]), ["Letter", "Report"]];
    const rows = (own: [string, string][]) => renderToStaticMarkup(createElement(StepRenameFields, { base: WARD.names, renames: own, onChange: () => {} }));
    expect(rows(renames).match(/type="text"/g)).toHaveLength(2);
    expect(text(rows(renames))).toContain("10 steps");
    expect(rows(renames.slice(0, 4)).match(/type="text"/g)).toHaveLength(4);
  });
});
