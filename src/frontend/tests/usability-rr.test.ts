import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { foundRuleSlices } from "../src/choice-found";
import { CheckedCases } from "../src/components/CheckedCases";
import { alignedForSome, byCases, casesMeant, finesOf, forWords, meantFor, moreForSome, offeredForSlices, offeredForWords, offerTaken, readFineFor, someWords, type FineFor, type ForCases } from "../src/fine-for-some";
import { keepCheck } from "../src/kept-checks";
import { dataClock } from "../src/log-clock";
import { carriedIn, withCarried } from "../src/model-carried";
import { checkedCaseSlices, checkTables, modelCheck, pickedCases, settledCheck } from "../src/model-check";
import { choiceTables, keptWords, modelChoicesSlices, waysWords } from "../src/model-choices";
import { modelFlow } from "../src/model-flow";
import { fineOffers } from "../src/model-fine";
import { forgetModelChecks, keepModelCheck, modelFitSlices } from "../src/model-rules";
import { forgetFormer, formerOf, keepFormer } from "../src/model-versions";
import { logCasesSlices } from "../src/over-time";
import { countedAlignments, drawnModel, fineForIn, forgetSessionModel, modelToShare, openOwnModel, rememberedModel, rememberModel, stepsThatFit, withFine, withFineFor, withStep, withUncounted } from "../src/own-model";
import { wholly } from "../src/slices";
import type { AlignmentMove, Alignments, MineraExport, Trace } from "../src/types";
import { checkUsualWay, usualWaySlices } from "../src/usual-way";
import { writtenProcess } from "../src/written-process";

beforeEach(() => { forgetSessionModel(); forgetModelChecks(); forgetFormer(); });

const day = (at: number) => new Date(Date.UTC(2024, 0, 1 + at, 8)).toISOString();
interface Kind { many: number; steps: string; values?: Record<string, string>; }
/** Cases of each kind, a day a step; the last log day is long after them, so that none still runs. */
const logOf = (names: readonly string[], kinds: readonly Kind[]): Trace[] => kinds.flatMap(({ many, steps, values = {} }, kind) => Array.from({ length: many }, (_, at) => ({
  case_id: `${kind}-${at}`, attributes: values, events: steps.split(" ").map((name, place) => ({ activity: names.indexOf(name), timestamp: day(at % 28 + place), resource: "A. Kern", attributes: {} })),
}))) as unknown as Trace[];
const END = Date.UTC(2025, 0, 1);
const casesOf = (all: readonly Trace[], names: readonly string[]) => wholly(logCasesSlices(all, names, END));

