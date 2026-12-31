// Round RK: ways of a drawing that go side by side, each to an end of its own.
//
// The BPMN rules let a process go on in several places at once and be over when the last of them is. That is how people draw:
// "Send goods" and "Send invoice" after a "+", each with an end of its own; a reminder at a step's edge that leads
// nowhere. The check needs a process with one end, all of it done by then. So what goes on side by side is put into
// one part here, which is over when each of its ways is. Ways that a "+" brings together are left as they were drawn.
import type { BpmnNode } from "./bpmn-file";

export interface PartFlow { from: string; to: string; name: string; }
/** A node, or ways side by side that stand for one. */
export type PartNode = BpmnNode & { beside?: { how: "parallel" | "inclusive"; parts: DrawnPart[] } };
export interface DrawnPart {
  nodes: PartNode[]; flows: PartFlow[];
  begins: string[];
  /** How several beginnings go together, where no start is drawn. */
  fork: "parallel" | "inclusive" | null;
  /** A way that need not be gone, or can be gone again and again. */
  may?: "once" | "often";
}

const GATE = /^(?:exclusive|parallel|inclusive|events|complex)$/;
const AGAIN = /^\s*R|\b(?:every|each|daily|weekly|monthly|hourly|repeat\w*|jede[nrsm]?|täglich|wöchentlich|monatlich|stündlich|wiederholt|chaque|cada|ogni|elke)\b/iu;

/** Whether what stands at a step's edge can come more than once while the step goes on. */
const comesOften = ({ sign, time, name }: BpmnNode) => sign !== "timer" || AGAIN.test(time ?? "") || AGAIN.test(name);

const made = (id: string, kind: BpmnNode["kind"], element: string): PartNode => ({ id, kind, element, name: "", within: null, process: "", sign: null, on: null, interrupting: false, repeats: false, byEvent: false, adHoc: false });

