import { describe, expect, it } from "vitest";
import { isStep, readBpmn, type BpmnFile } from "../src/bpmn-file";
import { bpmnForLog } from "../src/bpmn-for-log";
import { laidOut } from "../src/bpmn-layout";
import { bpmnDrawing } from "../src/bpmn-picture";
import { drawingAsBpmn, drawingAsFile, DrawingError } from "../src/drawing-file";
import { modelCheck, pathWords } from "../src/model-check";
import { drawnSteps } from "../src/model-steps";
import { modelKind } from "../src/model-to-net";
import { openOwnModel, stepFigures, tooFewFound } from "../src/own-model";
import { unsupportedLogFileMessage } from "../src/opened-log-file";
import { zipBlob } from "../src/sheet-export";
import type { Alignments } from "../src/types";

type Shape = "box" | "diamond" | "round";
/** An invoice's way as people draw it: [text, shape, x, y, w, h]. */
const N: Record<string, [string, Shape, number, number, number, number]> = {
  s: ["Start", "round", 80, 60, 80, 40], b: ["Register invoice", "box", 200, 50, 120, 60], g: ["Goods ordered?", "diamond", 360, 40, 120, 80], r: ["Post goods receipt", "box", 360, 210, 120, 60],
  a: ["Approve invoice", "box", 560, 50, 120, 60], p: ["Payment run", "box", 740, 370, 120, 60], e: ["End", "round", 900, 380, 80, 40],
};
const E: [string, string, string][] = [["s", "b", ""], ["b", "g", ""], ["g", "r", "yes"], ["g", "a", "no"], ["r", "a", ""], ["a", "p", ""], ["p", "e", ""]];
const LANES: [string, number, number, number, number][] = [["Accounts payable", 20, 20, 1000, 150], ["Purchasing", 20, 170, 1000, 150], ["Treasury", 20, 320, 1000, 150]];
const WAYS = ["Approve invoice --> Payment run", "Goods ordered? -no-> Approve invoice", "Goods ordered? -yes-> Post goods receipt", "Payment run --> End", "Post goods receipt --> Approve invoice", "Register invoice --> Goods ordered?", "Start --> Register invoice"];
const HELD = ["Accounts payable: Approve invoice, Goods ordered?, Register invoice, Start", "Purchasing: Post goods receipt", "Treasury: End, Payment run"];

