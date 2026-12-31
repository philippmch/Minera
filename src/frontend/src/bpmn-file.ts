// Round RI: a BPMN file as it was drawn: its steps, what leads to what, and where everything stands on the page.
//
// The server reads a BPMN file into a Petri net, which knows nothing of events, lanes or places on the page. Whoever drew the
// process in Camunda, Signavio or Visio gets their own picture back here, and each of its steps and events can be held against
// a step of the log (model-steps.ts).
import { decodedMarkup } from "./markup-sheets";
import { timeSaid } from "./time-said";

export type BpmnKind = "task" | "start" | "end" | "event" | "boundary" | "exclusive" | "parallel" | "inclusive" | "events" | "complex" | "subprocess";

export interface BpmnNode {
  id: string;
  kind: BpmnKind;
  /** The element's own name: "userTask", "eventBasedGateway". */
  element: string;
  name: string;
  /** The subprocess it stands in; null at the top of its process. */
  within: string | null;
  process: string;
  /** What an event waits for or sends: "message", "timer", "terminate"; null for a plain one. */
  sign: string | null;
  /** Of `boundary`: the step it hangs on, and whether that step ends with it. */
  on: string | null;
  interrupting: boolean;
  /** Done several times, one after the other or side by side (the loop and the three lines on a step). */
  repeats: boolean;
  /** Of `subprocess`: begun by an event and in no flow; its steps in any order. */
  byEvent: boolean;
  adHoc: boolean;
  /** Round RK: of a timer: how long it waits, as an engine reads it: "P5D". */
  time?: string;
  /** Round RM: a diamond that names a piece of work ("Approval", then "approved" and "rejected"): a step and a choice in one. */
  asStep?: true;
  /** A state between two steps, as an event-driven process chain draws them: "Antrag ist erfasst". A log need not have it. */
  asState?: true;
}
export interface BpmnFlow { id: string; from: string; to: string; name: string; within: string | null; process: string; /** Round RJ: what decides, as an engine reads it: "${amount > 400000}". */ condition?: string; }
export interface BpmnProcess { id: string; name: string; }
export interface Box { x: number; y: number; w: number; h: number; }
export interface BpmnShape extends Box { label: Box | null; /** Of a pool or lane: its name stands at the left, turned. */ across: boolean; /** Of a subprocess: what is in it is drawn. */ expanded: boolean; }
export interface BpmnLine { points: readonly { x: number; y: number }[]; label: Box | null; }
export interface BpmnPlane { shapes: ReadonlyMap<string, BpmnShape>; lines: ReadonlyMap<string, BpmnLine>; }

export interface BpmnFile {
  processes: BpmnProcess[];
  nodes: BpmnNode[];
  flows: BpmnFlow[];
  /** Pools and lanes that have a name, by id. */
  pools: { id: string; name: string; process: string | null }[];
  lanes: { id: string; name: string; process: string; /** Round RJ: the ids of what stands in it, where the file says so. */ holds: string[] }[];
  /** What else is drawn: remarks, documents and stores, groups; and the dotted and dashed lines. */
  notes: { id: string; text: string }[];
  things: { id: string; kind: "data" | "store" | "group"; name: string }[];
  links: { id: string; kind: "message" | "note"; name: string; /** Round RK: what a dotted line ties together. */ from?: string; to?: string }[];
  planes: BpmnPlane[];
}

