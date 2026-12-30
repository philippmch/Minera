import { placeEdgeLabels } from "./edge-labels";
export interface ModelGraphNode {
  id: string;
  label: string;
  detail?: string;
  start?: boolean;
  end?: boolean;
  outsideRoot?: boolean;
}
export interface ModelGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  value: number;
  directed: boolean;
}
export interface ModelGraph { nodes: ModelGraphNode[]; edges: ModelGraphEdge[]; }
export interface ModelGraphNodeLayout extends ModelGraphNode { x: number; y: number; w: number; h: number; }
export interface ModelGraphEdgeLayout extends ModelGraphEdge { path: string; x: number; y: number; width: number; }

/**
 * The weight that keeps a network readable: the strongest ties, about one per
 * node (20 to 40), or 0 when the graph is small enough to show whole.
 * A busy handover network (receipt.xes: 48 people, 286 ties) was a hairball.
 */
export const MOST_TIES = 40;
export function strongTieMinimum(graph: ModelGraph): number {
  const weights = graph.edges.map(edge => Math.abs(edge.value)).filter(value => Number.isFinite(value) && value > 0).sort((a, b) => b - a);
  const keep = Math.max(20, Math.min(MOST_TIES, graph.nodes.length));
  if (weights.length <= keep) return 0;
  // Round LM-C77: a figure that can be read ("0.567", not "0.567341624614"), at or below the weakest tie shown.
  const unit = 10 ** (Math.floor(Math.log10(weights[keep - 1])) - 2), floored = Number((Math.floor(weights[keep - 1] / unit + 1e-9) * unit).toPrecision(3));
  return floored > 0 ? floored : weights[keep - 1];
}

/** Geometry only: native identities, parallel edges and signed weights survive. */
/** The room a person's box (190 by 76) takes on the network's oval, and the steps the oval is measured in. */
const OVAL_ROOM = { w: 208, h: 92 };
const OVAL_STEPS = 720;

/** Up to so many people each is tried at every place. */
const FEW_PEOPLE = 48, ROUNDS = 6;
/**
 * Round QL: the order in which people stand around the oval, so that those tied most stand near each other: each in turn goes
 * where its ties are shortest. In the order of the log's names nearly every tie crossed the whole picture.
 */
function nearTheirTies<T extends { id: string }>(nodes: readonly T[], edges: readonly ModelGraphEdge[]): T[] {
  const size = nodes.length, place = new Map(nodes.map(({ id }, at) => [id, at])), ties = Array.from({ length: size }, () => new Map<number, number>());
  for (const { source, target, value } of edges) {
    const a = place.get(source), b = place.get(target);
    if (a === undefined || b === undefined || a === b) continue;
    // By the root: one tie as strong as all others together would leave their order to chance.
    ties[a].set(b, (ties[a].get(b) ?? 0) + Math.sqrt(Math.abs(value))); ties[b].set(a, (ties[b].get(a) ?? 0) + Math.sqrt(Math.abs(value)));
  }
  if (size < 4 || ties.every((own) => !own.size)) return [...nodes];
  const order = nodes.map((_, at) => at), at = Int32Array.from(order), around = (a: number, b: number) => { const apart = Math.abs(at[a] - at[b]); return Math.min(apart, size - apart); };
  const length = (node: number) => { let sum = 0; for (const [other, weight] of ties[node]) sum += weight * around(node, other); return sum; };
  const put = (node: number, to: number) => { const from = order.indexOf(node); order.splice(from, 1); order.splice(to, 0, node); for (let place = Math.min(from, to); place <= Math.max(from, to); place++) at[order[place]] = place; };
  const all = () => ties.reduce((sum, _, node) => sum + length(node), 0);
  let least = all();
  for (let round = 0; round < ROUNDS; round++) {
    const before = least;
    for (let node = 0; node < size; node++) {
      if (size > FEW_PEOPLE) {
        // Of many, two change places: only their own ties change with them.
        for (let other = 0; other < node; other++) {
          const own = length(node) + length(other), places = [at[node], at[other]], change = () => { [at[node], at[other]] = [at[other], at[node]]; };
          change();
          if (length(node) + length(other) >= own - 1e-9) { change(); continue; }
          order[places[1]] = node; order[places[0]] = other;
        }
        continue;
      }
      let best = at[node];
      for (let to = 0; to < size; to++) { put(node, to); const now = all(); if (now < least - 1e-9) { least = now; best = to; } }
      put(node, best);
    }
    least = all();
    if (least >= before - 1e-9) break;
  }
  return order.map((node) => nodes[node]);
}

