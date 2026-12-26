// Round LM-C214: steps that go round together stand in a path once, whose cases go round more often is told, a team and its people are one finding, and nobody is slow in the afternoon when all are.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, waitStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { compareSlices, comparisonSentences } from "../src/compare";
import { PathSteps } from "../src/components/PathSteps";
import { FILTER_NAMES } from "../src/case-groups";
import { casesOfLogSlices } from "../src/flat-cases";
import { handsGroupsSlices, handsGroupWords, isHandsGroup } from "../src/hands-group";
import { UTC_CLOCK } from "../src/log-clock";
import { casePeriodSlices, plainText, type LogPart } from "../src/log-parts";
import { numberLine, numberSentence, numberStandOutSlices } from "../src/numbers-by-value";
import { logCasesSlices } from "../src/over-time";
import { columnWords } from "../src/path-reasons";
import { pathWords } from "../src/report";
import { resourceWaitSlices } from "../src/resource-waits";
import { stepTimesSlices } from "../src/rounds";
import { wholly } from "../src/slices";
import { stepRounds, stepRuns } from "../src/step-runs";
import { stepPairSlices } from "../src/step-spans";
import type { Trace } from "../src/types";
import { withUnits } from "../src/unit-words";
import { timeChangeSlices } from "../src/value-changes";
import { weekTimeSlices } from "../src/week-times";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
type Step = readonly [activity: number, hours: number, resource?: string, attributes?: Record<string, string>];
const caseOf = (index: number, steps: readonly Step[], attributes: Record<string, string> = {}, start = START + index * HOUR) => {
  let time = start;
  return { case_id: `C${index}`, attributes, events: steps.map(([activity, hours, resource, own]) => ({ activity, timestamp: new Date(time += hours * HOUR).toISOString(), ...(resource ? { resource } : {}), attributes: own ?? {} })) } as unknown as Trace;
};

describe("steps that go round together", () => {
  const rounds = (path: string) => { const same = (one: number, other: number) => path[one] === path[other]; return stepRounds(stepRuns(path.length, same), same).map(({ runs, times }) => `${runs.map(({ at, times: own }) => `${path[at]}${own > 1 ? own : ""}`).join("")}${times > 1 ? `x${times}` : ""}`).join(" "); };
  it("are one round with how often", () => {
    expect(rounds("BDPCPCPCPA")).toBe("B D PCx3 P A");
    expect(rounds("ABCABCD")).toBe("ABCx2 D");
    expect(rounds("ABAB")).toBe("ABx2");
  });
  it("hold steps that come several times in a row", () => { expect(rounds("SSPSSPX")).toBe("S2Px2 X"); });
  it("stay as they are where nothing goes round", () => { expect(rounds("ABCA")).toBe("A B C A"); expect(rounds("AAAB")).toBe("A3 B"); expect(rounds("")).toBe(""); });
  it("are the shorter round where two take up as much", () => { expect(rounds("ABABABAB")).toBe("ABx4"); });

  const path = ["Brief", "Proof", "Comments", "Proof", "Comments", "Proof", "Comments", "Proof", "Approved"];
  it("stand in the report's path once", () => {
    expect(pathWords(path)).toBe("Brief → (Proof → Comments) 3× → Proof → Approved");
    expect(pathWords(["Saved", "Saved", "Sent"])).toBe("Saved (2×) → Sent");
  });
  it("stand in Variants once, in a frame of their own", () => {
    const html = renderToStaticMarkup(createElement(PathSteps, { count: path.length, nameOf: (at) => path[at] }));
    expect(html).toContain("These 2 steps 3 times one after the other");
    expect(html.match(/>Comments</g)).toHaveLength(1);
    expect(html.replace(/<[^>]+>/g, "")).toBe("Brief→Proof→Comments×3→Proof→Approved");
  });
  it("count for the steps they are where the middle of a path is left out", () => {
    const names = Array.from({ length: 300 }, (_, at) => at < 40 || at >= 240 ? `S${at}` : at % 2 ? "A" : "B");
    expect(renderToStaticMarkup(createElement(PathSteps, { count: names.length, nameOf: (at) => names[at] })).replace(/<[^>]+>/g, "")).toMatch(/S39→B→A×100→S240→.*… 45 more steps …→S292/);
  });
});

