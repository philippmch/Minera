// Round RJ: a drawn process as a way from step to step: which steps of the log lead to a step, which come next on each arrow out of
// a choice, and in whose lane a step stands.
//
// The drawing has events, diamonds and steps the log does not record between the steps it does. How long cases wait before a step
// and which way they go at a choice are read on the log, which only knows the latter: everything else is looked through here.
import { isStep, planeOf, type BpmnFile, type BpmnFlow, type BpmnNode } from "./bpmn-file";
import { saysAnyTime } from "./any-time";
import { isAllowedLine, isRuleLine } from "./said-rules";
import type { StepMatch } from "./model-steps";

/** Where a part of the drawing leads: the log's steps that come next, by their names, and whether a case can be over before any of them. */
export interface Reach { steps: ReadonlySet<string>; ends: boolean; }
export interface ChoiceBranch { /** The arrow's id. */ id: string; name: string; condition: string; next: Reach; /** The step (or the next choice, by its question) it leads to in the drawing; null for the end, or where several come at once. */ to: string | null;
  /** Round RR: every step of the log a case can still come to on it before it is at this choice again; `past`: it has none of its own, only what comes after the other way too, whose first step this is. */ far: ReadonlySet<string>; past?: string; }
export interface ModelChoice { id: string; name: string; /** Several of its ways can be gone at once. */ several: boolean; branches: readonly ChoiceBranch[]; /** The log's steps cases come to it from; `first`: a case can begin with it. */ from: ReadonlySet<string>; first: boolean; /** Round RK: a clock stands on one of its ways: the case waits for what comes first, and nothing decides. */ clock?: true; /** What a remark tied to it says: "ab 400.000 € Darlehenssumme". */ note?: string;
  /** Round RR: the log's steps that stand before it, and those a case can come to without being here. */ earlier: ReadonlySet<string>; around: ReadonlySet<string>; }

export interface ModelFlow {
  /** The log's steps right before the step drawn as `id`; null for one the log does not have. */
  before(id: string): Reach | null;
  /** Round RK: the log's steps cases come to any place of the drawing from, and those that come next after it. */
  comes(id: string): Reach;
  goes(id: string): Reach;
  /** Round RN: every step of the log that stands before a place of the drawing, however far, and not after it as well. */
  earlier(id: string): ReadonlySet<string>;
  choices: readonly ModelChoice[];
}

const MAY_CHOOSE = /^(?:exclusive|inclusive|events|complex)$/;

