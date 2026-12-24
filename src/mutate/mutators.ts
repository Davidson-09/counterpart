import { Node, Project, SyntaxKind } from "ts-morph";

export type Mutant = {
  operator: string;
  description: string;
  line: number;
  /** Source range replaced, and with what. */
  start: number;
  end: number;
  replacement: string;
};

const short = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1) + "…" : s).replace(/\s+/g, " ");

export function applyMutant(source: string, m: Mutant): string {
  return source.slice(0, m.start) + m.replacement + source.slice(m.end);
}

const FLIP: Record<string, string> = { "===": "!==", "!==": "===", "==": "!=", "!=": "==", ">": "<=", "<": ">=", ">=": "<", "<=": ">", "||": "&&", "&&": "||" };

/**
 * Small, deliberate mistakes in a screen's source, the same kinds the Phase 0 exit test planted by hand:
 * a changed label, a wrong route, a dropped element, a missing API call, an inverted condition, a flipped comparison.
 * The list is deterministic, so a survivor can be named and reviewed.
 */
export function generateMutants(source: string, fileName: string): Mutant[] {
  const project = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true });
  const file = project.createSourceFile(fileName, source, { overwrite: true });
  const out: Mutant[] = [];
  const add = (node: Node, operator: string, description: string, start: number, end: number, replacement: string) =>
    out.push({ operator, description, line: node.getStartLineNumber(), start, end, replacement });

  const inTypeOrImport = (n: Node) =>
    !!n.getFirstAncestor((a) => Node.isTypeNode(a) || Node.isImportDeclaration(a) || Node.isExportDeclaration(a) || Node.isTypeAliasDeclaration(a) || Node.isInterfaceDeclaration(a));

  const textMutant = (node: Node, text: string, insertAt: number) => {
    const isRoute = text.startsWith("/");
    add(node, isRoute ? "route-literal" : "string-literal", `${isRoute ? "route" : "text"} "${short(text)}" → "${short(text)}~"`, insertAt, insertAt, "~");
  };

  file.forEachDescendant((node) => {
    const kind = node.getKind();

    if (kind === SyntaxKind.StringLiteral) {
      const parent = node.getParent();
      if (inTypeOrImport(node)) return;
      if (parent && Node.isPropertyAssignment(parent) && parent.getNameNode() === node) return;
      const text = (node as import("ts-morph").StringLiteral).getLiteralText();
      if (text.length === 0) return;
      textMutant(node, text, node.getEnd() - 1);
    } else if (kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
      const text = (node as import("ts-morph").NoSubstitutionTemplateLiteral).getLiteralText();
      if (text.length && !inTypeOrImport(node)) textMutant(node, text, node.getEnd() - 1);
    } else if (kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle || kind === SyntaxKind.TemplateTail) {
      const raw = node.getText();
      const text = raw.slice(1, kind === SyntaxKind.TemplateTail ? -1 : -2);
      if (text.length === 0) return;
      textMutant(node, text, node.getEnd() - (kind === SyntaxKind.TemplateTail ? 1 : 2));
    } else if (kind === SyntaxKind.ArrayLiteralExpression) {
      const els = (node as import("ts-morph").ArrayLiteralExpression).getElements();
      if (els.length < 2) return;
      els.forEach((el, i) => {
        const last = i === els.length - 1;
        const start = last ? els[i - 1]!.getEnd() : el.getStart();
        const end = last ? el.getEnd() : els[i + 1]!.getStart();
        add(el, "drop-array-element", `drop element ${i + 1} of ${els.length}: ${short(el.getText())}`, start, end, "");
      });
    } else if (kind === SyntaxKind.ExpressionStatement) {
      const t = node.getText();
      if (/\bawait\b|\.api\./.test(t)) add(node, "drop-statement", `remove statement: ${short(t)}`, node.getStart(), node.getEnd(), ";");
    } else if (kind === SyntaxKind.IfStatement || kind === SyntaxKind.ConditionalExpression) {
      const cond = kind === SyntaxKind.IfStatement ? (node as import("ts-morph").IfStatement).getExpression() : (node as import("ts-morph").ConditionalExpression).getCondition();
      add(cond, "negate-condition", `negate condition: ${short(cond.getText())}`, cond.getStart(), cond.getEnd(), `!(${cond.getText()})`);
    } else if (kind === SyntaxKind.BinaryExpression) {
      const op = (node as import("ts-morph").BinaryExpression).getOperatorToken();
      const flipped = FLIP[op.getText()];
      if (!flipped) return;
      const isLogical = op.getText() === "||" || op.getText() === "&&";
      add(node, isLogical ? "swap-logical" : "flip-comparison", `${op.getText()} → ${flipped} in: ${short(node.getText())}`, op.getStart(), op.getEnd(), flipped);
    } else if (kind === SyntaxKind.NumericLiteral) {
      if (inTypeOrImport(node)) return;
      const n = Number(node.getText());
      if (Number.isFinite(n)) add(node, "number-literal", `${n} → ${n + 1}`, node.getStart(), node.getEnd(), String(n + 1));
    }
  });

  return out.sort((a, b) => a.start - b.start || a.operator.localeCompare(b.operator));
}