describe("whose cases go round more often", () => {
  const NAMES = ["Brief received", "Proof uploaded", "Comments sent", "Approved"];
  const designs = (agency: number, seed = 214) => { const roll = dice(seed); return Array.from({ length: 400 }, (_, index) => {
    const Client = ["Agency", "Brand", "Shop", "Shop"][index % 4], rounds = 1 + Math.floor(4 * roll()) + (Client === "Agency" ? agency : 0);
    return caseOf(index, [[0, 0], ...Array.from({ length: rounds }, (): Step[] => [[1, 8 + roll()], [2, 8 + roll()]]).flat(), [1, 5], [3, 6 + roll()]], { Client, Material: ["Card", "Foil", "Paper"][Math.floor(3 * roll())] });
  }); };
  const found = (traces: Trace[]) => { const cases = () => logCasesSlices(traces, NAMES, null); return wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), NAMES, function* () { return (yield* cases()).running; }, function* () { return yield* stepTimesSlices(yield* cases()); })); };

  it("is told as a number of times, of the first step of the round", () => {
    const items = found(designs(2));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: "Client “Agency”", rounds: "Proof uploaded", times: 100, others: 300 });
    expect(plainText(numberSentence(items[0]))).toMatch(/^Cases with Client “Agency” do “Proof uploaded” more often: 5(\.\d)? times on average, the others 3(\.\d)? times\.$/);
    expect(plainText(numberLine(items[0]))).toMatch(/^Client “Agency”: “Proof uploaded” 5(\.\d)? times a case on average \(100 cases\), the others 3(\.\d)? times \(300\)$/);
  });
  it("is told by Compare, in place of how many do the step more than once", () => {
    const beside = (agency: number) => { const traces = designs(agency), compared = wholly(compareSlices(wholly(casesOfLogSlices(traces, NAMES)), Uint8Array.from(traces, ({ attributes }) => (attributes as Record<string, string>).Client === "Agency" ? 1 : 2), calendarSeconds))!; return { compared, text: comparisonSentences(compared, FILTER_NAMES, { duration: (seconds) => `${Math.round(seconds / 3600)} hours`, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map(plainText).join(" ") }; };
    const { compared, text } = beside(2);
    expect(text).toMatch(/They do “Proof uploaded” more often: 5(\.\d)? times on average, the cases the filters leave out 3(\.\d)? times\./);
    expect(text).not.toMatch(/more than once|the same steps about as often/);
    expect(compared.numbers?.filter(({ rounds }) => rounds).map(({ name, notable }) => [name, notable])).toEqual([["Times “Proof uploaded”", true]]);
    expect(beside(0).text).not.toContain("more often");
  });
  it("leaves the last wait of a round what it is: the wait after the step right before", () => {
    const { table } = wholly(logCasesSlices(designs(2), NAMES, null));
    expect(wholly(stepPairSlices(table))).toEqual([]);
  });
  it("is not told where all go round alike", () => { expect(found(designs(0))).toEqual([]); });
  it("is not asked where few cases do a step again, or all do it as often", () => {
    const times = (traces: Trace[]) => wholly(stepTimesSlices(wholly(logCasesSlices(traces, NAMES, null))));
    expect(times(designs(2)).map(({ step }) => step)).toEqual([1]);
    expect(times(Array.from({ length: 200 }, (_, index) => caseOf(index, index % 5 ? [[0, 0], [1, 5], [3, 5]] : [[0, 0], [1, 5], [1, 5], [3, 5]])))).toEqual([]);
    expect(times(Array.from({ length: 200 }, (_, index) => caseOf(index, [[0, 0], [1, 5], [1, 5], [3, 5]])))).toEqual([]);
  });
});