const vertex = (id: string, text: string, style: string, [x, y, w, h]: readonly number[], parent = "1") => `<mxCell id="${id}" value="${text}" style="${style}" vertex="1" parent="${parent}"><mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/></mxCell>`;
const edge = (id: string, from: string, to: string, text = "", style = "edgeStyle=orthogonalEdgeStyle;html=1;", inside = "") => `<mxCell id="${id}" value="${text}" style="${style}" edge="1" parent="1"${from ? ` source="${from}"` : ""}${to ? ` target="${to}"` : ""}><mxGeometry relative="1" as="geometry">${inside}</mxGeometry></mxCell>`;
const page = (...cells: string[]) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join("")}</root></mxGraphModel>`;
const mxfile = (inside: string) => `<mxfile host="app.diagrams.net"><diagram id="x" name="Page-1">${inside}</diagram></mxfile>`;
const STYLE = { box: "rounded=0;html=1;", diamond: "rhombus;html=1;", round: "ellipse;html=1;" };
const spot = (x: number, y: number, as: string) => `<mxPoint x="${x}" y="${y}" as="${as}"/>`;
/** With lanes, one arrow that only ends near its boxes, and "no" as words that lie beside its arrow. */
const GRAPH = page(...LANES.map(([text, ...at], lane) => vertex(`L${lane}`, text, "swimlane;horizontal=0;startSize=30;html=1;", at)),
  ...Object.entries(N).map(([id, [text, shape, x, y, w, h]]) => { const lane = Math.floor((y - 20) / 150); return vertex(id, id === "b" ? "&lt;b&gt;Register&lt;/b&gt;&lt;br&gt;invoice" : text, STYLE[shape], [x - 20, y - LANES[lane][2], w, h], `L${lane}`); }),
  ...E.map(([from, to, text], at) => from === "s" ? edge(`e${at}`, "", "", "", "endArrow=classic;html=1;", spot(163, 80, "sourcePoint") + spot(196, 80, "targetPoint")) : edge(`e${at}`, from, to, text === "no" ? "" : text)),
  vertex("t", "no", "text;html=1;", [505, 58, 30, 16]), vertex("n", "max. 5 days", "shape=note;html=1;", [740, 270, 110, 40]), edge("n1", "n", "p", "", "endArrow=none;dashed=1;html=1;"));
const file = (name: string, ...parts: BlobPart[]) => new File(parts, name);
const read = async (own: File): Promise<BpmnFile> => readBpmn((await drawingAsBpmn(own))!)!;
const nameOf = ({ nodes }: BpmnFile, id: string) => { const own = nodes.find((node) => node.id === id)!; return own.name || own.kind; };
const ways = (own: BpmnFile) => own.flows.map(({ from, to, name }) => `${nameOf(own, from)} -${name}-> ${nameOf(own, to)}`).sort();
const held = (own: BpmnFile) => own.lanes.map(({ name, holds }) => `${name}: ${holds.map((id) => nameOf(own, id)).sort().join(", ")}`).sort();
const letters = (bytes: Uint8Array) => { let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text); };
const packed = async (text: string) => letters(new Uint8Array(await new Response(new Blob([encodeURIComponent(text)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()));
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

const zip = (name: string, parts: Record<string, string>) => zipBlob(Object.entries(parts).map(([path, text]) => ({ name: path, data: [text] }))).then((blob) => file(name, blob));
const RELS = (rows: string[]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.join("")}</Relationships>`;
const cell = (name: string, value: number) => `<Cell N="${name}" V="${value}"/>`;
/** Inches, counted from below; the shapes' looks stand in masters, the arrows are glued to the middles. */
function visio(): Promise<File> {
  const IDS = new Map(Object.keys(N).map((id, at) => [id, 10 + at])), HIGH = 6, MASTERS = { box: "Process", diamond: "Decision", round: "Start/End", line: "Dynamic connector", lane: "Swimlane" }, master = (kind: keyof typeof MASTERS) => Object.keys(MASTERS).indexOf(kind) + 2;
  const placed = ([x, y, w, h]: readonly number[]) => cell("PinX", (x + w / 2) / 96) + cell("PinY", HIGH - (y + h / 2) / 96) + cell("Width", w / 96) + cell("Height", h / 96), middle = (id: string) => { const [, , x, y, w, h] = N[id]; return [(x + w / 2) / 96, HIGH - (y + h / 2) / 96]; };
  const shapes = [...LANES.map(([text, ...at], lane) => `<Shape ID="${100 + lane}" Type="Group" Master="${master("lane")}">${placed(at)}<Text>${text}</Text></Shape>`), ...Object.entries(N).map(([id, [text, shape, ...at]]) => `<Shape ID="${IDS.get(id)}" Type="Shape" Master="${master(shape)}">${placed(at)}<Text>${text}\n</Text></Shape>`),
    ...E.map(([from, to, text], at) => { const [ax, ay] = middle(from), [bx, by] = middle(to); return `<Shape ID="${50 + at}" Type="Shape" Master="${master("line")}">${cell("PinX", (ax + bx) / 2)}${cell("PinY", (ay + by) / 2)}${cell("Width", bx - ax)}${cell("Height", by - ay)}${cell("BeginX", ax)}${cell("BeginY", ay)}${cell("EndX", bx)}${cell("EndY", by)}${text ? `<Text>${text}</Text>` : ""}</Shape>`; })];
  const glue = E.map(([from, to], at) => `<Connect FromSheet="${50 + at}" FromCell="EndX" ToSheet="${IDS.get(to)}"/><Connect FromSheet="${50 + at}" FromCell="BeginX" ToSheet="${IDS.get(from)}"/>`), V = `xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`, T = "http://schemas.microsoft.com/visio/2010/relationships/";
  const kinds = Object.keys(MASTERS) as (keyof typeof MASTERS)[];
  return zip("ap.vsdx", {
    "visio/document.xml": `<VisioDocument ${V}/>`, "visio/_rels/document.xml.rels": RELS([`<Relationship Id="rId1" Type="${T}masters" Target="masters/masters.xml"/>`, `<Relationship Id="rId2" Type="${T}pages" Target="pages/pages.xml"/>`]),
    "visio/masters/masters.xml": `<Masters ${V}>${kinds.map((kind) => `<Master ID="${master(kind)}" NameU="${MASTERS[kind]}"><Rel r:id="rId${master(kind)}"/></Master>`).join("")}</Masters>`, "visio/masters/_rels/masters.xml.rels": RELS(kinds.map((kind) => `<Relationship Id="rId${master(kind)}" Type="${T}master" Target="master${master(kind)}.xml"/>`)),
    ...Object.fromEntries(kinds.map((kind) => [`visio/masters/master${master(kind)}.xml`, `<MasterContents ${V}><Shapes><Shape ID="5" Type="Shape">${kind === "line" ? cell("BeginX", 0) + cell("EndX", 1) + cell("EndArrow", 4) : ""}</Shape></Shapes></MasterContents>`])),
    "visio/pages/pages.xml": `<Pages ${V}><Page ID="0" Name="Invoices"><PageSheet>${cell("PageWidth", 12)}${cell("PageHeight", HIGH)}</PageSheet><Rel r:id="rId1"/></Page></Pages>`, "visio/pages/_rels/pages.xml.rels": RELS([`<Relationship Id="rId1" Type="${T}page" Target="page1.xml"/>`]),
    "visio/pages/page1.xml": `<PageContents ${V}><Shapes>${shapes.join("")}</Shapes><Connects>${glue.join("")}</Connects></PageContents>`,
  });
}
/** Lanes are plain rectangles with a title box at their left; "yes" and "no" are text boxes. */
function slides(): Promise<File> {
  const U = (value: number) => Math.round(value * 9525), A = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`, ids = new Map(Object.keys(N).map((id, at) => [id, 10 + at]));
  const frame = ([x, y, w, h]: readonly number[], flip = "") => `<a:xfrm${flip}><a:off x="${U(x)}" y="${U(y)}"/><a:ext cx="${U(w)}" cy="${U(h)}"/></a:xfrm>`;
  const shape = (id: number, look: string, at: readonly number[], text: string, box = false) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s${id}"/><p:cNvSpPr${box ? ` txBox="1"` : ""}/><p:nvPr/></p:nvSpPr><p:spPr>${frame(at)}<a:prstGeom prst="${look}"/></p:spPr>${box ? "" : "<p:style/>"}<p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const LOOK = { box: "rect", diamond: "flowChartDecision", round: "flowChartTerminator" }, down = (id: string) => N[id][3] + N[id][5], mid = (id: string) => N[id][2] + N[id][4] / 2, side = (id: string) => N[id][3] + N[id][5] / 2;
  const line = ([from, to]: readonly string[], at: number) => { const below = N[to][3] > down(from), above = N[from][3] > down(to), a = below ? [mid(from), down(from)] : above ? [mid(from), N[from][3]] : [N[from][2] + N[from][4], side(from)], b = below ? [mid(to), N[to][3]] : above ? [mid(to), down(to)] : [N[to][2], side(to)];
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${50 + at}" name="c${at}"/><p:cNvCxnSpPr><a:stCxn id="${ids.get(from)}" idx="0"/><a:endCxn id="${ids.get(to)}" idx="0"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr>${frame([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])], (b[0] < a[0] ? ` flipH="1"` : "") + (b[1] < a[1] ? ` flipV="1"` : ""))}<a:prstGeom prst="straightConnector1"/><a:ln><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>`; };
  const tree = [...LANES.map(([, x, y, w, h], at) => shape(100 + at, "rect", [x + 30, y, w - 30, h], "")), ...LANES.map(([text, x, y, , h], at) => shape(110 + at, "rect", [x, y, 30, h], text)).reverse(), ...Object.entries(N).map(([id, [text, look, ...at]]) => shape(ids.get(id)!, LOOK[look], at, text)), ...E.map(line), shape(120, "rect", [425, 135, 40, 20], "yes", true), shape(121, "rect", [500, 58, 40, 20], "no", true)];
  return zip("ap.pptx", {
    "ppt/presentation.xml": `<p:presentation ${A}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`, "ppt/_rels/presentation.xml.rels": RELS([`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>`]),
    "ppt/slides/slide1.xml": `<p:sld ${A}><p:cSld><p:spTree>${tree.join("")}</p:spTree></p:cSld></p:sld>`,
  });
}
const SIGNS = { box: ["[", "]"], diamond: ["{", "}"], round: ["([", "])"] };
const MERMAID = `flowchart LR\n  %% as an assistant writes it\n${LANES.map(([text], lane) => `  subgraph L${lane}["${text}"]\n${Object.entries(N).filter(([, [, , , y]]) => Math.floor((y - 20) / 150) === lane).map(([id, [own, shape]]) => `    ${id}${SIGNS[shape][0]}"${own}"${SIGNS[shape][1]}\n`).join("")}  end\n`).join("")}${E.map(([from, to, text]) => `  ${from} -->${text ? `|${text}|` : ""} ${to}\n`).join("")}`;

