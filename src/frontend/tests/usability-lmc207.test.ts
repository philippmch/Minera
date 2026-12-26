// Round LM-C207: a cost that is what the steps came to explains none of them, a price that only goes with a count is no finding, what a value is by itself is no news, and Resources holds people against each other at one count.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { amountKind } from "../src/case-amounts";
import { countsWork, pricedBySize } from "../src/case-counts";
import { plainText } from "../src/log-parts";
import { numberStandOutSlices } from "../src/numbers-by-value";
import { outcomeStandOutSlices } from "../src/outcomes";
import { guessCsvRoles, personNamed } from "../src/csv-column-guess";
import { logCasesSlices } from "../src/over-time";
import { otherEndSlices } from "../src/other-ends";
import { runningCaseSlices } from "../src/case-target";
import { casesOfLogSlices } from "../src/flat-cases";
import { caseEndingSlices } from "../src/open-cases";
import { paidForSteps } from "../src/paid-for";
import { stepDurationStandOuts } from "../src/path-reasons";
import { resourceWaitSlices } from "../src/resource-waits";
import { wholly } from "../src/slices";
import { paceWords, sameWords } from "../src/step-pace";
import { slowHandsLines } from "../src/week-times";
import type { Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const pick = <T,>(values: readonly T[], at: number): T => values[Math.min(values.length - 1, Math.floor(at * values.length))];
const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const hours = (seconds: number) => `${Math.round(seconds / 360) / 10} hours`;
const iso = (time: number) => new Date(time).toISOString();
const trace = (id: string, attributes: Record<string, string>, steps: readonly number[], took: () => number, begin: number) => {
  let time = begin;
  return { case_id: id, attributes, events: steps.map((activity) => ({ activity, timestamp: iso(time += took() * HOUR), attributes: {} })) };
};

describe("what a case cost", () => {
  const names = ["Received", "Part ordered", "Repaired", "Second repair", "Paid"];
  /** Repairs: a part and a second repair each take time and money. */
  const repairs = (column: string): Trace[] => {
    const roll = dice(207);
    return Array.from({ length: 1500 }, (_, index) => {
      const part = roll() < 0.4, again = roll() < 0.2, cost = Math.round((90 + (part ? 120 : 0) + (again ? 80 : 0)) * (0.85 + 0.35 * roll()));
      return trace(`R${index}`, { [column]: String(cost), Brand: pick(["Alba", "Nordex", "Vento"], roll()) }, [0, ...(part ? [1] : []), 2, ...(again ? [3] : []), 4], () => 5 + 20 * roll(), START + index * HOUR);
    }) as unknown as Trace[];
  };
  /** Orders whose cost decides who approves them, the larger ones twice; some are changed on the way, whatever they cost. */
  const orders = (): Trace[] => {
    const roll = dice(31);
    return Array.from({ length: 1500 }, (_, index) => {
      const cost = Math.round(100 * Math.exp(5 * roll()));
      return trace(`O${index}`, { Cost: String(cost) }, [0, ...(roll() < 0.2 ? [3] : []), ...(cost >= 1000 ? [1] : []), ...(cost >= 5000 ? [2] : []), 4], () => 5 + 20 * roll(), START + index * HOUR);
    }) as unknown as Trace[];
  };
  const paid = (traces: readonly Trace[], key = "Cost") => paidForSteps(traces, { level: "case", key });

  it("is told by its numbers to be what the steps came to, or what decides which are taken", () => {
    expect(paid(repairs("Cost"))).toBe(true);
    expect(paid(repairs("Reparaturkosten"), "Reparaturkosten")).toBe(true);
    expect(paid(orders())).toBe(false);
    // Known before, and no cost at all.
    expect(["Estimated cost", "Order value"].map((key) => paid(repairs(key), key))).toEqual([false, false]);
  });
  it("explains neither the steps nor how long they take, and is told to be higher with them", () => {
    const traces = repairs("Cost"), columns = attributeBreakdowns(traces);
    expect(wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, names, null)), columns))).toEqual([]);
    expect(durationStandOuts(traces, columns, names).filter(({ key }) => key === "Cost")).toEqual([]);
    expect(wholly(numberStandOutSlices(traces, columns, names)).map(({ name, label, adds }) => `${name}: ${label}, ${adds?.map(({ name }) => name).join(", ")}`)).toEqual(["Cost: going through “Part ordered”, Part ordered, Second repair"]);
  });
  it("still says from which cost on an order is approved", () => {
    const traces = orders(), found = wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, ["Ordered", "Approved", "Approved by director", "Changed", "Paid"], null)), attributeBreakdowns(traces)));
    expect(found.filter(({ key, limit }) => key === "Cost" && limit).map(({ step }) => step).sort()).toEqual([1, 2]);
  });
  it("is told once where two steps are those of the same cases", () => {
    const traces = repairs("Cost").map((one) => ({ ...one, events: one.events.flatMap((event) => event.activity === 1 ? [event, { ...event, activity: 5 }] : [event]) }));
    expect(wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), [...names, "Part arrived"])).filter(({ label }) => /Part/u.test(label))).toHaveLength(1);
  });
});

