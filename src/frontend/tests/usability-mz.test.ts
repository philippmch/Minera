import { describe, expect, it, vi } from "vitest";
import { activitiesAtDetail } from "../src/process-map-detail";
import { ReadingsApart } from "../src/read-apart";
import { edgeKey } from "../src/layout";
import { fileRewrittenInPieces } from "../src/csv-date-time";
import { fileWithStepTexts } from "../src/csv-step-texts";
import type { MineraExport } from "../src/types";
import { variantSteps } from "../src/variant-steps";

// Round MZ: the report's map tries one activity fewer until it fits its page, over every variant of the log each time,
// and a table with steps told in sentences was read into shape twice on its way in.
const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
function log(seed: number): MineraExport {
  const next = random(seed), steps = 3 + Math.floor(next() * 9);
  const variants = Array.from({ length: 40 }, (_, id) => ({ id, count: 1 + Math.floor(next() * 30), activities: Array.from({ length: Math.floor(next() * 9) }, () => Math.floor(next() * steps)) }));
  const counts = Array.from({ length: steps }, () => 0), edges = new Map<string, { source: number; target: number; count: number }>();
  for (const { activities, count } of variants) activities.forEach((id, at) => {
    counts[id] += count;
    if (!at) return;
    const key = edgeKey(activities[at - 1], id), edge = edges.get(key) ?? { source: activities[at - 1], target: id, count: 0 };
    edge.count += count;
    edges.set(key, edge);
  });
  return {
    trace_count: variants.reduce((sum, { count }) => sum + count, 0), variants, edges: [...edges.values()],
    activities: counts.map((count, id) => ({ name: `S${id}`, count, start_count: 0, end_count: 0 })),
    performance: { edges: [...edges.values()].map((edge) => ({ ...edge, mean_seconds: 60 })) },
  } as unknown as MineraExport;
}

/** The map of the steps most cases (or events) have, worked out from the variants' own lists. */
function plainly(data: MineraExport, keep: number, by: "events" | "cases") {
  const cases = data.activities.map((_, id) => data.variants.filter(({ activities }) => activities.includes(id)).reduce((sum, { count }) => sum + count, 0));
  const order = data.activities.map((_, id) => id).sort((a, b) => (by === "cases" ? cases[b] - cases[a] : 0) || data.activities[b].count - data.activities[a].count || a - b);
  const kept = new Set(order.slice(0, keep)), paths: Record<string, number> = {}, starts = data.activities.map(() => 0), ends = data.activities.map(() => 0);
  for (const { activities, count } of data.variants) {
    const left = activities.filter((id) => kept.has(id));
    if (!left.length) continue;
    starts[left[0]] += count;
    ends[left[left.length - 1]] += count;
    left.slice(1).forEach((id, at) => { const key = edgeKey(left[at], id); paths[key] = (paths[key] ?? 0) + count; });
  }
  return { hidden: order.slice(keep), paths, starts, ends };
}

describe("the map with fewer activities", () => {
  it("is the one counted from the variants themselves", () => {
    for (let seed = 1; seed <= 40; seed++) for (const by of ["events", "cases"] as const) {
      const data = log(seed), total = data.activities.length;
      for (let keep = 2; keep < total; keep++) {
        const map = activitiesAtDetail(data, (100 * keep) / total, by), plain = plainly(data, keep, by);
        expect([...map.hidden]).toEqual(plain.hidden);
        expect(Object.fromEntries(map.data.edges.map((edge) => [edgeKey(edge.source, edge.target), edge.count]))).toEqual(plain.paths);
        expect(map.data.activities.map(({ start_count }) => start_count)).toEqual(plain.starts);
        expect(map.data.activities.map(({ end_count }) => end_count)).toEqual(plain.ends);
        // A path that cases now take past a hidden step has no time of its own.
        const before = Object.fromEntries(data.edges.map((edge) => [edgeKey(edge.source, edge.target), edge.count]));
        expect(map.data.performance!.edges.map((edge) => edgeKey(edge.source, edge.target)).sort()).toEqual(Object.keys(plain.paths).filter((key) => plain.paths[key] === before[key]).sort());
      }
    }
  });

  it("keeps the variants in one list, made once", () => {
    const { variants } = log(3), steps = variantSteps(variants);
    expect(variantSteps(variants)).toBe(steps);
    expect(variants.map((_, at) => [...steps.steps.slice(steps.from[at], steps.from[at + 1])])).toEqual(variants.map(({ activities }) => activities));
  });
});

describe("a table read into shape while its columns are chosen", () => {
  it("is not read into shape again when it opens", async () => {
    const readings = new ReadingsApart(), file = new File(["a,b\n"], "a.csv"), other = new File(["a,b\n"], "a.csv");
    const read = vi.fn(async (from: File) => from === file ? new File(["a,b,c\n"], "a.csv") : null);
    const first = await readings.once(file, read, "a,b\n", false);
    expect(await readings.once(file, read, "a,b\n", false)).toBe(first);
    expect(await readings.once(other, read, "a,b\n", false)).toBeNull();
    expect(await readings.once(other, read, "a,b\n", false)).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    readings.forget();
    expect(await readings.once(file, read, "a,b\n", false)).not.toBe(first);
  });

  it("is read again where that failed", async () => {
    const readings = new ReadingsApart(), file = new File([""], "a.csv"), read = vi.fn(async () => { throw new Error("gone"); });
    await expect(readings.once(file, read, "", false)).rejects.toThrow("gone");
    await expect(readings.once(file, read, "", false)).rejects.toThrow("gone");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("is written whole, with quotes where a value needs them", async () => {
    const rows = Array.from({ length: 90 }, (_, at) => `O${at % 30},2024-01-0${1 + at % 9},${at % 3 ? `Order ${4000 + at} was ${at % 3 === 1 ? "packed" : "sent"}` : `"Order ${4000 + at}, checked by ""QA"""`},Überweisung`);
    const text = ["id,day,message,note", ...rows].join("\n") + "\n", file = new File([text], "a.csv");
    expect(await (await fileRewrittenInPieces(file, (piece) => piece)).text()).toBe(text);
    const made = (await (await fileWithStepTexts(file, text, false))!.text()).trimEnd().split("\n");
    expect(made).toHaveLength(91);
    expect(made[0]).toContain("message (step)");
    made.slice(1).forEach((line, at) => { const cells = rows[at].split(","); expect(line.startsWith(cells.slice(0, 2).join(","))).toBe(true); expect(line.endsWith(",Überweisung")).toBe(true); });
    expect(made[1]).toContain('"Order 4000, checked by ""QA"""');
  });
});
