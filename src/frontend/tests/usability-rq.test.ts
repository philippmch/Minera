import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { CheckedCases } from "../src/components/CheckedCases";
import { RUNNING } from "../src/case-target";
import { keepCheck } from "../src/kept-checks";
import { dataClock } from "../src/log-clock";
import { checkTables, modelCheck, settledCheck, type ModelCheck } from "../src/model-check";
import { fineIn, fineKey, fineOffers, fineWords, moreWith, offerKeys, offerWords, withoutFine, type FineKind } from "../src/model-fine";
import { forgetModelChecks, keepModelCheck, modelFitSlices } from "../src/model-rules";
import { forgetFormer, formerOf, keepFormer } from "../src/model-versions";
import { logCasesSlices } from "../src/over-time";
import { countedAlignments, drawnModel, forgetSessionModel, rememberedModel, rememberModel, stepsThatFit, withFine } from "../src/own-model";
import { wholly } from "../src/slices";
import type { AlignmentMove, Alignments, MineraExport, Trace } from "../src/types";
import { checkUsualWay, usualWaySlices } from "../src/usual-way";
import { writtenProcess } from "../src/written-process";

const NAMES = ["Register", "Check", "Approve", "Pay", "Call", "Refuse"];
const ACTIVITIES = NAMES.map((name) => ({ name })) as unknown as MineraExport["activities"];
/** "Register +Check -Approve": done as the model says, done besides it, left out. */
const moves = (text: string): AlignmentMove[] => text.split(" ").map((word) => { const type = word[0] === "+" ? "log" : word[0] === "-" ? "model" : "sync"; return { type, activity: NAMES.indexOf(word.replace(/^[+-]/, "")) } as unknown as AlignmentMove; });
const aligned = (paths: readonly (readonly [string, number])[]) => ({ computed: true, trace_count: paths.reduce((sum, [, count]) => sum + count, 0), variants: paths.map(([text, count]) => { const own = moves(text); return { moves: own, count, activities: own.flatMap((move) => move.type === "model" ? [] : [move.activity]) }; }) }) as unknown as Alignments;
const PATHS = [["Register Check Approve Pay", 50], ["Register Check +Check Approve Pay", 20], ["Register Check -Approve Pay", 10], ["Register Check +Pay Approve -Pay", 6], ["Register Check Approve -Pay", 8], ["Register Check +Call Approve Pay", 5], ["Register Check +Check -Approve Pay", 1]] as const;
const IN = ["Register", "Check", "Approve", "Pay"];
const check = (fine?: readonly string[], paths: readonly (readonly [string, number])[] = PATHS, uncounted?: ReadonlySet<string>): ModelCheck => modelCheck(aligned(paths), ACTIVITIES, uncounted, IN, undefined, fine && new Set(fine));
const key = (kind: FineKind, step: string) => fineKey({ kind, step });
const nameOf = (move: AlignmentMove) => NAMES[move.activity as number];

beforeEach(() => { forgetSessionModel(); forgetModelChecks(); });

