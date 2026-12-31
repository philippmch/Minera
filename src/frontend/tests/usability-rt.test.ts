import { beforeEach, describe, expect, it } from "vitest";
import { MISSED, MET, NOT_FOR, OPEN } from "../src/case-target";
import { amountIn } from "../src/choice-words";
import { bothSaid } from "../src/for-whom";
import { groupOverview, overviewSentences } from "../src/group-overview";
import { checkTables, stepsAloneWords, type CheckedCases, type ModelCheck } from "../src/model-check";
import { fineWayKey, casesSaid, keptWords, modelChoicesSlices, strayCaseWords, waysWords } from "../src/model-choices";
import { modelSaidRulesSlices, saidRuleName, saidRuleWordsOf } from "../src/model-said-rules";
import { asksWords, heldPartWords, heldTo, modelVerdict, verdictTables, verdictWords } from "../src/model-verdict";
import { logCasesSlices } from "../src/over-time";
import { drawnModel, forgetSessionModel, modelForLog, modelToShare, rememberModel, type OwnModel } from "../src/own-model";
import { onlyWords, ruleLine, rulesInNotes } from "../src/said-rules";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import { writtenProcess } from "../src/written-process";

beforeEach(() => { forgetSessionModel(); try { localStorage.clear(); } catch { /* none here */ } });

const NAMES = ["Requisition created", "Budget checked", "Department head approval", "Order placed", "Goods received", "Invoice paid"], END = Date.UTC(2025, 0, 1), HOUR = 3_600_000;
const [C, B, D, O, G, P] = NAMES;
interface Kind { many: number; steps: readonly string[]; values: Readonly<Record<string, string>>; who?: readonly string[] }
const logOf = (kinds: readonly Kind[]): Trace[] => kinds.flatMap(({ many, steps, values, who }, kind) => Array.from({ length: many }, (_, at) => ({
  case_id: `${kind}-${at}`, attributes: values, events: steps.map((name, place) => ({ activity: NAMES.indexOf(name), timestamp: new Date(Date.UTC(2024, 0, 1 + at % 28) + place * HOUR).toISOString(), resource: who?.[place] ?? `P${place}`, attributes: {} })),
}))) as unknown as Trace[];
const casesOf = (kinds: readonly Kind[]) => wholly(logCasesSlices(logOf(kinds), NAMES, END));
const rulesOf = (...said: string[]) => rulesInNotes(said.map((text) => ({ text })), NAMES);
const lineOf = (said: string) => rulesOf(said).map(ruleLine);