describe("a kind of cases that waits longer than the others", () => {
  const NAMES = ["Sent", "Answered"], DAY = 24 * HOUR;
  /** 1,600 of three kinds over a year, those of agencies waiting `before` days for an answer until July and `since` days from then on, the others 2. */
  const letters = (before: number, since: number) => { const roll = dice(2140); return Array.from({ length: 1600 }, (_, index) => {
    const at = START + index / 1600 * 330 * DAY, Client = ["Agency", "Brand", "Shop"][Math.floor(3 * roll())];
    return caseOf(index, [[0, 0], [1, 24 * (Client !== "Agency" ? 2 : at < Date.UTC(2026, 6, 1) ? before : since) * (0.4 + 1.2 * roll())]], { Client }, at);
  }); };
  const changes = (traces: Trace[]) => {
    const cases = wholly(logCasesSlices(traces, NAMES)), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds))!, agency = Int32Array.from(traces.flatMap(({ attributes }, index) => (attributes as Record<string, string>).Client === "Agency" ? [index] : []));
    return wholly(timeChangeSlices(cases, [{ group: { id: "agency" }, cases: agency } as unknown as LogPart], when, calendarSeconds)).map(({ group }) => Boolean(group));
  };
  it("is asked since when, where that is how it came to be so", () => { expect(changes(letters(2, 5))).toEqual([true]); });
  it("is not where it always did, a little more or less", () => { expect(changes(letters(5.2, 4.6))).toEqual([]); });
});

describe("a team and its people", () => {
  const NAMES = ["Requested", "Reviewed", "Decided"], roll = dice(77);
  const claims = Array.from({ length: 600 }, (_, index) => { const north = index % 2 === 0, who = (north ? ["Dr Cole", "Dr Dahl"] : ["Dr Eck", "Dr Foss"])[Math.floor(index / 2) % 2]; return caseOf(index, [[0, 0, "Ada", { "org:group": "Intake" }], [1, (40 + 20 * roll()) * (north ? 2 : 1), who, { "org:group": north ? "Medical North" : "Medical South" }], [2, 5 + roll(), "Gwen", { "org:group": "Decisions" }]]); });
  it("are one finding", () => {
    const cases = wholly(logCasesSlices(claims, NAMES, null)), { slow } = wholly(resourceWaitSlices(cases, calendarSeconds))!;
    expect(slow[0]).toMatchObject({ step: 1 });
    expect(slow[0].people.map(({ name }) => name).sort()).toEqual(["dr cole", "dr dahl"]);
    const breakdowns = attributeBreakdowns(claims), groups = wholly(handsGroupsSlices(claims, slow, durationStandOuts(claims, breakdowns, NAMES), waitStandOuts(claims, breakdowns, NAMES)));
    expect(groups).toEqual([{ step: 1, key: "org:group", value: "Medical North" }]);
    expect(isHandsGroup(groups[0], { step: 1, key: "org:group", value: "Medical North" })).toBe(true);
    expect(isHandsGroup(undefined, { step: 1, key: "org:group", value: "Medical North" })).toBe(false);
    expect(handsGroupWords(groups[0], 2)).toBe(" Both belong to Staff group “Medical North”.");
    expect(handsGroupWords(groups[0], 1)).toBe("");
  });
  it("read apart from a column \"group\" of the log's own", () => {
    expect(columnWords("org:group")).toBe("Staff group");
    expect(withUnits("Cases with org:group “A” and group “B”")).toBe("Cases with Staff group “A” and group “B”");
  });
});

describe("somebody slow at some hours only", () => {
  const NAMES = ["Started", "Uploaded"], DAY = 24 * HOUR;
  /** What is started in the afternoon waits 10 hours longer: with all but Rosa, who always takes 24; or with `only` one of them. */
  const designs = (only?: string) => { const roll = dice(5); return Array.from({ length: 2400 }, (_, index) => {
    const who = ["Rosa", "Sven", "Rosa", "Tilda", "Rosa", "Udo"][index % 6], hour = 7 + Math.floor(10 * roll()), late = hour >= 13 && (only ? who === only : who !== "Rosa");
    return caseOf(index, [[0, 0, who], [1, (who === "Rosa" ? 24 : 7) + 3 * roll() + (late ? 10 : 0), who]], {}, Date.UTC(2026, 0, 1) + Math.floor(index / 9) * DAY + hour * HOUR);
  }); };
  const whose = (traces: Trace[]) => wholly(weekTimeSlices(wholly(logCasesSlices(traces, NAMES, null)), UTC_CLOCK, calendarSeconds, false)).flatMap((item) => item.kind === "wait" && item.by ? [item.by.name] : []);
  it("is not told of one of three who all are", () => { expect(whose(designs())).toEqual([]); });
  it("is told of the one who is", () => { expect(whose(designs("Sven"))).toContain("Sven"); });
});