describe("round RQ: what the model is not meant that strictly about", () => {
  it("takes away one kind of difference at one step, and no other", () => {
    expect(check().through).toBe(50);
    expect(check([key("more", "Check")]).through).toBe(70);
    expect(check([key("missing", "Approve")]).through).toBe(60);
    expect(check([key("order", "Pay")]).through).toBe(56);
    expect(check([key("stop", "Approve")]).through).toBe(58);
    // Not needed at the end is one way more to say that it may stop before it.
    expect(check([key("missing", "Pay")]).through).toBe(58);
    expect(check([key("more", "Check"), key("missing", "Approve")]).through).toBe(81);
    expect(check([key("more", "Approve"), key("missing", "Check"), key("order", "Check"), key("stop", "Check")]).through).toBe(50);
  });
  it("leaves what is as the model says, and a path without a difference as it is", () => {
    const own = moves("Register Check +Check Approve Pay"), whole = moves("Register Check");
    expect(withoutFine(own, nameOf, new Set([key("more", "Check")]))).toEqual(moves("Register Check Approve Pay"));
    expect(withoutFine(own, nameOf, new Set([key("missing", "Check")]))).toBe(own);
    expect(withoutFine(whole, nameOf, new Set([key("more", "Check")]))).toBe(whole);
    // Once, where the model does not have it, is at another place and not too often.
    expect(withoutFine(moves("+Check Register"), nameOf, new Set([key("more", "Check")]))).toHaveLength(2);
    expect(withoutFine(moves("+Check Register"), nameOf, new Set([key("order", "Check")]))).toHaveLength(1);
  });
  it("tells before how many more cases would fit, and that is how many then do", () => {
    let seed = 7;
    const random = (below: number) => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 1) % below; };
    let gains = 0;
    for (let turn = 0; turn < 300; turn++) {
      const paths = Array.from({ length: 6 }, (): [string, number] => ["Register", ...Array.from({ length: 5 }, () => ["", "+", "-"][random(3)] + IN[random(4)])].reduce<[string, number]>(([text, count], word) => [text ? `${text} ${word}` : word, count], ["", 1 + random(30)]));
      const before = check([], paths);
      for (const offer of fineOffers(before)) {
        const own = offerKeys(offer), after = check(own, paths).through - before.through;
        expect(moreWith(before, new Set(own))).toBe(after);
        if (after) gains++;
      }
    }
    expect(gains).toBeGreaterThan(100);
  });
  it("asks about what many cases do, that which helps most first", () => {
    const offers = fineOffers(check());
    expect(offers.map(({ kind, steps, cases, more }) => [kind, steps.join(), cases, more])).toEqual([["more", "Check", 21, 20], ["missing", "Approve", 11, 10], ["stop", "Approve", 8, 8], ["order", "Pay", 6, 6], ["new", "Call", 5, 5]]);
    expect(offerWords(offers[0], check())).toBe("21 cases do, 21% of all. With this 70% of the cases would do what the model says.");
    expect(fineOffers(check([], [["Register Check", 97], ["Register +Check Check", 3]]))).toEqual([]);
  });
  it("asks once for steps the same cases leave out, and for the order as a whole where it is many", () => {
    const together = fineOffers(check([], [["Register Check Approve Pay", 80], ["Register -Check -Approve Pay", 20]]));
    expect(together.map((one) => [fineWords(one), one.more])).toEqual([["Not every case needs “Check” and “Approve”", 20]]);
    const apart = fineOffers(check([], [["Register Check Approve Pay", 60], ["Register -Check Approve Pay", 20], ["Register Check -Approve Pay", 20]]));
    expect(apart.map(({ steps }) => steps)).toEqual([["Check"], ["Approve"]]);
    const orders = fineOffers(check([], [["Register Check Approve Pay", 60], ...IN.map((step): [string, number] => [`+${step} ${IN.filter((one) => one !== step).join(" ")} -${step}`, 10])]));
    expect(orders[0]).toMatchObject({ kind: "order", steps: expect.arrayContaining(IN) as unknown, cases: 40, more: 40 });
    // Each of them by itself comes after what is asked of others.
    const mixed = fineOffers(check([], [["Register Check Approve Pay +Call", 5], ...IN.map((step): [string, number] => [`+${step} ${IN.filter((one) => one !== step).join(" ")} -${step}`, 10])]));
    expect(mixed.slice(0, 2).map(({ kind, steps }) => [kind, steps.length])).toEqual([["order", 4], ["new", 1]]);
  });
  it("counts the scores the same way", () => {
    const fine = new Set([key("more", "Check"), key("missing", "Approve"), key("order", "Pay"), key("stop", "Approve")]), left = countedAlignments(aligned(PATHS), ACTIVITIES, new Set(["Call"]), undefined, fine);
    expect(stepsThatFit(left)!.share).toBe(1);
    expect(modelCheck(aligned(PATHS), ACTIVITIES, new Set(["Call"]), IN, undefined, fine).through).toBe(100);
  });
});