describe("round RR: a choice is read past the steps a case leaves out", () => {
  const NAMES = ["Receive", "Approve", "Second", "Query", "Settle", "Pay"], TEXT = "Receive\nApprove\nIf Amount over 10,000: Second\nQuery\nSettle\nPay";
  const own = drawnModel("policy.bpmn", writtenProcess(TEXT, NAMES).bpmn!, NAMES)!;
  const taken = (kinds: readonly Kind[], model = own, names = NAMES) => { const { table, running } = casesOf(logOf(names, kinds), names); return wholly(modelChoicesSlices(model, table, running)); };
  const small = { Amount: "5000" }, large = { Amount: "20000" };

  it("counts the cases that go round a step by any step that comes after it", () => {
    const kinds = [{ many: 60, steps: "Receive Approve Pay", values: small }, { many: 20, steps: "Receive Approve Pay", values: large }, { many: 4, steps: "Receive Approve Second Pay", values: large }, { many: 6, steps: "Receive Approve Query Settle Pay", values: small }], [one] = taken(kinds);
    expect(one.came).toBe(90);
    expect(one.went).toEqual([4, 86]);
    expect(keptWords(one)).toMatchObject({ broken: [{ way: 0, words: "20 of the 24 cases with Amount of over 10,000 do not go “yes”, to “Second”." }], line: "70 of 90 cases go the way Amount says." });
    // Most of them never do what comes next: the way is named by what it goes round.
    expect(waysWords(one)).toBe("Of 90 cases 86 go “no”, past “Second” (96%), 4 “yes”, to “Second” (4%).");
    expect([...choiceTables([one], logOf(NAMES, kinds))[0].rows].map(([, way]) => way)).toEqual(["“yes”, to “Second”", "“no”, past “Second”"]);
  });
  it("names the way by the step that comes next where most do it", () => {
    const [one] = taken([{ many: 60, steps: "Receive Approve Query Settle Pay", values: small }, { many: 20, steps: "Receive Approve Pay", values: small }, { many: 20, steps: "Receive Approve Second Query Settle Pay", values: large }]);
    expect(waysWords(one)).toBe("Of 100 cases 80 go “no”, to “Query” (80%), 20 “yes”, to “Second” (20%).");
  });
  it("lets the step of one way alone tell, also where it comes late or before the choice", () => {
    const [one] = taken([{ many: 30, steps: "Receive Approve Pay", values: small }, { many: 10, steps: "Receive Approve Query Second Pay", values: large }, { many: 10, steps: "Receive Second Approve Pay", values: large }]);
    expect(one.went).toEqual([20, 30]);
    expect(keptWords(one).broken).toEqual([]);
  });
  it("sees a case that left out the step before the choice, and none that had begun before the log or got no further", () => {
    const [one] = taken([{ many: 30, steps: "Receive Approve Pay", values: small }, { many: 10, steps: "Receive Approve Second Pay", values: large }, { many: 7, steps: "Receive Pay", values: large }, { many: 5, steps: "Query Settle Pay", values: large }, { many: 3, steps: "Receive Approve", values: large }]);
    expect(one.came).toBe(47);
    expect(keptWords(one).broken).toMatchObject([{ cases: expect.objectContaining({ length: 7 }) }]);
  });
  it("counts no case that came past it on another way", () => {
    const names = ["Receive", "Assess", "Second", "Decline", "File"], model = drawnModel("two.bpmn", writtenProcess("Receive\nIf Kind is claim:\n  Assess\n  If Amount over 10,000: Second\nOtherwise:\n  Decline\nFile", names).bpmn!, names)!;
    const all = taken([{ many: 20, steps: "Receive Assess File", values: small }, { many: 9, steps: "Receive Assess Second File", values: large }, { many: 30, steps: "Receive Decline File", values: large }], model, names), inner = all.find(({ choice }) => choice.name.includes("10,000"))!;
    expect(inner.came).toBe(29);
    expect(keptWords(inner).broken).toEqual([]);
  });
  it("tells a way by its later steps too, but not over the first step of another", () => {
    const names = ["Receive", "Order", "Assess", "Estimate", "Photos", "Pay"], bpmn = writtenProcess("Receive\nIf Amount over 10,000:\n  Order\n  Assess\nOtherwise:\n  Estimate\n  Photos\nPay", names).bpmn!, model = drawnModel("claims.bpmn", bpmn, names)!;
    const [one] = taken([{ many: 30, steps: "Receive Estimate Photos Pay", values: small }, { many: 8, steps: "Receive Photos Pay", values: small }, { many: 12, steps: "Receive Order Assess Pay", values: large }, { many: 6, steps: "Receive Assess Pay", values: large }, { many: 5, steps: "Receive Photos Order Assess Pay", values: large }, { many: 4, steps: "Receive Pay", values: large }], model, names);
    expect(one.came).toBe(61);
    expect(one.went).toEqual([23, 38]);
    expect(keptWords(one).broken).toEqual([]);
  });
  it("says nothing by a step that stands before the choice as well", () => {
    const names = ["Receive", "Check", "Repair", "Ship", "Pay"], bpmn = `<definitions><process id="p"><startEvent id="s"/>${[["a", "Receive"], ["b", "Check"], ["c", "Repair"], ["d", "Ship"]].map(([id, name]) => `<task id="${id}" name="${name}"/>`).join("")}<exclusiveGateway id="g" name="Faulty?"/><endEvent id="e"/>${[["s", "a"], ["a", "b"], ["b", "g"], ["g", "c", "yes"], ["c", "a"], ["g", "d", "no"], ["d", "e"]].map(([from, to, name = ""], at) => `<sequenceFlow id="f${at}" sourceRef="${from}" targetRef="${to}" name="${name}"/>`).join("")}</process></definitions>`;
    const model = drawnModel("loop.bpmn", bpmn, names)!, [choice] = modelFlow(model.bpmn!, model.process, model.match, names).choices;
    expect(choice.branches.map(({ far, past }) => [[...far].sort(), past])).toEqual([[["Check", "Receive", "Repair"], undefined], [["Ship"], undefined]]);
    expect([[...choice.earlier].sort(), [...choice.around].sort()]).toEqual([["Check", "Receive", "Repair"], ["Check", "Receive"]]);
    const [one] = taken([{ many: 20, steps: "Receive Check Ship" }, { many: 9, steps: "Receive Check Receive" }, { many: 6, steps: "Receive Check Repair Receive Check Ship" }], model, names);
    expect(one.came).toBe(26);
    expect(one.went).toEqual([6, 26]);
  });
  it("takes the log's one sum of money for a limit that nobody keeps to, and no other number", () => {
    const kinds = (label: string) => [{ many: 90, steps: "Receive Approve Pay", values: { [label]: "5000" } }, { many: 10, steps: "Receive Approve Second Pay", values: { [label]: "5000" } }, { many: 30, steps: "Receive Approve Pay", values: { [label]: "20000" } }, { many: 2, steps: "Receive Approve Second Pay", values: { [label]: "20000" } }];
    const model = drawnModel("policy.bpmn", writtenProcess("Receive\nApprove\nInvoices over 10,000?\n  yes: Second\n  no: Pay\nPay", NAMES).bpmn!, NAMES)!;
    expect(keptWords(taken(kinds("Total (GBP)"), model)[0]).broken[0]?.words).toContain("30 of the 32 cases with Total (GBP) of over 10,000 do not go “yes”");
    expect(taken(kinds("Length"), model)[0].rule).toBeNull();
  });
});

