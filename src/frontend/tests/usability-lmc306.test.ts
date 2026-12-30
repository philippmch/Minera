// Round LM-C306: a value that is a step by another name, two values slow at the same hours, a bank named once, a status coarser than the message beside it.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { finerStep, surelyStep } from "../src/csv-column-guess";
import { handsNextSentence } from "../src/hands-next";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { withoutCancelled } from "../src/said-outcomes";
import { wholly } from "../src/slices";
import { stepValues } from "../src/step-values";
import type { Trace } from "../src/types";
import { isVerdict } from "../src/verdict-words";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);

interface Step { step: number; at: number; who?: string }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, who }) => ({ activity: step, resource: who ?? null, timestamp: new Date(at).toISOString(), attributes })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>(), people = new Map<string, number>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1);
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0),
    variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) } };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

describe("round LM-C306: a value that is a step by another name", () => {
  const NAMES = ["INFORMED CONSENT OBTAINED", "SCREEN FAILURE", "RANDOMIZED", "COMPLETED"];
  /** Patients of a study: those not let in have no arm, or one named `none`; `slow`: an arm that takes twice as long. */
  const patients = (none: string, slow = "") => {
    const next = dice(11);
    return Array.from({ length: 900 }, (_, id) => {
      const start = MONDAY + id * 4 * HOUR, failed = next() < 0.25, arm = failed ? none : ["Placebo", "Low dose", "High dose"][Math.floor(next() * 3)], long = (arm === slow ? 2 : 1) * (70 + 30 * next()) * DAY;
      return trace(id, failed ? [{ step: 0, at: start }, { step: 1, at: start + (6 + 6 * next()) * DAY }] : [{ step: 0, at: start }, { step: 2, at: start + (8 + 8 * next()) * DAY }, { step: 3, at: start + long }], { ARM: arm });
    });
  };
  it("does not tell the step's cases as a kind of case that is quicker", () => {
    const lines = report(NAMES, patients("Screen Failure"));
    expect(lines.filter((line) => /ARM “/.test(line) && /take|typically/.test(line))).toEqual([]);
  });
  it("still tells of a value called otherwise", () => {
    expect(report(NAMES, patients("Not assigned")).some((line) => /ARM “Not assigned”/.test(line))).toBe(true);
  });
  it("holds the other arms against each other, without those never treated", () => {
    expect(report(NAMES, patients("Screen Failure", "High dose"))).toContain("ARM “High dose”: typically 169 days (213 cases), the others 85.7 days (457).");
  });
  it("needs nearly the same cases on both sides", () => {
    const traces = patients("Screen Failure"), values = (index: number) => (traces[index].events[0].attributes as Record<string, string>).ARM, failure = { value: "Screen Failure", cases: 230 };
    expect([...wholly(stepValues(traces, [{ value: "Placebo", cases: 200 }, failure], NAMES, values))]).toEqual(["Screen Failure"]);
    expect([...wholly(stepValues(traces, [failure], NAMES, (index) => index % 5 ? values(index) : "Placebo"))]).toEqual([]);
    expect([...wholly(stepValues(traces, [failure], NAMES, (index) => index % 5 ? values(index) : "Screen Failure"))]).toEqual([]);
    expect([...wholly(stepValues(traces, [{ ...failure, cases: 500 }], NAMES, values))]).toEqual([]);
  });
});