const TEXT = "Register\nCheck\nApprove\nPay", log = (() => {
  const of = (steps: readonly string[]) => steps.map((step, at) => ({ activity: NAMES.indexOf(step), timestamp: new Date(Date.UTC(2024, 0, 1, 8 + at)).toISOString(), resource: null, attributes: {} }));
  const traces = PATHS.map(([text], at) => ({ case_id: `c${at}`, attributes: {}, events: of(text.split(" ").filter((word) => word[0] !== "-").map((word) => word.replace("+", ""))) })) as unknown as Trace[];
  return { traces, cases: wholly(logCasesSlices(traces, NAMES, null)) };
})();
const drawn = () => drawnModel("own.bpmn", writtenProcess(TEXT, NAMES).bpmn!, NAMES)!;

describe("round RQ: it is kept with the model", () => {
  it("over a filter and for the next export, and can be taken back", () => {
    const own = withFine(drawn(), [key("more", "Check"), "new:Call"], true);
    expect([...own.uncounted]).toEqual(["Call"]);
    rememberModel(own);
    const held = rememberedModel()!;
    expect(held.fine).toEqual([key("more", "Check")]);
    expect([...drawnModel(own.name, own.text, NAMES, held)!.fine!]).toEqual([key("more", "Check")]);
    const back = withFine(own, [key("more", "Check"), "new:Call"], false);
    expect([back.fine!.size, back.uncounted.size, fineIn(back)]).toEqual([0, 0, undefined]);
  });
  it("counts only for steps the model still has", () => {
    expect([...fineIn({ fine: new Set([key("more", "Check"), key("more", "Call"), "odd"]), match: drawn().match })!]).toEqual([key("more", "Check")]);
  });
  it("holds the groups of Compare to the same", () => {
    const own = drawn(), found = aligned(PATHS), met = (model: typeof own) => [...wholly(modelFitSlices(model, log.cases.table, null))!].filter((one) => one === 1).length;
    keepModelCheck(own, found, ACTIVITIES);
    const strict = met(own), fine = withFine(own, [key("more", "Check")], true);
    keepModelCheck(fine, found, ACTIVITIES);
    expect(met(fine)).toBe(strict + 1);
    // And another drawing's cases are judged by what is fine for this one, not by what was when it was checked.
    expect(met(own)).toBe(strict);
  });
  it("holds another version of the drawing to the same", () => {
    const old = withFine(drawn(), [key("more", "Check")], true), next = drawnModel("new.bpmn", writtenProcess(`${TEXT}\nCall`, NAMES).bpmn!.replace(/<documentation[\s\S]*?<\/documentation>/, ""), NAMES)!;
    rememberModel(old);
    keepFormer(next, NAMES);
    expect(formerOf(next, NAMES)!.fine).toBeUndefined();
    expect([...formerOf(withFine(next, [key("missing", "Pay")], true), NAMES)!.fine!]).toEqual([key("missing", "Pay")]);
    forgetFormer();
  });
  it("is said in the report, which counts the same", async () => {
    const own = withFine(drawn(), [key("more", "Check"), key("stop", "Approve")], true), data = { activities: ACTIVITIES, trace_count: 100, variants: [] } as unknown as MineraExport;
    keepCheck(data, { step: "result", minerId: "imported", methodId: "alignments", imported: { activities: ACTIVITIES }, importedName: null, importedFile: "own.bpmn", importedGeneration: 1, own } as unknown as Parameters<typeof keepCheck>[1]);
    const way = await checkUsualWay(data, { onCheckModel: () => Promise.reject(new Error("no")), onRequestAlignment: () => Promise.resolve(aligned(PATHS)) }, new AbortController().signal);
    expect(way.check.through).toBe(78);
    const { section } = wholly(usualWaySlices(way, { traces: log.traces, names: NAMES, logEnd: null, clock: dataClock(data, log.traces), diagram: null }));
    expect(JSON.stringify(section)).toContain("Taken as fine, and not counted as a difference: “Check” may be done more than once; the process may end after “Approve”.");
  });
  it("promises nothing for cases that still run", () => {
    const found = check([], [["Register Check -Approve -Pay", 2], ["Register +Check Check -Approve -Pay", 1]]), of = Int32Array.from([0, 0, 1].map((path) => found.paths.findIndex(({ differs }) => differs.length === path + 1)));
    const { check: settled } = settledCheck(found, { of, whole: true }, Uint8Array.from([RUNNING, 0, RUNNING]));
    expect([settled.waiting, settled.through]).toEqual([1, 0]);
    // The end after "Check" is fine: the one that stopped there and the one that still runs both fit; one check more alone makes none fit.
    expect(moreWith(settled, new Set([key("stop", "Check")]))).toBe(2);
    expect(moreWith(settled, new Set([key("more", "Check")]))).toBe(0);
  });
  it("is said in the workbook", () => {
    const rows = checkTables(check([key("stop", "Approve")]), null, [], new Set([key("stop", "Approve")]))[0].rows;
    expect([...rows].at(-1)).toEqual(["Taken as fine: the process may end after “Approve”", "Approve", null, null]);
  });
});