/** Reads the process's arrows; `match`: which step of the log each of its steps is, `names`: the log's steps. */
export function modelFlow(file: BpmnFile, process: string, match: StepMatch, names: readonly string[]): ModelFlow {
  const has = new Set(names), nodes = file.nodes.filter((node) => node.process === process), byId = new Map(nodes.map((node) => [node.id, node]));
  const inLog = new Map<string, readonly string[]>(nodes.flatMap((node) => { const own = isStep(node, file) ? (match.get(node.name) ?? []).filter((name) => has.has(name)) : []; return own.length ? [[node.id, own] as const] : []; }));
  const out = new Map<string, BpmnFlow[]>(), entered = new Set<string>(), inner = new Map<string, BpmnNode[]>();
  for (const flow of file.flows) if (flow.process === process && byId.has(flow.from) && byId.has(flow.to)) { const held = out.get(flow.from); if (held) held.push(flow); else out.set(flow.from, [flow]); entered.add(flow.to); }
  for (const node of nodes) if (node.within !== null) { const held = inner.get(node.within); if (held) held.push(node); else inner.set(node.within, [node]); }
  const begins = (all: readonly BpmnNode[]) => { const own = all.filter(({ byEvent }) => !byEvent), starts = own.filter(({ kind }) => kind === "start"); return (starts.length ? starts : own.filter(({ id, kind }) => kind !== "boundary" && kind !== "end" && !entered.has(id))).map(({ id }) => id); };
  // A subprocess is left where nothing leads on in it; what leads on from it is where a step of it goes then.
  const after = (node: BpmnNode): string[] => {
    const own = out.get(node.id);
    if (own) return own.map(({ to }) => to);
    if (node.sign === "link") { const other = nodes.find((one) => one !== node && one.sign === "link" && one.name === node.name && !entered.has(one.id)); if (other) return [other.id]; }
    const around = node.within === null ? undefined : byId.get(node.within);
    return around ? after(around) : [];
  };
  const hanging = new Map<string, string[]>();
  for (const { id, kind, on, sign } of nodes) if (kind === "boundary" && on && sign !== "compensate") { const held = hanging.get(on); if (held) held.push(id); else hanging.set(on, [id]); }
  const follows = (id: string): { to: string[]; over: boolean } => {
    const node = byId.get(id)!, inside = inner.get(id), to = [...inside ? begins(inside) : after(node), ...hanging.get(id) ?? []];
    return { to, over: !to.length };
  };
  /** The log's steps come to from these places first. */
  const reach = (from: readonly string[]): Reach => {
    const steps = new Set<string>(), come = new Set<string>(), waiting = [...from];
    let ends = false;
    for (let at = 0; at < waiting.length; at++) {
      const id = waiting[at], own = inLog.get(id);
      if (come.has(id) || !byId.has(id)) continue;
      come.add(id);
      if (own) { for (const name of own) steps.add(name); continue; }
      const { to, over } = follows(id);
      if (over) ends = true;
      waiting.push(...to);
    }
    return { steps, ends };
  };
  /** What leads to what, the other way round. */
  const back = new Map<string, string[]>(), top = nodes.filter(({ within }) => within === null), starts = new Set(begins(top));
  for (const node of nodes) for (const to of follows(node.id).to) { const held = back.get(to); if (held) held.push(node.id); else back.set(to, [node.id]); }
  const reachBack = (id: string): Reach => {
    const steps = new Set<string>(), come = new Set<string>(), waiting = [...back.get(id) ?? []];
    let ends = starts.has(id);
    for (let at = 0; at < waiting.length; at++) {
      const other = waiting[at], own = inLog.get(other);
      if (come.has(other)) continue;
      come.add(other);
      if (own) { for (const name of own) steps.add(name); continue; }
      if (starts.has(other)) ends = true;
      waiting.push(...back.get(other) ?? []);
    }
    return { steps, ends };
  };
  /** All there is from a place on, one way or the other. */
  const allFrom = (id: string, next: (id: string) => readonly string[]) => { const come = new Set<string>(), waiting = [...next(id)]; for (let at = 0; at < waiting.length; at++) if (!come.has(waiting[at])) { come.add(waiting[at]); waiting.push(...next(waiting[at])); } return come; };
  const earlierOf = (id: string) => new Set([...allFrom(id, (own) => back.get(own) ?? [])].flatMap((own) => own === id ? [] : inLog.get(own) ?? []));
  const earlier = (id: string) => { const later = allFrom(id, (own) => byId.has(own) ? follows(own).to : []); return new Set([...allFrom(id, (own) => back.get(own) ?? [])].flatMap((own) => own === id || later.has(own) ? [] : inLog.get(own) ?? [])); };
  /** Round RR: the log's steps there are from these places on, as far as cases get without coming to `but`. */
  const allBut = (from: readonly string[], but: string) => { const come = new Set([but]), waiting = [...from], steps = new Set<string>(); for (let at = 0; at < waiting.length; at++) if (!come.has(waiting[at]) && byId.has(waiting[at])) { come.add(waiting[at]); for (const name of inLog.get(waiting[at]) ?? []) steps.add(name); waiting.push(...follows(waiting[at]).to); } return steps; };
  const notes = notesOf(file, process);
  const choices = nodes.flatMap((node): ModelChoice[] => {
    const flows = out.get(node.id) ?? [];
    // Two arrows out of a step with what decides written on them are a choice drawn without its diamond.
    if (flows.length < 2 || !(MAY_CHOOSE.test(node.kind) || node.kind !== "parallel" && flows.filter(({ name, condition }) => name || condition).length >= flows.length - 1)) return [];
    const own = inLog.get(node.id), before: Reach = own ? { steps: new Set(own), ends: false } : reachBack(node.id);
    const branches = flows.map(({ id, name, condition = "", to }): ChoiceBranch => ({ id, name, condition, next: reach([to]), to: leadsTo(to), far: allBut([to], node.id) }));
    // A way that only goes round the steps of the one other is told by these: "no" leads past the second approval, whatever comes next.
    const round = branches.filter((one) => one.far.size && ownSteps(branches, one).length === 0), other = branches.length === 2 && round.length === 1 ? branches.find((one) => one !== round[0])! : null;
    if (other?.to && ownSteps(branches, other).length) round[0].past = other.to;
    return [{ id: node.id, name: MAY_CHOOSE.test(node.kind) ? node.name : "", several: node.kind === "inclusive" || node.kind === "complex", from: before.steps, first: before.ends, ...(node.kind === "events" && flows.some(({ to }) => byId.get(to)?.sign === "timer") ? { clock: true as const } : {}), ...(notes.has(node.id) ? { note: notes.get(node.id)!.join(" ") } : {}),
      earlier: earlierOf(node.id), around: allBut(begins(top), node.id), branches }];
  });
  function leadsTo(id: string): string | null {
    for (let next: string | undefined = id, come = new Set<string>(); next !== undefined && !come.has(next);) {
      const node: BpmnNode | undefined = byId.get(next), to: string[] = node ? follows(next).to : [];
      if (!node || node.name && (isStep(node, file) || to.length > 1)) return node?.name ?? null;
      if (to.length > 1) return null;
      come.add(next);
      next = to[0];
    }
    return null;
  }
  return { choices, before: (id) => inLog.has(id) ? reachBack(id) : null, comes: reachBack, earlier, goes: (id) => { const node = byId.get(id); return node ? reach(after(node)) : { steps: new Set(), ends: false }; } };
}