describe("round RT: a rule for some cases by an amount", () => {
  it("cuts the amount out of a sentence, whichever way it is put", () => {
    const cut = (text: string) => { const own = amountIn(text); return own && [own.whom, own.rest]; };
    expect(cut("Orders above 10,000 EUR must not be placed before approval")).toEqual(["orders above 10,000 EUR", "Orders must not be placed before approval"]);
    expect(cut("For orders above 10,000 EUR, payment only after approval")).toEqual(["orders above 10,000 EUR", "payment only after approval"]);
    expect(cut("Above 10,000 EUR payment only after approval")).toEqual(["above 10,000 EUR", "payment only after approval"]);
    expect(cut("Payment only after approval, except below 500 EUR")).toEqual(["not below 500 EUR", "Payment only after approval"]);
    expect(cut("Payment only after approval if the amount is above €500")).toEqual(["amount above €500", "Payment only after approval"]);
    expect(cut("Rechnungen über 5.000 EUR erst nach Freigabe zahlen")).toEqual(["Rechnungen über 5.000 EUR", "Rechnungen erst nach Freigabe zahlen"]);
  });
  it("takes the amount told first, and both ends of a range", () => {
    expect(amountIn("Orders above 10,000 EUR only after approval, which is below 50,000 EUR a formality")?.whom).toBe("orders above 10,000 EUR");
    expect(amountIn("Orders between 5,000 and 10,000 EUR must not be paid before approval")).toEqual({ whom: "orders between 5,000 and 10,000 EUR", rest: "Orders must not be paid before approval" });
  });
  it("takes no days, people or times for an amount", () => {
    for (const text of ["Payment only after at least 2 approvals", "Approval within 3 days before payment", "Payment only after approval", "At most 30 days after goods receipt the invoice is paid"]) expect(amountIn(text)).toBeNull();
  });
  it("asks it of these cases and not of all", () => {
    const rule = "Rule: “Order placed” only after “Department head approval”";
    expect(lineOf("Orders above 10,000 EUR must not be placed before the department head has approved them.")).toEqual([`${rule}, only for orders above 10,000 EUR`]);
    expect(lineOf("Above 10,000 EUR the order may only be placed after department head approval.")).toEqual([`${rule}, only above 10,000 EUR`]);
    expect(lineOf("Invoices are paid only after goods received, except below 500 EUR.")).toEqual(["Rule: “Invoice paid” only after “Goods received”, not below 500 EUR"]);
    expect(lineOf("Above 10,000 EUR whoever creates the requisition must not approve it as department head.")).toEqual(["Rule: “Requisition created” and “Department head approval” by different people, only above 10,000 EUR"]);
    // Nothing is made of a sentence without one.
    expect(lineOf("Orders must not be placed before the department head has approved them.")).toEqual([rule]);
  });
  it("reads two more ways to say a rule", () => {
    expect(lineOf("The same person must not create the requisition and approve it as department head.")).toEqual(["Rule: “Requisition created” and “Department head approval” by different people"]);
    expect(lineOf("Payment before goods receipt is not allowed.")).toEqual(["Rule: “Invoice paid” only after “Goods received”"]);
  });
  it("reads its own lines again", () => {
    expect([onlyWords("orders above 5 EUR"), onlyWords("above 5 EUR"), onlyWords("not below 5 EUR"), onlyWords("not interns")]).toEqual(["only for orders above 5 EUR", "only above 5 EUR", "not below 5 EUR", "not for interns"]);
    for (const said of ["Above 10,000 EUR payment only after goods received.", "Payment only after goods received, except below 500 EUR.", "Orders above 10,000 EUR must not be placed before the department head has approved them."]) { const [line] = lineOf(said); expect(line).toContain("0 EUR"); expect(lineOf(line)).toEqual([line]); }
  });
  it("does not lose a rule that starts with its amount in a written procedure", () => {
    const { plain } = writtenProcess("Create requisition\nCheck budget\nDepartment head approval\nPlace order\nAbove 10,000 EUR whoever creates the requisition must not approve it as department head.", NAMES);
    expect(plain.split("\n").slice(2)).toEqual(["Department head approval", "Place order", "Rule: “Requisition created” and “Department head approval” by different people, only above 10,000 EUR"]);
  });

  const kinds: Kind[] = [
    { many: 7, steps: [C, D, O, G, P], values: { "Amount EUR": "20000" } }, { many: 3, steps: [C, O, G, P], values: { "Amount EUR": "20000" } }, { many: 40, steps: [C, O, G, P], values: { "Amount EUR": "900" } },
    { many: 2, steps: [C, O, G, P], values: { "Amount EUR": "10000" } }, { many: 5, steps: [C, O, G, P], values: { Company: "North" } }];
  const held = (said: string, own = kinds) => { const rules = rulesOf(said); return wholly(modelSaidRulesSlices({ rules }, casesOf(own))); };
  it("holds the cases of the amount to it, by the log's number", () => {
    const [one] = held("Orders above 10,000 EUR must not be placed before the department head has approved them.");
    expect([one.result.kept, one.whom, one.unknown]).toEqual([{ met: 7, missed: 3 }, "Amount EUR of over 10,000", undefined]);
    expect([...one.result.met].filter((met) => met === NOT_FOR)).toHaveLength(47);
    expect(saidRuleName(one)).toBe("“Order placed” only after “Department head approval”, only for orders above 10,000 EUR");
    expect(saidRuleWordsOf(one)).toEqual({ broken: "3 of 10 cases (30%) come to “Order placed” without “Department head approval” before it.", line: "They never have it. Asked of the cases with Amount EUR of over 10,000." });
  });
  it("counts the limit itself, and what an exception leaves", () => {
    expect(held("Orders from 10,000 EUR must not be placed before the department head has approved them.")[0].result.kept).toEqual({ met: 7, missed: 5 });
    expect(held("Orders must not be placed before the department head has approved them, except below 10,000 EUR.")[0].result.kept).toEqual({ met: 7, missed: 5 });
  });
  it("says so where the log has no such number, and leaves it out of the verdict", () => {
    const [one] = held("Orders above 10,000 EUR must not be placed before the department head has approved them.", kinds.map((kind) => ({ ...kind, values: { Company: "North" } })));
    expect(one.unknown).toBe("orders above 10,000 EUR");
    expect(saidRuleWordsOf(one).line).toContain("No column of the log says which cases are “orders above 10,000 EUR”, so it is asked of all cases.");
    expect(heldTo({ columns: new Map() } as unknown as OwnModel, { choices: [], times: [], rules: [one] }).rules).toEqual([]);
  });
  it("does not guess which cases some words mean", () => {
    const { table } = casesOf([{ many: 5, steps: [C, O], values: { "Net value": "20000", "Gross value": "24000" } }, { many: 5, steps: [C, O], values: { "Net value": "200", "Gross value": "240" } }]);
    expect(casesSaid("net value above 10,000", table)?.words).toBe("Net value of over 10,000");
    expect(casesSaid("orders above 10,000 EUR", table)).toBeNull();
  });
});