describe("round RQ: on the page", () => {
  const page = (own: ReturnType<typeof drawn>) => renderToStaticMarkup(createElement(CheckedCases, { check: modelCheck(aligned(PATHS), ACTIVITIES, own.uncounted, IN, undefined, fineIn(own)), own: { own, busy: false, onChange: () => {} } })).replace(/&quot;/g, '"');
  it("asks below what the cases do, and shows what was taken", () => {
    const html = page(drawn());
    expect(html).toContain("Is some of this fine?");
    expect(html).toContain("“Check” may be done more than once");
    expect(html).not.toContain("Taken as fine</h3>");
    const all = page(withFine(drawn(), [key("more", "Check"), key("missing", "Approve"), key("order", "Pay"), key("stop", "Approve"), "new:Call"], true));
    expect(all).toContain("Every case does what the model says");
    expect(all).not.toContain("Is some of this fine?");
    expect(all).toContain("Taken as fine</h3>");
    expect(all).toContain("Count it again: “Call” may be done");
  });
  it("asks nothing of a model that is not the user's own", () => {
    expect(renderToStaticMarkup(createElement(CheckedCases, { check: check() }))).not.toContain("Is some of this fine?");
  });
});

describe("round RQ: a line for what comes after a step", () => {
  const names = ["Submitted", "Approved", "Rejected", "Contract signed", "Paid"];
  it("is no lane called after that step", () => {
    for (const text of ["Submitted\nApproved or Rejected\nApproved: Contract signed, then Paid", "Submitted\nApproved\nApproved: Contract signed -> Paid"]) {
      const { bpmn } = writtenProcess(text, names);
      expect(bpmn).not.toMatch(/<(?:\w+:)?lane\b[^>]*name="Approved"/);
    }
    // Only the approved ones go on: nothing leads from the refusal to the contract.
    const { nodes, flows } = drawnModel("x", writtenProcess("Submitted\nApproved or Rejected\nApproved: Contract signed -> Paid", names).bpmn!, names)!.bpmn!, id = (name: string) => nodes.find((node) => node.name === name)!.id;
    expect(flows.some(({ from, to }) => from === id("Approved") && to === id("Contract signed"))).toBe(true);
    expect(flows.some(({ from, to }) => from === id("Rejected") && to === id("Contract signed"))).toBe(false);
    expect(writtenProcess("Submitted\nFinance: Paid", names).bpmn).toMatch(/lane\b[^>]*name="Finance"/);
  });
});
