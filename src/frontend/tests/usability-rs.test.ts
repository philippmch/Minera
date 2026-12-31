import { beforeEach, describe, expect, it } from "vitest";
import { saysAllowed, withAllowed } from "../src/allowed-order";
import { goesWithout, namedColumns, saidValues, stepWords, whomIn, whomSaid, type NamedColumn } from "../src/for-whom";
import { keptWords, modelChoicesSlices } from "../src/model-choices";
import { modelSaidRulesSlices } from "../src/model-said-rules";
import { logCasesSlices } from "../src/over-time";
import { drawnModel, forgetSessionModel } from "../src/own-model";
import { rulesInNotes } from "../src/said-rules";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { writtenProcess } from "../src/written-process";

beforeEach(() => forgetSessionModel());

const day = (at: number) => new Date(Date.UTC(2024, 0, 1 + at, 8)).toISOString(), END = Date.UTC(2025, 0, 1);
interface Kind { many: number; steps: string; values: Readonly<Record<string, string>>; }
const logOf = (names: readonly string[], kinds: readonly Kind[]): Trace[] => kinds.flatMap(({ many, steps, values }, kind) => Array.from({ length: many }, (_, at) => ({
  case_id: `${kind}-${at}`, attributes: values, events: steps.split(",").map((name, place) => ({ activity: names.indexOf(name), timestamp: day(at % 28 + place), resource: "A. Kern", attributes: {} })),
}))) as unknown as Trace[];
const casesOf = (all: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(all, names, END));

const STEPS = ["Change raised", "Risk assessed", "Back-out plan tested", "CAB approval", "Change scheduled", "Change implemented", "Change closed"];
const COLUMNS: NamedColumn[] = [{ id: "a", label: "Change type", values: ["Standard", "Normal", "Emergency"] }, { id: "b", label: "Risk", values: ["Low", "Medium", "High"] }, { id: "c", label: "Device discarded", values: ["Yes", "No"] }, { id: "d", label: "Harm", values: ["None", "Injury", "Death"] }];
const said = (text: string) => saidValues(text, COLUMNS, stepWords(STEPS))[0]?.values ?? null;
/** The line a sentence becomes between the first step and the last ones. */
const lineOf = (sentence: string, names: readonly string[] = STEPS, columns = COLUMNS) => writtenProcess([names[0], sentence, ...names.slice(-2)].join("\n"), names, undefined, columns).plain.split("\n").slice(1, -2).join(" | ");

describe("round RS: which cases some words mean", () => {
  it("knows them by the log's columns", () => {
    expect(said("standard changes")).toEqual(["Standard"]);
    expect(said("not standard changes")).toEqual(["Normal", "Emergency"]);
    expect(said("normal and emergency changes")).toEqual(["Normal", "Emergency"]);
    expect(said("high-risk changes")).toEqual(["High"]);
    expect(said("standard changes, which are pre-approved")).toEqual(["Standard"]);
  });
  it("knows a column of yes and no, or of none and what else, by what it asks", () => {
    expect(said("the customer has discarded it")).toEqual(["Yes"]);
    expect(said("the customer has not discarded it")).toEqual(["No"]);
    expect(said("somebody was harmed")).toEqual(["Injury", "Death"]);
    // Where no value says that nobody was, the column does not tell it.
    expect(saidValues("somebody was harmed", [{ id: "d", label: "Harm", values: ["Injury", "Death"] }])).toEqual([]);
  });
  it("takes no words that say more than the log tells", () => {
    expect(said("standard changes of the night shift")).toBeNull();
    expect(said("changes")).toBeNull();
    expect(said("Payroll")).toBeNull();
  });
  it("leaves out columns that say how a case came out", () => {
    const { table } = casesOf(logOf(["A", "B"], [{ many: 5, steps: "A,B", values: { Kind: "x", Outcome: "good" } }, { many: 5, steps: "A,B", values: { Kind: "y", Outcome: "bad" } }]), ["A", "B"]);
    expect(namedColumns(table).map(({ label }) => label)).toEqual(["Kind"]);
  });
});