/** Round RR: the steps only this way of a choice comes to. */
export const ownSteps = (branches: readonly Pick<ChoiceBranch, "far">[], own: Pick<ChoiceBranch, "far">): string[] => [...own.far].filter((step) => !branches.some((one) => one !== own && one.far.has(step)));

/** So far from a step a remark still stands beside it, in heights of a step; and so much farther the next one must be. */
const BESIDE = 1.2, FARTHER = 1.5;
/** Round RL: remarks no line ties to anything, by the step or choice they are drawn beside. Most who draw leave the dotted line out. */
function looseNotes(file: BpmnFile, process: string, tied: ReadonlySet<string>): [note: string, node: string][] {
  const shapes = planeOf(file, process)?.shapes;
  if (!shapes) return [];
  const all = file.nodes.flatMap(({ id, kind, process: own }) => { const box = shapes.get(id); return own === process && box && box.w > 0 && kind !== "subprocess" ? [{ id, kind, box }] : []; });
  const heights = all.filter(({ kind }) => kind === "task").map(({ box }) => box.h).sort((a, b) => a - b), high = heights[heights.length >> 1] ?? 80;
  return file.notes.flatMap(({ id, text }): [string, string][] => {
    const own = shapes.get(id);
    if (!text || !own || !(own.w > 0) || tied.has(id) || saysAnyTime(text) || isRuleLine(text) || isAllowedLine(text)) return [];
    const near = all.map(({ id: node, box }) => ({ node, gap: Math.hypot(Math.max(0, box.x - own.x - own.w, own.x - box.x - box.w), Math.max(0, box.y - own.y - own.h, own.y - box.y - box.h)) })).sort((a, b) => a.gap - b.gap);
    return near.length && near[0].gap <= BESIDE * high && (near.length < 2 || near[1].gap >= Math.max(FARTHER * near[0].gap, near[0].gap + 0.1 * high)) ? [[id, near[0].node]] : [];
  });
}

/** Round RK: the remarks tied to a step, a choice or an arrow, by its id. `process`: also those only drawn beside one of its steps. */
export function notesOf(file: BpmnFile, process: string): Map<string, string[]> {
  const { notes, links } = file;
  const said = new Map(notes.filter(({ text }) => text).map(({ id, text }) => [id, text])), found = new Map<string, string[]>();
  for (const { from, to } of links) for (const [note, other] of [[from, to], [to, from]]) { const text = note === undefined ? undefined : said.get(note); if (text !== undefined && other !== undefined && !said.has(other)) { const held = found.get(other); if (held) held.push(text); else found.set(other, [text]); } }
  const tied = new Set(links.flatMap(({ from, to }) => [from, to]).filter((id) => id !== undefined && said.has(id)) as string[]);
  for (const [note, node] of looseNotes(file, process, tied)) { const held = found.get(node); if (held) held.push(said.get(note)!); else found.set(node, [said.get(note)!]); }
  return found;
}

/** The lane each step of the drawing stands in, by the step's id: the one the file says, or the one it is drawn in; only lanes with a name. */
export function lanesOf(file: BpmnFile, process: string): Map<string, string> {
  const found = new Map<string, string>(), named = new Map(file.lanes.filter((lane) => lane.process === process && lane.name).map((lane) => [lane.id, lane]));
  if (!named.size) return found;
  // A lane in a lane comes after it.
  for (const { id, holds } of named.values()) for (const node of holds) found.set(node, id);
  const shapes = planeOf(file, process)?.shapes, nodes = file.nodes.filter((node) => node.process === process), byId = new Map(nodes.map((node) => [node.id, node]));
  for (const { id } of nodes) {
    const box = shapes?.get(id);
    if (found.has(id) || !box || !(box.w > 0)) continue;
    let least = Infinity;
    for (const lane of named.keys()) { const own = shapes!.get(lane), x = box.x + box.w / 2, y = box.y + box.h / 2; if (own && x >= own.x && x <= own.x + own.w && y >= own.y && y <= own.y + own.h && own.w * own.h < least) { least = own.w * own.h; found.set(id, lane); } }
  }
  // What is in a subprocess stands where that stands.
  const laneOf = (id: string | null): string | undefined => id === null ? undefined : found.get(id) ?? laneOf(byId.get(id)?.within ?? null);
  for (const { id, within } of nodes) if (!found.has(id)) { const own = laneOf(within); if (own) found.set(id, own); }
  return found;
}
