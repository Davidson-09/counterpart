import { execFile } from "node:child_process";

/**
 * Gates that are a command line, for slices that are checked against the real app (scripts/gates-app.ts) rather than the
 * built-in fake API. The command is run directly, never through a shell, in the folder given. It prints "N of M specs green".
 */
export function commandGates(command: string, cwd: string): () => Promise<{ green: number; total: number; later?: string[] }> {
  const parts = command.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error("The gate command is empty.");
  const [bin, ...args] = parts as [string, ...string[]];
  return () => new Promise((resolve, reject) => {
    execFile(bin, args, { cwd, maxBuffer: 20_000_000, timeout: 20 * 60_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : null) : 0;
      if (code === null) { reject(new Error(`could not run the gate command "${bin}": ${(err as Error).message.split("\n")[0]}`)); return; }
      process.stdout.write(stdout); if (stderr) process.stderr.write(stderr);
      const m = /(\d+) of (\d+) specs green/.exec(stdout);
      const l = /Left for the combined check[^:]*: ([^\n]*)\./.exec(stdout);
      if (m) { resolve({ green: Number(m[1]), total: Number(m[2]), ...(l ? { later: l[1]!.split(", ") } : {}) }); return; }
      resolve({ green: code === 0 ? 1 : 0, total: 1 });
    });
  });
}
