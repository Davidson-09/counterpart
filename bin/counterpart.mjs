#!/usr/bin/env node
// `counterpart <command>`: the one command people type. Built-in commands answer at once; the rest run the factory's
// scripts (TypeScript, through tsx) from wherever the person is standing, so relative paths mean what they expect.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCT_COMMANDS } from "./commands.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [cmd, ...rest] = process.argv.slice(2);

const BUILT_IN = {
  "install-skills": "put the two skills where your AI tool looks for them",
  doctor: "check this machine has what the factory needs",
  where: "print where the factory is installed",
};

function help() {
  const lines = [
    "counterpart: turn a web app into a mobile app with your AI coding tool.",
    "",
    "Start here:",
    "  counterpart install-skills      put the skills where Claude Code looks (add --project for just this folder)",
    "  counterpart doctor              check this machine has what the factory needs",
    "Then open your AI tool in the web app's folder and ask it to \"use the counterpart-specs skill\".",
    "",
    "Built in:",
    ...Object.entries(BUILT_IN).map(([n, d]) => `  ${n.padEnd(22)}${d}`),
    "",
    "Commands the skills use (you rarely type these yourself):",
    `  ${PRODUCT_COMMANDS.join(", ")}`,
    "",
    "  counterpart --version | --help",
  ];
  console.log(lines.join("\n"));
}

if (cmd === undefined || cmd === "--help" || cmd === "-h" || cmd === "help") {
  help();
} else if (cmd === "--version" || cmd === "-v") {
  console.log(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version);
} else if (cmd === "where") {
  console.log(root);
} else if (cmd === "install-skills") {
  const { installSkills } = await import("./install-skills.mjs");
  process.exit(installSkills({ root, args: rest, cwd: process.cwd() }));
} else if (cmd === "doctor") {
  const { doctor } = await import("./doctor.mjs");
  process.exit(await doctor({ root, args: rest }));
} else if (PRODUCT_COMMANDS.includes(cmd)) {
  const tsx = import.meta.resolve("tsx");
  const child = spawn(process.execPath, ["--import", tsx, path.join(root, "scripts", `${cmd}.ts`), ...rest], {
    stdio: "inherit",
    cwd: process.cwd(),
    env: { ...process.env, COUNTERPART_ROOT: root },
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
} else {
  console.error(`"${cmd}" is not a counterpart command.\nThese are: ${[...Object.keys(BUILT_IN), ...PRODUCT_COMMANDS].join(", ")}`);
  process.exit(2);
}
