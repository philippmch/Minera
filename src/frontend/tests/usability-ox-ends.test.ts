// Round OX: a file made before all its cases were over tells nothing of when they became quicker; a status is no cause; what came of the cases in a column; numbers of places.
import { describe, expect, it } from "vitest";
import { asSoonSlices, BEFORE, SINCE, tellsHowFarSlices } from "../src/as-soon";
import { attributeBreakdowns, durationStandOutSlices, waitStandOuts } from "../src/attribute-breakdown";
import { saysOutcome } from "../src/case-columns";
import { changeSentence } from "../src/group-overview";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices, shareChanges } from "../src/log-changes";
import { plainText } from "../src/log-parts";
import { numbersOfThings } from "../src/measures";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { partChangeSentence } from "../src/part-changes";
import { saidOutcomeSentence, saidOutcomeSlices, saidOutcomeTable } from "../src/said-outcomes";
import { shareChangeSentence } from "../src/share-changes";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { valueChangeSentence } from "../src/value-changes";

const DAY = 86_400_000, NAMES = ["Inspection", "Notice sent", "Closed"];
const random = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let own = Math.imul(seed ^ seed >>> 15, seed | 1); own ^= own + Math.imul(own ^ own >>> 7, own | 61); return ((own ^ own >>> 14) >>> 0) / 4294967296; };
const trace = (id: number, steps: readonly (readonly [step: number, day: number])[], attributes: Record<string, string>): Trace =>
  ({ case_id: `c${id}`, attributes, events: steps.map(([activity, day]) => ({ activity, timestamp: new Date(Date.UTC(2021, 0, 1) + day * DAY).toISOString(), attributes: {} })) }) as unknown as Trace;

/** Violations found over four years, in a file made at their end: those of class A are open for 300 days on average, the others for 30; `quicker`: by how much the A ones are closed sooner since the third year. */
const violations = (quicker = 1): Trace[] => {
  const next = random(11), end = 1460;
  return Array.from({ length: 6000 }, (_, id) => {
    const kind = next() < 0.4 ? "A" : "B", found = next() * end, sent = found + 1 + next() * 3, closed = sent - Math.log(1 - next()) * (kind === "A" ? 300 * (found > 730 ? quicker : 1) : 30);
    return trace(id, ([[0, found], [1, sent], [2, closed]] as const).filter(([, day]) => day < end), { Class: kind, Borough: "XYZ"[id % 3], ViolationStatus: closed < end ? "Close" : "Open" });
  });
};
const told = (traces: Trace[], names = NAMES): string[] => {
  const cases = wholly(logCasesSlices(traces, names)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds)), changes = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods)), whole = periods && changeSentence(periods, longDuration);
  return [...(whole ? [whole] : []), ...changes.parts.map((change) => partChangeSentence(change, longDuration, names)), ...shareChanges(changes).map((change) => shareChangeSentence(change, names, longDuration)), ...changes.times.map((change) => valueChangeSentence(change, names, longDuration))].map(plainText);
};

describe("a file made before all its cases were over (round OX)", () => {
  it("does not say that cases take less since then, nor that more of them are open", () => {
    expect(told(violations())).toEqual([]);
  });
  it("still says so where they do", () => {
    const lines = told(violations(0.3));
    expect(lines.some((line) => /^Since .* cases with Class “A” take .* less/.test(line))).toBe(true);
    expect(lines.join("\n")).not.toContain("ViolationStatus");
  });
  it("is read for the earlier cases as soon after they began as it was made after the later ones", () => {
    const cases = wholly(logCasesSlices([trace(0, [[0, 0], [1, 5], [2, 90]], {}), trace(1, [[0, 10], [1, 12]], {}), trace(2, [[0, 80], [1, 85]], {})], NAMES));
    const soon = wholly(asSoonSlices(cases.table, (index) => index < 2 ? BEFORE : SINCE, cases.end))!;
    // The last case had ten days until the file was made.
    expect(Array.from(soon.table.offsets)).toEqual([0, 2, 4, 6]);
    expect(Array.from(soon.cut)).toEqual([1, 0, 0]);
    expect(wholly(asSoonSlices(cases.table, (index) => index < 2 ? BEFORE : -1, cases.end))).toBeNull();
  });
});

