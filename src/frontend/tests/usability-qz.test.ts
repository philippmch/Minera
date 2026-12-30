// Round QZ: numbers of cases are no dates of sixty languages, the late cases a sentence is about can be kept, and a file's name heads a column as it is written.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { targetResultSlices, type CaseTarget } from "../src/case-target";
import { HeadName } from "../src/components/HeadName";
import { casesOfLogSlices } from "../src/flat-cases";
import { localDates } from "../src/local-dates";
import { wholly } from "../src/slices";
import { lateCasesAt, lateLines, lateSentences, lateWhySlices, type LateLine } from "../src/target-late";
import type { Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8), STEPS = ["Received", "Checked", "Repaired", "Paid"], STAFF = ["Ann", "Ben", "Cem"];
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
const spread = (seed: number) => (seed * 0.6180339887) % 1;
const plain = ({ text }: LateLine) => text.map((run) => typeof run === "string" ? run : run.b).join("");

describe("a column of case numbers", () => {
  it.each([["CLM-2025-", 6], ["BP-2024-", 4], ["PO 2025/", 5], ["Case ", 5]])("%s… is no date in any language", (head, digits) => {
    expect(localDates(Array.from({ length: 200 }, (_, at) => `${head}${String(at * 37 + 1).padStart(digits, "0")}`))).toBeNull();
  });
  it.each([["de", "German"], ["fr", "French"], ["ru", "Russian"], ["ja", "Japanese"], ["fi", "Finnish"], ["ar", "Arabic"], ["th", "Thai"]])("dates as %s writes them are still read", (tag) => {
    const days = Array.from({ length: 60 }, (_, at) => new Date(Date.UTC(2025, at % 12, 1 + (at * 7) % 28, 7 + at % 12, (at * 11) % 60)));
    const written = days.map((day) => day.toLocaleString(tag, { dateStyle: "long", timeStyle: "short", timeZone: "UTC" })), found = localDates(written);
    expect(found).not.toBeNull();
    expect(written.map((value) => found!.read(value)?.slice(0, 10))).toEqual(days.map((day) => day.toISOString().slice(0, 10)));
  });
});

describe("the late cases a sentence is about", () => {
  /** Ben takes four days for what the others do in one, cases from PL take three days more, and every tenth is not repaired yet. */
  const traces: Trace[] = Array.from({ length: 300 }, (_, at) => {
    const who = STAFF[at % 3], country = ["DE", "FR", "PL"][Math.floor(3 * spread(at * 5 + 2))], days = [0, 1 + spread(at)];
    if (at % 10 || at > 250) { days.push(days[1] + (who === "Ben" ? 4 : 1) + (country === "PL" ? 3 : 0) + spread(at * 3 + 1) / 2); days.push(days[2] + 1); }
    return { case_id: `C${at}`, events: days.map((day, step) => ({ activity: step, timestamp: new Date(START + (at / 3 + day) * DAY).toISOString(), attributes: { country }, resource: step === 2 ? who : "Desk" })) };
  });
  const table = wholly(casesOfLogSlices(traces, STEPS)), target = { seconds: 2 * 86_400, words: "2 days", span: ["Checked", "Repaired"], by: null, all: { amount: "2", unit: "days" }, allWords: "2 days" } as unknown as CaseTarget;
  const running = Uint8Array.from(traces, ({ events }) => events.length < 4 ? 1 : 0);
  const [result] = wholly(targetResultSlices(table, [target], calendarSeconds, running)), why = wholly(lateWhySlices(table, result, calendarSeconds))!, lines = lateLines(why, target, words);

  it("are as many as it says, each of them late", () => {
    const kept = lines.filter(({ cases }) => cases);
    expect(kept.length).toBeGreaterThanOrEqual(3);
    for (const { cases } of kept) {
      const at = lateCasesAt(cases!, table, result);
      expect([cases!.words, at.length]).toEqual([cases!.words, cases!.count]);
      expect(at.every((index) => result.met[index] === 0)).toBe(true);
    }
  });
  it("have the value, the person, or are not there yet", () => {
    const of = (start: RegExp) => { const line = lines.find((line) => start.test(line.cases?.words ?? "")); expect(line, lines.map(plain).join("\n")).toBeDefined(); return lateCasesAt(line!.cases!, table, result).map((index) => traces[index]); };
    expect(of(/^with country “PL”/).every(({ events }) => events[0].attributes!.country === "PL")).toBe(true);
    expect(of(/by Ben$/).every(({ events }) => events[2]?.resource === "Ben")).toBe(true);
    expect(of(/^not there yet$/).every(({ events }) => events.length === 2)).toBe(true);
  });
  it("are not offered where nearly all late ones are meant, and the sentences stay what they were", () => {
    const all = why.late + (why.waiting?.cases ?? 0);
    for (const { cases } of lines) if (cases) expect(cases.count / all).toBeLessThanOrEqual(0.97);
    const only = traces.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: {} })) })).filter((_, at) => at % 3 !== 2 && at % 10), beside = wholly(casesOfLogSlices(only, STEPS));
    const [late] = wholly(targetResultSlices(beside, [{ ...target, seconds: 3.5 * 86_400 }], calendarSeconds, new Uint8Array(only.length)));
    const bens = lateLines(wholly(lateWhySlices(beside, late, calendarSeconds))!, target, words);
    expect(bens.map(plain).some((line) => line.includes("Ben"))).toBe(true);
    expect(bens.map(({ cases }) => cases?.count ?? 0).filter((count) => count > 0.97 * late.met.reduce((sum, met) => sum + (met === 0 ? 1 : 0), 0))).toEqual([]);
    expect(lateSentences(why, target, words)).toEqual(lines.map(({ text }) => text));
  });
});

describe("a file's name over a column", () => {
  const drawn = (name: string) => renderToStaticMarkup(createElement(HeadName, { name }));
  it("is as it is written, without its ending, and breaks between its parts", () => {
    expect(drawn("PQ_new-2025.csv")).toBe('<span class="head-file" title="PQ_new-2025.csv">PQ_<wbr/>new-<wbr/>2025</span>');
    expect(drawn("export.xes.gz")).toBe('<span class="head-file" title="export.xes.gz">export</span>');
  });
  it("leaves every other group's name alone", () => { expect([drawn("Germany"), drawn("v1.2")]).toEqual(["Germany", "v1.2"]); });
});
