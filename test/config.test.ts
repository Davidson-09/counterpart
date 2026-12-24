import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync, statSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { configSchema, emptyConfig, loadConfig, saveConfig, resolveAgent, harnessCatalogue, gitIdentityEnv } from "../src/config/config";

const dirs: string[] = [];
const home = () => { const d = mkdtempSync(path.join(os.tmpdir(), "cfg-")); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const good = () => ({
  version: 1 as const,
  connectors: [{ id: "web", kind: "github" as const, repo: "nextjs/saas-starter", auth: { type: "gh-cli" as const }, access: "read" as const }],
  agents: [{ id: "claude-1", harness: "claude-code", sandbox: "local" as const, maxTokens: 500_000, maxAttempts: 2 }],
  defaults: { agent: "claude-1", connector: "web" },
});

describe("configuration", () => {
  it("starts empty and round-trips through a file only the owner can read", () => {
    const h = home();
    expect(loadConfig(h)).toEqual(emptyConfig());
    saveConfig(h, configSchema.parse(good()));
    expect(loadConfig(h).connectors[0]!.repo).toBe("nextjs/saas-starter");
    expect(statSync(path.join(h, "config.json")).mode & 0o077).toBe(0);
  });

  it("lists the tools to choose from, with whether their command line was checked", () => {
    const names = harnessCatalogue.map((h) => h.id);
    expect(names).toEqual(["claude-code", "gemini", "codex", "aider", "stub", "stand-in", "custom"]);
    expect(harnessCatalogue.find((h) => h.id === "claude-code")).toMatchObject({ binary: "claude", verified: true });
    expect(harnessCatalogue.find((h) => h.id === "custom")!.binary).toBeNull();
  });

  it("checks connectors: repo shape, auth by gh login or by the NAME of an environment variable, never a pasted token", () => {
    const bad = (c: object) => configSchema.safeParse({ ...good(), connectors: [{ ...good().connectors[0], ...c }] });
    expect(bad({ repo: "not a repo" }).success).toBe(false);
    expect(bad({ repo: "a/b/c" }).success).toBe(false);
    expect(bad({ auth: { type: "env", name: "GITHUB_TOKEN" } }).success).toBe(true);
    expect(bad({ auth: { type: "env", name: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" } }).success).toBe(false);
    expect(bad({ auth: { type: "env", name: "lower case" } }).success).toBe(false);
    expect(bad({ auth: { type: "token", value: "ghp_x" } }).success).toBe(false);
    expect(bad({ access: "admin" }).success).toBe(false);
  });

  it("an agent has no token limit; a limit saved by an older version still loads and is dropped", () => {
    const g = good();
    const { maxTokens: _drop, ...noLimit } = g.agents[0]! as Record<string, unknown>;
    const fresh = configSchema.safeParse({ ...g, agents: [noLimit] });
    expect(fresh.success).toBe(true);
    const old = configSchema.safeParse({ ...g, agents: [{ ...noLimit, maxTokens: 500000 }] });
    expect(old.success).toBe(true);
    expect(JSON.stringify(old.success && old.data)).not.toContain("maxTokens");
  });
  it("checks agents: a known tool or a custom command with {prompt} or {promptFile}; no approve-everything flags; sane limits", () => {
    const agent = (a: object) => configSchema.safeParse({ ...good(), agents: [{ ...good().agents[0], ...a }] });
    expect(agent({ harness: "nope" }).success).toBe(false);
    expect(agent({ harness: "custom" }).success).toBe(false);
    expect(agent({ harness: "custom", template: "my-agent {prompt}" }).success).toBe(true);
    expect(agent({ harness: "custom", template: "my-agent --go" }).success).toBe(false);
    expect(agent({ harness: "custom", template: "my-agent --yolo {prompt}" }).success).toBe(false);
    expect(agent({ harness: "custom", template: "my-agent {prompt}; rm -rf /" }).success).toBe(false);
    expect(agent({ extraArgs: ["--dangerously-skip-permissions"] }).success).toBe(false);
    expect(agent({ maxAttempts: 11 }).success).toBe(false);
    expect(agent({ sandbox: "cloud" }).success).toBe(false);
  });

  it("ids are plain and unique; defaults must point at something that exists", () => {
    expect(configSchema.safeParse({ ...good(), agents: [...good().agents, ...good().agents] }).success).toBe(false);
    expect(configSchema.safeParse({ ...good(), agents: [{ ...good().agents[0], id: "../x" }] }).success).toBe(false);
    expect(configSchema.safeParse({ ...good(), defaults: { agent: "missing" } }).success).toBe(false);
  });

  it("turns a chosen agent into what the worker needs", () => {
    const c = configSchema.parse(good());
    const r = resolveAgent(c, "claude-1");
    expect(r.adapter.name).toBe("claude-code");
    expect(r).toMatchObject({ sandbox: "local", maxAttempts: 2 });
    expect(r).not.toHaveProperty("maxTokens");
    const custom = configSchema.parse({ ...good(), defaults: {}, agents: [{ id: "mine", harness: "custom", template: "my-agent --task {promptFile}", sandbox: "docker", maxTokens: 100, maxAttempts: 1 }] });
    expect(resolveAgent(custom, "mine").adapter.command("p", { id: "t", brief: "", paths: [], untrusted: [] })).toEqual(["my-agent", "--task", "/work/.prompt.md"]);
    expect(() => resolveAgent(c, "ghost")).toThrow(/no agent/i);
  });

  it("a file edited by hand into something invalid is refused with a plain message, not half-loaded", () => {
    const h = home();
    saveConfig(h, configSchema.parse(good()));
    const f = path.join(h, "config.json");
    require("node:fs").writeFileSync(f, readFileSync(f, "utf8").replace("nextjs/saas-starter", "nope"));
    expect(() => loadConfig(h)).toThrow(/repo/i);
  });
});

describe("connector git email", () => {
  const withEmail = (gitEmail: unknown) => ({ ...good(), connectors: [{ ...good().connectors[0]!, gitEmail }] });
  it("is optional, and accepted when it looks like an email", () => {
    expect(configSchema.safeParse(good()).success).toBe(true);
    expect(configSchema.safeParse(withEmail("agent@example.com")).success).toBe(true);
  });
  it("refuses something that is not an email, with a plain message", () => {
    for (const bad of ["not-an-email", "a b@x.com", "a@x.com\nb@y.com", ""]) {
      const r = configSchema.safeParse(withEmail(bad));
      expect(r.success, bad).toBe(false);
      if (!r.success) expect(r.error.issues[0]!.message).toMatch(/email/i);
    }
  });
  it("becomes the author and committer the agent's commits carry", () => {
    expect(gitIdentityEnv("agent@example.com")).toEqual({ GIT_AUTHOR_EMAIL: "agent@example.com", GIT_COMMITTER_EMAIL: "agent@example.com" });
    expect(gitIdentityEnv(undefined)).toEqual({});
  });
});
