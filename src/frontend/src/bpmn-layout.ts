// Round RM: a place on the page for each step of a process whose file has none: a flowchart in Mermaid, a BPMN file written by
// a program. It had no picture, and with it no figures at its steps.
//
// From left to right: each step stands in the column after the last one that leads to it, in the order in which the fewest arrows
// cross, and as level as can be with what it is tied to. An arrow back goes below everything it passes.
import type { BpmnFile, BpmnLine, BpmnNode, BpmnPlane, BpmnShape, Box } from "./bpmn-file";
import { nameLines } from "./layout";

const TASK = { w: 116, h: 64 }, ASKS = { w: 140, h: 78 }, GATE = 50, EVENT = 36, APART = 34, CHANNEL = 34, EDGE = 22, HEAD = 26, LETTER = 6.1, FIGURE = 34, LANE = 30;
const widthOf = (name: string, most = 92) => name ? Math.min(most, Math.max(...nameLines(name, (text) => text.length * LETTER, most).map((line) => line.length * LETTER))) : 0;

/** A choice with a question: a diamond wide enough to hold it, as in a flowchart. */
const asks = ({ kind, name }: BpmnNode) => name !== "" && (kind === "exclusive" || kind === "inclusive");

interface Placed { w: number; h: number; put(x: number, y: number): void; }