describe("a status that says how far its cases have come (round OX)", () => {
  it("is known by where its cases stand", () => {
    const steps = [[0, 1, 2], [0, 1], [0, 1, 2], [0, 1]], many = (at: number) => Array.from({ length: 40 }, (_, index) => index).filter((index) => index % 4 === at || index % 4 === at + 2);
    expect(wholly(tellsHowFarSlices([many(0), many(1)], (index) => steps[index % 4]))).toBe(true);
    // Refused and granted part ways: neither goes on from where the other ends.
    const ways = [[0, 1], [0, 2]];
    expect(wholly(tellsHowFarSlices([many(0), many(1)], (index) => ways[index % 2]))).toBe(false);
    expect(["ViolationStatus", "LoanStatus", "Current Status"].map(saysOutcome)).toEqual([true, true, true]);
  });
  it("is no reason why cases take longer", () => {
    const traces = violations(), breakdowns = attributeBreakdowns(traces), found = wholly(durationStandOutSlices(traces, breakdowns, NAMES, 5, calendarSeconds));
    expect(breakdowns.find(({ key }) => key === "ViolationStatus")!.howFar).toBe(true);
    expect(found.map(({ key }) => key)).toContain("Class");
    expect(found.map(({ key }) => key)).not.toContain("ViolationStatus");
  });
});

describe("what came of the cases where a column says it (round OX)", () => {
  const names = ["Date received", "Date sent to company"], next = random(3);
  const complaints = Array.from({ length: 4000 }, (_, id) => {
    const bank = ["Norda Bank", "Coastal Credit", "Globex", "Umbra"][id % 4], late = next() < (bank === "Norda Bank" ? 0.2 : 0.02);
    return trace(id, [[0, id / 4], [1, id / 4 + 1 + next()]], { Company: bank, Product: "xyz"[id % 3], "Company response": late ? "Untimely response" : ["Closed with explanation", "Closed with relief"][Math.floor(next() * 2)], "Timely response?": late ? "No" : "Yes", State: ["CA", "TX", "NY"][id % 3] });
  });
  const found = wholly(saidOutcomeSlices(complaints, wholly(logCasesSlices(complaints, names)), attributeBreakdowns(complaints)));
  it("says whose are answered late, and not that the untimely ones are", () => {
    expect(found.map(({ label, column, value }) => [label, column, value])).toEqual([["Company “Norda Bank”", "Timely response?", "No"]]);
    expect(plainText(saidOutcomeSentence(found[0]))).toMatch(/^(1\d|2\d)% of the cases with Company “Norda Bank” have Timely response\? “No”, [1-3]% of the others\.$/);
    expect([...saidOutcomeTable(found).rows][0].slice(0, 3)).toEqual(["Company “Norda Bank”", "Timely response?: No", 1000]);
  });
  it("leaves alone what a step says already", () => {
    const loans = Array.from({ length: 1000 }, (_, id) => { const refused = id % 2 ? id % 10 === 1 : id % 4 === 0; return trace(id, [[0, id], [refused ? 1 : 2, id + 3]], { Region: id % 2 ? "North" : "South", Decision: refused ? "Refused" : "Granted" }); });
    expect(wholly(saidOutcomeSlices(loans, wholly(logCasesSlices(loans, ["Asked", "Loan refused", "Loan granted"])), attributeBreakdowns(loans)))).toEqual([]);
  });
});

describe("the number of a place (round OX)", () => {
  it("is no amount, however few there are", () => {
    const sites = Array.from({ length: 40 }, (_, at) => 100 + at);
    for (const name of ["Site", "agent", "Store no.", "Branch ID", "Filiale", "warehouse_id"]) expect(numbersOfThings(name, sites), name).toBe(true);
    for (const name of ["Site visits", "Store size", "Agent hours", "Age"]) expect(numbersOfThings(name, sites), name).toBe(false);
  });
  it("is told by itself, not in a range with its neighbours", () => {
    const next = random(5), names = ["Query opened", "Query answered", "Form verified"];
    const queries = Array.from({ length: 4000 }, (_, id) => { const site = 100 + id % 40, answered = id / 10 - Math.log(1 - next()) * (site === 114 ? 8 : 2); return trace(id, [[0, id / 10], [1, answered], [2, answered + 1 + next()]], { Site: String(site) }); });
    expect(waitStandOuts(queries, attributeBreakdowns(queries), names).map(({ label }) => label)).toContain("Site “114”");
  });
});
