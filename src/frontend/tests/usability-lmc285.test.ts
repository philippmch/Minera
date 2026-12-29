// Round LM-C284: a column of dates something ran out on, ranges in the middle of a number, who is spared by a longer wait, and codes written in digits.
import { describe, expect, it } from "vitest";
import { saysHowItEnded } from "../src/case-columns";
import { reasonsText } from "../src/compare";
import { personNamed } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { mainlyFrom } from "../src/share-changes";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** What is found out about a log, `whole` the one it was filtered from. */
function foundIn(names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, whole: whole && wholly(casesOfLogSlices(whole, names)), working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces, whole)));

const until = (names: readonly string[], cases: readonly { steps: readonly (readonly [string, number, string?])[]; more: Record<string, string> }[], end: number) =>
  cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

/** Around `middle`, now and then far longer, as waits are. */
const wait = (middle: number, luck: () => number, wide = 0.4) => middle * Math.exp(wide * Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()));
type Made = { steps: [string, number, string?][]; more: Record<string, string> };


describe("round LM-C285: which columns are steps and who did them", () => {
  const day = (at: number) => `2025-${String(1 + at % 9).padStart(2, "0")}-1${at % 7} 09:00`;
  const steps = (name: string) => milestoneColumns(["Absence", "Constatée", "Reçue", name, "Refusée"], Array.from({ length: 60 }, (_, at) => [`A${100 + at}`, day(at), day(at + 1), at % 5 ? day(at + 2) : "", at % 5 ? "" : day(at + 3)]))!.dates.filter(({ step }) => step).map(({ name }) => name);
  it("“Validée” was done", () => { for (const name of ["Validée", "Validé le", "Validated", "Validado", "Validiert"]) expect(steps(name), name).toContain(name); });
  it("“Valid until” is ahead", () => { for (const name of ["Valid until", "Valid to", "Gültig bis"]) expect(steps(name), name).not.toContain(name); });
  it("a volunteer is a person", () => { for (const name of ["Volunteer", "Bénévole", "Ehrenamtliche", "Vrijwilliger"]) expect(personNamed(name), name).toBe(true); });
});

describe("round LM-C285: a column of outcomes", () => {
  const NAMES = ["Arrived", "Started", "Finished"];
  const made = (label: string, other = "Taken home untouched") => {
    const luck = dice(91), cases: Made[] = [];
    for (let id = 0; id < 2400; id++) {
      const who = ["Marek", "Lotte", "Femi", "Ines"][Math.floor(4 * luck())], venue = ["Library", "Hall"][Math.floor(2 * luck())], start = START + luck() * 300 * DAY, left = luck() < 0.06, steps: Made["steps"] = [["Arrived", start]];
      if (!left) steps.push(["Started", start + wait(0.4, luck) * HOUR], ["Finished", start + HOUR + wait(0.8, luck) * HOUR]);
      const outcome = left ? other : luck() < (who === "Marek" ? 0.47 : 0.17) ? "Not repaired" : "Repaired";
      cases.push({ steps, more: { Volunteer: who, Venue: venue, [label]: outcome } });
    }
    return report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1)));
  };
  it("is told though some cases end earlier for it", () => {
    for (const label of ["Outcome", "Status"]) expect(made(label).join("\n"), label).toMatch(new RegExp(`4\\d% of the cases with Volunteer “Marek” have ${label} “Not repaired”, 1\\d% of the others`));
  });
  it("and those cases do not stop early", () => {
    expect(made("Outcome").join("\n")).not.toMatch(/stop at a step/);
    expect(made("Status").join("\n")).toMatch(/stop at a step/);
    expect(made("Outcome", "Pending").join("\n")).toMatch(/stop at a step/);
  });
  it("is one by its name, unlike a status or a reason", () => {
    for (const name of ["Outcome", "Test result", "Ergebnis", "Résultat"]) expect(saysHowItEnded(name), name).toBe(true);
    for (const name of ["Status", "State", "Outcome reason", "Result date"]) expect(saysHowItEnded(name), name).toBe(false);
  });
});

describe("round LM-C285: a range of a number that waits longer", () => {
  const NAMES = ["Noted", "Called", "Excused"];
  const made = (days: (km: number) => number) => {
    const luck = dice(95), cases: Made[] = [];
    for (let id = 0; id < 5000; id++) {
      const km = Math.round(10 * Math.min(40, wait(9, luck, 0.7))) / 10, start = START + luck() * 300 * DAY, called = start + wait(days(km), luck) * DAY;
      cases.push({ steps: [["Noted", start], ["Called", called], ["Excused", called + wait(3, luck) * DAY]], more: { "Distance (km)": String(km), Kind: ["A", "B"][Math.floor(2 * luck())] } });
    }
    return report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => /Distance/.test(line)).join("\n");
  };
  it("has both its ends", () => { const lines = made((km) => km >= 8 && km < 15 ? 4 : 1); expect(lines).toMatch(/Distance(?: \(km\))? in 8 – 1(?:5|4\.\d)/); expect(lines).not.toMatch(/of (?:8|12) or more/); });
  it("or one, where it goes on to the last", () => { const lines = made((km) => km >= 8 ? 4 : 1); expect(lines).toMatch(/Distance(?: \(km\))? (?:of 8 or more|under 8)/); expect(lines).not.toMatch(/Distance(?: \(km\))? in 8/); });
});