describe("a price that goes with how much there is to do", () => {
  const roll = dice(77), known = Array.from({ length: 1200 }, () => { const pallets = 1 + Math.floor(30 * roll()); return { pallets, value: Math.round(pallets * (1000 + 6000 * roll())) }; });
  const traces = known.map(({ pallets, value }, index) => trace(`L${index}`, { Pallets: String(pallets), "Goods value": String(value) }, [0, 1], () => 1, START + index * HOUR)) as unknown as Trace[];
  const columns = attributeBreakdowns(traces), values = columns.find(({ key }) => key === "Goods value")!, item = { key: "Goods value", level: "case" as const, row: values.values[0] };
  it("is no reason of its own, and is one where it is the price that counts", () => {
    expect(values.values[0].band).toBeTruthy();
    expect(pricedBySize(traces, columns, known.map(({ pallets }) => 100 + 5 * pallets + 20 * roll()))(item)).toBe(true);
    expect(pricedBySize(traces, columns, known.map(({ value }) => (values.values[0].band!.max! > value ? 50 : 100) + 5 * roll()))(item)).toBe(false);
  });
});

describe("what a value is by itself", () => {
  it("is no news: a horse weighs more than a dog, but that one farm's dogs do is", () => {
    const roll = dice(5), names = ["Checked in", "Seen"], traces = Array.from({ length: 1500 }, (_, index) => {
      const horse = roll() < 0.2, farm = pick(["Hill", "Lake", "Mill"], roll());
      return trace(`V${index}`, { Species: horse ? "Horse" : "Dog", Farm: farm, "Weight (kg)": ((horse ? 480 + 80 * roll() : (10 + 25 * roll()) * (farm === "Hill" ? 1.6 : 1))).toFixed(1) }, [0, 1], () => 1 + roll(), START + index * HOUR);
    }) as unknown as Trace[];
    const labels = wholly(numberStandOutSlices(traces, attributeBreakdowns(traces), names)).map(({ label }) => label);
    expect(labels.filter((label) => /Species/u.test(label))).toEqual([]);
    expect(labels.some((label) => /Farm “Hill”/u.test(label))).toBe(true);
  });
});

describe("how many there are", () => {
  it("is known by its English names too", () => {
    expect(["Number of pages", "num_items", "No. of boxes", "number_of_lines", "Line count", "Documents", "numDocuments"].filter((label) => !countsWork(label))).toEqual([]);
    expect(["Number", "Order number", "Line number", "Document", "Number of days", "Payment no", "Count of type id"].filter(countsWork)).toEqual([]);
    expect(["num_items", "Number of pages"].map((of) => paceWords({ of, each: 540, besides: 0, usual: 13 }, hours))).toEqual(["0.2 hours for each of the items", "0.2 hours for each of the pages"]);
  });
});

