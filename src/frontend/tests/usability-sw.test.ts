// Round SW: a fibre network's new connections, where the permit, the router and the owner's consent are waited for side by side: what a slow permit is told by, what the appointment waits for, and what
// had happened already, or only comes because an order is late or given up.
import { describe, beforeAll, expect, it } from "vitest";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { handsNextSlices } from "../src/hands-next";
import { lastOfSeveralSentence, lastOfSeveralSlices, lastOfSeveralTable, toldLast, type LastOfSeveral } from "../src/last-of-several";
import { onlyWhenLate } from "../src/late-by-then";
import { lateOutcomeSlices } from "../src/late-outcomes";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { sharesOfSameMonths } from "../src/same-months";
import { endElsewhereSlices } from "../src/share-changes";
import { wholly } from "../src/slices";
import { stepJoinSlices, stepPairSlices } from "../src/step-spans";
import type { Trace } from "../src/types";
import { saysHowItEnded } from "../src/values-of-an-end";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 9, 1), DAYS = 365;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll() };
}
interface Log { names: string[]; traces: Trace[]; }

/** Orders for a line: permits for the old town take eight days longer since mid April; blocks need the owner's consent; who waits long calls or gives up; Nils's lines fail. */
function orders(size: number, seed = 5): Log {
  const { roll, pick, between } = rolls(seed), END = START + DAYS * DAY, names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const columns = { Area: pick(["Old town", "North", "Harbour", "Lakeside"]), Building: pick(["House", "House", "House", "Block", "Block"]) }, fitter = pick(["Nils", "Ove", "Pia", "Runa", "Sven", "Tove"]);
    let rows: [string, number, string, string?][] = [];
    const row = (name: string, time: number, who: string, reason?: string) => { rows.push([name, time, who, reason]); return time; };
    const began = START + roll() * DAYS * DAY, checked = row("Address checked", began + between(0.1, 1) * HOUR, "System");
    row("Order placed", began, "Shop");
    const asked = row("Permit requested", checked + between(0.1, 1) * HOUR, "System"), late = columns.Area === "Old town" && began >= Date.UTC(2026, 3, 15) ? 8 : 0;
    const there = [row("Permit granted", asked + between(6, 11) * DAY + late * DAY, "City")];
    const sent = row("Router ordered", checked + between(1, 12) * HOUR, "System");
    there.push(row("Router delivered", sent + between(1.5, 4) * DAY, "Parcel service"));
    const seen = row("House surveyed", checked + between(1, 5) * DAY, fitter);
    if (columns.Building === "Block") there.push(row("Owner agreed", row("Owner asked", seen + between(1, 9) * HOUR, "Desk") + between(1, 11) * DAY, "Owner"));
    const ready = Math.max(...there, seen), days = (ready - began) / DAY;
    if (days >= 11 && roll() < 0.35) row("Customer called", began + between(9, days) * DAY, "Desk");
    if (roll() < 0.03 * Math.max(0, days - 10)) { const over = began + between(9, days) * DAY; rows = rows.filter(([, time]) => time < over); row("Order cancelled", over, "Customer", "Too slow"); }
    else {
      let visit = row("Appointment booked", ready + between(4, 30) * HOUR, "Desk") + between(3, 7) * DAY;
      if (roll() < 0.06) visit = row("Appointment booked", row("Visit failed", visit, fitter, "Nobody in") + between(3, 20) * HOUR, "Desk") + between(3, 7) * DAY;
      let on = row("Line activated", row("Line installed", visit, fitter) + between(0.2, 3) * HOUR, "System");
      if (roll() < (fitter === "Nils" ? 0.24 : 0.03)) on = row("Fault repaired", row("Fault reported", on + between(0.5, 10) * DAY, "Customer") + between(1, 3) * DAY, "Repairs");
      row("First bill sent", on + between(1, 3) * DAY, "System");
    }
    const events = rows.filter(([, at]) => at < END).sort((a, b) => a[1] - b[1]).map(([name, at, resource, Reason]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), resource, attributes: { ...columns, ...(Reason ? { Reason } : {}) } }));
    return { case_id: `F-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
const seconds = (from: number, to: number) => (to - from) / 1000;
/** A table of cases given as steps and days. */
const flat = (names: string[], cases: readonly (readonly (readonly [number, number])[])[]): FlatCases => {
  const offsets = [0], steps: number[] = [], ends: number[] = [];
  for (const rows of cases) { for (const [step, day] of [...rows].sort((a, b) => a[1] - b[1])) { steps.push(step); ends.push(START + day * DAY); } offsets.push(steps.length); }
  return { offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), ends: Float64Array.from(ends), starts: null, ids: cases.map((_, at) => String(at)), names, people: null, columns: new Map() } as unknown as FlatCases;
};

describe("round SW: what is said of a log of new lines", () => {
  let first: string[], all: string[];
  beforeAll(() => { const found = findings(orders(7000)); first = inShort(found).shown.map(({ text }) => plainText(text as never)); all = lines(found); }, 120_000);
  it("names the permit that takes longer, and no step done meanwhile", () => {
    expect(first.find((line) => line.startsWith("Since Apr 2026 cases with Area “Old town” take"))).toMatch(/They spend \d(?:\.\d)? days more between “Permit requested” and “Permit granted”\.$/);
    expect(all.filter((line) => /(?:“House surveyed”|“Router delivered”|“Owner agreed”|“Owner asked”) (?:and|to) “Permit granted”/.test(line))).toEqual([]);
  });
  it("says what the appointment waits for, and that only blocks have an owner to ask", () => {
    expect(all.find((line) => line.startsWith("“Appointment booked” waits for"))).toMatch(/^“Appointment booked” waits for “Permit granted” and, in \d\d% of the cases, for “Owner agreed” as well\. Of these “(?:Permit granted|Owner agreed)” is the last in \d\d%, typically [\d.]+ days after the other one: if it were there as soon, they would go on [\d.]+ (?:days|hours) sooner on average\./);
  });
  it("compares no waits for a call that comes because an order is late", () => {
    expect(all.filter((line) => /from (?:the step before|“[^”]+”) to “Customer called”|from “Customer called”/.test(line))).toEqual([]);
  });
  it("does not say that who gives up takes less, nor how far these got by the reason given then", () => {
    expect(all.filter((line) => line.includes("go through “Order cancelled”") && line.includes("Those that do"))).toEqual([]);
    expect(all.filter((line) => /^(?:Since |\d+% of the cases with Reason).*Reason “Too slow”.* (?:go|went) through/.test(line))).toEqual([]);
  });
  it("tells whose lines fail of the line, not of the few visits that were in vain", () => {
    expect(all.some((line) => line.startsWith("After “Line installed” by Nils") && line.includes("“Fault reported” comes"))).toBe(true);
    expect(all.filter((line) => line.startsWith("After “Visit failed” by Nils"))).toEqual([]);
  });
  it("says of nothing that cases go on to it less often where it was done before", () => {
    expect(all.filter((line) => line.startsWith("When ") && /go on to “Owner (?:asked|agreed)”/.test(line))).toEqual([]);
  });
});

describe("round SW: the two ends of a wait others go on beside", () => {
  const names = ["Begun", "Permit requested", "Looked at", "Permit granted", "Over"];
  const of = (wait: (looked: number, roll: () => number) => number) => { const { roll, between } = rolls(3); return flat(names, Array.from({ length: 800 }, () => { const begun = roll(), looked = begun + between(0.5, 4.5); return [[0, 0], [1, begun], [2, looked], [3, wait(looked, roll)], [4, 30]] as const; })); };
  const pair = { from: 1, to: 3 };
  it("are a pair where the second does not wait for what comes before it", () => { expect(wholly(stepPairSlices(of((_, roll) => 7 + 3 * roll())))).toContainEqual(pair); });
  it("and none where it does", () => { expect(wholly(stepPairSlices(of((looked, roll) => looked + 2 + 3 * roll())))).not.toContainEqual(pair); });
});

describe("round SW: a step that waits for what only some cases have", () => {
  const names = ["Begun", "Permit", "Consent", "Booked", "Over"];
  const joins = (consent: (at: number, permit: number, roll: () => number) => number | null, booked: (permit: number, consent: number | null, roll: () => number) => number) => {
    const { roll, between } = rolls(8);
    return wholly(stepJoinSlices(flat(names, Array.from({ length: 1500 }, (_, at) => { const permit = between(2, 9), own = consent(at, permit, roll), then = booked(permit, own, roll); return [[0, 0], [1, permit], ...(own === null ? [] : [[2, own] as const]), [3, then], [4, 25 + roll()]] as const; }))));
  };
  it("is found, and says which these are", () => { expect(joins((at, _, roll) => at % 3 ? null : 1 + 9 * roll(), (permit, consent, roll) => Math.max(permit, consent ?? 0) + 0.5 + roll())).toEqual([{ to: 3, from: [1, 2], some: [2] }]); });
  it("not where the next one comes as soon without it", () => { expect(joins((at, permit, roll) => at % 3 ? null : at % 2 ? permit * roll() : permit + 1.9 * roll(), (permit, _, roll) => permit + 2 + 0.2 * roll())).toEqual([]); });
  it("nor for a call while one waits, as many wait as long without", () => { let wait = 0; expect(joins((at, permit, roll) => { wait = 8 * roll(); return at % 4 ? null : at % 8 ? permit * roll() : permit + wait * roll(); }, (permit) => permit + wait + 0.1)).toEqual([]); });
  const item: LastOfSeveral = { to: 3, cases: 100, took: 2_000_000, all: 400, some: [2], from: [{ step: 2, cases: 60, median: 7200, each: 200_000, ids: Int32Array.of(1) }, { step: 1, cases: 40, median: 3600, each: 1000, ids: Int32Array.of(0) }] }, said = (own: LastOfSeveral) => plainText(lastOfSeveralSentence(own, names, (time) => `${time / 3600} hours`));
  it("is told of those that have it", () => {
    expect(said(item)).toBe("“Booked” waits for “Permit” and, in 25% of the cases, for “Consent” as well. Of these “Consent” is the last in 60%, typically 2 hours after the other one: if it were there as soon, they would go on 55.55555555555556 hours sooner on average.");
    expect(toldLast([item])).toHaveLength(0);
    expect(toldLast([{ ...item, all: 120 }])).toHaveLength(1);
  });
});

describe("round SW: whose cases wait for the last one", () => {
  const found = (slow: number, times = 1) => {
    const { roll, between } = rolls(4), cases = Array.from({ length: 2000 }, (_, at) => { const left = 1 + times * (between(0, 5) + (at % 4 ? 0 : slow)), right = 1 + times * between(0, 5); return [[0, 0], [1, left], [2, right], [3, Math.max(left, right) + 0.5 + roll()], [4, 20 + roll()]] as const; }), table = flat(["Begun", "Left", "Right", "Joined", "Over"], cases);
    (table as unknown as { columns: unknown }).columns = new Map([["case:Town", { label: "Town", values: ["Ulm", "Jena", "Gera"], of: Uint8Array.from(cases, (_, at) => at % 4 ? 1 + at % 2 : 0), tells: true }]]);
    return wholly(lastOfSeveralSlices(table, seconds))[0];
  };
  it("is told where one value's cases lose far more by it", () => {
    const item = found(6), { most } = item;
    expect([item.from[0].step, most?.label, most?.value, most?.cases]).toEqual([1, "Town", "Ulm", 500]);
    expect(most!.each).toBeGreaterThan(2 * most!.others.each);
    expect(plainText(lastOfSeveralSentence(item, ["Begun", "Left", "Right", "Joined", "Over"], (time) => `${Math.round(time / 86_400)} days`))).toMatch(/ With Town “Ulm” it is in \d+%, which costs them \d days on average, the others \d days\.$/);
    expect(Array.from(lastOfSeveralTable([item], ["Begun", "Left", "Right", "Joined", "Over"], false).rows).map((row) => Array.from(row as unknown[])[6])).toEqual(["Town “Ulm”", null]);
  });
  it("and not where all lose alike, or only a little more", () => { expect([found(0).most, found(0.8, 3).most]).toEqual([undefined, undefined]); });
  it("nor where it is many times as much of next to nothing", () => { expect(found(6, 0.05).most).toBeUndefined(); });
});

describe("round SW: a step that comes only when a case is late", () => {
  const names = ["Begun", "Asked", "Called", "Granted", "Over"];
  const of = (extra: (granted: number, at: number, roll: () => number) => number | null, adds = 0) => { const { roll, between } = rolls(6); return flat(names, Array.from({ length: 2000 }, (_, at) => { const granted = roll() < 0.3 ? between(9, 16) : between(3, 8), own = extra(granted, at, roll), then = granted + (own === null ? 0 : adds); return [[0, 0], [1, 1], ...(own === null ? [] : [[2, own] as const]), [3, then], [4, then + 2 + roll()]] as const; })); };
  it("is one though the cases were no later than others at the step before", () => { expect(wholly(onlyWhenLate(of((granted, _, roll) => granted > 9 && roll() < 0.4 ? 7 + 2 * roll() : null), 2))).toBe(true); });
  it("is none that makes them late, nor one most cases do", () => {
    expect(wholly(onlyWhenLate(of((_, at, roll) => at % 5 ? null : 1.2 + roll(), 6), 2))).toBe(false);
    expect(wholly(onlyWhenLate(of(() => null), 3))).toBe(false);
  });
});

describe("round SW: what a late step is not followed by", () => {
  it("is no news where it was done before", () => {
    const { roll, between } = rolls(12), names = ["Begun", "Router", "Agreed", "Over", "Lost"];
    const table = flat(names, Array.from({ length: 3000 }, (_, at) => { const late = at % 12 === 0, router = late ? between(11, 15) : between(1, 3), agreed = roll() < 0.4 ? between(3.5, 9) : null; return [[0, 0], [1, router], ...(agreed === null ? [] : [[2, agreed] as const]), [3, 18 + roll()], ...(roll() < 0.1 ? [[4, 20] as const] : [])] as const; }));
    expect(wholly(lateOutcomeSlices({ table, running: new Uint8Array(3000) }, null, seconds)).filter(({ then }) => then === 2)).toEqual([]);
  });
});

describe("round SW: whose work something comes after", () => {
  it("is told of the step most of it comes after", () => {
    const { roll } = rolls(21), names = ["Booked", "In vain", "Installed", "Checked", "Fault", "Over"], who = ["Nils", "Ove", "Pia", "Runa"];
    const traces = Array.from({ length: 4000 }, (_, at) => { const own = who[at % 4], vain = roll() < 0.12, fault = roll() < (own === "Nils" ? vain ? 0.45 : 0.25 : 0.03), rows: [number, string][] = [[0, "Desk"], ...(vain ? [[1, own], [0, "Desk"]] as [number, string][] : []), [2, own], [3, "Desk"], ...(fault ? [[4, "Desk"]] as [number, string][] : []), [5, "Desk"]]; return { case_id: `C-${at}`, attributes: {}, events: rows.map(([activity, resource], place) => ({ activity, resource, timestamp: new Date(START + at * HOUR + place * HOUR).toISOString(), attributes: {} })) }; }) as unknown as Trace[];
    const found = wholly(handsNextSlices(tableOf({ names, traces }), new Uint8Array(4000), new Set())).filter(({ people }) => people.some(({ name }) => name === "nils"));
    expect(found.map(({ step, then }) => [step, then])).toEqual([[2, 4]]);
  });
});

describe("round SW: shares and times held against each other", () => {
  it("count all sides as many a month as the first", () => {
    const side: number[] = [], does: number[] = [], periods: number[] = [], add = (one: number, period: number, cases: number, held: number) => { for (let at = 0; at < cases; at++) { side.push(one); periods.push(period); does.push(Number(at < held)); } };
    add(0, 1, 100, 30); add(1, 0, 300, 30); add(1, 1, 100, 30); add(2, 1, 200, 20); add(3, 0, 50, 5); add(3, 1, 50, 5);
    expect(sharesOfSameMonths(side, does, periods, 4)).toEqual([0.3, 0.3, 0.1, 0.1]);
    expect(sharesOfSameMonths([0, 0, 1, 1], [1, 0, 1, 0], [0, 0, 1, 1], 2)).toBeNull();
  });
  it("say nothing of those that end where the others never do", () => {
    const rows = (last: number, at: number) => [[0, 0], [1, 1], [last, 5 + at % 3]] as const, sides = Int8Array.from({ length: 200 }, (_, at) => at % 2);
    expect(wholly(endElsewhereSlices(flat(["a", "b", "c", "d"], Array.from({ length: 200 }, (_, at) => rows(at % 2 ? 2 : 3, at))), sides, 0))).toBe(true);
    expect(wholly(endElsewhereSlices(flat(["a", "b", "c", "d"], Array.from({ length: 200 }, (_, at) => rows(at % 4 ? 2 : 3, at))), sides, 0))).toBe(false);
  });
});

describe("round SW: a value its cases are given as they end", () => {
  /** Steps and, with the last one, a word for why; every case has a Kind from its start. */
  const asked = (size: number, of: (at: number) => [number, string?]) => {
    const traces = Array.from({ length: size }, (_, at) => { const [last, Reason] = of(at); return { case_id: String(at), attributes: {}, events: [0, 1, last].map((activity, place) => ({ activity, timestamp: new Date(START + (at + place) * DAY).toISOString(), attributes: { Kind: last === 3 ? "Void" : "Line", ...(place === 2 && Reason ? { Reason } : {}) } })) } as unknown as Trace; });
    return wholly(saysHowItEnded(tableOf({ names: ["Ordered", "Checked", "Delivered", "Cancelled"], traces }), traces));
  };
  it("says no more than that they ended so", () => { const said = asked(400, (at) => at % 4 ? [2] : [3, at % 20 ? "Too slow" : "Too dear"]); expect([said("Too slow", "Reason"), said("Too dear", "Reason"), said("Void", "Kind"), said("Line", "Kind")]).toEqual([true, true, false, false]); });
  it("but for an end others come to without it", () => { const said = asked(400, (at) => at % 4 ? [2] : at % 8 ? [3] : [3, at % 16 ? "Too slow" : "Too dear"]); expect(said("Too slow", "Reason")).toBe(false); });
  it("or where each case is given one", () => { const said = asked(400, (at) => [2, at % 2 ? "Good" : "Poor"]); expect(said("Good", "Reason")).toBe(false); });
});

describe("round SW: who gives up", () => {
  // Orders take three weeks; where `gone` says so they are cancelled after one, with the reason, by one of two.
  const log = (gone: (month: number, kind: string, roll: number) => boolean, made: (month: number, kind: string) => number = (month) => month < 2 ? 0.4 : 0.9): Log => {
    const { roll, between } = rolls(17), names = ["Ordered", "Checked", "Made", "Delivered", "Cancelled"];
    return { names, traces: Array.from({ length: 6000 }, (_, at) => {
      const began = START + at * DAYS * DAY / 6000, month = Math.floor((began - START) / (30.5 * DAY)), Kind = ["Door", "Gate", "Fence"][at % 3], lost = gone(month, Kind, roll()), rows: [number, number, string][] = [[0, 0, "Shop"], [1, between(1, 2), "Desk"]];
      if (lost) { if (roll() < made(month, Kind)) rows.push([2, between(4, 6), "Works"]); rows.push([4, between(7, 9), at % 2 ? "Ada" : "Bo"]); } else rows.push([2, between(10, 14), "Works"], [3, between(18, 24), "Van"]);
      return { case_id: `O-${at}`, attributes: {}, events: rows.map(([activity, days, resource]) => ({ activity, timestamp: new Date(Math.round(began + days * DAY)).toISOString(), resource, attributes: { Kind, ...(activity === 4 ? { Reason: at % 5 ? "Too slow" : "Too dear" } : {}) } })) } as unknown as Trace;
    }) };
  };
  it("is told since when, not that it takes them less", () => {
    const all = lines(findings(log((month, kind, roll) => roll < (kind === "Gate" && month > 6 ? 0.3 : 0.06))));
    expect(all.filter((line) => /since|before/i.test(line) && line.includes("“Cancelled”")).length).toBeGreaterThan(0);
    expect(all.filter((line) => /Those that (?:do|did|went) .*less/.test(line))).toEqual([]);
  });
  it("nor for some months alone", () => {
    const all = lines(findings(log((month, _, roll) => roll < (month === 5 || month === 6 ? 0.3 : 0.06))));
    expect(all.filter((line) => line.includes("“Cancelled”") && /after/.test(line)).length).toBeGreaterThan(0);
    expect(all.filter((line) => /Those that (?:do|did|went) .*less/.test(line))).toEqual([]);
  });
  it("is looked at by neither the reason given then nor who wrote it down", () => {
    const all = lines(findings(log((_, __, roll) => roll < 0.25)));
    expect(all.filter((line) => /Reason|Too slow|Too dear/.test(line))).toEqual([]);
  });
  it("nor is the reason one of two things that go together", () => {
    const all = lines(findings(log((_, __, roll) => roll < 0.12, (_, kind) => kind === "Gate" ? 0.05 : 0.95)));
    expect(all.filter((line) => /Reason|Too slow|Too dear/.test(line))).toEqual([]);
  });
});

describe("round SW: two things that came up in months of their own", () => {
  it("are not told together", () => {
    const { roll, between, pick } = rolls(31), names = ["Asked", "Papers", "Valued", "Called", "Paid"];
    const traces = Array.from({ length: 9000 }, (_, at) => {
      const began = START + at * DAYS * DAY / 9000, month = Math.floor((began - START) / (30.5 * DAY)), Valuer = pick(["Norwood", "Lind", "Berg", "Holm", "Dahl"]), slow = Valuer === "Norwood" && month > 5, valued = between(4, 8) + (slow ? 7 : 0), rows: [number, number][] = [[0, 0], [2, valued], [4, valued + between(3, 5)]];
      if (month < 8 || roll() < 0.3) rows.push([1, between(1, 3)]);
      if (roll() < (slow ? 0.5 : 0.1)) rows.push([3, slow ? between(8, 11) : valued - 0.5]);
      return { case_id: `L-${at}`, attributes: {}, events: rows.sort((a, b) => a[1] - b[1]).map(([activity, days]) => ({ activity, timestamp: new Date(Math.round(began + days * DAY)).toISOString(), resource: null, attributes: { Valuer } })) } as unknown as Trace;
    });
    const all = lines(findings({ names, traces }));
    expect(all.filter((line) => /Norwood” and without/.test(line))).toEqual([]);
  });
});
