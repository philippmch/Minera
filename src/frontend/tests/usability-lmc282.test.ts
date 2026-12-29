// Round LM-C282: steps done on a day the case names, what comes of steps shortly before that day, thousands written with a point alone, refused loads
// beside invoices still to be paid, and findings that said one thing in place of another.
import { describe, expect, it } from "vitest";
import { chosenAmount } from "../src/case-amounts";
import { amountsText, fileWithPlainAmounts, readAmounts } from "../src/csv-amounts";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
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

const shortOf = (names: readonly string[], traces: readonly Trace[]) => inShort(foundIn(names, traces)).shown.map(({ text }) => plainText(text));

describe("round LM-C282: steps done on the day the case names", () => {
  const NAMES = ["Order placed", "Tickets sent", "Refund requested", "Refund paid", "Refund refused", "Tickets scanned"], end = Date.UTC(2025, 11, 12);
  /** `late`: the part of the refunds asked for less than a week before the performance that are refused; `onTheDay`: scanned on that evening, and not a week after sending. */
  const orders = (late: number, onTheDay = true) => {
    const luck = dice(31), cases = [];
    for (let id = 0; id < 3000; id++) {
      const ordered = START + luck() * 320 * DAY, evening = Math.floor((ordered + (6 + 60 * luck()) * DAY) / DAY) * DAY + 19 * HOUR, sent = ordered + (2 + 20 * luck()) * HOUR, steps: [string, number, string?][] = [["Order placed", ordered], ["Tickets sent", sent]];
      if (luck() < 0.25) {
        const asked = sent + luck() * (evening - 20 * HOUR - sent), refused = luck() < (evening - asked < 7 * DAY ? late : 0.1);
        steps.push(["Refund requested", asked], [refused ? "Refund refused" : "Refund paid", asked + (1 + 10 * luck()) * HOUR]);
      } else steps.push(["Tickets scanned", (onTheDay ? evening : sent + 7 * DAY) - HOUR * luck(), id % 2 ? "Gate 1" : "Gate 2"]);
      cases.push({ steps, more: { "Performance date": iso(evening).slice(0, 10) } });
    }
    return until(NAMES, cases, end);
  };
  const lines = report(NAMES, orders(0.7)), day = /^“Tickets scanned” waits for the “Performance date” of each case: typically \d+(\.\d)? days, \d\d% of all the time between steps\.$/;
  it("are told to wait for that day", () => expect(lines.some((line) => day.test(line))).toBe(true));
  it("in the first lines too", () => expect(shortOf(NAMES, orders(0.1)).some((line) => day.test(line))).toBe(true));
  it("and not for whoever stands at the gate", () => { expect(lines.some((line) => /goes by waiting for the “Performance date”/.test(line))).toBe(true); expect(lines.some((line) => /waiting for (?:“)?Gate/.test(line))).toBe(false); });
  it("nor is the date's month why some cases take longer", () => expect(lines.filter((line) => /^(?:Cases with )?Performance date in /.test(line) && /typically/.test(line))).toEqual([]));
  it("but only where it is that day", () => expect(report(NAMES, orders(0.1, false)).some((line) => /waits for the/.test(line))).toBe(false));
  it("tell what comes of refunds asked for shortly before it", () => expect(lines.some((line) => /^[67]\d% of the cases with “Refund requested” less than 7 days before their “Performance date” (?:go on to|end with) “Refund refused”, (?:9|1\d)% of those where it comes earlier\.$/.test(line))).toBe(true));
  it("and nothing where that is all the same", () => expect(report(NAMES, orders(0.1)).some((line) => /days before their/.test(line))).toBe(false));
});

describe("round LM-C282: thousands with a point alone", () => {
  const read = async (text: string) => { const file = await fileWithPlainAmounts(new File([text], "liste.csv"), text, false); return { text: file && await file.text(), columns: readAmounts(file) }; };
  const table = (head: string, ...rows: string[]) => [head, ...rows].join("\n") + "\n";
  it("are read beside smaller numbers without one, in the file's other columns too", async () => {
    const { text, columns } = await read(table("Schein;Brutto (kg);Netto (kg)", "a;16.100;7.720", "b;9.880;1.880", "c;2.320;160", "d;10.580;2.180"));
    expect(text).toBe(table("Schein;Brutto (kg);Netto (kg)", "a;16100;7720", "b;9880;1880", "c;2320;160", "d;10580;2180"));
    expect(amountsText(columns)).toContain("“Brutto (kg)” (written “16.100”) and “Netto (kg)” (written “7.720”) are read as numbers");
  });
  it("and beside decimal commas", async () => expect((await read(table("Id;Menge;Preis", "a;1.250;3,50", "b;5.221;4,25"))).text).toBe(table("Id;Menge;Preis", "a;1250;3,50", "b;5221;4,25")));
  it("but not where three digits may be a fraction", async () => {
    expect((await read(table("Id;Lat", "a;40.857", "b;40.8", "c;41.223", "d;42", "e;40.117"))).text).toBeNull();
    expect((await read(table("Id;Wert", "a;1.234", "b;5.221", "c;7.112", "d;2.125"))).text).toBeNull();
    expect((await read(table("Id;Wert", "a;1.234", "b;5.221", "c;7.112", "d;55", "e;1720"))).text).toBeNull();
  });
});