describe("amounts of money", () => {
  it("are known by their names in more languages, and total pallets are none", () => {
    expect(["Oneri (€)", "Valore", "Preço", "Koszt", "Värde (SEK)", "Hinta", "Fiyat", "价格", "注文金額", "EUR", "Loyer", "Miete", "Order total", "Total sales", "Total (EUR)", "Total", "Deal size"].filter((label) => amountKind(label) !== 2)).toEqual([]);
    expect(["Total pallets", "Total items", "Total quantity", "Salário (R$)", "Monatslohn", "Sample size"].map(amountKind)).toEqual([0, 0, 1, null, null, 0]);
  });
});

describe("who did a step", () => {
  it("is known by the trades of more languages, an office or what only has to do with people is not", () => {
    expect(["Istruttore", "Magazziniere", "Redatto da", "Preso in carico da", "Motorista", "Enfermeiro", "Livreur", "Schweißer", "Schichtleiter", "Kierowca", "Lekarz", "Säljare", "Förare", "Şoför", "Danışman", "Shift leader", "Welder name"].filter((name) => !personNamed(name))).toEqual([]);
    expect(["Studio tecnico", "Servicio técnico", "Driver type", "Doctor visit", "Manager approval required", "Perito richiesto", "Courier"].filter(personNamed)).toEqual([]);
  });
  it("is the officer of a building permit, not the applicant's architects, who are the same for all its steps", () => {
    const roll = dice(12), rows = Array.from({ length: 60 }, (_, at) => { const office = pick(["Studio Riva", "Arch. Conti", "Ing. Ferri"], roll()); return ["Domanda presentata", "Istruttoria tecnica", "Permesso rilasciato"].map((step, turn) => [`PE/${100 + at}`, step, `${String(1 + at % 27).padStart(2, "0")}/0${turn + 1}/2026 09:${10 + at % 50}`, turn === 0 ? "Sportello" : pick(["Bianchi", "Rossi", "Greco"], roll()), office]); }).flat();
    expect(guessCsvRoles(["Numero pratica", "Fase", "Data e ora", "Istruttore", "Studio tecnico"], rows)).toMatchObject({ caseColumn: "Numero pratica", activityColumn: "Fase", timestampColumn: "Data e ora", resourceColumn: "Istruttore" });
  });
});

describe("people at a step", () => {
  it("are held against each other at one count in Resources too", () => {
    const roll = dice(9), names = ["Asked", "Checked"], people = ["Web", "Bruna", "Caio", "Davi", "Elisa", "Fabio"], traces = Array.from({ length: 1500 }, (_, index) => {
      const documents = 4 + Math.floor(18 * roll()), who = pick(people.slice(1), roll()), asked = START + index * 3 * HOUR, begin = asked + (4 + 8 * roll()) * HOUR;
      return { case_id: `M${index}`, attributes: { Documents: String(documents) }, events: [
        { activity: 0, resource: "Web", timestamp: iso(asked), attributes: {} },
        { activity: 1, resource: who, timestamp: iso(begin), lifecycle: "start", attributes: { "org:resource": who } },
        { activity: 1, resource: who, timestamp: iso(begin + documents * (who === "Bruna" ? 1.5 : 1) * 0.15 * (0.8 + 0.4 * roll()) * HOUR), lifecycle: "complete", attributes: { "org:resource": who } }] };
    }) as unknown as Trace[];
    const waits = wholly(resourceWaitSlices(wholly(logCasesSlices(traces, names, null)), calendarSeconds))!;
    const lines = slowHandsLines(waits.slow, [], people, names, hours, stepDurationStandOuts(traces, names, { kind: "lifecycle" })).map(plainText);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^“Checked” typically takes longer with Bruna \([\d.]+ hours\) than with the others who do it \([\d.]+ hours\), at the same number of Documents \(\d+\)\.$/u);
  });
  it("and the count is called a number where its name does not say so", () => {
    expect(["pallets", "Anzahl Teile", "Number of pages", "Gross", "Weight (kg)", "Qtd. documentos"].map((of) => sameWords({ of, usual: 9 }))).toEqual([", at the same number of pallets (9)", ", at the same Anzahl Teile (9)", ", at the same Number of pages (9)", ", at the same Gross (9)", ", at the same Weight (9 kg)", ", at the same Qtd. documentos (9)"]);
    expect(paceWords({ of: "Qtd. documentos", each: 540, besides: 0, usual: 13 }, hours)).toBe("0.2 hours for each of the documentos");
  });
});

