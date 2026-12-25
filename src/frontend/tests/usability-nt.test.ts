// Round NT: a big log's times are kept as numbers, a log's findings let go of what they were worked out with, and what
// goes through every event of a big log reads the numbers.
import { describe, expect, it } from "vitest";
import { caseSearchIndex } from "../src/app-logic";
import { attributeBreakdowns, attributeBreakdownSlices, caseSpan, eventTimes, logStartSource, wholeLogCountSlices } from "../src/attribute-breakdown";
import { queryColumnNames } from "../src/case-search";
import { repeatsEventSlices } from "../src/csv-doubled-rows";
import { snapshotSlices } from "../src/csv-snapshots";
import { unorderedStepsSlices } from "../src/csv-usual-order";
import { dottedColorColumns } from "../src/dotted-chart";
import { casesOfLogSlices } from "../src/flat-cases";
import { eventsIn } from "../src/lean-cases";
import { eventInstants, logClock, logSpan, plainInstant } from "../src/log-clock";
import { burstSlices } from "../src/log-pauses";
import { CompactCases } from "../src/mine-traces";
import { caseEndings } from "../src/open-cases";
import { sharedSlices, wholly } from "../src/slices";
import { eventStarts } from "../src/step-durations";
import { formOfTime, isOfForm, textOfTime } from "../src/time-forms";
import type { Trace } from "../src/types";

const HOUR = 3_600_000;
const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const iso = (time: number) => new Date(time).toISOString();
const FORMS: Record<string, (time: number) => string> = {
  zulu: (time) => iso(time).slice(0, 19) + "Z",
  thousandths: iso,
  tenths: (time) => `${iso(time).slice(0, 21)}Z`,
  local: (time) => iso(time).slice(0, 19).replace("T", " "),
  "local with thousandths": (time) => iso(time).slice(0, 23).replace("T", " "),
  "an offset": (time) => `${iso(time + 5.5 * HOUR).slice(0, 19)}+05:30`,
  "a negative offset": (time) => `${iso(time - 8 * HOUR).slice(0, 23).replace("T", " ")}-08:00`,
  "without a colon": (time) => `${iso(time + HOUR).slice(0, 19)}+0100`,
  millionths: (time) => iso(time).replace("Z", "123"),
  minutes: (time) => iso(time).slice(0, 16),
  days: (time) => iso(time).slice(0, 10),
  "day first": (time) => `${iso(time).slice(8, 10)}.${iso(time).slice(5, 7)}.${iso(time).slice(0, 4)} ${iso(time).slice(11, 19)}`,
};

describe("times written alike", () => {
  it("are made again from their number, to the letter", () => {
    const next = random(3), kept: string[] = [];
    for (const [name, write] of Object.entries(FORMS)) {
      const form = formOfTime(write(Date.UTC(2025, 0, 6, 8)));
      if (!form) continue;
      kept.push(name);
      for (let turn = 0; turn < 2_000; turn++) {
        const text = write(Math.floor((next() - 0.3) * 4e12)), time = isOfForm(text, form);
        expect(time, `${name}: ${text}`).toBe(plainInstant(text));
        expect(textOfTime(time, form)).toBe(text);
      }
    }
    expect(kept).toEqual(expect.arrayContaining(["zulu", "thousandths", "tenths", "local", "local with thousandths", "an offset", "a negative offset"]));
  });

  it("are not taken for one another", () => {
    const at = Date.UTC(2025, 2, 30, 9, 5, 7, 120), texts = Object.values(FORMS).map((write) => write(at));
    texts.push("2025-03-30T09:05:07.12Z", "2025-03-30T09:05:07.120", "2025-02-30 09:05:07", "2025-03-30 24:00:00", "2025-03-30t09:05:07z", "2025-13-01 00:00:00", "2025-03-30T09:05:07,120Z", "", "n/a");
    for (const text of texts) {
      const form = formOfTime(text);
      if (form) for (const other of texts) { const time = isOfForm(other, form); if (!Number.isNaN(time)) expect(textOfTime(time, form)).toBe(other); }
    }
  });
});

