import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rolesByFile } from "../src/components/CsvColumnPicker";
import { rowsAreRides } from "../src/csv-each-row";
import { ACROSS_GAP, computeLayout, SLIDE_FOLD, type GraphLayout } from "../src/layout";
import { mapInDirection } from "../src/model-layouts";
import { slideMap } from "../src/report-findings";
import type { MineraExport } from "../src/types";

// Round LM-C247: a long process goes on in further lines, on a slide and on the screen, and the Process map can run from left to right.

const LONG = ["Order received", "Order entered", "Credit check", "Order confirmed", "Stock reserved", "Pick list printed", "Goods picked", "Quality check", "Goods packed", "Delivery note created", "Carrier booked", "Goods shipped", "Goods delivered", "Invoice created", "Invoice sent", "Reminder sent", "Payment received", "Order closed"];
const log = (names: readonly string[], variants: readonly (readonly [number, readonly number[]])[]) => {
  const activities = names.map((name) => ({ name, count: 0, start_count: 0, end_count: 0 })), edges = new Map<string, { source: number; target: number; count: number }>();
  for (const [count, steps] of variants) {
    steps.forEach((id, i) => { activities[id].count += count; if (i) { const key = `${steps[i - 1]}>${id}`, held = edges.get(key) ?? { source: steps[i - 1], target: id, count: 0 }; held.count += count; edges.set(key, held); } });
    activities[steps[0]].start_count += count; activities[steps[steps.length - 1]].end_count += count;
  }
  return { dataset: "t", trace_count: variants.reduce((sum, [count]) => sum + count, 0), event_count: 1, activities, edges: [...edges.values()], variants: variants.map(([count, own]) => ({ count, activities: own })) } as unknown as MineraExport;
};
const all = LONG.map((_, i) => i), without = (...left: number[]) => all.filter((i) => !left.includes(i));
const long = log(LONG, [[600, without(15)], [300, without(2, 15)], [200, all], [80, [0, 1, 2, 3, 4, 5, 6, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17]]]);
const short = log(["Asked", "Decided", "Paid"], [[90, [0, 1, 2]], [10, [0, 1]]]);

beforeEach(() => { const context = { font: "", measureText: (text: string) => ({ width: text.length * 7 }) }; vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) }); });
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const boxesOf = (map: GraphLayout) => [...map.nodes, ...map.terminals];
const linesOf = (map: GraphLayout) => { let lines = 1; const order = LONG.map((_, id) => map.nodes.find((node) => node.id === id)).filter((node) => !!node); order.forEach((node, i) => { if (i && node.x < order[i - 1].x - 150) lines++; }); return lines; };
const apart = (map: GraphLayout) => { const boxes = boxesOf(map); for (const a of boxes) for (const b of boxes) if (a !== b) expect(Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2, `${a.id} on ${b.id}`).toBe(false); };

describe("round LM-C247: a map in several lines", () => {
  it("keeps every step and path, no box on another, each line below the one before", () => {
    const straight = computeLayout(long, undefined, ACROSS_GAP, true), map = computeLayout(long, undefined, ACROSS_GAP, SLIDE_FOLD);
    expect(straight.folded).toBeFalsy(); expect(map.folded).toBe(true); expect(map.across).toBe(true);
    expect(map.nodes.map(({ id }) => id).sort()).toEqual(straight.nodes.map(({ id }) => id).sort()); expect(map.edges.map(({ key, count }) => `${key} ${count}`).sort()).toEqual(straight.edges.map(({ key, count }) => `${key} ${count}`).sort());
    apart(map); expect(linesOf(map)).toBeGreaterThan(1); expect(linesOf(map)).toBeLessThanOrEqual(SLIDE_FOLD.lines);
    expect(map.fit.w).toBeLessThan(straight.fit.w * 0.6);
  });
  it("draws all paths within what is shown, and through no box on the way to the next line", () => {
    const map = computeLayout(long, undefined, ACROSS_GAP, SLIDE_FOLD), { x, y, w, h } = map.fit, at = new Map(boxesOf(map).map((box) => [box.id, box]));
    for (const { source, target, path, key } of map.edges) {
      expect(path, key).not.toMatch(/NaN|Infinity/);
      const points = path.match(/-?[\d.]+/g)!.map(Number);
      for (let i = 0; i < points.length; i += 2) { expect(points[i], key).toBeGreaterThanOrEqual(x); expect(points[i], key).toBeLessThanOrEqual(x + w); expect(points[i + 1], key).toBeGreaterThanOrEqual(y); expect(points[i + 1], key).toBeLessThanOrEqual(y + h); }
      const from = at.get(source)!, to = at.get(target)!;
      if (to.x > from.x || to.y < from.y + 60) continue;
      // The path goes round the end of the line: to the right of where it came from, and in from the left.
      expect(points[0], key).toBeCloseTo(from.x + from.w / 2, 5); expect(points[points.length - 2], key).toBeCloseTo(to.x - to.w / 2, 5);
      for (const box of boxesOf(map)) for (let i = 2; i < points.length - 2; i += 2) expect(Math.abs(points[i] - box.x) < box.w / 2 && Math.abs(points[i + 1] - box.y) < box.h / 2, `${key} through ${box.id}`).toBe(false);
    }
  });
  it("leaves a short process in one line", () => {
    expect(computeLayout(short, undefined, ACROSS_GAP, SLIDE_FOLD).folded).toBeFalsy();
  });
  it("shows a long process on a slide with all its steps, larger than in one line", () => {
    const { layout: map, note } = slideMap(long);
    expect(map.folded).toBe(true); expect(map.nodes).toHaveLength(LONG.length); expect(note ?? "").not.toContain("Not on it");
    expect(slideMap(short).layout.folded).toBeFalsy();
  });
});

