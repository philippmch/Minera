import { type ReactNode, useId, useMemo, useState } from "react";
import { flowOf, runThrough } from "../flow-blocks";
import { END, flowLayout, GATE, shareWords, type FlowLayout } from "../flow-layout";
import { readableViewBox, type ViewportRect } from "../graph-viewport";
import { figureY, nameY } from "../layout";
import { numberFormat, type MineraExport, type ProcessTreeNode } from "../types";
import type { TreeLayout } from "../tree-layout";
import { GraphPanel } from "./GraphPanel";
import { ProcessTree } from "./ProcessTree";

/** The scale up to which a flow opens whole, as with a folded map (FOLDED_WHOLE). */
const FLOW_WHOLE = 1.65;

export interface ModelFlow { layout: FlowLayout; steps: number; cases: number; through: number | null; /** The log's steps it has not, the most frequent first. */ without: string[]; }

/** A discovered process tree as a flow with what the cases of its log do in it; null where the model has no step. */
export function modelFlow(tree: ProcessTreeNode, data: Pick<MineraExport, "activities" | "variants" | "trace_count">): ModelFlow | null {
  const flow = flowOf(tree);
  if (!flow) return null;
  // Of a log whose paths are not all here (or of none) nothing is counted.
  const told = data.variants?.length ? runThrough(flow, data.variants) : null, counted = told !== null && told.cases === data.trace_count && told.through > 0;
  const layout = flowLayout(flow, data.activities, counted);
  const held = new Set<number>(), hold = ({ operator, activity, children }: ProcessTreeNode) => { if (operator === "activity" && activity !== undefined) held.add(activity); children?.forEach(hold); };
  hold(tree);
  const without = data.activities.filter((_, id) => !held.has(id)).sort((a, b) => b.count - a.count).map(({ name }) => name);
  return { layout, without, steps: layout.steps.length, cases: data.trace_count, through: counted ? told.through : null };
}

/** One or two names, or two and how many more there are. */
const listed = (names: string[]) => names.length < 3 ? names.map((name) => `“${name}”`).join(" or ") : `“${names[0]}”, “${names[1]}” or ${numberFormat.format(names.length - 2)} more ${names.length === 3 ? "step" : "steps"}`;

/** How much of the log a model holds, in words. */
export function throughWords({ cases, through, without }: Pick<ModelFlow, "cases" | "through" | "without">): string | null {
  if (through === null) return null;
  if (through === cases) return "Every case runs through this model from start to end.";
  return `${shareWords(through, cases).replace(/^[ou]/, (first) => first.toUpperCase())} of the cases run through this model from start to end. The other ${numberFormat.format(cases - through)} do something it leaves out${without.length ? `, such as ${listed(without)}` : ""}. The diagram counts the ${numberFormat.format(through)} that run through it.`;
}

/** Round QI: a discovered model as a flow of steps, with ways around and back, in place of a tree of →, ×, ↺ and τ. */
export function FlowDiagram({ layout, title, actions }: { layout: FlowLayout; title?: string; actions?: ReactNode }) {
  const arrowId = `flow-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const start = layout.ends.find(({ kind }) => kind === "start")!;
  const opens = (rect: ViewportRect) => readableViewBox(layout.fit, rect, start.x, Math.max(layout.fit.w / rect.width, layout.fit.h / rect.height) <= FLOW_WHOLE ? FLOW_WHOLE : undefined);
  const glyphs = useMemo(() => new Set(layout.gates.map(({ glyph }) => glyph)), [layout]);
  return (
    <GraphPanel heading="Process diagram" title={title} actions={actions} fit={layout.fit} opens={opens} steps={layout.steps} whole="diagram"
      legend={<div className="tree-legend">
        {glyphs.has("") && <span><i className="flow-legend-gate" /> one way or the other</span>}
        {glyphs.has("+") && <span><i className="flow-legend-gate">+</i> all, in any order</span>}
        {glyphs.has("○") && <span><i className="flow-legend-gate">○</i> one or more</span>}
        {glyphs.has("↔") && <span><i className="flow-legend-gate">↔</i> all, one at a time</span>}
        {layout.lines.some(({ back }) => back) && <span><i className="flow-legend-back" /> done again</span>}
      </div>}>
      <defs>
        <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path className="petri-arrowhead" d="M 0 0 L 10 5 L 0 10 z" /></marker>
      </defs>
      <g>
        {layout.lines.map(({ path, back, arrow }, at) => <path key={at} className={back ? "flow-line back" : "flow-line"} d={path} markerEnd={arrow ? `url(#${arrowId})` : undefined} />)}
      </g>
      <g>
        {layout.gates.map(({ x, y, glyph, title: words }, at) => (
          <g className="flow-gate" key={at}>
            <title>{words}</title>
            <path className="flow-gate-box" d={`M ${x} ${y - GATE} L ${x + GATE} ${y} L ${x} ${y + GATE} L ${x - GATE} ${y} Z`} />
            {glyph && <text className="flow-gate-glyph" x={x} y={y} textAnchor="middle" dominantBaseline="central">{glyph}</text>}
          </g>
        ))}
        {layout.ends.map(({ x, y, kind, title: words }, at) => <circle className={`flow-${kind}`} key={at} cx={x} cy={y} r={END - (kind === "end" ? 1.5 : 0.75)}><title>{words}</title></circle>)}
        {layout.steps.map((step, at) => (
          <g className="flow-step" key={at}>
            <title>{step.title}</title>
            <rect className="tree-leaf-box" x={step.x - step.w / 2} y={step.y - step.h / 2} width={step.w} height={step.h} rx={6} />
            {step.lines.map((line, place) => <text className="tree-leaf-name" key={place} x={step.x} y={nameY(step, place) - 1} textAnchor="middle">{line}</text>)}
            <text className="node-count" x={step.x} y={figureY(step) + 1} textAnchor="middle">{step.figure}</text>
          </g>
        ))}
        {layout.labels.map(({ x, y, text, title: words, before }, at) => <text className="flow-label" key={at} x={x} y={y} textAnchor={before ? "end" : "start"} dominantBaseline="central">{words && <title>{words}</title>}{text}</text>)}
      </g>
    </GraphPanel>
  );
}

let shownAs: "flow" | "tree" = "flow";

/** The model as a flow, or as the process tree it was found as; which of the two stays chosen while the page is open. */
export function TreeModel({ tree, flow, title, onNet }: { tree: TreeLayout; flow: ModelFlow | null; title: string; /** Shows the model's workflow net in its place. */ onNet?: () => void }) {
  const [mode, setMode] = useState(shownAs), choose = (next: typeof mode) => { shownAs = next; setMode(next); }, on = flow ? mode : "tree";
  if (!flow && !onNet) return <ProcessTree layout={tree} title={title} />;
  const actions = <div className="map-mode" role="group" aria-label="Drawn as">
    {([["flow", "Diagram"], ["tree", "Process tree"]] as const).filter(([value]) => flow || value === "tree").map(([value, label]) => <button key={value} className={on === value ? "mode-btn active" : "mode-btn"} aria-pressed={on === value} onClick={() => choose(value)}>{label}</button>)}
    {onNet && <button className="mode-btn" aria-pressed={false} onClick={onNet}>Workflow net</button>}
  </div>;
  return flow && on === "flow" ? <FlowDiagram layout={flow.layout} title={title} actions={actions} /> : <ProcessTree layout={tree} title={title} actions={actions} />;
}