type Told = { case_id: string; events: { step: number; time: string; begun: string | null; ended: string | null }[] };
const NAMES = 5;
/** Orders of a few steps with a start and an end each, written by `time` and `cell`. */
const orders = (count: number, seed: number, time: (at: number, event: number) => string, cell: (at: number, event: number) => string | null): Told[] => {
  const next = random(seed), below = (size: number) => Math.floor(next() * size);
  let event = 0;
  return Array.from({ length: count }, (_, index) => {
    let at = Date.UTC(2025, 0, 6) + index * HOUR + below(1_000);
    return { case_id: `C${index}`, events: Array.from({ length: 1 + below(NAMES) }, (__, step) => {
      const from = at += below(40) * HOUR + below(HOUR), to = at += below(5) * HOUR;
      event++;
      return { step, time: time(to, event), begun: cell(below(20) ? from : to + HOUR, event), ended: cell(to, event) };
    }) };
  });
};
const read = (cases: readonly Told[], lean: boolean): Trace[] => {
  const events = cases.reduce((sum, own) => sum + own.events.length, 0), reader = new CompactCases(NAMES, { events, cases: cases.length }, lean);
  const lines = [{ columns: [["Start time", "End time"]] }, ...cases.map((own) => ({ case_id: own.case_id, events: own.events.map(({ step, time, begun, ended }) => [step, time, null, null, 0, begun, ended]) }))];
  reader.add(`{"family":"ANALYSIS_TRACES","source_id":"7","run_id":"0123456789abcdef","trace_count":${cases.length},"event_count":${events},"shape":"compact","traces":[\n${lines.map((line) => JSON.stringify(line)).join(",\n")}\n]}`);
  expect(reader.end()).toBe(true);
  reader.keep();
  return reader.traces!;
};
const plain = (traces: readonly Trace[]) => traces.map(({ case_id, events }) => ({ case_id, events: events.map(({ activity, timestamp, attributes }) => ({ activity, timestamp, attributes })) }));

/** Logs whose times are written in every way, and in more than one. */
const logs = (size: number): [string, Told[]][] => {
  const late = size * 2, { zulu, local } = FORMS;
  return [
    ...Object.entries(FORMS).map(([name, write], index): [string, Told[]] => [name, orders(size, 101 + index, write, write)]),
    ["another way later on", orders(size, 7, (at, event) => event > late ? FORMS["an offset"](at) : zulu(at), (at, event) => event > late ? FORMS.thousandths(at) : local(at))],
    ["one text among them", orders(size, 9, (at, event) => event === late ? "unknown" : local(at), (at, event) => event === late ? "unknown" : local(at))],
    ["none at first", orders(size, 13, (at, event) => event < 4 ? "" : zulu(at), (at, event) => event < 4 ? null : zulu(at))],
    ["empty and missing ones", orders(size, 15, zulu, (at, event) => event % 7 ? zulu(at) : event % 2 ? "" : null)],
    ["missing ones", orders(size, 17, local, (at, event) => event % 7 ? local(at) : null)],
  ];
};

describe("a big log's cases", () => {
  it.each(logs(300))("are the cases as objects, with times written as: %s", (_, cases) => {
    const lean = read(cases, true), whole = read(cases, false);
    expect(plain(lean)).toEqual(plain(whole));
  });

  it("are also where a column has more times than are numbered", () => {
    for (const [name, cases] of logs(5_000)) {
      const lean = read(cases, true), whole = read(cases, false);
      expect(JSON.stringify(plain(lean)), name).toBe(JSON.stringify(plain(whole)));
      const source = logStartSource(whole);
      expect(logStartSource(lean), name).toEqual(source);
      const key = { kind: "column", key: "Start time", dayFirst: name === "day first" } as const;
      for (let index = 0; index < whole.length; index += 7) {
        expect(eventsIn(lean[index])).toBe(whole[index].events.length);
        expect([...eventTimes(lean[index])], name).toEqual([...eventInstants(whole[index].events)]);
        expect([...eventStarts(lean[index], key)], name).toEqual([...eventStarts(whole[index], key)]);
        expect(caseSpan(lean[index]), name).toEqual(caseSpan(whole[index]));
        expect(caseSpan(lean[index], source), name).toEqual(caseSpan(whole[index], source));
      }
      expect(logSpan(null, lean)).toEqual(logSpan(null, whole));
      expect(logClock(lean), name).toEqual(logClock(whole));
    }
  }, 60_000);

  it("give the same case table, notices, endings, search texts and colours", () => {
    const names = ["Order", "Check", "Ship", "Bill", "Pay"];
    for (const [name, cases] of logs(1_200)) {
      const lean = read(cases, true), whole = read(cases, false);
      for (const find of [
        (traces: Trace[]) => wholly(casesOfLogSlices(traces, names)), (traces: Trace[]) => wholly(snapshotSlices(traces)), (traces: Trace[]) => wholly(unorderedStepsSlices(traces)),
        (traces: Trace[]) => wholly(repeatsEventSlices(traces)), (traces: Trace[]) => wholly(burstSlices(traces, logStartSource(traces))), (traces: Trace[]) => caseEndings(traces, names), (traces: Trace[]) => caseEndings(traces, names, logSpan(null, traces)),
        (traces: Trace[]) => caseEndings(traces, names, [0, 4e12]), (traces: Trace[]) => caseSearchIndex(traces, names).map(({ text }) => text), (traces: Trace[]) => dottedColorColumns(traces), (traces: Trace[]) => queryColumnNames(traces),
        (traces: Trace[]) => wholly(wholeLogCountSlices(traces, attributeBreakdowns(traces))),
      ]) expect(find(lean), `${name}: ${find}`).toEqual(find(whole));
      expect([...wholly(wholeLogCountSlices(lean, attributeBreakdowns(lean))).columns.keys()]).toEqual([...wholly(wholeLogCountSlices(whole, attributeBreakdowns(whole))).columns.keys()]);
    }
  }, 60_000);

  it("have the same found out about their columns", () => {
    for (const [name, cases] of logs(400)) expect(wholly(attributeBreakdownSlices(read(cases, true))), name).toEqual(wholly(attributeBreakdownSlices(read(cases, false))));
  }, 60_000);
});