/** The part with its side-by-side ways put together, wherever they can be told apart; `isTold`: the log has this node. */
export function ownEnds(part: DrawnPart, fresh: () => string, isTold: (id: string) => boolean): DrawnPart {
  let { nodes, flows, begins, fork } = part;
  // An end several ways lead to is over for each of them by itself, unless the log records it.
  for (const node of nodes) if (node.kind === "end" && !node.beside && !isTold(node.id) && !flows.some(({ from }) => from === node.id)) {
    for (const own of flows.filter(({ to }) => to === node.id).slice(1)) { const id = fresh(); nodes = [...nodes, { ...node, id }]; flows = flows.map((flow) => flow === own ? { ...flow, to: id } : flow); }
  }
  let next = new Map<string, string[]>();
  const look = () => {
    next = new Map(nodes.map(({ id }) => [id, []]));
    for (const { from, to } of flows) next.get(from)?.push(to);
    for (const { id, on, kind, sign } of nodes) if (kind === "boundary" && on && sign !== "compensate") next.get(on)?.push(id);
  };
  const reach = (from: readonly string[], not: (id: string) => boolean): Set<string> => {
    const come = new Set<string>(), go = [...from];
    for (let at = 0; at < go.length; at++) if (!come.has(go[at]) && !not(go[at])) { come.add(go[at]); go.push(...next.get(go[at]) ?? []); }
    return come;
  };
  /** Whether these are come to from nowhere but `by` and each other. */
  const only = (own: ReadonlySet<string>, by: string | null) => (by === null || !begins.some((id) => own.has(id)))
    && !flows.some(({ from, to }) => own.has(to) && from !== by && !own.has(from)) && !nodes.some(({ id, kind, on }) => kind === "boundary" && own.has(id) && on !== by && !own.has(on ?? ""));
  /** What is in `own`, as a part of its own: an arrow out of it is an end there. */
  const cut = (own: ReadonlySet<string>, from: string[], how: DrawnPart["fork"]): DrawnPart => {
    const out = flows.filter((flow) => own.has(flow.from) && !own.has(flow.to)).map((flow) => ({ ...flow, to: fresh() }));
    return ownEnds({ nodes: [...nodes.filter(({ id }) => own.has(id)), ...out.map(({ to }) => made(to, "end", "endEvent"))], flows: [...flows.filter((flow) => own.has(flow.from) && own.has(flow.to)), ...out], begins: from, fork: how }, fresh, isTold);
  };
  const drop = (own: ReadonlySet<string>) => { nodes = nodes.filter(({ id }) => !own.has(id)); flows = flows.filter(({ from, to }) => !own.has(from) && !own.has(to)); };
  const together = (id: string, how: "parallel" | "inclusive", parts: DrawnPart[]): PartNode => ({ ...made(id, "subprocess", "subProcess"), beside: { how, parts } });

  // What stands at a step's edge and does not stop it begins a way beside the step, which need not be gone.
  for (const { id: step } of nodes) {
    look();
    const edges = nodes.filter(({ kind, on, interrupting, sign }) => kind === "boundary" && on === step && !interrupting && sign !== "compensate");
    if (!edges.length) continue;
    const edge = new Set(edges.map(({ id }) => id)), main = reach([step], (id) => edge.has(id)), sides = edges.map((node) => ({ node, own: reach([node.id], (id) => main.has(id)) }));
    if (sides.some(({ node, own }) => !only(own, step) || sides.some((other) => other.node !== node && [...other.own].some((id) => own.has(id))))) continue;
    const parts = sides.map(({ node, own }): DrawnPart => {
      const side = cut(own, [node.id], "parallel");
      return { ...side, may: comesOften(node) ? "often" : "once", nodes: side.nodes.map((held) => held.id === node.id ? { ...held, kind: "event", element: "intermediateCatchEvent", on: null } : held) };
    });
    // A longer way can go on when the step is long done, where nothing brings the case back to the step or out of what follows it.
    const long = sides.some(({ own }) => [...own].filter(isTold).length > 1), back = flows.some(({ from, to }) => main.has(to) && (sides.some(({ own }) => own.has(from)) || to === step && main.has(from)));
    const after = new Set([...main].filter((id) => id !== step)), at = fresh();
    for (const { own } of sides) drop(own);
    if (long && !back && !begins.includes(step) && only(after, step)) {
      const into = flows.filter(({ to }) => to === step), body = cut(main, [step], "parallel");
      drop(main);
      nodes = [...nodes, together(at, "parallel", [body, ...parts])];
      flows = [...flows, ...into.map((flow) => ({ ...flow, to: at }))];
    } else {
      // Else it is over with the step; what stops the step stops both.
      const inner = nodes.find(({ id }) => id === step)!;
      nodes = nodes.map((node) => node === inner ? together(at, "parallel", [{ nodes: [inner], flows: [], begins: [step], fork: "parallel" }, ...parts]) : node.on === step ? { ...node, on: at } : node);
      flows = flows.map((flow) => ({ ...flow, from: flow.from === step ? at : flow.from, to: flow.to === step ? at : flow.to }));
      begins = begins.map((id) => id === step ? at : id);
    }
  }

  // Ways that part at a split, or where several arrows leave a step.
  for (;;) {
    look();
    const kindOf = new Map(nodes.map((node) => [node.id, node.kind])), leaves = new Set(flows.map(({ from }) => from));
    const splits: { from: string | null; how: "parallel" | "inclusive"; to: string[] }[] = nodes.flatMap(({ id, kind }) => {
      const on = flows.filter(({ from }) => from === id);
      return on.length > 1 && (kind === "parallel" || kind === "inclusive" || !GATE.test(kind) && !namedChoice(on)) ? [{ from: id, how: kind === "inclusive" ? "inclusive" as const : "parallel" as const, to: on.map(({ to }) => to) }] : [];
    });
    if (fork && begins.length > 1) splits.push({ from: null, how: fork, to: begins });
    let best: { from: string | null; how: "parallel" | "inclusive"; region: Set<string>; join: string | null; groups: { own: Set<string>; to: string[] }[] } | null = null;
    for (const { from, how, to } of splits) {
      const ways = to.map((id) => reach([id], (at) => at === from)), ends = (own: ReadonlySet<string>) => [...own].some((id) => !leaves.has(id)), returns = (own: ReadonlySet<string>) => flows.some((flow) => flow.to === from && own.has(flow.from));
      // Where all of them meet, whatever way each goes.
      const join = [...ways[0]].find((id) => ways.every((own) => own.has(id)) && to.every((begin) => { const own = reach([begin], (at) => at === id || at === from); return !ends(own) && !returns(own); })) ?? null;
      const own = to.map((id) => reach([id], (at) => at === join || at === from)), region = new Set(own.flatMap((held) => [...held]));
      if (!region.size || returns(region) || !only(region, from) || best && best.region.size <= region.size) continue;
      const groups: { own: Set<string>; to: string[] }[] = [];
      own.forEach((held, at) => {
        const same = groups.filter((group) => [...held].some((id) => group.own.has(id)));
        for (const group of same) groups.splice(groups.indexOf(group), 1);
        groups.push({ own: new Set([...held, ...same.flatMap((group) => [...group.own])]), to: [...new Set([...same.flatMap((group) => group.to), to[at]])] });
      });
      if (groups.length < 2) continue;
      // Split and join by the same sign, one arrow from each way: as the check reads it.
      if (join && kindOf.get(join) === how && flows.filter((flow) => flow.to === join).length === to.length && groups.length === to.length) continue;
      best = { from, how, region, join, groups };
    }
    if (!best) {
      // An "O" where only one way at a time arrives brings nothing together: it is a plain meeting of ways.
      const met = splits.flatMap(({ from, to }) => { const ways = to.map((id) => reach([id], (at) => at === from)); return nodes.filter(({ id }) => ways.filter((own) => own.has(id)).length > 1).map(({ id }) => id); }), several = new Set(met);
      return { ...part, nodes: nodes.map((node) => node.kind === "inclusive" && !several.has(node.id) && flows.filter(({ from }) => from === node.id).length < 2 ? { ...node, kind: "exclusive", element: "exclusiveGateway" } : node), flows, begins, fork };
    }
    const { from, how, region, join, groups } = best, at = fresh(), parts = groups.map((group) => group.own.size ? cut(group.own, group.to, how) : { nodes: [], flows: [], begins: [], fork: null });
    flows = flows.filter((flow) => flow.from !== from);
    drop(region);
    nodes = [...nodes, together(at, how, parts)];
    if (from === null) { begins = [at]; fork = null; } else flows = [...flows, { from, to: at, name: "" }];
    if (join) flows = [...flows, { from: at, to: join, name: "" }];
  }
}