describe("round RM: a drawing that is not BPMN", () => {
  it("reads the same process from draw.io, Visio, PowerPoint and Mermaid", async () => {
    for (const own of [file("ap.drawio", mxfile(GRAPH)), await visio(), await slides(), file("ap.mmd", MERMAID), file("readme.md", "# Invoices\n\nText.\n\n```mermaid\n" + MERMAID + "```\n")]) {
      const got = await read(own);
      expect([own.name, ways(got)]).toEqual([own.name, WAYS]);
      expect([own.name, held(got)]).toEqual([own.name, HELD]);
      expect(drawnSteps(got, got.processes[0].id).filter(({ clock }) => !clock).map(({ name }) => name).sort()).toEqual(["Approve invoice", "Payment run", "Post goods receipt", "Register invoice"]);
    }
  });
  it("reads a packed page, and the drawing in an exported picture", async () => {
    const small = mxfile(await packed(GRAPH)), chunk = (kind: string, body: string) => { const bytes = new TextEncoder().encode(body), out = new Uint8Array(12 + bytes.length); new DataView(out.buffer).setUint32(0, bytes.length); out.set(new TextEncoder().encode(kind), 4); out.set(bytes, 8); return out; };
    const picture = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", "0000000000000"), chunk("tEXt", `mxfile\0${encodeURIComponent(small)}`), chunk("IEND", "")];
    for (const own of [file("ap.drawio", small), file("ap.drawio.svg", `<svg xmlns="http://www.w3.org/2000/svg" content="${escaped(small)}"><rect/></svg>`), file("ap.drawio.png", ...picture)]) expect([own.name, ways(await read(own))]).toEqual([own.name, WAYS]);
  });
  it("keeps a note for the check of times, and the places", async () => {
    const got = await read(file("ap.drawio", mxfile(GRAPH)));
    expect(got.notes.map(({ text }) => text)).toEqual(["max. 5 days"]);
    expect(got.links.map(({ from, to }) => [from, to].map((id) => got.nodes.find((node) => node.id === id)?.name ?? "note"))).toEqual([["note", "Payment run"]]);
    const pay = got.nodes.find(({ name }) => name === "Payment run")!;
    expect(got.planes[0].shapes.get(pay.id)).toMatchObject({ x: 740, y: 370, w: 120, h: 60 });
    expect(bpmnDrawing(got, got.processes[0].id)!.laid).toBeUndefined();
  });
  it("reads an arrow tied to nothing that ends a little short of the next box", async () => {
    // Boxes 60 high: it starts 5 beside the first and ends 40 before the second.
    const loose = edge("w", "", "", "", "html=1;", '<mxPoint x="125" y="30" as="sourcePoint"/><mxPoint x="260" y="30" as="targetPoint"/>');
    expect(ways(await read(file("a.drawio", mxfile(page(vertex("a", "Check", STYLE.box, [0, 0, 120, 60]), vertex("b", "Pay", STYLE.box, [300, 0, 120, 60]), loose)))))).toContain("Check --> Pay");
  });
  it("draws an arrow glued to the middle of a shape from edge to edge", async () => {
    const got = await read(await visio()), { points } = got.planes[0].lines.get(got.flows.find(({ from }) => nameOf(got, from) === "Register invoice")!.id)!, [box, diamond] = ["Register invoice", "Goods ordered?"].map((name) => got.planes[0].shapes.get(got.nodes.find((node) => node.name === name)!.id)!);
    expect(Math.abs(points[0].x - box.x - box.w)).toBeLessThan(2);
    expect(Math.abs(points.at(-1)!.x - diamond.x)).toBeLessThan(2);
  });
  it("leads an arrow without a way of its own past the other boxes", async () => {
    // The way to "Send offer" ran behind "Second vote".
    const got = await read(file("a.drawio", mxfile(page(vertex("g", "Amount?", STYLE.diamond, [0, 100, 110, 80]), vertex("z", "Second vote", STYLE.box, [160, 110, 110, 60]), vertex("o", "Send offer", STYLE.box, [320, 110, 110, 60]), edge("w1", "g", "z", "more"), edge("w2", "g", "o", "less"), edge("w3", "z", "o")))));
    const { points } = got.planes[0].lines.get(got.flows.find(({ name }) => name === "less")!.id)!;
    for (let at = 1; at < points.length; at++) { const [a, b] = [points[at - 1], points[at]]; expect(Math.min(a.x, b.x) < 268 && Math.max(a.x, b.x) > 162 && Math.min(a.y, b.y) < 168 && Math.max(a.y, b.y) > 112).toBe(false); }
  });
  it("finds the word beside an arrow where the program drew it, behind a box or not", async () => {
    // "no" stands under the diamond; a box in the way sends the arrow elsewhere here.
    const got = await read(file("a.drawio", mxfile(page(vertex("g", "Over 25,000?", STYLE.diamond, [0, 0, 130, 80]), vertex("z", "Second vote", STYLE.box, [180, 10, 120, 60]), vertex("w", "Settle", STYLE.box, [0, 90, 130, 60]), vertex("o", "Pay", STYLE.box, [180, 330, 120, 60]), edge("w1", "g", "z", "yes"), edge("w2", "g", "o"), edge("w3", "z", "o"), edge("w4", "w", "o"), vertex("t", "no", "text;html=1;", [72, 78, 30, 14])))));
    expect(ways(got)).toContain("Over 25,000? -no-> Pay");
    const { points } = got.planes[0].lines.get(got.flows.find(({ name }) => name === "no")!.id)!;
    expect([points[0].x, points[0].y].map(Math.round)).toEqual([65, 80]);
  });
  it("reads an event-driven chain: its states need not be in the log, and who does a step is no step", async () => {
    const state = "shape=hexagon;html=1;", work = "rounded=1;html=1;", sign = "ellipse;html=1;aspect=fixed;", chain: [string, string, string, number, number][] = [["e1", "Application received", state, 200, 0], ["f1", "Check credit", work, 200, 100], ["x", "XOR", sign, 250, 200], ["e2", "Credit is good", state, 100, 300], ["e3", "Credit is bad", state, 300, 300], ["f2", "Pay out", work, 100, 400], ["f3", "Refuse", work, 300, 400]];
    const got = await read(file("epc.drawio", mxfile(page(...chain.map(([id, text, style, x, y]) => vertex(id, text, style, text === "XOR" ? [x, y, 40, 40] : [x, y, 140, 60])), vertex("o", "Sales", "ellipse;html=1;", [400, 105, 100, 50]), ...["e1 f1", "f1 x", "x e2", "x e3", "e2 f2", "e3 f3"].map((one, at) => edge(`w${at}`, ...one.split(" ") as [string, string])), edge("who", "o", "f1", "", "endArrow=none;html=1;")))));
    const steps = drawnSteps(got, got.processes[0].id);
    expect(steps.filter(({ clock }) => !clock).map(({ name }) => name).sort()).toEqual(["Check credit", "Pay out", "Refuse"]);
    expect(steps.map(({ name }) => name)).toContain("Credit is good");
    expect(got.nodes.filter(({ kind }) => kind === "exclusive")).toHaveLength(1);
    expect(got.nodes.some(({ name }) => name === "Sales")).toBe(false);
    expect(got.notes.map(({ text }) => text)).toEqual(["Sales"]);
  });
  it("takes a diamond that names work for a step and a choice in one", async () => {
    const got = await read(file("a.drawio", mxfile(page(vertex("a", "Apply", STYLE.box, [0, 0, 100, 60]), vertex("b", "Approval", STYLE.diamond, [150, 0, 100, 60]), vertex("c", "Order", STYLE.box, [300, 0, 100, 60]), vertex("d", "Refuse", STYLE.box, [150, 120, 100, 60]), edge("w1", "a", "b"), edge("w2", "b", "c", "approved"), edge("w3", "b", "d", "rejected")))));
    const own = got.nodes.find(({ name }) => name === "Approval")!;
    expect([own.kind, isStep(own, got)]).toEqual(["exclusive", true]);
    const { xml } = bpmnForLog(got, got.processes[0].id, new Map([["Apply", ["Applied"]], ["Approval", ["Approved"]], ["Order", ["Ordered"]], ["Refuse", ["Refused"]]]));
    expect(xml).toMatch(/<task [^>]*name="Approved"/);
    expect(xml.match(/<exclusiveGateway/g)).toHaveLength(1);
    const asked = await read(file("a.drawio", mxfile(GRAPH)));
    expect(isStep(asked.nodes.find(({ name }) => name === "Goods ordered?")!, asked)).toBe(false);
  });
  it("leaves open which of several unnamed arrows are gone, where the ways come together again", async () => {
    const drawn = (...flows: string[]) => read(file("a.drawio", mxfile(page(...["a", "b", "c", "d"].map((id, at) => vertex(id, `Do ${id}`, STYLE.box, [at * 150, at === 2 ? 120 : 0, 100, 60])), ...flows.map((one, at) => edge(`w${at}`, one[0], one[1]))))));
    const kinds = (own: BpmnFile) => own.nodes.map(({ kind }) => kind).filter((kind) => kind !== "task").sort();
    expect(kinds(await drawn("ab", "ac", "bd", "cd"))).toEqual(["inclusive", "inclusive"]);
    // One leads back: that one, or the other.
    expect(kinds(await drawn("ab", "bc", "bd", "cb"))).toEqual(["exclusive"]);
  });
  it("leaves an O gateway as it was drawn where its partner is clear, and lets one way at a time through where it has none", () => {
    const made = (flows: string, ...gates: string[]) => { const own = readBpmn(`<definitions><process id="p"><startEvent id="s"/><endEvent id="e"/><endEvent id="x"/>${gates.map((id) => `<inclusiveGateway id="${id}"/>`).join("")}${["a", "b", "c"].map((id) => `<task id="${id}" name="${id}"/>`).join("")}${flows.includes("k") ? `<boundaryEvent id="k" attachedToRef="a"/>` : ""}${flows.split(" ").map((one, at) => `<sequenceFlow id="f${at}" sourceRef="${one[0]}" targetRef="${one[1]}"/>`).join("")}</process></definitions>`)!; return bpmnForLog(own, "p", new Map(["a", "b", "c"].map((id) => [id, [id]]))).xml; };
    const count = (xml: string) => ["inclusive", "exclusive"].map((kind) => (xml.match(new RegExp(`<${kind}Gateway`, "g")) ?? []).length);
    // A way out of the middle of one of them changes nothing.
    expect(count(made("sg ga gb ao bo oc ce kx", "g", "o"))).toEqual([2, 0]);
    // No partner: a and b both lead to c, so they are one part before it, and the gate only passes on to that.
    expect(count(made("sg ga gb ac bc ce", "g"))).toEqual([2, 1]);
    // One of them leads back.
    expect(count(made("sc cg ga gb ac be", "g"))).toEqual([0, 1]);
  });
  it("says of a file it cannot read what to choose instead", async () => {
    const said = async (own: File) => { const cause = await drawingAsBpmn(own).then(() => null, (error: unknown) => error); expect(cause).toBeInstanceOf(DrawingError); return (cause as Error).message; };
    expect(await said(file("old.vsd", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])))).toMatch(/old format of Visio.*\.vsdx/);
    expect(await said(file("scan.pdf", "%PDF-1.4 "))).toMatch(/is a PDF.*\.vsdx/);
    expect(await said(file("photo.png", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])))).toMatch(/is a picture.*Include a copy of my diagram/);
    expect(await said(file("one.drawio", mxfile(page(vertex("a", "Alone", STYLE.box, [0, 0, 100, 60])))))).toMatch(/no arrow leads from one step to another/);
    expect(await said(file("notes.md", "# Notes"))).toMatch(/no flowchart in Mermaid/);
    expect(await said(await zip("a.docx", { "word/document.xml": "<a/>" }))).toMatch(/Word document/);
    for (const own of ["<definitions/>", "<pnml/>", "a,b\n1,2"]) expect(await drawingAsBpmn(file("m.xml", own))).toBeNull();
  });
  it("opens as a model for the check, and as a BPMN file for the other tools", async () => {
    const names = ["Invoice registered", "Goods receipt posted", "Invoice approved", "Payment run", "Invoice blocked"], own = (await openOwnModel(file("ap.drawio", mxfile(GRAPH)), names))!;
    expect(own.name).toBe("ap.drawio");
    expect([...own.match].filter(([, to]) => to.length).map(([step, [to]]) => `${step} = ${to}`).sort()).toEqual(["Approve invoice = Invoice approved", "Payment run = Payment run", "Post goods receipt = Goods receipt posted", "Register invoice = Invoice registered"]);
    expect(tooFewFound(own, names)).toBe(false);
    // "Start" and "End" say nothing the log lacks.
    expect([...stepFigures(own, new Map(), 10, names).values()].filter(({ title }) => /Start|End/.test(title))).toEqual([]);
    const made = await drawingAsFile(file("ap.drawio.svg", `<svg content="${escaped(mxfile(GRAPH))}"/>`));
    expect([made.name, await modelKind(made)]).toEqual(["ap.bpmn", "bpmn"]);
    const net = file("m.pnml", "<pnml/>");
    expect(await drawingAsFile(net)).toBe(net);
  });
  it("is told from a log on the start page", () => {
    expect(unsupportedLogFileMessage("ap.vsdx")).toMatch(/drawing of a process.*Conformance/);
    expect(unsupportedLogFileMessage("ap.drawio.png")).toMatch(/drawing of a process/);
    expect(unsupportedLogFileMessage("ap.pptx")).toMatch(/presentation.*Conformance/);
    expect(unsupportedLogFileMessage("photo.png")).toMatch(/not an event log/);
  });
});

