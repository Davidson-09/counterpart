import { describe, it, expect, afterAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { dockerArgs, type Job } from "../src/sandbox/policy";
import { PROXY_URL, startSandboxNetwork } from "../src/sandbox/network";

const hasDocker = spawnSync("docker", ["image", "inspect", "alpine:3.20"]).status === 0;
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const run = (cmd: string, wd: string) => {
  const job: Job = { image: "alpine:3.20", command: ["sh", "-c", cmd], workdir: wd, readOnlyMounts: [], env: { TASK_ID: "t" }, allowedPaths: ["out.txt"], allowedHosts: ["example.com"], proxyUrl: PROXY_URL, memoryMb: 128, timeoutSec: 60 };
  return spawnSync("docker", dockerArgs(job), { encoding: "utf8" });
};

describe.skipIf(!hasDocker)("real container", () => {
  it("can write in its task folder, but not elsewhere, and has no capabilities, no secrets and no direct network", () => {
    const wd = mkdtempSync(path.join(os.tmpdir(), "sbx-")); dirs.push(wd);
    const net = startSandboxNetwork(["example.com"]);
    let ok: ReturnType<typeof run>;
    try { ok = run("echo hi > /work/out.txt; touch /etc/x 2>/dev/null && echo ETC_WRITABLE; touch /ref 2>/dev/null && echo ROOT_WRITABLE; grep CapEff /proc/self/status; env | grep -ci 'key\\|secret\\|token'; wget -q -T 3 -O- http://1.1.1.1 >/dev/null 2>&1 && echo DIRECT_NET", wd); } finally { net.stop(); }
    expect(readFileSync(path.join(wd, "out.txt"), "utf8").trim()).toBe("hi");
    expect(ok.stdout).not.toContain("ETC_WRITABLE");
    expect(ok.stdout).not.toContain("ROOT_WRITABLE");
    expect(ok.stdout).toMatch(/CapEff:\s+0000000000000000/);
    expect(ok.stdout.trim().split("\n").pop()).toBe("0");
    expect(existsSync(path.join(wd, "out.txt"))).toBe(true);
  }, 120_000);

  it("can reach a listed host only through the filter, and the filter reports what it refused", () => {
    const wd = mkdtempSync(path.join(os.tmpdir(), "sbx-")); dirs.push(wd);
    const net = startSandboxNetwork(["example.com"]);
    try {
      const connect = (h: string) => `printf 'CONNECT ${h}:443 HTTP/1.1\\r\\nHost: ${h}\\r\\n\\r\\n' | nc -w 5 cp-proxy 3128 | head -1`;
      const r = run(`${connect("example.com")}; ${connect("evil.example")}; wget -q -T 3 -O- http://1.1.1.1 >/dev/null 2>&1 && echo DIRECT_NET`, wd);
      const lines = r.stdout.split("\n");
      expect(lines[0]).toMatch(/200/);
      expect(lines[1]).toMatch(/403/);
      expect(r.stdout).not.toContain("DIRECT_NET");
      expect(net.blockedHosts()).toEqual(["evil.example"]);
    } finally { net.stop(); }
  }, 120_000);
});