export function modelGraphLayout(graph: ModelGraph, style: "flow" | "network", minimum = 0, focusId?: string, maxNodes = 120, maxEdges = 360) {
  const qualified = graph.edges.filter(edge => Number.isFinite(edge.value) && Math.abs(edge.value) >= minimum);
  const priority = new Set<string>();
  if (focusId && graph.nodes.some(node => node.id === focusId)) {
    priority.add(focusId);
    for (const edge of qualified) {
      if (edge.source === focusId) priority.add(edge.target);
      if (edge.target === focusId) priority.add(edge.source);
    }
  }
  // A network with a minimum weight leaves out the nodes none of its shown ties touch.
  const tied = new Set(qualified.flatMap(edge => [edge.source, edge.target]));
  const listed = style === "network" && minimum > 0 ? graph.nodes.filter(node => node.id === focusId || tied.has(node.id)) : graph.nodes;
  const candidates = [...listed.filter(node => node.id === focusId), ...listed.filter(node => node.id !== focusId && priority.has(node.id)), ...listed.filter(node => !priority.has(node.id) && node.id !== focusId)];
  const selected = candidates.slice(0, Math.max(1, maxNodes));
  const ids = new Set(selected.map(node => node.id));
  const available = qualified.filter(edge => ids.has(edge.source) && ids.has(edge.target));
  const incident = (edge: ModelGraphEdge) => edge.source === focusId || edge.target === focusId;
  const edges = [...available.filter(incident), ...available.filter(edge => !incident(edge))].slice(0, Math.max(0, maxEdges));
  const nodes: ModelGraphNodeLayout[] = selected.map(node => ({ ...node, x: 0, y: 0, w: 190, h: 76 }));
  if (style === "network") {
    // Round LM-C77: on a wide oval, as the panel is, with the same room between neighbours all the way round: names are
    // wider than high, so a circle spaced for the top left the sides empty and most people below the panel's edge.
    const turn = (step: number) => { const angle = -Math.PI / 2 + step * 2 * Math.PI / OVAL_STEPS; return { x: OVAL_ROOM.w * Math.cos(angle), y: OVAL_ROOM.h * Math.sin(angle) }; };
    const passed = [0];
    for (let step = 1; step <= OVAL_STEPS; ++step) { const a = turn(step - 1), b = turn(step); passed.push(passed[step - 1] + Math.max(Math.abs(b.x - a.x) / OVAL_ROOM.w, Math.abs(b.y - a.y) / OVAL_ROOM.h)); }
    const round = passed[OVAL_STEPS], size = nodes.length > 1 ? Math.max(1.6, nodes.length / round) : 0;
    let step = 0;
    nearTheirTies(nodes, edges).forEach((node, i) => {
      while (step < OVAL_STEPS && passed[step] < i * round / nodes.length) ++step;
      const at = turn(step);
      node.x = size * (OVAL_ROOM.w + at.x) + 160;
      node.y = size * (OVAL_ROOM.h + at.y) + 130;
    });
  } else {
    const rank = new Map<string, number>();
    let seeds = nodes.filter(node => node.start).map(node => node.id);
    if (!seeds.length) seeds = nodes.filter(node => !edges.some(edge => edge.target === node.id && edge.source !== node.id)).map(node => node.id);
    if (!seeds.length && nodes.length) seeds = [nodes[0].id];
    const queue = [...seeds]; seeds.forEach(id => rank.set(id, 0));
    for (let i = 0; i < queue.length; ++i) {
      for (const edge of edges) {
        if (edge.source !== queue[i] || rank.has(edge.target)) continue;
        rank.set(edge.target, rank.get(edge.source)! + 1); queue.push(edge.target);
      }
    }
    let last = Math.max(0, ...rank.values());
    for (const node of nodes) if (!rank.has(node.id)) rank.set(node.id, ++last);
    const columns = new Map<number, ModelGraphNodeLayout[]>();
    for (const node of nodes) { const r = rank.get(node.id)!; const list = columns.get(r) ?? []; list.push(node); columns.set(r, list); }
    const height = Math.max(1, ...[...columns.values()].map(list => list.length)) * 132;
    for (const [r, list] of columns) list.forEach((node, i) => {
      const row = Math.floor(r / 4), column = row % 2 ? 3-r%4 : r%4;
      node.x = 140 + column * 290;
      node.y = 100 + row * (height+100) + (height-list.length*132)/2 + i*132;
    });
  }
  const byId = new Map(nodes.map(node => [node.id, node]));
  const pairs = new Map<string, ModelGraphEdge[]>();
  for (const edge of edges) { const key = JSON.stringify([edge.source, edge.target].sort()); const pair = pairs.get(key) ?? []; pair.push(edge); pairs.set(key, pair); }
  const middle = nodes.length ? (Math.min(...nodes.map(node => node.x)) + Math.max(...nodes.map(node => node.x))) / 2 : 0;
  const maxValue = Math.max(1, ...edges.map(edge => Math.abs(edge.value)));
  const routeBounds: { x: number; y: number }[] = [];
  const drawn: ModelGraphEdgeLayout[] = edges.map(edge => {
    const source = byId.get(edge.source)!; const target = byId.get(edge.target)!;
    if (source.id === target.id) {
      // Round LM-C72: in a network a loop goes to the outside, not over the ties to the next person.
      const side = style === "network" && source.x < middle - 1 ? -1 : 1;
      const x = source.x + side * source.w / 2, y = source.y;
      const lane = pairs.get(JSON.stringify([edge.source,edge.target]))!.indexOf(edge);
      const extent = side * (85 + lane * 24);
      routeBounds.push({x:x+extent,y:y-65},{x:x+extent,y:y+65});
      return { ...edge, path: `M ${x} ${y-15} C ${x+extent} ${y-65} ${x+extent} ${y+65} ${x} ${y+15}`, x: x+extent*0.75, y: y-12+lane*14, width: 1.2 + 3.8 * Math.sqrt(Math.abs(edge.value) / maxValue) };
    }
    const dx = target.x - source.x, dy = target.y - source.y;
    const border = (node: ModelGraphNodeLayout, x: number, y: number) => { const scale = Math.min(x ? node.w / 2 / Math.abs(x) : Infinity, y ? node.h / 2 / Math.abs(y) : Infinity); return { x: node.x + x * scale, y: node.y + y * scale }; };
    const a = border(source, dx, dy), b = border(target, -dx, -dy);
    const pair = pairs.get(JSON.stringify([edge.source, edge.target].sort()))!;
    const lane = (pair.indexOf(edge) - (pair.length - 1) / 2) * 34;
    const orientation = source.id < target.id ? 1 : -1;
    const length = Math.hypot(dx, dy);
    const cx = (a.x+b.x)/2 - dy/length * lane * orientation, cy = (a.y+b.y)/2 + dx/length * lane * orientation;
    routeBounds.push(a,b,{x:cx,y:cy});
    return { ...edge, path: `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`, x: (a.x+2*cx+b.x)/4, y: (a.y+2*cy+b.y)/4 - 7, width: 1.2 + 3.8 * Math.sqrt(Math.abs(edge.value)/maxValue) };
  });
  // Round LM-C72: two people's ties to each other had their weights printed over each other. The spots are found in the
  // Process map's label size (6.1 a character, the network's are 7.3).
  const size = 7.3 / 6.1, wide = (edge: ModelGraphEdgeLayout) => edge.label.length * 7.3;
  const spots = style === "network" ? placeEdgeLabels(drawn.map(edge => ({ key: edge.id, x: (edge.x - wide(edge) / 2) / size, y: (edge.y - 4) / size, text: edge.label, weight: Math.abs(edge.value) })),
    nodes.map(node => ({ x: node.x / size, y: node.y / size, w: node.w / size, h: node.h / size }))) : null;
  const routed = drawn.map(edge => { const spot = spots?.get(edge.id); return spot ? { ...edge, x: spot.x * size + wide(edge) / 2, y: spot.y * size + 4 } : edge; });
  // An oval of many people needs the panel's whole width.
  const margin = style === "network" ? { x: 16, y: 24 } : { x: 50, y: 70 }, aside = style === "network" ? 40 : 130;
  const minX = Math.min(style === "network" ? Infinity : 0, ...nodes.map(node => node.x-node.w/2), ...routeBounds.map(point => point.x), ...routed.map(edge => edge.x-aside));
  const minY = Math.min(style === "network" ? Infinity : 0, ...nodes.map(node => node.y-node.h/2), ...routeBounds.map(point => point.y), ...routed.map(edge => edge.y-20));
  const maxX = Math.max(300, ...nodes.map(node => node.x+node.w/2), ...routeBounds.map(point => point.x), ...routed.map(edge => edge.x+aside));
  const maxY = Math.max(200, ...nodes.map(node => node.y+node.h/2), ...routeBounds.map(point => point.y), ...routed.map(edge => edge.y+20));
  return { nodes, edges: routed, fit: { x: minX-margin.x, y: minY-margin.y, w: maxX-minX+2*margin.x, h: maxY-minY+2*margin.y }, totalNodes: graph.nodes.length, totalEdges: graph.edges.length, qualifiedEdges: qualified.length };
}
