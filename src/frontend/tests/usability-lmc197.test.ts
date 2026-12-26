// Round LM-C197: a yes/no column is nobody who did a step, numbers have their units where they are added up and in the sheets, a change of
// one kind of cases that is known to be slower is dated, what "Yes" goes with is told of the "Yes", and a slight finding makes room.
import { describe, expect, it } from "vitest";
import { guessCsvRoles } from "../src/csv-column-guess";
import { slightInShort, type EndBoard } from "../src/how-they-end";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { namedWithUnit, sheetWithUnits, withUnits } from "../src/unit-words";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
interface Made { attributes: Record<string, string>; start: number; /** Steps and the hours since the one before. */ steps: readonly (readonly [string, number])[] }
/** What "In short" and the report's findings say of such cases. */
function findingsOf(cases: readonly Made[]) {
  const names = [...new Set(cases.flatMap(({ steps }) => steps.map(([name]) => name)))], variants = new Map<string, number>();
  const traces = cases.map(({ attributes, start, steps }, index) => {
    let at = start;
    const events = steps.map(([name, hours]) => ({ activity: names.indexOf(name), resource: null, timestamp: new Date(at += Math.round(hours * 3_600_000)).toISOString(), attributes: {} })), path = events.map(({ activity }) => activity).join(",");
    variants.set(path, (variants.get(path) ?? 0) + 1);
    return { case_id: `C${index}`, attributes, events } as unknown as Trace;
  });
  const count = (test: (steps: Made["steps"], name: string) => number) => names.map((name) => cases.reduce((sum, { steps }) => sum + test(steps, name), 0));
  const all = count((steps, name) => steps.filter(([own]) => own === name).length), starts = count((steps, name) => Number(steps[0][0] === name)), ends = count((steps, name) => Number(steps[steps.length - 1][0] === name));
  const data = {
    dataset: "made.csv", trace_count: cases.length, event_count: all.reduce((sum, own) => sum + own, 0), edges: [], traces, resources: { resources: [] },
    activities: names.map((name, step) => ({ name, count: all[step], start_count: starts[step], end_count: ends[step], rework_cases: 0 })),
    variants: [...variants].sort((a, b) => b[1] - a[1]).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })),
  } as unknown as MineraExport;
  const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return { findings, lines: inShort(findings).shown.map(({ text }) => withUnits(plainText(text))) };
}