describe("round LM-C247: the direction of the Process map", () => {
  it("is from top to bottom unless asked for, and in several lines where the map then opens whole", () => {
    expect(mapInDirection(long, undefined, null, 900).across).toBeFalsy();
    const map = mapInDirection(long, undefined, 700, 900); expect(map.folded).toBe(true); apart(map);
    expect(mapInDirection(short, undefined, 700, 900)).toMatchObject({ across: true }); expect(mapInDirection(short, undefined, 700, 900).folded).toBeFalsy();
    // Where even that is too small to read, it is one line to be dragged along.
    const phone = mapInDirection(long, undefined, 200, 300); expect(phone.across).toBe(true); expect(phone.folded).toBeFalsy();
  });
  it("is remembered in the browser", async () => {
    const kept = new Map<string, string>(); vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } }); vi.stubGlobal("window", { localStorage });
    vi.resetModules(); const { DIRECTION_KEY, setMapAcross } = await import("../src/map-direction");
    setMapAcross(true, 733); expect(kept.get(DIRECTION_KEY)).toBe("across");
    setMapAcross(false); expect(kept.get(DIRECTION_KEY)).toBe("down");
  });
});

describe("round LM-C247: the column picker", () => {
  const at = (day: number, minutes: number) => new Date(Date.UTC(2025, 0, 2 + day, 8, minutes)).toISOString().slice(0, 19).replace("T", " ");
  const table = (cases: number, steps: number, row: (of: number, step: number) => string[]) => Array.from({ length: cases * steps }, (_, i) => row(Math.floor(i / steps), i % steps));

  it("takes a task's name for the step, not its kind (Informatica)", () => {
    const tasks = [["Start", "Start"], ["s_m_stage_orders", "Session"], ["s_m_load_dim", "Session"], ["cmd_check", "Command"], ["s_m_load_fact", "Session"], ["email_ok", "Email"]];
    const rows = table(40, 6, (of, step) => ["DWH", "wf_daily", String(88000 + of), tasks[step][0], tasks[step][1], at(of, step * 10), at(of, step * 10 + 8), "1"]);
    expect(rolesByFile(["SUBJECT_AREA", "WORKFLOW_NAME", "WORKFLOW_RUN_ID", "INSTANCE_NAME", "TASK_TYPE_NAME", "START_TIME", "END_TIME", "RUN_STATUS_CODE"], rows, undefined)).toMatchObject({ caseColumn: "WORKFLOW_RUN_ID", activityColumn: "INSTANCE_NAME" });
  });
  it("takes what was done for the step, not the status after it (HaloITSM)", () => {
    const acts = [["Logged", "New"], ["Re-Assign", "In Progress"], ["Email User", "In Progress"], ["User Update", "In Progress"], ["Resolve", "Resolved"]];
    const rows = table(40, 5, (of, step) => [String(3100 + of), String(step + 1), acts[step][0], ["Ann Lee", "Bo Ray", "Cy Fox"][(of + step) % 3], at(of, step * 25), acts[step][1]]);
    expect(rolesByFile(["Ticket ID", "Action Number", "Outcome", "Who", "When", "Status After"], rows, undefined)).toMatchObject({ caseColumn: "Ticket ID", activityColumn: "Outcome" });
  });
  it("takes who wrote each entry for the resource, not whom the task is given to (Buildium)", () => {
    const people = ["Ann Lee", "Bo Ray", "Cy Fox", "Di Orr"], states = ["New", "In progress", "On hold", "Completed"], names = ["Task Id", "Property", "Status", "Assigned To", "Updated By", "Date"];
    const rows = (by: (of: number, step: number) => string) => table(40, 4, (of, step) => [String(7000 + of), `Elm St ${of % 9}`, states[step], people[(of + (step > 1 ? 1 : 0)) % 4], by(of, step), at(of, step * 90)]);
    expect(rolesByFile(names, rows((of, step) => people[(of * 3 + step) % 4]), undefined)).toMatchObject({ caseColumn: "Task Id", activityColumn: "Status", resourceColumn: "Updated By" });
    expect(rolesByFile(names, rows((of) => people[of % 4]), undefined)).toMatchObject({ resourceColumn: "Assigned To" });
  });
  it("reads each loan of a library as a case of its own (Alma)", () => {
    const names = ["Patron Id", "Title", "Library Name", "Loan Date", "Return Date"], rows = Array.from({ length: 60 }, (_, i) => [`P${i % 12}`, `Book ${i % 17}`, ["Main", "Law"][i % 2], at(i, 0), at(i + 9, 30)]);
    expect(rowsAreRides(names, rows, ["Loan Date", "Return Date"], false)).toBe(true);
  });
});