describe("cases that are over at a step the others go on from", () => {
  const names = ["Received", "Repaired", "Not worth repairing", "Handed back", "Paid"];
  /** One in seven repairs is not worth it and ends once handed back; `left` of the others are never paid. */
  const repairs = (left: number): Trace[] => {
    const roll = dice(77);
    return Array.from({ length: 1400 }, (_, index) => {
      const worth = index % 7 !== 0, unpaid = worth && index % 100 < left;
      return trace(`R${index}`, {}, [0, worth ? 1 : 2, 3, ...(worth && !unpaid ? [4] : [])], () => 5 + 20 * roll(), START + index * HOUR);
    }) as unknown as Trace[];
  };
  const stopsOf = (traces: Trace[]) => wholly(caseEndingSlices(traces, names)).stopped?.ids ?? [];
  const over = (index: number) => index % 7 === 0;
  it("do not stop early, those of the usual kind still do", () => {
    const stops = stopsOf(repairs(6)).map((id) => Number(id.slice(1)));
    expect(stops.length).toBeGreaterThan(60);
    expect(stops.filter(over)).toEqual([]);
    expect(stopsOf(repairs(0))).toEqual([]);
  });
  it("count as finished against a target too", () => {
    const traces = repairs(6), running = wholly(runningCaseSlices(wholly(casesOfLogSlices(traces, names))));
    expect([...running].filter((state, index) => state && over(index))).toEqual([]);
    expect([...running].filter(Boolean).length).toBeGreaterThan(60);
  });
  it("nor do those that took the same steps in another order", () => {
    const roll = dice(8), traces = Array.from({ length: 1200 }, (_, index) => trace(`O${index}`, {}, index % 5 ? [0, 1, 3, 4] : [0, 1, 4, 3], () => 5 + 20 * roll(), START + index * HOUR)) as unknown as Trace[];
    expect(stopsOf(traces)).toEqual([]);
  });
  it("are not told apart where most cases leave off along the way", () => {
    /** `gone` cases leave off after the first step; 20 are over at "Handed back", 40 are paid after it. */
    const over = (gone: number) => {
      const paths = [...Array(gone).fill([0]), ...Array(20).fill([0, 2, 3]), ...Array(40).fill([0, 1, 3, 4])] as number[][], count = (of: (path: number[]) => number[]) => names.map((_, step) => paths.filter((path) => of(path).includes(step)).length);
      return wholly(otherEndSlices({ cases: paths.length, names, length: (index) => paths[index].length, step: (index, at) => paths[index][at] }, paths.map((path) => path.at(-1)!), count((path) => [path.at(-1)!]), count((path) => path), [0, 0, 0, 0, 1], () => true));
    };
    expect(over(5)?.reduce((sum, one) => sum + one, 0)).toBe(20);
    expect(over(60)).toBeNull();
  });
  it("unless no step before says so", () => {
    const roll = dice(5), traces = Array.from({ length: 1400 }, (_, index) => trace(`Q${index}`, {}, [0, roll() < 0.5 ? 1 : 2, 3, ...(roll() < 0.8 ? [4] : [])], () => 5 + 20 * roll(), START + index * HOUR)) as unknown as Trace[];
    expect(stopsOf(traces).length).toBeGreaterThan(200);
  });
});