describe("the notices above a big log", () => {
  const { zulu, days } = FORMS, start = Date.UTC(2025, 0, 6), DAY = 24 * HOUR;
  const logOf = (count: number, events: (index: number) => { step: number; time: string }[]): Told[] => Array.from({ length: count }, (_, index) => ({ case_id: `C${index}`, events: events(index).map((event) => ({ ...event, begun: null, ended: null })) }));
  const both = <T,>(cases: Told[], find: (traces: Trace[]) => T): T => { const whole = find(read(cases, false)); expect(find(read(cases, true))).toEqual(whole); return whole; };

  it("say that a table shows each case day after day, or reads machines off every minute", () => {
    const daily = logOf(60, (index) => Array.from({ length: 12 }, (_, day) => ({ step: Math.floor(day / 5), time: days(start + (index % 7 + day) * DAY) })));
    expect(both(daily, (traces) => wholly(snapshotSlices(traces)))).toMatchObject({ hours: 24, of: 720 });
    const minutes = logOf(3, (index) => Array.from({ length: 400 }, (_, at) => ({ step: Math.floor(at / 40) % 4, time: zulu(start + index * 7_000 + at * 60_000) })));
    expect(both(minutes, (traces) => wholly(snapshotSlices(traces)))).toMatchObject({ hours: 1 / 60, of: 1_200 });
    // As many repeats, but at times of no pattern.
    const next = random(77), odd = logOf(60, () => { let time = start; return Array.from({ length: 30 }, (_, at) => ({ step: Math.floor(at / 10), time: zulu(time += Math.floor(next() * 90) * HOUR + Math.floor(next() * HOUR)) })); });
    expect(both(odd, (traces) => wholly(snapshotSlices(traces)))).toBeNull();
  });

  it("say that steps of a day are in no order, and that rows are there twice", () => {
    const next = random(79), mixed = logOf(400, (index) => index % 2 ? [0, 1, 2].map((step) => ({ step, time: days(start + (index + step) * DAY) })) : [...(next() < 0.5 ? [1, 0] : [0, 1]), 2].map((step) => ({ step, time: days(start + index * DAY) })));
    expect(both(mixed, (traces) => wholly(unorderedStepsSlices(traces)))).toMatchObject({ of: 400 });
    const twice = logOf(200, (index) => [0, 1, 1, 0, 2].map((step, at) => ({ step, time: zulu(start + index * DAY + [0, 1, 1, 0, 2][at] * HOUR) })));
    expect(both(twice, (traces) => wholly(repeatsEventSlices(traces)))).toBe(true);
    expect(both(mixed, (traces) => wholly(repeatsEventSlices(traces)))).toBe(false);
  });

  it("say that the cases are visitors who come back", () => {
    const next = random(83), visitors = logOf(40, () => { let time = start; return Array.from({ length: 6 }, () => { time += (3 + Math.floor(next() * 5)) * DAY; return [0, 1, 2].map((step) => ({ step, time: zulu(time += (1 + Math.floor(next() * 3)) * 60_000) })); }).flat(); });
    expect(both(visitors, (traces) => wholly(burstSlices(traces, null)))).toMatchObject({ bursts: 240 });
    // Two cases of one name are one visitor's.
    const named = visitors.map((own, index) => ({ ...own, case_id: `C${index >> 1}` }));
    both(named, (traces) => wholly(burstSlices(traces, null)));
    expect(both(logOf(400, (index) => [0, 1, 2, 3].map((step) => ({ step, time: zulu(start + index * HOUR + step * DAY) }))), (traces) => wholly(burstSlices(traces, null)))).toBeNull();
  });
});

describe("work shared by what asks for it", () => {
  it("lets go of what it was worked out with once it is done", () => {
    let runs = 0;
    const key = {}, shared = sharedSlices<string>(), work = function* () { runs++; yield; return "answer"; };
    const first = shared(key, [], work), second = shared(key, [], work);
    first.next();
    expect(wholly(second)).toBe("answer");
    expect(first.next()).toEqual({ done: true, value: "answer" });
    expect(wholly(shared(key, [], work))).toBe("answer");
    expect(runs).toBe(1);
  });
});
