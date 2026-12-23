// Round MY: React counts a component's hooks, and one behind an early return is missing on some renders: the page then
// stops with "Rendered fewer hooks than expected" and the open log is lost (every tool page did so while a log was
// open). TypeScript does not see it, so this reads every component and hook of the app.
import ts from "typescript";
import { describe, expect, it } from "vitest";

const HOOK = /^use([A-Z]|$)/, OWNER = /^(use)?[A-Z]/;

/** The hooks a file's components and hooks call where not every render reaches them. */
export function misplacedHooks(name: string, text: string): string[] {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const report = (call: ts.CallExpression, owner: string) => found.push(`${name}:${file.getLineAndCharacterOfPosition(call.getStart()).line + 1} ${call.expression.getText(file)} in ${owner}`);
  const hookOf = (node: ts.Node): node is ts.CallExpression => ts.isCallExpression(node) &&
    HOOK.test(ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "React" ? node.expression.name.text : "");
  const body = (block: ts.Block, owner: string) => {
    let left = false; // a return came before
    const walk = (node: ts.Node, sometimes: boolean) => {
      if (ts.isFunctionLike(node)) return;
      if (hookOf(node) && (sometimes || left)) report(node, owner);
      if (ts.isReturnStatement(node)) { ts.forEachChild(node, child => walk(child, sometimes)); left = true; return; }
      if (ts.isIfStatement(node)) { walk(node.expression, sometimes); walk(node.thenStatement, true); if (node.elseStatement) walk(node.elseStatement, true); return; }
      if (ts.isConditionalExpression(node)) { walk(node.condition, sometimes); walk(node.whenTrue, true); walk(node.whenFalse, true); return; }
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) { walk(node.left, sometimes); walk(node.right, true); return; }
      const loops = ts.isIterationStatement(node, false) || ts.isSwitchStatement(node) || ts.isTryStatement(node);
      ts.forEachChild(node, child => walk(child, sometimes || loops));
    };
    walk(block, false);
  };
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name && OWNER.test(node.name.text) && node.body) body(node.body, node.name.text);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && OWNER.test(node.name.text) && node.initializer) {
      const made = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0] : node.initializer; // memo(...), forwardRef(...)
      if (made && (ts.isArrowFunction(made) || ts.isFunctionExpression(made)) && ts.isBlock(made.body)) body(made.body, node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("hooks", () => {
  it("are told where a render may miss them", () => {
    const told = (text: string) => misplacedHooks("a.tsx", text).length;
    expect(told("function A(){const [a]=useState(0);if(a)return null;return <p>{a}</p>;}")).toBe(0);
    expect(told("function A({a}){if(a)return null;const b=useRef(0);return <p/>;}")).toBe(1);
    expect(told("const A=memo(({a})=>{if(a){useEffect(()=>{});}return null;});")).toBe(1);
    expect(told("function useA(a){return a?useMemo(()=>1,[]):0;}")).toBe(1);
    expect(told("function A(){const go=()=>{return 1;};useEffect(()=>{if(1)return;go();});return null;}")).toBe(0);
  });

  it("are called on every render of every component", () => {
    const files = Object.entries(import.meta.glob<string>("../src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }));
    expect(files.length).toBeGreaterThan(300);
    const texts = files.filter(([, text]) => /\buse[A-Z]/.test(text));
    expect(texts.some(([name]) => name.endsWith("/App.tsx"))).toBe(true);
    expect(texts.flatMap(([name, text]) => misplacedHooks(name.split("/").pop()!, text))).toEqual([]);
  });
});