describe("round LM-C197: a yes/no column named for a person", () => {
  const rowsOf = (person: string, answers: readonly string[], who: readonly string[]) => ({
    names: ["Pratica", "Fase", "Data", person, "Liquidatore"],
    rows: Array.from({ length: 40 }, (_, index) => ["Denuncia", "Perizia", "Offerta", "Chiusura"].map((step, at) => [`SX-${900 + index}`, step, `2026-0${1 + index % 6}-1${at} 09:${10 + index % 50}`, answers[index % 3 ? 1 : 0], who[(index + at) % who.length]])).flat(),
  });
  it("says whether there was one, not who did the steps", () => {
    const { names, rows } = rowsOf("Con perito", ["sì", "no"], ["Rossi", "Bianchi", "Esposito"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Pratica", activityColumn: "Fase", timestampColumn: "Data", resourceColumn: "Liquidatore" });
  });
  it("is who did them where it holds names", () => {
    const { names, rows } = rowsOf("Con perito", ["sì", "no"], ["Rossi", "Bianchi", "Esposito"]);
    const named = rows.map((row, at) => [...row.slice(0, 3), ["Rossi", "Bianchi", "Esposito"][at % 3]]);
    expect(guessCsvRoles([...names.slice(0, 3), "Perito"], named)).toMatchObject({ resourceColumn: "Perito" });
    expect(guessCsvRoles([...names.slice(0, 3), "Perito"], rows.map((row) => row.slice(0, 4))).resourceColumn).toBeUndefined();
  });
  it("leaves the vet, the clerk and the linguist to be found beside it", () => {
    for (const person of ["Vet", "Impiegato", "Linguist", "Fee earner", "Cellar hand"]) {
      const { names, rows } = rowsOf("Owner present", ["yes", "no"], ["Kim", "Ola", "Ruth"]);
      expect(guessCsvRoles([...names.slice(0, 4), person], rows).resourceColumn).toBe(person);
    }
  });
});

describe("round LM-C197: numbers with their units", () => {
  it("has the unit beside what a column adds up to", () => {
    const said = (label: string) => { const { name, say } = namedWithUnit(label); return `${name}: ${say("17,508")} in all`; };
    expect(["weight_kg", "Warenwert in EUR", "Importo stimato €", "Budget k€", "Distance (km)", "Quantity", "km"].map(said)).toEqual([
      "weight: 17,508 kg in all", "Warenwert: 17,508 EUR in all", "Importo stimato: €17,508 in all", "Budget: 17,508 k€ in all", "Distance: 17,508 km in all", "Quantity: 17,508 in all", "km: 17,508 in all",
    ]);
    expect(namedWithUnit("weight_kg").say("–")).toBe("–");
  });
  it("has it in the words of a filter, and for speeds, areas and temperatures", () => {
    for (const [told, shown] of [
      ["weight_kg between 5 and 10", "weight between 5 and 10 kg"], ["weight_kg at least 5", "weight at least 5 kg"], ["Wind speed (m/s) of 11 or more", "Wind speed of 11 m/s or more"],
      ["Floor area m2 of 400 or more", "Floor area of 400 m² or more"], ["Hold_sec of 30 or more", "Hold of 30 sec or more"], ["Temp °C under 5", "Temp under 5 °C"], ["Downtime_h under 40", "Downtime under 40 h"],
    ]) expect(withUnits(told)).toBe(shown);
  });
  it("has it in the cells of a sheet of findings, whose numbers stay numbers", () => {
    const sheet = sheetWithUnits({ name: "Findings", columns: [], rows: [["Distance (km) of 12 or more", 481, null]] } as never);
    expect(Array.from(sheet.rows as Iterable<unknown>)).toEqual([["Distance of 12 km or more", 481, null]]);
  });
});

describe("round LM-C197: a kind of cases known to wait longer", () => {
  /** Claims of four provinces, nearly half of them with an expert; those of Naples wait longer for one since July. */
  const claims = (later: number, seed = 1) => {
    const next = dice(seed), wait = (hours: number) => hours * -Math.log(1 - 0.999 * next()), one = (of: readonly string[]) => of[Math.floor(next() * of.length)];
    return Array.from({ length: 2000 }, (_, index): Made => {
      const start = Date.UTC(2026, 1, 2, 8) + index / 2000 * 300 * 86_400_000, province = one(["Milano", "Napoli", "Torino", "Bari"]), expert = next() < 0.45, papers = next() < (expert ? 0.5 : 0.15);
      return { attributes: { Tipo: one(["Auto", "Casa", "Infortuni"]), Provincia: province }, start, steps: [
        ["Denuncia", 0], ["Apertura", wait(20)], ...(papers ? [["Integrazione", wait(90)] as const] : []),
        ...(expert ? [["Perizia", wait(province === "Napoli" && start >= Date.UTC(2026, 6, 1) ? later : 80)] as const] : []), ["Offerta", wait(30)], ["Liquidazione", wait(120)],
      ] };
    });
  };
  it("is said to do so since when", () => {
    const { lines } = findingsOf(claims(200, 7));
    expect(lines.filter((line) => /^Since Jul 2026 cases with Provincia “Napoli” typically spend .* between “Apertura” and “Perizia”, .* before\./.test(line))).toHaveLength(1);
  });
  it("is not where it does not", () => {
    expect(findingsOf(claims(80)).lines.filter((line) => line.startsWith("Since"))).toEqual([]);
  });
});

describe("round LM-C197: a column of yes and no", () => {
  /** Callers who give up: `share` of those with "Yes", and `others` of the rest. */
  const calls = (yes: number, share: number, others: number) => {
    const next = dice(11);
    return Array.from({ length: 3000 }, (_, index): Made => {
      const vip = next() < yes, gone = next() < (vip ? share : others);
      return { attributes: { VIP: vip ? "Yes" : "No" }, start: Date.UTC(2026, 0, 5, 8) + index * 5_400_000, steps: [["Call received", 0], gone ? ["Abandoned", 0.05 + next() * 0.05] : ["Answered", 0.05 + next() * 0.05], ...(gone ? [] : [["Call ended", 0.1 + next() * 0.1] as const])] };
    });
  };
  it("is told by the few with Yes", () => {
    const told = findingsOf(calls(0.12, 0.02, 0.2)).findings.outcomes ?? [];
    expect(told.length).toBeGreaterThan(0);
    for (const item of told) { expect(item.label).toBe("VIP “Yes”"); expect(item.cases).toBeLessThan(item.others); }
  });
  it("is told by the No where these are the few", () => {
    expect((findingsOf(calls(0.88, 0.02, 0.2)).findings.outcomes ?? []).map(({ label }) => label)).toEqual(["VIP “No”"]);
  });
});

describe("round LM-C197: the first lines of a log", () => {
  const board = (own: number, others: number) => ({ told: [[0, 0]], values: [{ cases: [own, 100 - own], over: 100, others: { cases: [others * 9, 900 - others * 9], over: 900 } }] }) as unknown as EndBoard;
  it("tell of how one courier's deliveries end only where that is far from the others'", () => {
    expect(slightInShort(board(77, 69))).toEqual([false, true]);
    expect(slightInShort(board(52, 69))).toEqual([false, false]);
    // Two points and eight are few, but four times as many.
    expect(slightInShort(board(8, 2))).toEqual([false, false]);
  });
});
