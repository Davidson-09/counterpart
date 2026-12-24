// A stand-in for an AI tool, for trying the whole path (portal, worktree, checks, audit, cost) without model credentials.
// It reads the prompt it is given, finds the "Files you may change:" list, and writes a small placeholder into each file.
// It never writes outside the folder it runs in. It is not intelligent: the gates will not be green after it.
import fs from "node:fs";
import path from "node:path";

const prompt = process.argv[2] ?? "";
const m = /Files you may change:\n((?:- .+\n?)+)/.exec(prompt);
const files = m ? m[1].split("\n").map((l) => l.replace(/^- /, "").trim()).filter(Boolean) : [];
const root = process.cwd();
let wrote = 0;
for (const f of files) {
  const dest = path.resolve(root, f);
  if (path.isAbsolute(f) || !dest.startsWith(root + path.sep)) { console.log(`skipped ${f}: outside this folder`); continue; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const ext = path.extname(f);
  fs.writeFileSync(dest, ext === ".json" ? "{}\n" : ext === ".ts" || ext === ".js" ? "// placeholder written by the stand-in agent\nexport {};\n" : "placeholder written by the stand-in agent\n");
  wrote++;
}
console.log(`stand-in wrote ${wrote} placeholder file(s)`);