describe("round RS: for whom a step is", () => {
  it.each([
    ["All changes are approved by the CAB, except standard changes, which are pre-approved.", "All changes are approved by the CAB (not for standard changes)"],
    ["CAB approval, unless it is a standard change", "CAB approval (not for standard change)"],
    ["CAB approval (normal changes only)", "CAB approval (only for normal changes)"],
    ["Except for emergency changes, the change is approved by the CAB", "the change is approved by the CAB (not for emergency changes)"],
    ["For high-risk changes a back-out plan is tested.", "a back-out plan is tested (only for high-risk changes)"],
    ["A back-out plan is tested for high-risk and medium-risk changes.", "A back-out plan is tested (only for high-risk and medium-risk changes)"],
    ["Only normal and emergency changes go to CAB approval.", "CAB approval (only for normal and emergency changes)"],
    ["Standard changes do not need CAB approval.", "CAB approval (not for Standard changes)"],
    ["CAB approval is not required for standard changes.", "CAB approval (not for standard changes)"],
    ["Standard changes skip the CAB approval.", "CAB approval (not for Standard changes)"],
    ["CAB approval (not for Standard, only above 50,000)", "CAB approval (not for Standard) (only for above 50,000)"],
    ["CAB approval for all but standard changes", "CAB approval for all (not for standard changes)"],
  ])("%s", (sentence, line) => expect(lineOf(sentence)).toBe(line));
  it.each(["If the risk is high, but not for standard changes, test the back-out plan", "If the risk is high, unless it is a standard change: Back-out plan tested"])("keeps who is excepted in the condition: %s", (sentence) => expect(lineOf(sentence)).toMatch(/^If the risk is high and not standard changes?: /));
  it("reads German", () => {
    const names = STEPS.map((name) => name === "CAB approval" ? "CAB-Freigabe" : name);
    for (const one of ["CAB-Freigabe, außer bei Standard-Changes", "CAB-Freigabe (nicht für Standard-Changes)", "Standard-Changes brauchen keine CAB-Freigabe.", "Die CAB-Freigabe entfällt bei Standard-Changes."]) expect(lineOf(one, names)).toBe("CAB-Freigabe (not for Standard-Changes)");
  });
  it("takes what a later sentence says to the step it is said of", () => {
    const { plain } = writtenProcess("Change raised\nCAB approval\nChange scheduled\nChange implemented\nChange closed\nStandard changes need no CAB approval.", STEPS, undefined, COLUMNS);
    expect(plain.split("\n")).toEqual(["Change raised", "CAB approval (not for Standard changes)", "Change scheduled", "Change implemented", "Change closed"]);
    expect(writtenProcess("Change raised\nCAB approval\nThis does not apply to standard changes.\nChange closed", STEPS, undefined, COLUMNS).plain.split("\n")[1]).toBe("CAB approval (not for standard changes)");
  });
  it("leaves rules, times and steps called so alone", () => {
    expect(whomIn("The invoice is not paid unless it is approved", () => false)).toBeNull();
    expect(whomIn("Close the case except after 5 days", (words) => /days/.test(words))).toBeNull();
    expect(whomSaid("within 5 days")).toBeNull();
    expect(goesWithout("The change is closed")).toBeNull();
    expect(lineOf("Check for errors", ["Start", "Check for errors", "File", "End"], [])).toBe("Check for errors");
  });
});

describe("round RS: what is only allowed", () => {
  const TEXT = "Change raised\nCAB approval\nChange scheduled\nChange implemented\nChange closed\n", read = (more: string) => writtenProcess(TEXT + more, STEPS, undefined, COLUMNS);
  it("is no rule, and is taken as fine for whom it is said", () => {
    const { plain, bpmn } = read("Emergency changes may be implemented before the CAB has approved them."), own = drawnModel("own.bpmn", bpmn!, STEPS)!;
    expect(plain).toContain("Allowed: “Change implemented” before “CAB approval”, for Emergency changes");
    expect(rulesInNotes([{ text: "Allowed: “Change implemented” before “CAB approval”, for Emergency changes" }], STEPS)).toEqual([]);
    expect(own.rules ?? []).toEqual([]);
    expect(saysAllowed(own)).toBe(true);
    const fine = withAllowed(own, STEPS, COLUMNS);
    expect(fine.fineFor?.map(({ kind, step, of }) => [kind, step, of.values])).toEqual([["order", "Change implemented", ["Emergency"]], ["order", "CAB approval", ["Emergency"]]]);
    // What is taken back is not put there again.
    expect(saysAllowed(fine)).toBe(false);
  });
  it("is fine for nobody where the log does not tell them apart", () => {
    const own = drawnModel("own.bpmn", read("Emergency changes may be implemented before the CAB has approved them.").bpmn!, STEPS)!;
    expect(withAllowed(own, STEPS, [])).toMatchObject({ settled: true });
    expect(withAllowed(own, STEPS, []).fineFor ?? []).toEqual([]);
    expect([...withAllowed(own, STEPS, []).fine ?? []]).toEqual([...own.fine ?? []]);
    // Nor where the log lacks one of the two steps.
    expect(withAllowed(own, STEPS.filter((name) => name !== "CAB approval"), COLUMNS).fineFor ?? []).toEqual([]);
  });
  it("is where a step is told that no other line has", () => {
    const { plain } = read("The operator may test the back-out plan before the CAB approval.");
    expect(plain).not.toContain("Allowed:");
    expect(plain).toMatch(/back-out plan/iu);
  });
});