describe("round RM: a model without places", () => {
  it("is laid out from left to right in its lanes, no step on another and no arrow behind one", async () => {
    const got = await read(file("a.mmd", "flowchart LR\n subgraph A\n a[Enter]\n n[Ask for papers]\n o[Send offer]\n end\n subgraph B\n b[Check] --> c{Complete?}\n w[Value]\n end\n a --> b\n c -->|no| n --> b\n c -->|yes| w --> o\n"));
    const { shapes, lines } = laidOut(got, got.processes[0].id), at = (name: string) => shapes.get(got.nodes.find((node) => node.name === name)!.id)!, boxes = got.nodes.map(({ id }) => shapes.get(id)!);
    expect(["Enter", "Check", "Complete?", "Value", "Send offer"].map((name) => at(name).x)).toEqual(["Enter", "Check", "Complete?", "Value", "Send offer"].map((name) => at(name).x).sort((a, b) => a - b));
    for (const [index, a] of boxes.entries()) for (const b of boxes.slice(index + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    for (const { id, holds } of got.lanes) for (const node of got.nodes) { const lane = shapes.get(id)!, box = shapes.get(node.id)!; expect(box.y >= lane.y && box.y + box.h <= lane.y + lane.h).toBe(holds.includes(node.id)); }
    for (const { points } of lines.values()) for (let index = 1; index < points.length; index++) for (const box of boxes) { const [a, b] = [points[index - 1], points[index]]; expect(Math.max(a.x, b.x) > box.x + 1 && Math.min(a.x, b.x) < box.x + box.w - 1 && Math.max(a.y, b.y) > box.y + 1 && Math.min(a.y, b.y) < box.y + box.h - 1).toBe(false); }
    expect(bpmnDrawing(got, got.processes[0].id)).toMatchObject({ laid: true });
  });
});

describe("round RM: a step the model has at another place", () => {
  const move = (type: string, name: string) => ({ type, activity: null, activity_name: name }), check = (moves: ReturnType<typeof move>[], has?: string[]) => modelCheck({ computed: true, trace_count: 1, variants: [{ activity_names: moves.map((own) => own.activity_name), activities: moves.map(() => null), count: 1, moves }] } as unknown as Alignments, [], undefined, has);
  it("is not one the model does not have, nor one too many", () => {
    const moves = [move("sync", "A"), move("log", "B"), move("sync", "C")];
    expect(check(moves).kinds.map(({ kind }) => kind)).toEqual(["new"]);
    const told = check(moves, ["A", "B", "C"]);
    expect(told.kinds.map(({ kind }) => kind)).toEqual(["order"]);
    expect(pathWords(told.paths[0])).toBe("Not where the model has it: “B”");
    expect(check([move("sync", "B"), move("log", "B")], ["B"]).kinds.map(({ kind }) => kind)).toEqual(["more"]);
  });
});
