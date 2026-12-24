import { figureY, NAME_LINE_H, nameY, type NodeLayout } from "../layout";

/** Round LM-C147: what a step's box says: its name, on several lines where it is long (in full on pointing at it where it is cut), and a figure below. */
export function NodeName({ node, figure }: { node: NodeLayout; figure: string }) {
  return <>
    {node.lines[node.lines.length - 1]?.endsWith("…") && <title>{node.name}</title>}
    {node.lines.map((line, index) => <text className="node-name" key={index} x={node.x} y={nameY(node, index)} textAnchor="middle">{line}</text>)}
    <text className="node-count" x={node.x} y={figureY(node)} textAnchor="middle">{figure}</text>
  </>;
}

/** Round LM-C147: a name alone in its box (a model's step), its lines around the middle. */
export function BoxName({ box, className }: { box: { x: number; y: number; lines: readonly string[] }; className: string }) {
  return <>{box.lines.map((line, index) => <text className={className} key={index} x={box.x} y={box.y + (index - (box.lines.length - 1) / 2) * NAME_LINE_H} textAnchor="middle" dominantBaseline="central">{line}</text>)}</>;
}