describe("round RS: cases are held to whom a step is for", () => {
  const taken = (text: string, names: readonly string[], kinds: readonly Kind[]) => {
    const { table, running } = casesOf(logOf(names, kinds), names), columns = namedColumns(table), written = writtenProcess(text, names, undefined, columns), own = drawnModel("own.bpmn", written.bpmn!, names)!;
    return { all: wholly(modelChoicesSlices(own, table, running)), own, table, running };
  };
  it("tells who has the step without need, and who needs it and has it not", () => {
    const names = ["Raise", "Approve", "Do", "Close"], kinds = [
      { many: 40, steps: "Raise,Do,Close", values: { Type: "Standard" } }, { many: 3, steps: "Raise,Approve,Do,Close", values: { Type: "Standard" } },
      { many: 30, steps: "Raise,Approve,Do,Close", values: { Type: "Normal" } }, { many: 4, steps: "Raise,Do,Close", values: { Type: "Normal" } }, { many: 9, steps: "Raise,Approve,Do,Close", values: { Type: "Emergency" } }];
    const [one] = taken("Raise\nApprove (not for standard changes)\nDo\nClose", names, kinds).all, { broken, line } = keptWords(one);
    expect(broken.map(({ words }) => words)).toEqual(expect.arrayContaining(["4 of the 43 cases with Type not “Standard” do not go “yes”, to “Approve”.", "3 of the 43 cases with Type “Standard” do not go “no”, to “Do”."]));
    expect(line).toBe("79 of 86 cases go the way Type says.");
  });
  it("holds to an amount and a kind at once, on every side of both", () => {
    const names = ["Create", "Approve", "Order", "Pay"], v = (Amount: string, Kind: string) => ({ Amount, Kind }), kinds = [
      { many: 20, steps: "Create,Approve,Order,Pay", values: v("20000", "Single") }, { many: 5, steps: "Create,Order,Pay", values: v("20000", "Single") }, { many: 15, steps: "Create,Order,Pay", values: v("30000", "Framework") }, { many: 2, steps: "Create,Approve,Order,Pay", values: v("30000", "Framework") },
      { many: 40, steps: "Create,Order,Pay", values: v("9000", "Single") }, { many: 1, steps: "Create,Approve,Order,Pay", values: v("10000", "Single") }, { many: 11, steps: "Create,Order,Pay", values: v("500", "Framework") }];
    const [one] = taken("Create\nApprove (only above 10,000) (not for framework orders)\nOrder\nPay", names, kinds).all, { broken } = keptWords(one);
    expect(broken.map(({ cases }) => cases.length).sort()).toEqual([3, 5]);
    expect(broken.map(({ words }) => words).join(" ")).toContain("5 of the 25 cases with Kind not “Framework” and Amount of over 10,000 do not go “yes”, to “Approve”.");
  });
  it("leaves open where a case goes that says too little, and goes by all that is said, not by the likeliest alone", () => {
    const names = ["Create", "Approve", "Order", "Pay"], with_ = "Create,Approve,Order,Pay", without = "Create,Order,Pay", kinds: Kind[] = [
      { many: 20, steps: with_, values: { Amount: "20000", Kind: "Single" } }, { many: 30, steps: with_, values: { Amount: "30000", Kind: "Framework" } }, { many: 40, steps: without, values: { Amount: "900", Kind: "Single" } }, { many: 6, steps: without, values: { Amount: "800", Kind: "Framework" } },
      { many: 7, steps: with_, values: { Amount: "25000" } }, { many: 3, steps: with_, values: { Amount: "700" } }, { many: 2, steps: with_, values: { Kind: "Framework" } }];
    const [one] = taken("Create\nIf Amount above 10,000, not framework orders: Approve\nOrder\nPay", names, kinds).all, { broken, line } = keptWords(one);
    // Of the seven it is not known whether they are framework orders; the three are too small either way, and the two are, whatever they cost.
    expect(broken.map(({ words }) => words)).toEqual(["35 of the 81 cases with Amount of up to 10,000 or Kind “Framework” do not go “no”, to “Order”."]);
    expect(line).toBe("66 of 101 cases go the way Amount and Kind say.");
  });
  it("says what no column tells", () => {
    const names = ["Create", "Approve", "Order", "Pay"], [one] = taken("Create\nApprove (only above 10,000) (not for urgent repairs)\nOrder\nPay", names, [{ many: 20, steps: "Create,Approve,Order,Pay", values: { Amount: "20000", Kind: "Single" } }, { many: 30, steps: "Create,Order,Pay", values: { Amount: "900", Kind: "Framework" } }]).all;
    expect(keptWords(one).line).toBe("All 50 cases go the way Amount says. Which cases are “urgent repairs” no column of the log says, so this is not looked at.");
  });
  it("reads who needs no approval below an amount", () => {
    const names = ["Create", "Head approval", "Order", "Pay"], kinds = [{ many: 20, steps: "Create,Head approval,Order,Pay", values: { Amount: "20000" } }, { many: 6, steps: "Create,Order,Pay", values: { Amount: "20000" } }, { many: 40, steps: "Create,Order,Pay", values: { Amount: "900" } }];
    const [one] = taken("Create\nBelow 10,000 no head approval is needed.\nOrder\nPay", names, kinds).all;
    expect(keptWords(one).broken.map(({ cases }) => cases.length)).toEqual([6]);
  });
  it.each([
    // Of 10 emergency, 12 normal and 7 standard changes, and 5 the log says nothing of, all are approved before the test.
    ["Emergency changes must not be approved before the test.", 10, "Rule: “Approve” only after “Test”, only for Emergency changes"],
    ["Approve only after the test, except for standard changes.", 22, "Rule: “Approve” only after “Test”, not for standard changes"],
    ["Approve only after the test.", 34, "Rule: “Approve” only after “Test”"],
  ])("holds a rule only to whom it is said of: %s", (sentence, cases, line) => {
    const names = ["Raise", "Test", "Approve", "Close"], steps = "Raise,Approve,Test,Close", text = `Raise\nTest\nApprove\nClose\n${sentence}`;
    const { own, table, running } = taken(text, names, [{ many: 10, steps, values: { Type: "Emergency" } }, { many: 12, steps, values: { Type: "Normal" } }, { many: 7, steps, values: { Type: "Standard" } }, { many: 5, steps, values: {} }]);
    expect(writtenProcess(text, names, undefined, namedColumns(table)).plain.split("\n").slice(4)).toEqual([line]);
    const kept = wholly(modelSaidRulesSlices(own, { table, running }));
    expect(kept.map(({ result, unknown }) => [result.broken.length, result.kept.missed, unknown])).toEqual([[cases, cases, undefined]]);
  });
  it("holds nobody to different people who is excepted", () => {
    const names = ["Raise", "Approve", "Close"], { own } = taken("Raise\nApprove\nClose\nThe person who raises must not approve it, except for emergency changes.", names, [{ many: 10, steps: "Raise,Approve,Close", values: { Type: "Emergency" } }, { many: 12, steps: "Raise,Approve,Close", values: { Type: "Normal" } }]);
    expect(own.rules).toEqual([{ rule: { kind: "people", a: "Raise", b: "Approve" }, only: "not emergency changes" }]);
  });
});

describe("round RS: a heading that says in any order", () => {
  it.each(["Before the first day, in any order:", "Preparation (in parallel):", "Vor dem ersten Tag, in beliebiger Reihenfolge:"])("%s", (head) => {
    const names = ["Contract", "Payroll", "Laptop", "First day"], own = drawnModel("own.bpmn", writtenProcess(`Contract\n${head}\n  Payroll\n  Laptop\nFirst day`, names).bpmn!, names)!;
    expect(own.bpmn!.nodes.filter(({ kind }) => /parallel/i.test(kind)).length).toBe(2);
    expect(own.bpmn!.lanes ?? []).toEqual([]);
  });
});