const NAMES = ["Register", "Receipt", "Approve", "Pay", "Crane"], ACTIVITIES = NAMES.map((name) => ({ name })) as unknown as MineraExport["activities"];
const moves = (text: string): AlignmentMove[] => text.split(" ").map((word) => ({ type: word[0] === "+" ? "log" : word[0] === "-" ? "model" : "sync", activity: NAMES.indexOf(word.replace(/^[+-]/, "")) }) as unknown as AlignmentMove);
const aligned = (paths: readonly (readonly [string, number])[]) => ({ computed: true, trace_count: paths.reduce((sum, [, count]) => sum + count, 0), variants: paths.map(([text, count]) => { const own = moves(text); return { moves: own, count, activities: own.flatMap((move) => move.type === "model" ? [] : [move.activity]) }; }) }) as unknown as Alignments;
const FULL = "Register Receipt Approve Pay", WITHOUT = "Register Approve Pay";
/** Services need no receipt; three for materials lack one as well. */
const KINDS: readonly Kind[] = [{ many: 40, steps: FULL, values: { Group: "Materials", Amount: "100" } }, { many: 20, steps: FULL, values: { Group: "IT", Amount: "100" } }, { many: 30, steps: WITHOUT, values: { Group: "Services", Amount: "100" } }, { many: 7, steps: WITHOUT, values: { Group: "Freight", Amount: "100" } }, { many: 3, steps: WITHOUT, values: { Group: "Materials", Amount: "100" } }];
const GIVEN = aligned([[FULL, 60], ["Register -Receipt Approve Pay", 40]]), SERVICES: ForCases = { column: "Group", label: "Group", values: ["Services", "Freight"] };
const WRITTEN = "Register\nReceipt\nApprove\nPay", model = () => drawnModel("policy.bpmn", writtenProcess(WRITTEN, NAMES).bpmn!, NAMES)!;