/** Two arrows out of a step with what decides written on them: a choice drawn without its diamond. */
export const namedChoice = (on: readonly PartFlow[]) => on.length > 1 && on.filter(({ name }) => name).length >= on.length - 1;

/**
 * Round RM: the check takes "one or more of these ways" only where all of them come together again at one place that nothing
 * else leads to. That place is drawn here where the ways simply end at the same step; where they do not come together, or one
 * leads back, one way is gone at a time.
 */
export function anyWaysPaired(part: DrawnPart, fresh: () => string): DrawnPart {
  if (!part.nodes.some(({ kind }) => kind === "inclusive")) return part;
  let { nodes, flows } = part;
  const out = (id: string) => flows.filter(({ from }) => from === id), into = (id: string) => flows.filter(({ to }) => to === id), paired = new Set<string>();
  const reach = (from: string, not: string): Set<string> => {
    const come = new Set<string>([from]);
    for (const id of come) if (id !== not) { for (const { to } of out(id)) come.add(to); for (const { id: own, on } of nodes) if (on === id) come.add(own); }
    return come;
  };
  const gate = (kind: "inclusive" | "exclusive") => { const own = made(fresh(), kind, `${kind}Gateway`); nodes = [...nodes, own]; return own.id; };
  for (const { id } of part.nodes.filter(({ kind, beside }) => kind === "inclusive" && !beside)) {
    if (out(id).length < 2) continue;
    const ways = out(id).map((flow) => ({ flow, come: reach(flow.to, id) }));
    // As it was drawn, where the check can tell the place: each way comes to it by an arrow of its own, and no other arrow does.
    const drawn = nodes.filter((node) => node.kind === "inclusive" && node.id !== id && into(node.id).length === ways.length).filter((node) => { const used = new Set<PartFlow>(); return ways.every(({ flow, come }) => { const by = into(node.id).filter((own) => !used.has(own) && (own === flow || come.has(own.from))); if (by.length === 1) used.add(by[0]); return by.length === 1; }); });
    if (drawn.length === 1) { paired.add(id); paired.add(drawn[0].id); continue; }
    if (ways.some(({ come }) => come.has(id))) continue;
    const common = [...ways[0].come].filter((own) => ways.every(({ come }) => come.has(own))), place = common.find((own) => { const after = reach(own, id); return common.every((other) => after.has(other)); });
    if (place === undefined) continue;
    const after = reach(place, id), own = ways.map(({ flow, come }) => ({ flow, held: new Set([...come].filter((step) => !after.has(step))) }));
    // Each way by itself, nothing leads into it from beside, and all of it leads to the place.
    if (after.has(id) || own.some(({ held }, at) => [...held].some((step) => !out(step).length && !nodes.some(({ on }) => on === step) || own.some((other, index) => index !== at && other.held.has(step)) || into(step).some(({ from }) => from !== id && !held.has(from)) || part.begins.includes(step)))) continue;
    const last = own.map(({ flow, held }) => flow.to === place ? [flow] : into(place).filter(({ from }) => held.has(from)));
    paired.add(id);
    if (nodes.find((node) => node.id === place)!.kind === "inclusive" && into(place).length === last.length && last.every(({ length }) => length === 1) && out(place).length < 2) { paired.add(place); continue; }
    const join = gate("inclusive");
    paired.add(join);
    for (const ends of last) {
      const to = ends.length > 1 ? gate("exclusive") : join;
      flows = flows.map((flow) => ends.includes(flow) ? { ...flow, to } : flow);
      if (to !== join) flows = [...flows, { from: to, to: join, name: "" }];
    }
    flows = [...flows, { from: join, to: place, name: "" }];
  }
  nodes = nodes.map((node) => node.kind === "inclusive" && !paired.has(node.id) ? { ...node, kind: "exclusive", element: "exclusiveGateway" } : node);
  // The check takes no gate that ways come together at and part from.
  for (const { id, kind } of nodes) if (kind === "inclusive" && out(id).length > 1 && into(id).length > 1) { const before = gate("exclusive"); flows = [...flows.map((flow) => flow.to === id ? { ...flow, to: before } : flow), { from: before, to: id, name: "" }]; }
  return { ...part, nodes, flows };
}