describe("round LM-C306: two values slow at the same hours are one line", () => {
  const NAMES = ["Call", "Assigned", "On scene", "Closed"];
  /** Emergency calls: `slow`: the levels, with how many minutes they wait between 16:00 and 20:00. */
  const calls = (slow: Record<string, number>) => {
    const next = dice(5);
    return Array.from({ length: 9000 }, (_, id) => {
      const at = MONDAY + Math.floor(next() * 60 * 24 * 60) * MINUTE, hour = new Date(at).getUTCHours(), level = String(1 + Math.floor(next() * 8)), wait = hour >= 16 && hour < 20 && slow[level] || 1, assigned = at + wait * (0.7 + 0.6 * next()) * MINUTE, there = assigned + (5 + 5 * next()) * MINUTE;
      return trace(id, [{ step: 0, at }, { step: 1, at: assigned }, { step: 2, at: there }, { step: 3, at: there + (20 + 10 * next()) * MINUTE }], { Level: level });
    });
  };
  const hourly = (slow: Record<string, number>) => report(NAMES, calls(slow)).filter((line) => /between 16:00 and 20:00/.test(line));
  it("names both", () => {
    const lines = hourly({ 7: 14, 8: 14 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^From “Call” to “Assigned” it typically takes 14 minutes with Level “(?:7” or “8|8” or “7)” where “Call” is between 16:00 and 20:00, 1 minute at other times; with the others 1 minute either way\.$/);
  });
  it("counts the cases of both", () => {
    const traces = calls({ 7: 14, 8: 14 }), both = traces.filter(({ events: [first] }) => ["7", "8"].includes((first.attributes as Record<string, string>).Level)), late = both.filter(({ events: [first] }) => { const hour = new Date(first.timestamp!).getUTCHours(); return hour >= 16 && hour < 20; });
    const [told] = (foundIn(NAMES, traces).weekTimes ?? []).filter((item) => "where" in item && item.where?.label === "Level");
    expect(told.cases).toEqual([late.length, both.length - late.length]);
    expect(told.ids).toHaveLength(late.length);
  });
  it("leaves two that take differently long apart", () => {
    const lines = hourly({ 7: 14, 8: 40 });
    expect(lines.some((line) => /Level “7”/.test(line))).toBe(true);
    expect(lines.some((line) => /Level “8”/.test(line))).toBe(true);
    expect(lines.some((line) => /” or “/.test(line))).toBe(false);
  });
});

describe("round LM-C306: whom a payment waits after is told once", () => {
  const NAMES = ["Received", "Passed on", "Reached bank", "Credited"], BANKS = ["Alder Bank", "Birch Bank", "Cedar Bank", "Dune Bank"];
  const payments = () => {
    const next = dice(3);
    return Array.from({ length: 1600 }, (_, id) => {
      const start = MONDAY + id * 2 * HOUR, bank = BANKS[Math.floor(next() * 4)], passed = start + (0.4 + 0.4 * next()) * HOUR, reached = passed + (bank === BANKS[2] ? 40 : 3) * (0.7 + 0.6 * next()) * HOUR;
      return trace(id, [{ step: 0, at: start, who: "Desk" }, { step: 1, at: passed, who: bank }, { step: 2, at: reached, who: "Beneficiary" }, { step: 3, at: reached + (0.8 + 0.4 * next()) * HOUR, who: "Beneficiary" }], { Agent: bank });
    });
  };
  it("says with the bank's cases where they wait, and not once more after whom", () => {
    const lines = inShort(foundIn(NAMES, payments())).shown.map(({ text }) => plainText(text as never)), of = lines.filter((line) => /Cedar Bank/.test(line));
    expect(of).toHaveLength(1);
    expect(of[0]).toMatch(/^Cases with Agent “Cedar Bank” take longer: .* Most of that is the wait from “Passed on” to “Reached bank”/);
  });
});

describe("round LM-C306: a status coarser than the message beside it", () => {
  const WAY = [["pre_transit", "Label created"], ["in_transit", "Picked up"], ["in_transit", "Arrived at Facility"], ["in_transit", "Departed Facility"], ["out_for_delivery", "Out for delivery"], ["delivered", "Delivered"]] as const;
  const names = ["tracking_code", "carrier", "status", "message", "datetime"];
  const rows = (message: (at: number, id: number) => string = (at) => WAY[at][1], status: (at: number) => string = (at) => WAY[at][0]) => Array.from({ length: 40 }, (_, id) => WAY.map((_way, at) => [`EZ${4000 + id}`, ["UPS", "DHL"][id % 2], status(at), message(at, id), new Date(MONDAY + (id * 7 + at * 5) * HOUR).toISOString()])).flat();
  it("opens by the message", () => {
    expect(guessedCsvRoles(names, rows())).toMatchObject({ caseColumn: "tracking_code", activityColumn: "message", timestampColumn: "datetime" });
  });
  it("keeps the status where the text is another one each time, says less, or does not belong to one status", () => {
    expect(finerStep(names, rows((at, id) => `${WAY[at][1]} ${id}`), "status", "tracking_code")).toBeNull();
    expect(finerStep(names, rows((at, id) => `${WAY[at][1]} ${id}`).slice(0, 36), "status", "tracking_code")).toBeNull();
    expect(finerStep(names, rows((at) => at < 3 ? "On its way" : "Nearly there"), "status", "tracking_code")).toBeNull();
    expect(finerStep(names, rows((at, id) => ["ok", "fine", "good", "late", "early", "lost", "found"][(at + id) % 7]), "status", "tracking_code")).toBeNull();
  });
  it("keeps a status that never stays the same", () => {
    expect(finerStep(names, rows(undefined, (at) => ["a", "b", "a", "b", "c", "d"][at]), "status", "tracking_code")).toBeNull();
  });
});

describe("round LM-C306: a tender nobody won", () => {
  const NAMES = ["Bekanntmachung am", "Submission am", "Zuschlag am"];
  /** Tenders by trade, of which the roofers' find no bidder; `called`: what the status says then. */
  const tenders = (called: string) => {
    const next = dice(17);
    return Array.from({ length: 1200 }, (_, id) => {
      const trade = ["Dachdecker", "Elektro", "Maler", "Sanitär"][Math.floor(next() * 4)], at = MONDAY + id * 8 * HOUR, bids = at + (24 + 6 * next()) * DAY, none = next() < (trade === "Dachdecker" ? 0.36 : 0.06), won = bids + (20 + 10 * next()) * DAY, end = MONDAY + 1200 * 8 * HOUR;
      return trace(id, [{ step: 0, at }, { step: 1, at: bids }, ...none ? [] : [{ step: 2, at: won }]].filter((step) => step.at < end), { Gewerk: trade, Status: none && bids < end ? called : won < end ? "vergeben" : "läuft" });
    });
  };
  it.each(["aufgehoben", "sans suite", "Desierto", "Unieważnione"])("says %s with the trade, and not that they lack the award", (called) => {
    const lines = report(NAMES, tenders(called)).filter((line) => /Dachdecker/.test(line) && /%/.test(line));
    expect(lines.some((line) => new RegExp(`^3\\d% of the cases with Gewerk “Dachdecker” have Status “${called}”, \\d% of the others\\.$`).test(line))).toBe(true);
    expect(lines.some((line) => /end with “(?:Zuschlag|Submission) am”/.test(line))).toBe(false);
  });
});

describe("round LM-C306: where a case that was called off ends", () => {
  const said = [{ label: "Gewerk “Dachdecker”", key: "Gewerk", column: "Status", value: "aufgehoben", cases: 200, held: 72, others: 700, othersHeld: 35 }], stop = { label: "Gewerk “Dachdecker”", step: 1, cases: 200, held: 73, others: 700, othersHeld: 36 };
  it("is no outcome beside its status", () => {
    expect(withoutCancelled([stop] as never, said)).toEqual([]);
    expect(withoutCancelled([{ ...stop, held: 100 }] as never, said)).toHaveLength(1);
    expect(withoutCancelled([stop] as never, [{ ...said[0], value: "vergeben" }])).toHaveLength(1);
  });
  it("is not among the first lines, told of how they end", () => {
    const names = ["Bekanntmachung am", "Submission am", "Zuschlag am"], traces = Array.from({ length: 900 }, (_, id) => trace(id, [0, 1, 2].slice(0, id % 9 ? 3 : 2).map((step) => ({ step, at: MONDAY + (id + step * 20) * 8 * HOUR }))));
    const row = { by: "g", column: "Gewerk", id: "Dachdecker", name: "Dachdecker", words: "cases with Gewerk “Dachdecker”", over: 200, cases: [127, 73], apart: [-1, 1], others: { over: 700, cases: [664, 36] } };
    const board = { ends: [{ id: "a", name: "Zuschlag am", step: 2 }, { id: "b", name: "Submission am", step: 1 }], all: { name: "All cases", over: 900, cases: [791, 109] }, running: 0, periods: [], changes: [], values: [row], told: [[0, 1]], together: [] };
    const lines = (status: string) => inShort({ ...foundIn(names, traces), said: [{ ...said[0], value: status }], overview: { label: "How they end", value: { rows: [], targets: [], board } } } as never).shown.map(({ text }) => plainText(text)).filter((line) => /Dachdecker” end with/.test(line));
    expect(lines("aufgehoben")).toEqual([]);
    expect(lines("vergeben")).toEqual(["37% of the cases with Gewerk “Dachdecker” end with “Submission am”, 5% of the others."]);
  });
  it("is known by the words tenders end in", () => {
    for (const word of ["aufgehoben", "vergeben", "Adjudicada", "Sans suite", "aggiudicato", "Gegund"]) expect(isVerdict(word)).toBe(true);
  });
});

describe("round LM-C306: what came of the cases can be kept from its line", () => {
  it("keeps the cases with the value", () => {
    const next = dice(31), traces = Array.from({ length: 900 }, (_, id) => { const bank = ["Norda", "Kyma", "Sula"][id % 3], at = MONDAY + id * 9 * HOUR; return trace(id, [{ step: 0, at }, { step: 1, at: at + (1 + 3 * next()) * DAY }], { Company: bank, "Timely response": next() < (bank === "Norda" ? 0.35 : 0.04) ? "No" : "Yes" }); });
    const told = inShort(foundIn(["Received", "Answered"], traces)).shown.find(({ text }) => /have Timely response “No”/.test(plainText(text)));
    expect(told?.cases).toMatchObject({ count: 300, words: "cases with Company “Norda”" });
    expect(told!.cases!.request(traces)).toMatchObject({ key: "Company", keep: true, row: { value: "Norda" } });
  });
});

describe("round LM-C306: a number that is the time between two steps", () => {
  const NAMES = ["Call", "Assigned", "On its way", "On scene", "Closed"];
  /** Ambulance calls with the seconds from "Assigned" to "On scene", others between them; `named`: what the column is called. */
  const calls = (named: string, also = 0) => {
    const next = dice(23);
    return Array.from({ length: 900 }, (_, id) => {
      const long = next() < 0.2, at = MONDAY + id * 20 * MINUTE, given = at + (1 + next()) * MINUTE, off = given + (0.5 + next()) * MINUTE, there = off + (long ? 14 + 6 * next() : 4 + 6 * next()) * MINUTE, over = there + (30 + 30 * next()) * MINUTE;
      return trace(id, [{ step: 0, at }, { step: 1, at: given }, { step: 2, at: off }, { step: 3, at: there }, { step: 4, at: over }], { [named]: String(Math.round((there - given) / 1000 + also * next())), Borough: ["Bronx", "Queens"][id % 2] });
    });
  };
  it("is no reason for how long that takes", () => {
    expect(report(NAMES, calls("TRAVEL_TM_SECONDS_QY")).filter((line) => /TRAVEL.TM/.test(line))).toEqual([]);
  });
  it("stays one where it counts days, which are known before", () => {
    const next = dice(29), moves = Array.from({ length: 900 }, (_, id) => {
      const lead = Math.floor(next() * 40), at = MONDAY + id * 6 * HOUR, put = next() < (lead < 7 ? 0.4 : 0.06), day = at + (lead + 0.4) * DAY;
      return trace(id, [{ step: 0, at }, ...put ? [{ step: 1, at: at + 0.2 * DAY }] : [], { step: 2, at: day }, { step: 3, at: day + (1 + 60 * next()) * DAY }], { "Lead days": String(lead) });
    });
    expect(report(["Booked", "Rescheduled", "Loading", "Delivered"], moves).some((line) => /Lead days (?:of|under) \d/.test(line) && /“Rescheduled”/.test(line))).toBe(true);
  });
  it("says how long it took, in seconds or in minutes", () => {
    const restated = (traces: readonly Trace[], key: string) => attributeBreakdowns(traces).find((entry) => entry.key === key)?.restates;
    expect(restated(calls("TRAVEL_TM_SECONDS_QY"), "TRAVEL_TM_SECONDS_QY")).toBe("duration");
    expect(restated(calls("TRAVEL_TM_SECONDS_QY", 600), "TRAVEL_TM_SECONDS_QY")).toBeUndefined();
    expect(restated(calls("TRAVEL"), "TRAVEL")).toBeUndefined();
  });
  it("stays one where it is another number", () => {
    expect(report(NAMES, calls("TRAVEL_TM_SECONDS_QY", 600)).some((line) => /TRAVEL.TM/.test(line))).toBe(true);
  });
});

describe("round LM-C306: tables that opened by the wrong column", () => {
  it("opens a clinical study's table by what happened, whatever it is a table of", () => {
    const rows = (steps: readonly string[]) => Array.from({ length: 60 }, (_, id) => steps.map((step, at) => ["MX-301", "DS", `MX-301-${1000 + id}`, step, step, at < 2 ? "PROTOCOL MILESTONE" : "DISPOSITION EVENT", new Date(MONDAY + (id * 3 + at * 20) * DAY).toISOString().slice(0, 10)])).flat();
    expect(guessedCsvRoles(["STUDYID", "DOMAIN", "USUBJID", "DSTERM", "DSDECOD", "DSCAT", "DSSTDTC"], rows(["INFORMED CONSENT OBTAINED", "RANDOMIZED", "COMPLETED"]))).toMatchObject({ caseColumn: "USUBJID", activityColumn: "DSDECOD", timestampColumn: "DSSTDTC" });
    expect(guessedCsvRoles(["STUDYID", "DOMAIN", "USUBJID", "LBTESTCD", "LBTEST", "LBCAT", "LBDTC"], rows(["Alanine Aminotransferase", "Bilirubin", "Creatinine"]))).toMatchObject({ caseColumn: "USUBJID", activityColumn: "LBTEST", timestampColumn: "LBDTC" });
  });
  it("tells the Japanese for step from the one for worker", () => {
    const names = ["製造番号", "品名", "工程", "設備", "作業者", "開始日時", "終了日時"], stamp = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ").replaceAll("-", "/");
    const rows = Array.from({ length: 40 }, (_, id) => ["材料受入", "旋盤加工", "検査", "出荷"].map((step, at) => [`L25-${1000 + id}`, ["フランジ", "シャフト"][id % 2], step, `M-${at}`, ["鈴木 一郎", "佐藤 健", "田中 実"][(id + at) % 3], stamp(MONDAY + (id * 5 + at * 9) * HOUR), stamp(MONDAY + (id * 5 + at * 9 + 2) * HOUR)])).flat();
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "製造番号", activityColumn: "工程", resourceColumn: "作業者", timestampColumn: "終了日時" });
    expect(["作業者", "工程师", "工程師"].some(surelyStep)).toBe(false);
  });
});

describe("round LM-C306: a share of the cases is called so", () => {
  const item = { step: 0, then: 1, people: [{ name: "wolff", times: 31, of: 100 }], others: { times: 4, of: 100 } };
  it("says cases where the first time counts, and times where each does", () => {
    expect(plainText(handsNextSentence(item as never, ["Wolff"], ["Repair", "Test"]))).toContain("Wolff (31% of the cases)");
    expect(plainText(handsNextSentence({ ...item, each: true } as never, ["Wolff"], ["Repair", "Test"]))).toContain("Wolff (31% of the times)");
  });
});
