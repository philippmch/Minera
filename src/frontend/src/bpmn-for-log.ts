// Round RI: a drawn process as the check reads it: its steps by the names the log has for them.
//
// The server reads a BPMN file by pm4py's rules: events are no steps, and a process without a drawn start or end is refused. A
// drawing somebody made for people is written anew here for it. Events the log records become steps, what the log does not
// record is passed without being asked for, and what the BPMN rules say goes without drawing is drawn: a step nothing leads to
// begins the process, one that leads nowhere ends it. Ways that go side by side and are not brought together again are, before
// the end (parallel-parts.ts): the check needs one end.
import { isStep, type BpmnFile, type BpmnNode } from "./bpmn-file";
import type { StepMatch } from "./model-steps";
import { anyWaysPaired, namedChoice, ownEnds, type DrawnPart, type PartNode } from "./parallel-parts";
import { xmlEscape } from "./sheet-export";

export interface LogBpmn { xml: string; /** Parts the check cannot hold cases to, by name. */ left: string[]; }

interface Out { id: string; element: string; attributes: string; inside: string; }

/** The process with the log's step names; `match` says which these are. */
export function bpmnForLog(file: BpmnFile, process: string, match: StepMatch): LogBpmn {
  const left: string[] = [];
  let made = 0;
  const fresh = () => `minera_${++made}`;
  const element = ({ element: name, id, attributes, inside }: Out) => `<${name} id="${xmlEscape(id)}"${attributes}>${inside}</${name}>`;
  const flow = (from: string, to: string) => `<sequenceFlow id="${fresh()}" sourceRef="${xmlEscape(from)}" targetRef="${xmlEscape(to)}"/>`;
  const named = (name: string) => ` name="${xmlEscape(name)}"`;
  /** Any of these, one after the other, as often as they come; none at all where `none`. */
  const anyOf = (steps: readonly string[], none: boolean): string => {
    const [start, end, into, out, from] = [fresh(), fresh(), fresh(), fresh(), fresh()], tasks = steps.map((step) => ({ id: fresh(), step }));
    return `<startEvent id="${start}"/><endEvent id="${end}"/><exclusiveGateway id="${into}"/><exclusiveGateway id="${out}"/><exclusiveGateway id="${from}"/>`
      + tasks.map(({ id, step }) => `<task id="${id}"${named(step)}/>${flow(out, id)}${flow(id, from)}`).join("") + flow(start, into) + flow(into, out) + flow(from, into) + flow(from, end) + (none ? flow(out, end) : "");
  };
  const steps = (node: BpmnNode): readonly string[] => isStep(node, file) ? match.get(node.name) ?? [] : [];
  /** One of the model's steps, by whichever names the log has for it. */
  const work = (id: string, own: readonly string[], repeats: boolean): Out => own.length > 1 || own.length && repeats ? { id, element: "subProcess", attributes: "", inside: anyOf(own, false) } : { id, element: "task", attributes: own.length ? named(own[0]) : "", inside: "" };

  const scope = (within: string | null): string => {
    const all = file.nodes.filter((node) => node.process === process && node.within === within);
    for (const node of all) if (node.byEvent) left.push(node.name || "a part begun by an event");
    let nodes = all.filter(({ byEvent }) => !byEvent);
    const ids = new Set(nodes.map(({ id }) => id));
    const edges = new Set(nodes.filter(({ kind }) => kind === "boundary").map(({ id }) => id));
    // An arrow to what stands at a step's edge says nothing: that comes from the step.
    let flows = file.flows.filter((own) => own.process === process && ids.has(own.from) && ids.has(own.to) && !edges.has(own.to)).map(({ from, to, name }) => ({ from, to, name }));
    // A link goes on where the other one of its name stands.
    for (const node of nodes) if (node.sign === "link" && !flows.some(({ from }) => from === node.id)) { const other = nodes.find((own) => own !== node && own.sign === "link" && own.name === node.name && !flows.some(({ to }) => to === own.id)); if (other) flows.push({ from: node.id, to: other.id, name: "" }); }
    const starts = nodes.filter(({ kind }) => kind === "start"), entered = () => new Set(flows.map(({ to }) => to));
    const begins = starts.length ? starts : nodes.filter(({ id, kind }) => kind !== "boundary" && kind !== "end" && !entered().has(id));
    // What nothing leads to in a process with a start is no part of its flow: what undoes a step, a box left lying about.
    const come = new Set<string>(), go = begins.map(({ id }) => id);
    for (let at = 0; at < go.length; at++) if (!come.has(go[at])) { come.add(go[at]); for (const { from, to } of flows) if (from === go[at]) go.push(to); for (const { id, on, sign } of nodes) if (on === go[at] && sign !== "compensate") go.push(id); }
    nodes = nodes.filter(({ id }) => come.has(id));
    flows = flows.filter(({ from, to }) => come.has(from) && come.has(to));
    if (!nodes.length) return written({ nodes, flows, begins: [], fork: null });
    const part: DrawnPart = { nodes, flows, begins: begins.map(({ id }) => id), fork: starts.length ? null : "parallel" };
    return written(ownEnds(part, fresh, (id) => nodes.some((node) => node.id === id && steps(node).length > 0)));
  };
  /** Ways side by side as one part that ends when all of them have. */
  const beside = ({ how, parts }: NonNullable<PartNode["beside"]>): string => {
    const [start, end, into, out] = [fresh(), fresh(), fresh(), fresh()], gate = how === "inclusive" ? "inclusiveGateway" : "parallelGateway";
    return `<startEvent id="${start}"/><endEvent id="${end}"/><${gate} id="${into}"/><${gate} id="${out}"/>${flow(start, into)}${flow(out, end)}` + parts.map((own) => {
      const id = fresh(), inside = `<subProcess id="${id}">${written(own)}</subProcess>`;
      if (!own.may) return inside + flow(into, id) + flow(id, out);
      const [first, done] = [fresh(), fresh()], gates = (...ids: string[]) => ids.map((gate) => `<exclusiveGateway id="${gate}"/>`).join("");
      if (own.may === "once") return inside + gates(first, done) + flow(into, first) + flow(first, id) + flow(first, done) + flow(id, done) + flow(done, out);
      const [again, more] = [fresh(), fresh()];
      return inside + gates(first, again, more, done) + flow(into, first) + flow(first, again) + flow(first, done) + flow(again, id) + flow(id, more) + flow(more, again) + flow(more, done) + flow(done, out);
    }).join("");
  };
  const written = (part: DrawnPart): string => {
    const { nodes, flows, begins, fork } = anyWaysPaired(part, fresh), out: string[] = [];
    if (!nodes.length) { const start = fresh(), end = fresh(); return `<startEvent id="${start}"/><endEvent id="${end}"/>${flow(start, end)}`; }
    if (fork || !nodes.some(({ kind, id }) => kind === "start" && begins.includes(id))) {
      const start = fresh();
      out.push(`<startEvent id="${start}"/>`);
      if (begins.length > 1) { const split = fresh(); out.push(`<${fork === "inclusive" ? "inclusiveGateway" : "parallelGateway"} id="${split}"/>`, flow(start, split), ...begins.map((id) => flow(split, id))); } else out.push(flow(start, begins[0]));
    }
    const leadsOn = new Map<string, typeof flows>();
    for (const own of flows) { const held = leadsOn.get(own.from); if (held) held.push(own); else leadsOn.set(own.from, [own]); }
    for (const node of nodes) {
      const { id, kind } = node, own = node.beside ? [] : steps(node), on = leadsOn.get(id) ?? [];
      let from = id;
      if (node.beside) out.push(element({ id, element: "subProcess", attributes: "", inside: beside(node.beside) }));
      else if (kind === "start") { out.push(`<startEvent id="${xmlEscape(id)}"/>`); if (own.length) { from = fresh(); out.push(element(work(from, own, false)), flow(id, from)); } }
      else if (kind === "end" && !on.length) {
        // The flows that end here go to the step first.
        if (own.length) { const end = fresh(); out.push(element(work(id, own, false)), `<endEvent id="${end}"/>`, flow(id, end)); } else out.push(`<endEvent id="${xmlEscape(id)}"/>`);
        continue;
      } else if (kind === "boundary") {
        out.push(`<boundaryEvent id="${xmlEscape(id)}" attachedToRef="${xmlEscape(node.on ?? "")}" cancelActivity="${node.interrupting}"${own.length === 1 ? named(own[0]) : ""}/>`);
        if (own.length > 1) { from = fresh(); out.push(element(work(from, own, false)), flow(id, from)); }
      } else if (kind === "event" || kind === "end") out.push(own.length ? element(work(id, own, false)) : `<intermediateThrowEvent id="${xmlEscape(id)}"/>`);
      else if (kind === "task") out.push(element(work(id, own, node.repeats)));
      else if (kind === "subprocess") {
        const inside = file.nodes.filter(({ within: held }) => held === id);
        if (!inside.length) out.push(element(work(id, own, node.repeats)));
        else if (node.adHoc) { const any = [...new Set(inside.flatMap(steps))]; out.push(any.length ? element({ id, element: "subProcess", attributes: "", inside: anyOf(any, true) }) : `<task id="${xmlEscape(id)}"/>`); }
        else if (node.repeats) { const [start, end, into, own_, back] = [fresh(), fresh(), fresh(), fresh(), fresh()]; out.push(element({ id, element: "subProcess", attributes: "", inside: `<startEvent id="${start}"/><endEvent id="${end}"/><exclusiveGateway id="${into}"/><subProcess id="${own_}">${scope(id)}</subProcess><exclusiveGateway id="${back}"/>${flow(start, into)}${flow(into, own_)}${flow(own_, back)}${flow(back, into)}${flow(back, end)}` })); }
        else out.push(element({ id, element: "subProcess", attributes: "", inside: scope(id) }));
      } else if (own.length) { from = fresh(); out.push(element(work(id, own, false)), `<${node.element} id="${from}"/>`, flow(id, from)); } // A choice that is a step of the log too.
      else out.push(`<${node.element} id="${xmlEscape(id)}"/>`);
      if (!on.length) { const end = fresh(); out.push(`<endEvent id="${end}"/>`, flow(from, end)); continue; }
      // Two arrows out of a step with what decides written on them are a choice drawn without its diamond.
      if (!/^(?:exclusive|parallel|inclusive|events|complex)$/.test(kind) && namedChoice(on)) { const choice = fresh(); out.push(`<exclusiveGateway id="${choice}"/>`, flow(from, choice)); from = choice; }
      out.push(...on.map(({ to }) => flow(from, to)));
    }
    return out.join("");
  };
  const body = scope(null);
  return { left, xml: `<?xml version="1.0" encoding="UTF-8"?>\n<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" targetNamespace="https://minera.local/check"><process id="${xmlEscape(process || "process")}" isExecutable="false">${body}</process></definitions>\n` };
}

