import { NAME_LINE_H, nameLines, type ViewBox } from "./layout";
import { oneLine } from "./display-label";
import {
  type MineraExport,
  type ProcessTreeNode,
  type ProcessTreeOperator,
} from "./types";

export interface TreeNodeLayout {
  id: number;
  kind: "operator" | "activity" | "tau";
  /** Operator glyph, activity name, or "τ". */
  label: string;
  /** Round LM-C147: the label as its box shows it, a long name on up to three lines. */
  lines: readonly string[];
  operator: ProcessTreeOperator;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TreeEdgeLayout {
  key: string;
  path: string;
  /** True for the redo branches of a loop (drawn dashed). */
  redo: boolean;
}

export interface TreeLayout {
  nodes: TreeNodeLayout[];
  edges: TreeEdgeLayout[];
  fit: ViewBox;
}

const LEVEL_Y = 92; // centre-to-centre distance between depth levels
/** Round LM-C258: a tree of more levels stands closer, with this much between a circle and the box below it: a log of 24 steps opened on 6 of them. */
const FEW_LEVELS = 5, CLOSE_GAP = 27;
const OP_R = 18; // operator node radius
const LEAF_H = 38;
const TAU_W = 34;
const TAU_H = 30;
const GAP_X = 26; // horizontal gap between adjacent leaves

const OPERATOR_GLYPH: Record<ProcessTreeOperator, string> = {
  sequence: "→",
  exclusive: "×",
  inclusive_or: "⊻",
  parallel: "∧",
  interleaving: "↔",
  loop: "↺",
  activity: "",
  tau: "τ",
};

const measureCtx = document.createElement("canvas").getContext("2d")!;
const leafFont = '600 12.5px "Familjen Grotesk", sans-serif';

function leafBox(name: string): { w: number; h: number; lines: readonly string[] } {
  measureCtx.font = leafFont;
  const width = (text: string) => measureCtx.measureText(text).width, lines = nameLines(name, width);
  return { w: Math.max(64, Math.ceil(Math.max(...lines.map(width))) + 26), h: LEAF_H + (lines.length - 1) * NAME_LINE_H, lines };
}

function linkPath(x1: number, y1: number, x2: number, y2: number): string {
  const my = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
}

// A laid-out subtree, relative to its root's centre: the nodes' offsets from
// their parent and, per depth below the root (0 = the root's own row), the
// leftmost and rightmost extent of the subtree.
interface Subtree {
  node: ProcessTreeNode;
  w: number;
  h: number;
  kind: TreeNodeLayout["kind"];
  label: string;
  lines: readonly string[];
  children: Subtree[];
  offsets: number[];
  left: number[];
  right: number[];
}

/**
 * Lays a process tree out top-down. Siblings are packed as close as their
 * subtrees' outlines allow, depth by depth (round LC): placing every leaf in
 * a column of its own made a deep tree as wide as all its leaves side by
 * side (receipt's Inductive tree: 9,300 px, mostly empty, which opened far
 * wider than its panel and could not be read when fitted).
 */
export function computeTreeLayout(
  root: ProcessTreeNode,
  data: MineraExport,
): TreeLayout {
  const nodes: TreeNodeLayout[] = [];
  const edges: TreeEdgeLayout[] = [];
  let nextId = 0;

  const build = (node: ProcessTreeNode): Subtree => {
    const children = node.children ?? [];
    if (children.length === 0) {
      const isTau = node.operator === "tau";
      const label = isTau ? "τ" : oneLine(data.activities[node.activity ?? -1]?.name ?? "?");
      const { w, h, lines } = isTau ? { w: TAU_W, h: TAU_H, lines: [label] } : leafBox(label);
      return {node, w, h, kind: isTau ? "tau" : "activity", label, lines,
        children: [], offsets: [], left: [-w / 2], right: [w / 2]};
    }
    const built = children.map(build);
    const offsets: number[] = [];
    const left: number[] = [];
    const right: number[] = [];
    built.forEach((child, index) => {
      let offset = 0;
      if (index > 0) {
        offset = -Infinity;
        for (let k = 0; k < child.left.length && k < right.length; k++)
          offset = Math.max(offset, right[k] - child.left[k] + GAP_X);
        // Siblings keep their order even where their outlines would allow less.
        offset = Math.max(offset, offsets[index - 1] + GAP_X);
      }
      offsets.push(offset);
      child.left.forEach((value, k) => {
        if (k >= left.length) left.push(value + offset);
        else left[k] = Math.min(left[k], value + offset);
      });
      child.right.forEach((value, k) => {
        if (k >= right.length) right.push(value + offset);
        else right[k] = Math.max(right[k], value + offset);
      });
    });
    const middle = (offsets[0] + offsets[offsets.length - 1]) / 2;
    return {node, w: OP_R * 2, h: OP_R * 2, kind: "operator", label: OPERATOR_GLYPH[node.operator], lines: [OPERATOR_GLYPH[node.operator]],
      children: built, offsets: offsets.map((offset) => offset - middle),
      left: [-OP_R, ...left.map((value) => value - middle)],
      right: [OP_R, ...right.map((value) => value - middle)]};
  };

  const whole = build(root), tallest = (subtree: Subtree): number => Math.max(subtree.h, ...subtree.children.map(tallest));
  const levelY = whole.left.length <= FEW_LEVELS ? LEVEL_Y : Math.min(LEVEL_Y, OP_R + CLOSE_GAP + tallest(whole) / 2);

  const place = (subtree: Subtree, x: number, depth: number): { id: number; topY: number } => {
    const id = nextId++;
    const y = depth * levelY;
    nodes.push({id, kind: subtree.kind, label: subtree.label, lines: subtree.lines, operator: subtree.node.operator,
      x, y, w: subtree.w, h: subtree.h});
    subtree.children.forEach((child, index) => {
      const childX = x + subtree.offsets[index];
      const placed = place(child, childX, depth + 1);
      edges.push({
        key: `${id}-${placed.id}`,
        path: linkPath(x, y + OP_R, childX, placed.topY),
        // For a loop the first child is the "do" body; the rest are redo paths.
        redo: subtree.node.operator === "loop" && index > 0,
      });
    });
    return {id, topY: y - subtree.h / 2};
  };

  place(whole, 0, 0);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x - node.w / 2);
    maxX = Math.max(maxX, node.x + node.w / 2);
    minY = Math.min(minY, node.y - node.h / 2);
    maxY = Math.max(maxY, node.y + node.h / 2);
  }
  const pad = 48;
  const fit: ViewBox = {
    x: minX - pad,
    y: minY - pad,
    w: maxX - minX + pad * 2,
    h: maxY - minY + pad * 2,
  };

  return { nodes, edges, fit };
}