describe("round LM-C282: a weighbridge", () => {
  const NAMES = ["Weighed in", "Turned away", "Unloaded", "Weighed out", "Paid"], end = Date.UTC(2025, 11, 12);
  const loads = () => {
    const luck = dice(37), cases = [];
    for (let id = 0; id < 3000; id++) {
      const at = START + luck() * 338 * DAY, home = luck() < 0.4, tare = home ? 2000 : 8000, net = Math.round((home ? 100 : 1500) * (0.5 + luck())), steps: [string, number][] = [["Weighed in", at]];
      if (luck() < (home ? 0.2 : 0.02)) steps.push(["Turned away", at + 6 * 60_000]);
      // Companies pay by invoice: who came in the last weeks has not paid yet.
      else steps.push(["Unloaded", at + 10 * 60_000], ["Weighed out", at + 20 * 60_000], ["Paid", at + 25 * 60_000 + (home ? 0 : (20 + 60 * luck()) * DAY)]);
      cases.push({ steps, more: { Customer: home ? "Private" : id % 3 ? "Company" : "Town", "Gross (kg)": String(tare + net), "Net (kg)": String(net) } });
    }
    return until(NAMES, cases, end);
  };
  const traces = loads(), lines = report(NAMES, traces);
  it("turns private loads away, whatever becomes of the invoices still open", () => expect(lines.some((line) => /^(?:Customer “Private”: )?(?:1[6-9]|2\d)% of the [\d,]*\s?cases (?:with Customer “Private” )?end with “Turned away”, [12]% of the /.test(line))).toBe(true));
  it("has the load without the lorry added up", () => expect(chosenAmount(wholly(casesOfLogSlices(traces, NAMES)).amounts)?.label).toBe("Net (kg)"));
});

describe("round LM-C282: findings that said one thing in place of another", () => {
  it("count a step done before the other and again after it as gone on to", () => {
    const NAMES = ["Opened", "Changed", "Reviewed", "Changes asked", "Merged", "Closed"], luck = dice(41), cases = [];
    for (let id = 0; id < 2400; id++) {
      // In the web shop's repository the first build often fails; in the mobile one changes are made without being asked for; whoever is asked for them makes them, in either.
      const web = id % 2 === 0, steps: string[] = ["Opened"];
      if (luck() < (web ? 0.5 : 0.15)) steps.push("Changed");
      steps.push("Reviewed");
      if (luck() < 0.5) { steps.push("Changes asked"); if (luck() < 0.9) steps.push("Changed"); } else if (!web && luck() < 0.4) steps.push("Changed");
      steps.push(luck() < 0.85 ? "Merged" : "Closed");
      const start = START + luck() * 300 * DAY;
      cases.push({ steps: steps.map((name, at): [string, number] => [name, start + at * (2 + 8 * luck()) * HOUR]).sort((a, b) => a[1] - b[1]).map(([, time], at): [string, number] => [steps[at], time]), more: { Repository: web ? "web" : "mobile" } });
    }
    expect(report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => /that come to “Changes asked”.*“Changed”/.test(line))).toEqual([]);
  });
  it("leave a jury's three days to its days, and not to the day of the week", () => {
    const NAMES = ["Copy handed in", "Marked", "Jury", "Published"], luck = dice(43), cases = [], days = [Date.UTC(2025, 2, 6), Date.UTC(2025, 6, 24), Date.UTC(2025, 9, 23)];
    for (let id = 0; id < 2400; id++) {
      const jury = days[id % 3], late = luck() < 0.04, met = (late ? jury + (4 + Math.floor(luck() * 25)) * DAY : jury) + (9 + 8 * luck()) * HOUR, handed = jury - (30 + 20 * luck()) * DAY;
      cases.push({ steps: [["Copy handed in", handed], ["Marked", handed + (3 + 20 * luck()) * DAY], ["Jury", met], ["Published", met + (20 + 200 * luck()) * HOUR]] as [string, number][], more: {} });
    }
    expect(report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => /“Jury”.*Thursday/.test(line))).toEqual([]);
  });
  it("tell one number that explains it, and not two things that each say a part of it", () => {
    const NAMES = ["Ordered", "Sent", "Refund requested", "Attended"], luck = dice(47), cases = [];
    for (let id = 0; id < 4000; id++) {
      const seats = 1 + Math.floor(luck() * 9), area = ["Balcony", "Stalls", "Circle"][id % 3], price = area === "Balcony" ? 23 : area === "Stalls" ? 60 : 41, start = START + luck() * 300 * DAY;
      cases.push({ steps: [["Ordered", start], ["Sent", start + 9 * HOUR * luck() + HOUR], [luck() < (seats >= 6 ? 0.4 : 0.05) ? "Refund requested" : "Attended", start + (5 + 9 * luck()) * DAY]] as [string, number][], more: { Seats: String(seats), Area: area, "Order total": String(seats * price) } });
    }
    const lines = report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1)));
    expect(lines.some((line) => /Seats/.test(line) && /“Refund requested”/.test(line))).toBe(true);
    expect(lines.filter((line) => /Area “\w+” and Order total/.test(line))).toEqual([]);
  });
});
