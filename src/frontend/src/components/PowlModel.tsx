import { Fragment, type ReactNode } from "react";
import { orderRows } from "../powl-order";
import { type MineraExport, type PowlNode } from "../types";

interface PowlModelProps {
  model: PowlNode;
  data: MineraExport;
  title?: string;
  actions?: ReactNode;
}

/** How often a step may come, where that is not just once. */
const often = ({ frequency: { minimum, maximum } }: Extract<PowlNode, { kind: "transition" }>) =>
  maximum === null ? minimum ? "once or several times" : "any number of times, or not at all" : minimum ? "" : "may be left out";

/**
 * A POWL model as boxes within boxes. Round LM-C148: read from the top down in plain words; it said "STRICT PARTIAL ORDER" and
 * "0 → 1", "0 → 2", "1 → 2" below boxes that stood side by side.
 */
export function PowlModel({ model, data, title, actions }: PowlModelProps) {
  return (
    <section className="panel map-panel reveal">
      <div className="panel-head">
        <h2>POWL model</h2>
        {title && <span className="panel-meta">{title}</span>}
        <div className="map-controls">{actions}</div>
      </div>
      <div className="powl-model" aria-label="POWL model">
        <PowlNodeView node={model} data={data} path="root" />
      </div>
    </section>
  );
}

function PowlNodeView({ node, data, path }: { node: PowlNode; data: MineraExport; path: string }) {
  if (node.kind === "transition") {
    const label = data.activities[node.activity]?.name ?? `activity ${node.activity}`, times = often(node);
    return (
      <div className="powl-node powl-transition" data-path={path}>
        <strong>{label}</strong>
        {times && <small>{times}</small>}
      </div>
    );
  }
  if (node.kind === "silent") return <div className="powl-node powl-silent" data-path={path} title="A silent step (τ)">nothing</div>;
  const part = (index: number) => <PowlNodeView node={node.children[index]} data={data} path={`${path}-${index}`} />;
  const box = (title: string, called: string, content: ReactNode) => (
    <div className={`powl-node powl-composite powl-${node.kind}`} data-path={path}>
      <div className="powl-composite-title" title={called}>{title}</div>
      {content}
    </div>
  );
  if (node.kind === "xor") {
    // "A or nothing" is a step that may be left out.
    const steps = node.children.flatMap((child, index) => child.kind === "silent" ? [] : [index]), skipped = steps.length < node.children.length;
    return box(steps.length === 1 ? "May be left out" : skipped ? "One of these, or none" : "One of these", "Exclusive choice (XOR)",
      <div className="powl-children">{(steps.length ? steps : node.children.map((_, index) => index)).map((index) => <Fragment key={index}>{part(index)}</Fragment>)}</div>);
  }
  if (node.kind === "loop") {
    const again = node.children[1].kind === "silent";
    return box("May be repeated", "Loop", <div className="powl-rows">
      <div className="powl-row">{part(0)}</div>
      {!again && <><div className="powl-between">before each repeat</div><div className="powl-row">{part(1)}</div></>}
    </div>);
  }
  const rows = orderRows(node.children.length, (node as Extract<PowlNode, { kind: "strict_partial_order" }>).order) ?? [{ parts: node.children.map((_, child) => ({ child, after: null })) }];
  // Numbers only where a part waits for some of the ones above it, not for all.
  const numbers = new Map(rows.flatMap((row) => row.parts).map(({ child }, index) => [child, index + 1])), numbered = rows.some((row) => row.parts.some(({ after }) => after));
  return box(rows.length === 1 ? "In any order" : rows.length === node.children.length ? "One after the other" : "From the top down, parts in one row in any order", "Partial order",
    <div className="powl-rows">{rows.map((row, index) => (
      <Fragment key={index}>
        {index > 0 && <div className="powl-between" aria-hidden="true">↓</div>}
        <div className="powl-row">{row.parts.map(({ child, after }) => (
          <div className="powl-part" key={child}>
            {numbered && <span className="powl-child-index">{numbers.get(child)}{after && (after.length ? ` · after ${after.map((other) => numbers.get(other)).sort((a, b) => a! - b!).join(" and ")}` : " · at any time")}</span>}
            {part(child)}
          </div>
        ))}</div>
      </Fragment>
    ))}</div>);
}