describe("round RT: how many cases do all a model says", () => {
  const TEXT = "Create requisition\nCheck budget\nDepartment head approval (only above 10,000 EUR)\nPlace order\nReceive goods\nPay invoice\nWhoever creates the requisition must not place the order.";
  const own = () => drawnModel("policy.bpmn", writtenProcess(TEXT, NAMES).bpmn!, NAMES)!, big = { "Amount EUR": "20000" }, small = { "Amount EUR": "900" };
  // 10 without the approval, 4 with one they do not need, 3 of the first and 2 others by one person; the last 6 leave out the budget check.
  const kinds: Kind[] = [
    { many: 20, steps: [C, B, D, O, G, P], values: big }, { many: 7, steps: [C, B, O, G, P], values: big }, { many: 3, steps: [C, B, O, G, P], values: big, who: ["A", "B", "A", "C", "D"] },
    { many: 50, steps: [C, B, O, G, P], values: small }, { many: 4, steps: [C, B, D, O, G, P], values: small }, { many: 2, steps: [C, B, O, G, P], values: small, who: ["A", "B", "A", "C", "D"] }, { many: 6, steps: [C, O, G, P], values: small }];
  const verdictOf = (model = own(), log = kinds) => {
    const cases = casesOf(log), { table, running } = cases, all = table.offsets.length - 1, of = new Int32Array(all).fill(-1);
    let at = 0, wrong = 0; for (const { many, steps } of log) for (let end = at + many; at < end; at++) { if (!steps.includes(B)) { of[at] = 0; wrong++; } }
    const check = { cases: all, through: all - wrong, waiting: 0, paths: [{ count: wrong, differs: [{ kind: "missing", step: B }] }], kinds: [{ kind: "missing", cases: wrong, steps: [{ step: B, cases: wrong }] }], unknownPaths: [], unknown: 0 } as unknown as ModelCheck;
    const found: CheckedCases = { of, whole: true }, held = { choices: wholly(modelChoicesSlices(model, table, running)), times: [], rules: wholly(modelSaidRulesSlices(model, cases)) };
    return { held, check, found, cases, verdict: modelVerdict(model, held, { check, found }, cases) };
  };
  it("counts those that keep to its steps, its choices and its rules", () => {
    const { verdict } = verdictOf(), { cases, through, waiting, steps, result, parts } = verdict!;
    expect({ cases, through, waiting, steps, kept: result.kept, asks: asksWords(verdict!) }).toEqual({ cases: 92, through: 70, waiting: 0, steps: 86, kept: { met: 70, missed: 22 }, asks: "its steps, its choices and its rules" });
    expect(verdictWords(verdict!)).toEqual({ head: "76% of the cases do what the model says", line: "70 of 92 cases keep to its steps, its choices and its rules. The other 22 do not:" });
    // Those that break two things are one case each.
    expect(parts.map((part) => [part.kind, part.cases.length, heldPartWords(part)])).toEqual([["choice", 14, "no “Department head approval” (10 cases) and “Department head approval” all the same (4)"], ["rule", 5, "“Requisition created” and “Order placed” by different people"]]);
    expect([...result.met].filter((met) => met === MET)).toHaveLength(70);
    expect([result.met[0], result.met[20], result.met[86]]).toEqual([MET, MISSED, MISSED]);
  });
  it("counts a case that goes wrong at two choices once", () => {
    const two = drawnModel("two.bpmn", writtenProcess("Create requisition\nCheck budget (only above 5,000 EUR)\nDepartment head approval (only above 10,000 EUR)\nPlace order", NAMES).bpmn!, NAMES)!;
    const { verdict } = verdictOf(two, [{ many: 5, steps: [C, O], values: big }, { many: 9, steps: [C, B, D, O], values: big }, { many: 30, steps: [C, O], values: small }]);
    expect(verdict!.parts.map((part) => [part.cases.length, heldPartWords(part)])).toEqual([[5, "no “Budget checked” (5 cases) and no “Department head approval” (5)"]]);
  });
  it("says that the steps are right where nothing but the rest is wrong", () => {
    const { verdict } = verdictOf(own(), kinds.slice(0, 6));
    expect(verdictWords(verdict!).line).toBe("70 of 86 cases keep to its steps, its choices and its rules. The other 16 do not, though every case takes the steps as the model has them:");
    expect(verdictWords(verdictOf(own(), [kinds[0], kinds[3]]).verdict!)).toEqual({ head: "Every case does what the model says", line: "All 70 cases keep to its steps, its choices and its rules." });
  });
  it("says nothing of its own where the model has only steps", () => {
    const { check, found, cases } = verdictOf();
    expect(modelVerdict(own(), { choices: [], times: [], rules: [] }, { check, found }, cases)).toBeNull();
  });
  it("does not say yes before the choices and rules are looked at", () => {
    expect(stepsAloneWords({ cases: 92, through: 86, waiting: 0 }).head).toBe("93% of the cases take the steps as the model has them");
    expect(stepsAloneWords({ cases: 92, through: 80, waiting: 12 })).toEqual({ head: "Every case takes the steps as the model has them", line: "92 of 92 cases, 12 of them probably still running." });
  });
  it("puts all of it into the tables, each case with everything it does otherwise", () => {
    const { check, found, verdict } = verdictOf(), [all, differ] = checkTables(check, found, logOf(kinds), undefined, [], verdictTables(verdict!)), rows = [...differ.rows];
    expect([...all.rows].map(([what, step, cases]) => [what, step, cases])).toEqual([["What the model says", "", 70], ["Leave out a step the model asks for", B, 6], ["Go another way at a choice than the model says", "no “Department head approval”", 10], ["Go another way at a choice than the model says", "“Department head approval” all the same", 4], ["Break a rule the model gives", "“Requisition created” and “Order placed” by different people", 5]]);
    expect(rows).toHaveLength(22);
    expect(rows.find(([id]) => id === "2-0")![1]).toBe("Amount EUR 20,000: no “Department head approval”; breaks “Requisition created” and “Order placed” by different people");
  });

  it("says what the cases do at a choice, not that they do not go “no”", () => {
    const { held: { choices: [one] } } = verdictOf();
    expect(keptWords(one).broken.map(({ words }) => words)).toEqual(["10 of the 30 cases with Amount EUR of over 10,000 have no “Department head approval”.", "4 of the 62 cases with Amount EUR of up to 10,000 have “Department head approval” all the same."]);
    expect(waysWords(one)).toBe("Of 92 cases 24 have “Department head approval” (26%), 68 do not.");
    expect(strayCaseWords(one, 80)).toContain("“Department head approval” all the same");
  });
  it("counts a way no longer that is said to be fine, now and when the drawing is opened again", () => {
    const model = own(), { held: { choices: [one] } } = verdictOf(model), key = fineWayKey(one.choice.id, one.kept.find(({ broken }) => broken.length === 4)!.way);
    const fine: OwnModel = { ...model, columns: new Map([...model.columns ?? [], [key, ""]]) };
    expect(verdictOf(fine).verdict!.through).toBe(74);
    expect(keptWords(verdictOf(fine).held.choices[0]).broken).toHaveLength(1);
    rememberModel(fine);
    expect(verdictOf(drawnModel(fine.name, fine.text, NAMES, modelForLog(NAMES)!)!).verdict!.through).toBe(74);
    rememberModel(model);
    expect(verdictOf(drawnModel(fine.name, fine.text, NAMES, modelForLog(NAMES)!)!).verdict!.through).toBe(70);
    // The downloaded file takes it along.
    expect(modelToShare(fine).text).toContain(" way ");
  });
  it("puts what a choice is not for behind what it is for", () => {
    expect(bothSaid("not framework orders", "Requisitions above 10,000 EUR")).toBe("Requisitions above 10,000 EUR and not framework orders");
    expect(bothSaid("Above 10,000 EUR", "not framework orders")).toBe("Above 10,000 EUR and not framework orders");
  });
  it("does not say of cases still running that all of them break it, as none can have kept to it yet", () => {
    const { table, running } = casesOf([{ many: 400, steps: [C, B, O, G, P], values: small }]), rule = { kind: "has", a: "Pay", b: "" } as const;
    const said = (id: string) => {
      const met = Int8Array.from({ length: 400 }, (_, at) => at < 40 ? at % 2 ? MISSED : OPEN : at % 20 ? MET : MISSED), missed = met.filter((own_) => own_ === MISSED).length;
      const groups = [{ id, name: { short: "The first", words: "the first" }, holds: (index: number) => index < 40 }, { id: "x", name: { short: "Over", words: "those over" }, holds: (index: number) => index >= 40 }];
      const overview = groupOverview(table, groups, calendarSeconds, false, { running, rules: [{ rule, met, kept: { met: 400 - 20 - missed, missed }, broken: [], how: null, groups: null, missing: null, cut: 0 }] })!;
      return overviewSentences(overview, longDuration).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")).filter((line) => line.includes("break"));
    };
    expect(said("other")).toEqual([expect.stringContaining("The first: 100% of its cases break")]);
    expect(said("\u0000running")).toEqual([]);
  });
});