const TRANSITION = /<transition id="([^"]*)">\s*<name><text>([^<]*)<\/text><\/name>(\s*<toolspecific\b[^>]*\$invisible\$[^>]*\/>)?\s*<\/transition>/g;

/** A net as the server writes it, with the log's step names in place of the model's: a step the log does not have is passed without being asked for. */
export function pnmlForLog(pnml: string, match: StepMatch): string {
  let made = 0;
  const places: string[] = [], arcs: string[] = [], leaves = new Map<string, string>(), silent = (id: string) => `<transition id="${id}"><name><text>tau</text></name><toolspecific tool="ProM" version="6.4" activity="$invisible$" localNodeID="${id}"/></transition>`;
  const net = pnml.replace(TRANSITION, (whole, id: string, name: string, invisible: string | undefined) => {
    if (invisible) return whole;
    const own = match.get(name.replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, code) => String.fromCodePoint(parseInt(code, hex ? 16 : 10))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&"));
    if (!own) return whole;
    if (!own.length) return silent(id);
    const visible = (at: string, step: string) => `<transition id="${at}"><name><text>${xmlEscape(step)}</text></name></transition>`;
    if (own.length === 1) return visible(id, own[0]);
    // Any of them, as often as they come: one leads in, all lead on, and the last one leads out.
    const key = `minera_${++made}`, before = `${key}_before`, after = `${key}_after`, last = `${key}_last`;
    places.push(...[before, after].map((place) => `<place id="${place}"><name><text>${place}</text></name></place>`));
    leaves.set(id, last);
    arcs.push(`<arc id="${key}_in" source="${id}" target="${before}"/>`, `<arc id="${key}_out" source="${after}" target="${last}"/>`);
    return silent(id) + silent(last) + own.map((step, at) => { const [first, more] = [`${key}_f${at}`, `${key}_m${at}`]; arcs.push(`<arc id="${first}_i" source="${before}" target="${first}"/>`, `<arc id="${first}_o" source="${first}" target="${after}"/>`, `<arc id="${more}_i" source="${after}" target="${more}"/>`, `<arc id="${more}_o" source="${more}" target="${after}"/>`); return visible(first, step) + visible(more, step); }).join("");
  }).replace(/<arc id="([^"]*)" source="([^"]*)"/g, (whole, id: string, source: string) => leaves.has(source) ? `<arc id="${id}" source="${leaves.get(source)}"` : whole);
  return places.length ? net.replace(/<\/page>/, `${places.join("")}${arcs.join("")}</page>`) : net;
}
