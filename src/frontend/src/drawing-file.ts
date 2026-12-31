// Round RM: which program a drawing of a process comes from, and what it says as BPMN.
import { sketchesAsBpmn, type Sketch } from "./drawing-sketch";
import { drawioInPicture, drawioSketches } from "./drawio-file";
import { markupText } from "./markup-sheets";
import { isMermaid, mermaidSketches } from "./mermaid-file";
import type { OfficeFile } from "./office-template";
import { slideSketches } from "./slide-drawing";
import { visioSketches } from "./visio-file";
import { archiveEntries, extractEntry } from "./zip-archive";

/** The endings of the drawings read here, as a file dialog takes them. */
export const DRAWING_FILES = ".drawio,.dio,.vsdx,.vsdm,.pptx,.pptm,.mmd,.mermaid,.md,.svg,.png";
/** A drawing that holds no process, or one that cannot be read, in words. */
export class DrawingError extends Error {}

/** The same file, or the BPMN file its drawing amounts to. */
export async function drawingAsFile(file: File): Promise<File> {
  const text = await drawingAsBpmn(file);
  return text === null ? file : new File([text], `${file.name.replace(/(?:\.drawio)?\.[^.]+$/i, "") || "drawing"}.bpmn`, { type: "application/xml" });
}

const LARGEST = 100 << 20;

async function zipped(file: File): Promise<OfficeFile> {
  const parts = new Map<string, Blob>();
  // The pictures and videos of a presentation are not needed.
  try { for (const entry of await archiveEntries(file)) if (/\.(?:xml|rels)$/i.test(entry.path)) parts.set(entry.path.replace(/^\//, ""), await extractEntry(file, entry)); } catch { throw new DrawingError(`“${file.name}” is damaged and could not be read.`); }
  return { name: file.name, kind: "pptx", main: "ppt/presentation.xml", parts, types: new Map(), byEnding: new Map() };
}

const NO_PROCESS = "shows no process Minera can read: no arrow leads from one step to another. Arrows have to end at the boxes they join; pictures of a process, SmartArt and scans cannot be read. Its steps can be written down as a list instead, on Conformance.";

/** The drawing's pages as one BPMN file; null for a file that is no drawing (BPMN, PNML and the like). */
export async function drawingAsBpmn(file: File): Promise<string | null> {
  const { name } = file, head = new Uint8Array(await file.slice(0, 8).arrayBuffer()), refuse = (why: string): never => { throw new DrawingError(`“${name}” ${why}`); };
  if (head[0] === 0xd0 && head[1] === 0xcf) return refuse(/\.pp[st]$/i.test(name) ? "is in the old format of PowerPoint. Open it there, save it as .pptx, and choose that." : /\.vs[dst]$/i.test(name) ? "is in the old format of Visio. Open it there (or in draw.io or LibreOffice), save it as .vsdx, and choose that." : "is a file of an old Office program. Save the drawing as .vsdx or .pptx, and choose that.");
  if (head[0] === 0x25 && head[1] === 0x50) return refuse("is a PDF: only its picture is in it. Choose the file it was made from (.vsdx, .drawio, .pptx, .bpmn), or write its steps down on Conformance.");
  if (file.size > LARGEST) return null;
  let sketches: Sketch[] | null = null;
  try {
    if (head[0] === 0x50 && head[1] === 0x4b) {
      const parts = await zipped(file), has = (part: RegExp) => [...parts.parts.keys()].some((own) => part.test(own));
      if (has(/^visio\//i)) sketches = await visioSketches(parts);
      else if (has(/^ppt\/presentation\.xml$/i)) sketches = await slideSketches(parts);
      else return refuse(has(/^word\//i) ? "is a Word document. If it lists the steps, copy them and paste them under “Write the steps down…” on Conformance. A drawing in it has to be copied into a slide (.pptx) or saved from the program it was drawn in." : has(/^xl\//i) ? "is an Excel workbook. If it lists the steps, copy their rows and paste them under “Write the steps down…” on Conformance. A drawing in it has to be copied into a slide (.pptx) or saved from the program it was drawn in." : "holds no drawing. Unpack it, and choose the drawing in it.");
    } else {
      const bytes = new Uint8Array(await file.arrayBuffer()), picture = /^(?:\u0089PNG|\u00ff\u00d8|GIF8)/.test(String.fromCharCode(...head.subarray(0, 4))), text = picture ? "" : markupText(bytes), start = text.slice(0, 1 << 14);
      if (/<(?:[\w.-]+:)?definitions\b|<(?:pnml|ptml)\b/.test(start)) return null;
      const own = picture || /<svg\b/.test(start) ? await drawioInPicture(bytes) : /<(?:mxfile|mxGraphModel)\b/.test(start) ? text : null;
      if (own !== null) sketches = await drawioSketches(own);
      else if (picture || /<svg\b/.test(start)) return refuse("is a picture. Choose the file it was drawn in (.drawio, .vsdx, .pptx, .bpmn), or export it from draw.io again with “Include a copy of my diagram”.");
      else if (isMermaid(text)) sketches = mermaidSketches(text);
      else if (/\.(?:md|mmd|mermaid)$/i.test(name)) return refuse("holds no flowchart in Mermaid, which begins with “flowchart” or “graph”.");
      else if (/\.(?:drawio|dio)$/i.test(name)) return refuse("holds no page of draw.io. Save it again there, and choose that.");
      else return null;
    }
  } catch (cause) { if (cause instanceof DrawingError) throw cause; return refuse("could not be read as a drawing: a part of it is damaged. Save it again in the program it was drawn in."); }
  return sketchesAsBpmn(sketches) ?? refuse(NO_PROCESS);
}