describe("round LM-C285: a wait that got longer near the end of the log", () => {
  const NAMES = ["Requested", "Read", "Checked", "Queried", "Billed"], KINDS = ["Heat", "Water", "Power", "Gas"];
  const made = (spared: string, asking = 4) => {
    const luck = dice(101), cases: Made[] = [], from = Date.UTC(2025, 9, 15);
    for (let id = 0; id < 5000; id++) {
      const kind = KINDS[Math.floor(4 * luck())], start = START + (28 + luck() * 300) * DAY, read = start + wait(11, luck) * DAY, checked = read + wait(1, luck) * DAY, asked = luck() < 0.13, before = asked ? checked + wait(asking, luck) * DAY : checked;
      const steps: Made["steps"] = [["Requested", start], ["Read", read], ["Checked", checked]]; if (asked) steps.push(["Queried", before]);
      steps.push(["Billed", before + wait(before >= from && kind !== spared ? 34 : 9, luck) * DAY]); cases.push({ steps, more: { Kind: kind } });
    }
    return report(NAMES, until(NAMES, cases, Date.UTC(2025, 11, 18))).filter((line) => /^Since Oct.*typically spend/.test(line));
  };
  it("is told of the way most take, with how long it is now", () => {
    const [line] = made("nobody"), days = Number(/typically spend (\d+(?:\.\d)?) days between “Checked” and “Billed”, (?:8|9)(?:\.\d)? days before/.exec(line)?.[1]);
    expect(days).toBeGreaterThan(26); expect(line).not.toMatch(/still spend/);
  });
  it("and whom it spares", () => expect(made("Power")[0]).toMatch(/“Checked” and “Billed”.*Cases with Kind “Power” still spend (?:8|9|10)(?:\.\d)? days there\./));
  it("though it is the few who are asked something in between that show it", () => expect(made("Power", 20)[0]).toMatch(/between “Checked” and “Billed”/));
});

describe("round LM-C285: what longer cases come from", () => {
  const NAMES = ["Started", "Repaired", "Not repaired"], duration = (seconds: number) => `${seconds} s`;
  it("is one wait before either end", () => {
    const two = [{ from: 0, to: 1, gap: 13 }, { from: 0, to: 2, gap: 7 }];
    expect(reasonsText(two as never, [...NAMES, "Arrived"], duration)).toBe(" They spend 20 s more between “Started” and “Repaired” or “Not repaired”.");
    expect(reasonsText([two[0], { from: 3, to: 0, gap: 7 }] as never, [...NAMES, "Arrived"], duration)).toMatch(/ and 7 s more /);
  });
  it("is the wait in short, unless most comes from what they do more often", () => {
    expect(mainlyFrom("again", "wait", [{ of: 0.3 }] as never, [{ gap: 6 }], 10)).toBe("wait");
    expect(mainlyFrom("again", "wait", [{ of: 0.6 }] as never, [{ gap: 7 }], 10)).toBe("again");
    expect(mainlyFrom("again", "wait", [{ of: 0.3 }] as never, [{ gap: 2 }], 10)).toBe("again");
    expect(mainlyFrom("", "wait", [], [{ gap: 2 }], 10)).toBe("wait"); expect(mainlyFrom("again", "", [{ of: 0.3 }] as never, [], 10)).toBe("again");
  });
  it("names whom the one wait spares", () => {
    const made = (spared: string) => {
      const luck = dice(111), cases: Made[] = [], names = ["Noted", "Called", "Excused"];
      for (let id = 0; id < 3700; id++) {
        const year = ["6e", "5e", "4e", "3e"][Math.floor(4 * luck())], start = START + luck() * 340 * DAY, called = start + wait(start >= Date.UTC(2025, 9, 1) && year !== spared ? 2.6 : 0.9, luck) * DAY;
        cases.push({ steps: [["Noted", start], ["Called", called], ["Excused", called + wait(3, luck, 0.9) * DAY]], more: { Level: year } });
      }
      return report(names, until(names, cases, Date.UTC(2025, 11, 30))).filter((line) => /^Since Oct.*longer/.test(line)).join();
    };
    expect(made("3e")).toMatch(/more between “Noted” and “Called”\. .*Cases with Level “3e” still spend (?:2\d hours|1 day|\d+(?:\.\d)? (?:hours|days?)) there\./);
    expect(made("nobody")).toMatch(/more between “Noted” and “Called”/); expect(made("nobody")).not.toMatch(/still spend/);
  });
});