/** Lays out one process. */
export function laidOut(file: BpmnFile, process: string): BpmnPlane {
  const shapes = new Map<string, BpmnShape>(), lines = new Map<string, BpmnLine>(), all = file.nodes.filter((node) => node.process === process), flows = file.flows.filter((flow) => flow.process === process);
  const shape = (id: string, box: Box) => shapes.set(id, { ...box, label: null, across: true, expanded: true });
  const lanes = file.lanes.filter(({ process: own, holds }) => own === process && holds.some((id) => all.some((node) => node.id === id && node.within === null))).filter((lane, _, held) => !held.some((other) => other !== lane && other.holds.length < lane.holds.length && other.holds.every((id) => lane.holds.includes(id)))), laneOf = new Map(lanes.flatMap(({ holds }, index) => holds.map((id) => [id, index] as const)));
  lay(all.filter(({ within }) => within === null), true).put(0, 0);
  return { shapes, lines };

  function sized(node: BpmnNode): Placed {
    const inner = node.kind === "subprocess" ? all.filter(({ within }) => within === node.id) : [];
    if (inner.length) { const own = lay(inner), w = Math.max(own.w + 2 * EDGE, TASK.w), h = own.h + HEAD + EDGE; return { w, h, put: (x, y) => { shape(node.id, { x, y, w, h }); own.put(x + EDGE, y + HEAD); } }; }
    const { w, h } = node.kind === "task" || node.kind === "subprocess" ? TASK : /^(?:start|end|event|boundary)$/.test(node.kind) ? { w: EVENT, h: EVENT } : asks(node) ? ASKS : { w: GATE, h: GATE };
    return { w, h, put: (x, y) => { shape(node.id, { x, y, w, h }); } };
  }

  function lay(nodes: readonly BpmnNode[], whole = false): Placed {
    const own = nodes.filter(({ kind, on }) => kind !== "boundary" || !on), hanging = nodes.filter((node) => !own.includes(node)), host = new Map(hanging.map(({ id, on }) => [id, on!])), at = new Map(own.map(({ id }, index) => [id, index])), sizes = own.map(sized);
    const ties = flows.flatMap((flow) => { const from = at.get(host.get(flow.from) ?? flow.from), to = at.get(host.get(flow.to) ?? flow.to); return from === undefined || to === undefined ? [] : [{ flow, from, to, back: false }]; });
    const out = own.map((_, index) => ties.filter(({ from }) => from === index)), entered = new Set(ties.map(({ to }) => to));
    // Arrows that lead back to where the way came from.
    const state = new Array<number>(own.length).fill(0), order: number[] = [];
    const walk = (first: number) => {
      const open: [number, number][] = [[first, 0]];
      state[first] = 1;
      while (open.length) {
        const top = open[open.length - 1], tie = out[top[0]][top[1]++];
        if (!tie) { state[top[0]] = 2; order.push(top[0]); open.pop(); } else if (state[tie.to] === 1) tie.back = true; else if (!state[tie.to]) { state[tie.to] = 1; open.push([tie.to, 0]); }
      }
    };
    own.forEach(({ kind }, index) => { if (!state[index] && (kind === "start" || !entered.has(index))) walk(index); });
    own.forEach((_, index) => { if (!state[index]) walk(index); });
    order.reverse();
    const rank = new Array<number>(own.length).fill(0);
    for (const index of order) for (const tie of out[index]) if (!tie.back) rank[tie.to] = Math.max(rank[tie.to], rank[index] + 1);
    // An arrow over several columns keeps a place in each of them.
    interface Slot { node: number | null; lane: number; h: number; y: number; before: Slot[]; after: Slot[]; }
    const columns: Slot[][] = Array.from({ length: Math.max(0, ...rank) + 1 }, () => []), slots = own.map((_, index): Slot => ({ node: index, lane: whole ? laneOf.get(own[index].id) ?? 0 : 0, h: sizes[index].h, y: 0, before: [], after: [] })), ways = new Map<string, Slot[]>();
    for (const index of order) {
      columns[rank[index]].push(slots[index]);
      for (const tie of out[index]) if (!tie.back) {
        const way = [slots[index]];
        for (let column = rank[index] + 1; column < rank[tie.to]; column++) { const slot: Slot = { node: null, lane: slots[tie.to].lane, h: 8, y: 0, before: [], after: [] }; columns[column].push(slot); way.push(slot); }
        way.push(slots[tie.to]);
        for (let step = 1; step < way.length; step++) { way[step - 1].after.push(way[step]); way[step].before.push(way[step - 1]); }
        ways.set(tie.flow.id, way);
      }
    }
    const crossings = () => { let sum = 0; for (const column of columns) { const place = new Map(columns.flatMap((held) => held.map((slot, index) => [slot, index] as const))), pairs = column.flatMap((slot, index) => slot.after.map((next) => [index, place.get(next)!])); for (let a = 0; a < pairs.length; a++) for (let b = a + 1; b < pairs.length; b++) if ((pairs[a][0] - pairs[b][0]) * (pairs[a][1] - pairs[b][1]) < 0) sum++; } return sum; };
    let best = columns.map((column) => [...column]), fewest = columns.length > 200 || ties.length > 600 ? 0 : crossings();
    for (let sweep = 0; sweep < 10 && fewest > 0; sweep++) {
      const down = sweep % 2 === 0;
      for (const column of down ? columns : [...columns].reverse()) {
        const place = new Map(columns.flatMap((held) => held.map((slot, index) => [slot, index] as const))), middle = new Map(column.map((slot, index) => { const near = down ? slot.before : slot.after; return [slot, near.length ? near.reduce((sum, other) => sum + place.get(other)!, 0) / near.length : index]; }));
        column.sort((a, b) => middle.get(a)! - middle.get(b)!);
      }
      const now = crossings();
      if (now < fewest) { fewest = now; best = columns.map((column) => [...column]); }
    }
    best.forEach((column, index) => { columns[index] = column; });
    // Each lane is a band of its own, one below the other.
    const bands = Array.from({ length: Math.max(1, whole ? lanes.length : 0) }, (_, lane) => columns.map((column) => column.filter((slot) => slot.lane === lane))), near = (first: "before" | "after") => (slot: Slot) => { const tied = (side: "before" | "after") => slot[side].filter(({ lane }) => lane === slot.lane), own = tied(first); return own.length ? own : tied(first === "before" ? "after" : "before"); };
    // Level with its neighbours, in order and apart: the nearest such places, by joining what gets in each other's way.
    const level = (column: Slot[], near: (slot: Slot) => Slot[]) => {
      let off = 0;
      const blocks: { sum: number; count: number; slots: Slot[] }[] = [], shift = new Map<Slot, number>();
      column.forEach((slot, index) => {
        if (index) off += (column[index - 1].h + slot.h) / 2 + (column[index - 1].node === null && slot.node === null ? 14 : APART);
        shift.set(slot, off);
        const others = near(slot).map(({ y }) => y).sort((a, b) => a - b), wish = others.length ? (others[(others.length - 1) >> 1] + others[others.length >> 1]) / 2 : slot.y;
        blocks.push({ sum: wish - off, count: 1, slots: [slot] });
        while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].count > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].count) { const last = blocks.pop()!, above = blocks[blocks.length - 1]; above.sum += last.sum; above.count += last.count; above.slots.push(...last.slots); }
      });
      for (const { sum, count, slots: held } of blocks) for (const slot of held) slot.y = sum / count + shift.get(slot)!;
    };
    const edges: number[] = [];
    let below = 0;
    for (const band of bands) {
      for (const column of band) level(column, ({ before }) => before.filter(({ lane }) => lane === column[0].lane));
      for (let turn = 0; turn < 4; turn++) { for (const column of [...band].reverse()) level(column, near("after")); for (const column of band) level(column, near("before")); }
      const held = band.flat(), top = Math.min(...held.map(({ y, h }) => y - h / 2)), low = Math.max(...held.map(({ y, h, node }) => y + h / 2 + (node !== null && /^(?:start|end|event)$/.test(own[node].kind) ? 18 : 0)));
      if (bands.length > 1) for (const slot of held) slot.y += below + EDGE - top;
      edges.push(below); below += held.length ? low - top + 2 * EDGE : 2 * EDGE;
    }
    const wide = columns.map((column) => Math.max(8, ...column.map(({ node }) => node === null ? 8 : Math.max(sizes[node].w, own[node].kind !== "task" && own[node].kind !== "subprocess" && !asks(own[node]) ? widthOf(own[node].name) : 0))));
    const names = columns.map((_, column) => Math.max(0, ...ties.filter(({ from, back }) => !back && rank[from] === column).map(({ flow }) => flow.name ? widthOf(flow.name) + FIGURE : 0))), left: number[] = [];
    let x = 0;
    wide.forEach((w, column) => { left.push(x); x += w + CHANNEL + Math.max(16, names[column] + 12); });
    const right = left.at(-1)! + wide.at(-1)!, boxOf = own.map((_, index): Box => ({ x: left[rank[index]] + (wide[rank[index]] - sizes[index].w) / 2, y: slots[index].y - sizes[index].h / 2, w: sizes[index].w, h: sizes[index].h }));
    // What hangs on a step's edge stands at its lower side, and its arrow leaves from there.
    const hung = new Map<string, Box>();
    for (const index of own.keys()) hanging.filter(({ on }) => on === own[index].id).forEach(({ id }, place, held) => { const box = boxOf[index]; hung.set(id, { x: box.x + box.w * (place + 1) / (held.length + 1) - EVENT / 2, y: box.y + box.h - EVENT / 2, w: EVENT, h: EVENT }); });
    const bottom = (from: number, to: number) => Math.max(...own.flatMap((node, index) => rank[index] >= from && rank[index] <= to ? [boxOf[index].y + boxOf[index].h + (/^(?:start|end|event)$/.test(node.kind) && node.name ? 28 : 8)] : []), ...hanging.map(({ id }) => hung.get(id)!.y + EVENT + 20));
    const drawn: { id: string; points: { x: number; y: number }[]; label: Box | null }[] = [];
    let loops = 0;
    const channels = columns.map((_, column) => ties.filter(({ from, back }) => !back && rank[from] <= column).filter(({ to }) => rank[to] > column));
    for (const { flow, from, to, back } of ties) {
      const a = hung.get(flow.from) ?? boxOf[from], b = boxOf[to], edge = hung.has(flow.from);
      if (back) {
        const y = bottom(rank[to], rank[from]) + 16 + 14 * loops++, start = { x: a.x + a.w / 2 + (from === to ? a.w / 4 : 0), y: a.y + a.h }, end = { x: b.x + b.w / 2 - (from === to ? b.w / 4 : 0), y: b.y + b.h };
        // Where another step stands below, the arrow goes down beside it.
        const over = (box: Box, x: number) => boxOf.some((other) => other !== box && other.y > box.y && x > other.x && x < other.x + other.w), low = (box: Box) => box.y + box.h / 2 + Math.min(10, box.h / 4);
        const leave = over(a, start.x) && !edge ? [{ x: a.x + a.w, y: low(a) }, { x: a.x + a.w + 10, y: low(a) }, { x: a.x + a.w + 10, y }] : [start, { x: start.x, y }], come = over(b, end.x) ? [{ x: b.x - 10, y }, { x: b.x - 10, y: low(b) }, { x: b.x, y: low(b) }] : [{ x: end.x, y }, end];
        drawn.push({ id: flow.id, points: [...leave, ...come], label: flow.name ? { x: start.x - widthOf(flow.name) - 14, y: y - 16, w: widthOf(flow.name), h: 13 } : null });
        continue;
      }
      const way = ways.get(flow.id)!, points = edge ? [{ x: a.x + a.w / 2, y: a.y + a.h }, { x: a.x + a.w / 2, y: a.y + a.h + 14 }] : [{ x: a.x + a.w, y: way[0].y }];
      let label: Box | null = null;
      for (let step = 1; step < way.length; step++) {
        const column = rank[from] + step - 1, y = way[step].y, last = points[points.length - 1], channel = channels[column], turn = left[column] + wide[column] + CHANNEL * (channel.findIndex((tie) => tie.flow === flow) + 1) / (channel.length + 1);
        if (Math.abs(last.y - y) >= 1) points.push({ x: turn, y: last.y }, { x: turn, y });
        if (step === 1 && flow.name) { const w = widthOf(flow.name), high = nameLines(flow.name, (text) => text.length * LETTER, 92).length * 13; label = { x: left[column] + wide[column] + CHANNEL + 2, y: y - high - 3, w, h: high }; }
      }
      points.push({ x: b.x, y: way[way.length - 1].y });
      drawn.push({ id: flow.id, points, label });
    }
    const boxes = [...boxOf, ...hung.values()], points = drawn.flatMap((line) => line.points), top = Math.min(...boxes.map((box, index) => box.y - (index < own.length && own[index].name && GATES.test(own[index].kind) && !asks(own[index]) ? 28 : 0)), ...points.map(({ y }) => y)), low = Math.max(...boxes.map(({ y, h }) => y + h + 10), ...points.map(({ y }) => y));
    const banded = bands.length > 1 || whole && lanes.length === 1;
    return { w: right, h: low - top, put: (dx, dy) => {
      if (banded) lanes.forEach(({ id }, lane) => { const from = lane ? edges[lane] : Math.min(edges[0], top - (lanes.length > 1 ? 0 : EDGE)), to = lane + 1 < lanes.length ? edges[lane + 1] : Math.max(lanes.length > 1 ? below : 0, low + EDGE / 2); shape(id, { x: dx - LANE - EDGE, y: from + dy - top, w: right + LANE + 2 * EDGE, h: to - from }); });
      own.forEach((_, index) => sizes[index].put(boxOf[index].x + dx, boxOf[index].y + dy - top));
      for (const [id, box] of hung) shape(id, { ...box, x: box.x + dx, y: box.y + dy - top });
      for (const line of drawn) lines.set(line.id, { points: line.points.map((point) => ({ x: point.x + dx, y: point.y + dy - top })), label: line.label && { ...line.label, x: line.label.x + dx, y: line.label.y + dy - top } });
    } };
  }
}
const GATES = /^(?:exclusive|parallel|inclusive|events|complex)$/;