describe("round RR: what is fine for some cases only", () => {
  const log = logOf(NAMES, KINDS), { table, running } = casesOf(log, NAMES), column = [...table.columns!.keys()].find((id) => table.columns!.get(id)!.label === "Group")!;
  const services = { ...SERVICES, column }, fine: FineFor = { kind: "missing", step: "Receipt", of: services };
  const checked = (all: readonly FineFor[]) => { const split = wholly(alignedForSome(GIVEN, ACTIVITIES, all, log, table)), check = modelCheck(split, ACTIVITIES, undefined, ["Register", "Receipt", "Approve", "Pay"]), found = wholly(checkedCaseSlices(check, log, NAMES)); return { split, check, found }; };

  it("finds by which column it goes, and who does it all the same", () => {
    const { check, found } = checked([]), [offer] = fineOffers(check), own = wholly(offeredForSlices(offer, check, found, table, running))!;
    expect(own).toMatchObject({ of: { label: "Group" }, cases: 37, do: 37, others: 63, othersDo: 3 });
    expect([...own.of.values!].sort()).toEqual(["Freight", "Services"]);
    expect(offeredForWords(own)).toMatch(/^It goes by Group: all 37 with “\w+” or “\w+” do, and 3 of the 63 others\.$/);
    expect(moreForSome(check, found, [offerTaken(offer, own)])).toBe(37);
    expect(moreForSome(check, found, [offerTaken(offer)])).toBe(40);
  });
  it("asks nobody who has not come to the step, and says nothing where no column tells", () => {
    const mixed = logOf(NAMES, [{ many: 30, steps: FULL, values: { Group: "IT" } }, { many: 30, steps: WITHOUT, values: { Group: "IT" } }, { many: 30, steps: FULL, values: { Group: "Services" } }, { many: 30, steps: WITHOUT, values: { Group: "Services" } }]), cases = casesOf(mixed, NAMES);
    const check = modelCheck(aligned([[FULL, 60], ["Register -Receipt Approve Pay", 60]]), ACTIVITIES), found = wholly(checkedCaseSlices(check, mixed, NAMES));
    expect(wholly(offeredForSlices(fineOffers(check)[0], check, found, cases.table, cases.running))).toBeNull();
    // Forty for services ended before a receipt was due: they are no reason to say services have one.
    const early = logOf(NAMES, [...KINDS, { many: 40, steps: "Register", values: { Group: "Services", Amount: "100" } }]), all = casesOf(early, NAMES), other = modelCheck(aligned([[FULL, 60], ["Register -Receipt Approve Pay", 40], ["Register -Receipt -Approve -Pay", 40]]), ACTIVITIES), placed = wholly(checkedCaseSlices(other, early, NAMES));
    expect(wholly(offeredForSlices({ kind: "missing", steps: ["Receipt"] }, other, placed, all.table, all.running))).toMatchObject({ cases: 37, do: 37, othersDo: 3 });
  });
  it("takes it from these cases and from no other", () => {
    const { split, check, found } = checked([fine]);
    expect([checked([]).check.through, check.through]).toEqual([60, 97]);
    expect(found.whole).toBe(true);
    expect(pickedCases(check, found, { kind: "missing", step: "Receipt" }).map((index) => log[index].case_id)).toEqual(["4-0", "4-1", "4-2"]);
    expect(split.variants.map(({ count }) => count)).toEqual([60, 3, 37]);
    expect(split.trace_count).toBe(100);
    const told = countedAlignments(split, ACTIVITIES, new Set());
    expect(stepsThatFit(told)).toMatchObject({ fit: 60 * 4 + 40 * 3, of: 60 * 4 + 37 * 3 + 3 * 4 });
    expect(settledCheck(check, found, running).check.kinds).toMatchObject([{ kind: "missing", cases: 3 }]);
  });
  it("goes by a number as well, and by what only the log has", () => {
    const kinds = [{ many: 30, steps: WITHOUT, values: { Amount: "200" } }, { many: 30, steps: FULL, values: { Amount: "900" } }, { many: 2, steps: WITHOUT, values: { Amount: "900" } }], cheap = logOf(NAMES, kinds), cases = casesOf(cheap, NAMES), check = modelCheck(aligned([[FULL, 30], ["Register -Receipt Approve Pay", 32]]), ACTIVITIES), found = wholly(checkedCaseSlices(check, cheap, NAMES));
    const own = wholly(offeredForSlices(fineOffers(check)[0], check, found, cases.table, cases.running))!;
    expect(own.of.limit).toBeDefined();
    expect(own).toMatchObject({ cases: 30, do: 30, others: 32, othersDo: 2 });
    expect(offeredForWords(own)).toMatch(/^It goes by Amount: all 30 with (?:under|up to) [\d,]+ do, and 2 of the 32 others\.$/);
    expect(readFineFor(JSON.parse(JSON.stringify([{ kind: "missing", step: "Receipt", of: own.of }])))).toEqual([{ kind: "missing", step: "Receipt", of: own.of }]);
    expect(modelCheck(wholly(alignedForSome(aligned([[FULL, 30], ["Register -Receipt Approve Pay", 32]]), ACTIVITIES, [{ kind: "missing", step: "Receipt", of: own.of }], cheap, cases.table)), ACTIVITIES).through).toBe(60);
    const early = logOf(NAMES, [{ many: 5, steps: "Register Receipt", values: { Group: "IT" } }, { many: 6, steps: "Register Receipt", values: { Group: "Services" } }]), stopped = wholly(alignedForSome(aligned([["Register Receipt -Approve -Pay", 11]]), ACTIVITIES, [{ ...fine, kind: "stop" }], early, casesOf(early, NAMES).table));
    expect(modelCheck(stopped, ACTIVITIES).through).toBe(6);
    const crane = logOf(NAMES, [{ many: 20, steps: "Register Receipt Crane Approve Pay", values: { Group: "Materials" } }, { many: 5, steps: "Register Receipt Crane Approve Pay", values: { Group: "Services" } }]), apart = casesOf(crane, NAMES), split = wholly(alignedForSome(aligned([["Register Receipt +Crane Approve Pay", 25]]), ACTIVITIES, [{ kind: "new", step: "Crane", of: { column, label: "Group", values: ["Services"] } }], crane, apart.table));
    expect(modelCheck(split, ACTIVITIES).through).toBe(5);
  });
  it("leaves everything as it is where the log has no such column, or its cases are not those that were aligned", () => {
    const none = { ...fine, of: { ...services, column: "Colour" } };
    expect(casesMeant(none.of, table)).toBeNull();
    expect(checked([none]).split).toBe(GIVEN);
    expect(wholly(alignedForSome(aligned([[FULL, 60], ["Register -Receipt Approve Pay", 41]]), ACTIVITIES, [fine], log, table)).variants).toHaveLength(2);
    expect(finesOf([fine, none], meantFor([fine, none], table)[60])).toEqual(["missing:Receipt"]);
    expect(meantFor([fine], table)[0]).toBe(0);
  });
  it("is remembered with the model, is of another version of it too, and can be taken back", () => {
    const own = withFineFor(model(), [fine], true);
    rememberModel(own);
    expect(rememberedModel()!.fineFor).toEqual([fine]);
    expect(fineForIn(drawnModel(own.name, own.text, NAMES, rememberedModel()!)!)).toEqual([fine]);
    expect(fineForIn(drawnModel(own.name, own.text, ["Register", "Approve", "Pay"], rememberedModel()!)!)).toEqual([]);
    expect(withFineFor(withFineFor(own, [fine], true), [fine], false).fineFor).toEqual([]);
    expect(readFineFor([{ kind: "missing", step: 3 }, null, { kind: "more", step: "x", of: { column: "a", label: "a", values: [1] } }])).toEqual([]);
    const wider = drawnModel("policy 2.bpmn", writtenProcess("Register\nReceipt\nCrane\nApprove\nPay", NAMES).bpmn!.replace(/<documentation[\s\S]*?<\/documentation>/, ""), NAMES)!;
    keepFormer(wider, NAMES);
    expect(formerOf({ ...wider, fineFor: [fine] }, NAMES)?.fineFor).toEqual([fine]);
  });
  it("counts on Compare", () => {
    const own = model();
    keepModelCheck(own, GIVEN, ACTIVITIES);
    const broken = (fines: readonly FineFor[]) => [...wholly(modelFitSlices(withFineFor(own, fines, true), table, null))!].reduce((all: number[], how, index) => how === 1 ? all : [...all, index], []).length;
    const fits = (fines: readonly FineFor[]) => new Set([...wholly(modelFitSlices(withFineFor(own, fines, true), table, null))!].slice(60, 97)).size;
    expect(broken([])).not.toBe(broken([fine]));
    const all = [...wholly(modelFitSlices(withFineFor(own, [fine], true), table, null))!];
    expect(all[60]).toBe(all[0]);
    expect(all[98]).not.toBe(all[0]);
    expect(fits([fine])).toBe(1);
  });
  it("says so in the report and in Excel", async () => {
    const own = withFineFor(model(), [fine], true), data = { activities: ACTIVITIES, trace_count: 100, event_count: 340, variants: [] } as unknown as MineraExport;
    keepCheck(data, { step: "result", minerId: "imported", methodId: "alignments", imported: { activities: ACTIVITIES }, importedName: null, importedFile: "policy.bpmn", importedGeneration: 1, own } as unknown as Parameters<typeof keepCheck>[1]);
    const way = await checkUsualWay(data, { onCheckModel: async () => { throw new Error("not asked"); }, onRequestAlignment: async () => GIVEN }, new AbortController().signal), { section, tables } = wholly(usualWaySlices(way, { traces: log, names: NAMES, logEnd: END, clock: dataClock(data, log), diagram: null }));
    const text = JSON.stringify(section.blocks);
    expect(text).toContain("97 of 100");
    expect(text).toContain("Taken as fine, and not counted as a difference: Not every case needs “Receipt” (for cases with Group “Services” or “Freight”)");
    expect([...tables[0].rows].map(([what]) => what)).toContain("Taken as fine: not every case needs “Receipt” (for cases with Group “Services” or “Freight”)");
    expect([...checkTables(way.check, null, log, undefined, []).values()][0].rows).toHaveLength(2);
  });
  it("lists what is fine for the same cases together", () => {
    const pay: FineFor = { ...fine, step: "Pay" }, large: FineFor = { ...fine, of: { column: "Amount", label: "Amount", limit: { from: -Infinity, fromIn: false, to: 50, toIn: true } } };
    expect(byCases([fine, large, pay]).map(({ steps }) => steps)).toEqual([["Receipt", "Pay"], ["Receipt"]]);
    expect(someWords([large])).toEqual(["Not every case needs “Receipt” (for cases with Amount of up to 50)"]);
    const five = { column: "g", label: "Group", values: ["a", "b", "c", "d", "e"] };
    expect([forWords(five), forWords(five, true)]).toEqual(["Group “a”, “b”, “c” or 2 others", "Group “a”, “b”, “c”, “d” or “e”"]);
    const html = renderToStaticMarkup(createElement(CheckedCases, { check: modelCheck(GIVEN, ACTIVITIES), own: { own: withFineFor(model(), [fine], true), busy: false, onChange: () => {} } }));
    expect(html).toContain("for cases with Group “Services” or “Freight”");
    expect(html).toContain("That is fine");
  });
  it("gives what a way's cases have as something to hold others against", () => {
    const ways = Int32Array.from(log, (_, index) => index < 60 || index > 96 ? 1 : 2), found = wholly(foundRuleSlices(ways, 2, table))!;
    expect((found.takes[1] as string[]).slice().sort()).toEqual(["Freight", "Services"]);
  });
});