const KINDS: Record<string, BpmnKind> = {
  startEvent: "start", endEvent: "end", intermediateCatchEvent: "event", intermediateThrowEvent: "event", boundaryEvent: "boundary",
  exclusiveGateway: "exclusive", parallelGateway: "parallel", inclusiveGateway: "inclusive", eventBasedGateway: "events", complexGateway: "complex",
  subProcess: "subprocess", transaction: "subprocess", adHocSubProcess: "subprocess", task: "task", userTask: "task", serviceTask: "task", scriptTask: "task",
  manualTask: "task", sendTask: "task", receiveTask: "task", businessRuleTask: "task", callActivity: "task",
};
const TAG = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
const ATTRIBUTE = /(?:^|\s)(?:[\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const attributesOf = (text: string): Record<string, string> => {
  const own: Record<string, string> = {};
  for (const [, name, one, two] of text.matchAll(ATTRIBUTE)) own[name] ??= decodedMarkup(one ?? two ?? "");
  return own;
};
/** Names go over several lines in a drawing and are one line here. */
const oneName = (name: string | undefined) => (name ?? "").replace(/\s+/g, " ").trim();
const number = (value: string | undefined) => { const own = Number(value); return Number.isFinite(own) ? own : 0; };

const bareId = (id: string) => id.slice(id.indexOf(":") + 1);

/** Reads a BPMN file's text; null where it holds no process. */
export function readBpmn(xml: string): BpmnFile | null {
  const file: BpmnFile = { processes: [], nodes: [], flows: [], pools: [], lanes: [], notes: [], things: [], links: [], planes: [] };
  const nodes = new Map<string, BpmnNode>(), scopes: (string | null)[] = [], open: string[] = [];
  let process: string | null = null, said: ((text: string) => void) | null = null, text = "", from = 0, skipped = 0;
  // Of the drawing: the plane, and the shape or line whose bounds and points come next.
  let shapes = new Map<string, BpmnShape>(), lines = new Map<string, BpmnLine>(), shape: BpmnShape | null = null, points: { x: number; y: number }[] | null = null, line: { label: Box | null } | null = null, labelled = false;
  const nodeAbove = () => { for (let at = open.length - 1; at >= 0; at--) if (KINDS[open[at]]) return true; return false; };
  let node: BpmnNode | null = null;
  for (const match of xml.matchAll(TAG)) {
    const [whole, cdata, closing, local, attributes, alone] = match;
    if (said) text += decodedMarkup(xml.slice(from, match.index)) + (cdata ?? "");
    from = match.index + whole.length;
    if (!local) continue;
    if (closing) {
      if (skipped) { if (local === "extensionElements") skipped--; continue; }
      const at = open.lastIndexOf(local);
      if (at < 0) continue;
      open.length = at;
      if (said && /^(?:text|flowNodeRef|conditionExpression|timeDuration|timeCycle)$/.test(local)) { said(oneName(text)); said = null; }
      else if (local === "process") process = null;
      else if (KINDS[local] === "subprocess") scopes.pop();
      else if (local === "BPMNShape") shape = null;
      else if (local === "BPMNEdge") { points = null; line = null; }
      else if (local === "BPMNLabel") labelled = false;
      if (KINDS[local]) node = null;
      continue;
    }
    if (skipped) { if (local === "extensionElements" && !alone) skipped++; continue; }
    // What a tool keeps for itself may hold elements of any name.
    if (local === "extensionElements") { if (!alone) skipped = 1; continue; }
    const own = attributesOf(attributes);
    if (local === "process") {
      process = own.id ?? "";
      file.processes.push({ id: process, name: oneName(own.name) });
      if (alone) process = null; else scopes.length = 0;
    } else if (local === "participant" && own.id) file.pools.push({ id: own.id, name: oneName(own.name), process: own.processRef ? own.processRef.slice(own.processRef.indexOf(":") + 1) : null });
    else if (local === "messageFlow" && own.id) file.links.push({ id: own.id, kind: "message", name: oneName(own.name) });
    else if ((local === "association" || local === "dataInputAssociation" || local === "dataOutputAssociation") && own.id) file.links.push({ id: own.id, kind: "note", name: "", ...(own.sourceRef && own.targetRef ? { from: bareId(own.sourceRef), to: bareId(own.targetRef) } : {}) });
    else if (local === "textAnnotation" && own.id) file.notes.push({ id: own.id, text: "" });
    else if (local === "text" && open[open.length - 1] === "textAnnotation" && !alone) { const note = file.notes[file.notes.length - 1]; said = (words) => { note.text = words; }; text = ""; }
    else if (local === "flowNodeRef" && !alone && file.lanes.length) { const { holds } = file.lanes[file.lanes.length - 1]; said = (id) => { holds.push(id.slice(id.indexOf(":") + 1)); }; text = ""; }
    else if (local === "conditionExpression" && !alone && file.flows.length && open[open.length - 1] === "sequenceFlow") { const flow = file.flows[file.flows.length - 1]; said = (words) => { flow.condition = words; }; text = ""; }
    else if (/^time(?:Duration|Cycle)$/.test(local) && !alone && node && open[open.length - 1] === "timerEventDefinition") { const timer = node; said = (words) => { if (words) timer.time = words; }; text = ""; }
    else if (local === "group" && own.id) file.things.push({ id: own.id, kind: "group", name: oneName(own.categoryValueRef ? "" : own.name) });
    else if (/^data(?:Object|ObjectReference|StoreReference|Input|Output)$/.test(local) && own.id) file.things.push({ id: own.id, kind: local === "dataStoreReference" ? "store" : "data", name: oneName(own.name) });
    else if (local === "BPMNPlane") file.planes.push({ shapes: shapes = new Map(), lines: lines = new Map() });
    else if (local === "BPMNShape" && own.bpmnElement) {
      shape = { x: 0, y: 0, w: 0, h: 0, label: null, across: own.isHorizontal !== "false", expanded: own.isExpanded !== "false" };
      const id = own.bpmnElement.slice(own.bpmnElement.indexOf(":") + 1);
      if (!shapes.has(id)) shapes.set(id, shape);
    } else if (local === "BPMNEdge" && own.bpmnElement) {
      points = [];
      const drawn = { points, label: null }, id = own.bpmnElement.slice(own.bpmnElement.indexOf(":") + 1);
      line = drawn;
      if (!lines.has(id)) lines.set(id, drawn);
    } else if (local === "BPMNLabel") labelled = !alone;
    else if (local === "Bounds" && (shape || line)) {
      const box = { x: number(own.x), y: number(own.y), w: number(own.width), h: number(own.height) };
      if (labelled) { if (box.w || box.h || box.x || box.y) (shape ?? line)!.label = box; } else if (shape) Object.assign(shape, box);
    } else if (local === "waypoint" && points) points.push({ x: number(own.x), y: number(own.y) });
    else if (process !== null) {
      const within = scopes.length ? scopes[scopes.length - 1] : null, kind = KINDS[local];
      if (kind && own.id && !nodes.has(own.id)) {
        node = { id: own.id, kind, element: local, name: oneName(own.name), within, process, sign: null, on: own.attachedToRef ? own.attachedToRef.slice(own.attachedToRef.indexOf(":") + 1) : null,
          interrupting: own.cancelActivity !== "false", repeats: false, byEvent: own.triggeredByEvent === "true", adHoc: local === "adHocSubProcess", ...(own.drawnAs === "step" ? { asStep: true as const } : own.drawnAs === "state" ? { asState: true as const } : {}) };
        nodes.set(own.id, node);
        file.nodes.push(node);
        if (kind === "subprocess" && !alone) scopes.push(own.id);
      } else if (kind === "subprocess" && !alone) scopes.push(within);
      else if (local === "sequenceFlow" && own.sourceRef && own.targetRef) file.flows.push({ id: own.id ?? `${own.sourceRef}>${own.targetRef}`, from: own.sourceRef.slice(own.sourceRef.indexOf(":") + 1), to: own.targetRef.slice(own.targetRef.indexOf(":") + 1), name: oneName(own.name), within, process });
      else if (local === "lane" && own.id) file.lanes.push({ id: own.id, name: oneName(own.name), process, holds: [] });
      else if (/EventDefinition$/.test(local) && node) node.sign = node.sign === null ? local.slice(0, -"EventDefinition".length) : "multiple";
      else if (/^(?:standardL|multiInstanceL)oopCharacteristics$/.test(local) && nodeAbove()) {
        // Written inside the step it belongs to, which for a subprocess is the scope itself.
        const holder = node ?? (within === null ? null : nodes.get(within));
        if (holder) holder.repeats = true;
      }
    }
    if (alone) { if (KINDS[local]) node = null; } else open.push(local);
  }
  const known = new Set(file.processes.map(({ id }) => id));
  for (const pool of file.pools) if (pool.process !== null && !known.has(pool.process)) pool.process = null;
  file.processes = file.processes.filter(({ id }) => file.nodes.some(({ process: own }) => own === id));
  return file.processes.length ? file : null;
}

/** The name a process goes by: its pool's, as the drawing shows it. */
export const processName = ({ pools, processes }: BpmnFile, id: string): string => pools.find(({ process, name }) => process === id && name)?.name || processes.find((own) => own.id === id)?.name || "";

/** The page that shows a process: the one with the most of its steps; null where it was never drawn. */
export function planeOf({ planes, nodes }: BpmnFile, process: string): BpmnPlane | null {
  const own = nodes.filter((node) => node.process === process);
  let best: BpmnPlane | null = null, most = 0;
  for (const plane of planes) {
    const shown = own.reduce((sum, { id }) => { const shape = plane.shapes.get(id); return sum + Number(!!shape && shape.w > 0); }, 0);
    if (shown > most) { most = shown; best = plane; }
  }
  // A drawing that lacks most of the process is none.
  return most * 2 >= own.filter(({ within }) => within === null).length ? best : null;
}

/** What can stand for a step of a log: a named task or event, and a subprocess that says nothing of what is in it. A link only leads to another place of the page, and a timer named "5 days" says how long is waited. */
export const isStep = ({ id, kind, name, sign, asStep }: BpmnNode, { nodes }: BpmnFile): boolean => name !== "" && sign !== "link" && !(sign === "timer" && timeSaid(name)?.only)
  && (!!asStep || kind === "task" || kind === "start" || kind === "end" || kind === "event" || kind === "boundary" || kind === "subprocess" && !nodes.some(({ within }) => within === id));

/** "Start", "Ende", "Process finished": says where a drawing begins or ends and is no step. */
const BEGIN_OR_END = /^(?:(?:process|prozess|workflow)\s*)?(?:start|begin|beginn|anfang|end|ende|stop|stopp|finish|finished|fin|fertig|début|debut|inicio|inizio|fine|einde|slut|konec|koniec|开始|结束|開始|結束|終了|시작|종료|끝)(?:\s+(?:of\s+)?(?:process|prozess|workflow))?\s*[.!]?$/iu;
export const isBeginOrEnd = (name: string): boolean => BEGIN_OR_END.test(name.trim());
/** Round RM: a step the log need not know, and not worth a word where it does not: a clock, a bare "Start", a choice that may be a step of its own. */
export const mayLack = ({ kind, sign, name, asStep, asState }: BpmnNode): boolean => sign === "timer" || !!asStep || !!asState || (kind === "start" || kind === "end") && isBeginOrEnd(name);
