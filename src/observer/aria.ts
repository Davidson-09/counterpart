import type { SemNode } from "../trace";

/** Roles whose inline YAML scalar is the control's value, not its name. */
const VALUE_ROLES = new Set(["textbox", "spinbutton", "combobox", "searchbox", "slider", "switch", "checkbox", "radio"]);

const KEY_RE = /^([a-z]+)(?:\s+"((?:[^"\\]|\\.)*)")?(?:\s+\[[^\]]*\])*$/;

const unquote = (s: string): string => {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/\\(["\\])/g, "$1");
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
};

/** Split "key: inline" at the first colon that is outside double quotes. */
function splitKey(content: string): { key: string; inline: string | undefined } | null {
  if (content.startsWith("'")) {
    // YAML single-quoted key, e.g.  'spinbutton "Max score: 15"': "0"
    let i = 1;
    while (i < content.length) {
      if (content[i] === "'" && content[i + 1] === "'") i += 2;
      else if (content[i] === "'") break;
      else i++;
    }
    const key = content.slice(1, i).replace(/''/g, "'");
    const rest = content.slice(i + 1);
    if (!rest.startsWith(":")) return null;
    const inline = rest.slice(1).trim();
    return { key, inline: inline === "" ? undefined : inline };
  }
  let inQuotes = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === "\\" && inQuotes) i++;
    else if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes && (i === content.length - 1 || content[i + 1] === " ")) {
      const inline = content.slice(i + 1).trim();
      return { key: content.slice(0, i), inline: inline === "" ? undefined : inline };
    }
  }
  return { key: content, inline: undefined };
}

function lineToNode(content: string): SemNode | null {
  if (content.startsWith("/")) return null; // property line (/url, /placeholder)
  const kv = splitKey(content);
  if (!kv) return null;
  const m = KEY_RE.exec(kv.key.trim());
  if (!m) return null;
  const node: SemNode = { role: m[1]! };
  if (m[2] !== undefined) node.name = m[2].replace(/\\(["\\])/g, "$1");
  if (kv.inline !== undefined) {
    const text = unquote(kv.inline);
    if (VALUE_ROLES.has(node.role)) node.value = text;
    else if (node.name === undefined) node.name = text;
  }
  return node;
}

/** Parse the text of Playwright's `locator.ariaSnapshot()` into our tree. */
export function parseAria(yaml: string): SemNode[] {
  const roots: SemNode[] = [];
  const stack: { indent: number; node: SemNode }[] = [];
  for (const raw of yaml.split("\n")) {
    if (!raw.trim()) continue;
    const indent = raw.length - raw.trimStart().length;
    const content = raw.trimStart().replace(/^-\s+/, "");
    const node = lineToNode(content);
    if (!node) continue;
    while (stack.length && stack[stack.length - 1]!.indent >= indent) stack.pop();
    const parent = stack[stack.length - 1]?.node;
    if (parent) (parent.children ??= []).push(node);
    else roots.push(node);
    stack.push({ indent, node });
  }
  const fold = (ns: SemNode[]) => {
    for (const n of ns) {
      if (n.children) fold(n.children);
      // A textarea's content is a text child; an input's is a value. Make them the same.
      if (VALUE_ROLES.has(n.role) && n.value === undefined && n.children?.length && n.children.every((c) => c.role === "text" && !c.children)) {
        n.value = n.children.map((c) => c.name ?? "").join(" ");
        delete n.children;
      }
    }
  };
  fold(roots);
  return roots;
}

/** The content of the innermost `main` landmark; page chrome around it is dropped. */
export function mainContent(tree: SemNode[]): SemNode[] {
  const mains: SemNode[] = [];
  const walk = (ns: SemNode[]) => {
    for (const n of ns) {
      if (n.role === "main") mains.push(n);
      if (n.children) walk(n.children);
    }
  };
  walk(tree);
  return mains.length ? (mains[mains.length - 1]!.children ?? []) : tree;
}