describe("round RR: what was said of a model goes along in its file", () => {
  const fine: FineFor = { kind: "missing", step: "Receipt", of: { column: "Group", label: "Group", values: ["R&D <new>", "Services"] } };
  it("is opened elsewhere as it was", async () => {
    const own = withFineFor(withFine(withUncounted(withStep(model(), "Approve", ["Crane"]), ["Approve"]), ["more:Pay"], true), [fine], true), { name, text } = modelToShare(own);
    expect(name).toBe("policy.bpmn");
    // Names that were guessed go along as well: another export may have a step that is called more alike.
    expect(carriedIn(modelToShare(model()).text).carried!.chosen).toEqual([...model().match]);
    forgetSessionModel();
    const there = (await openOwnModel(new File([text], name), NAMES))!;
    expect(there.text).toBe(own.text);
    expect(there.carried).toBe(true);
    expect([...there.match]).toEqual([...own.match]);
    expect([[...there.uncounted], [...there.fine!], there.fineFor]).toEqual([["Approve"], ["more:Pay"], [fine]]);
    // What was said here of a file of that name does not go before what this one brings.
    const mine = (await openOwnModel(new File([text], name), NAMES, { name, text: "", process: "", steps: [], chosen: [], uncounted: ["Crane"], fine: ["more:Approve"] }))!;
    expect([[...mine.uncounted], [...mine.fine!]]).toEqual([["Approve"], ["more:Pay"]]);
    expect((await openOwnModel(new File([own.text], name), NAMES))!.carried).toBeUndefined();
  });
  it("stands in the process that was checked, whatever the file calls its tags, and is no harm where it cannot be read", () => {
    const two = `<bpmn:definitions><bpmn:process id="a"/><bpmn:process id="b" name="x"><bpmn:task id="t"/></bpmn:process><bpmn:process id="c"></bpmn:process></bpmn:definitions>`, carried = { process: "c", steps: ["t"], chosen: [], uncounted: [] };
    const text = withCarried(two, carried);
    expect(text).toContain(`<bpmn:process id="c"><bpmn:documentation textFormat="text/x-minera-check">`);
    expect(carriedIn(text)).toEqual({ text: two, carried });
    expect(withCarried(two, { ...carried, process: "z" })).toContain(`name="x"><bpmn:documentation`);
    const broken = text.replace("steps", "stops");
    expect(carriedIn(broken)).toEqual({ text: two, carried: null });
    expect(carriedIn(text.replace("{", "["))).toEqual({ text: two, carried: null });
    expect(carriedIn(two)).toEqual({ text: two, carried: null });
  });
});
