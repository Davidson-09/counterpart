import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { adapters, genericAdapter, type Adapter } from "../harness/harness";

/**
 * What a person sets up in <home>/config.json: which GitHub repositories the factory may use (a "connector") and which AI tools
 * do the work (an "agent"). It holds no secrets: a connector says HOW to authenticate (the GitHub CLI login, or the NAME of an
 * environment variable), never the token itself.
 */
export type HarnessInfo = { id: string; label: string; binary: string | null; verified: boolean; help: string };
export const harnessCatalogue: HarnessInfo[] = [
  { id: "claude-code", label: "Claude Code", binary: "claude", verified: true, help: "Anthropic's coding agent. Reports its token use." },
  { id: "gemini", label: "Gemini CLI", binary: "gemini", verified: true, help: "Google's coding agent. Does not report token use." },
  { id: "codex", label: "Codex CLI", binary: "codex", verified: false, help: "OpenAI's coding agent. Command line not yet checked against the tool." },
  { id: "aider", label: "Aider", binary: "aider", verified: false, help: "Works with many models. Command line not yet checked against the tool." },
  { id: "stub", label: "Stand-in (for testing)", binary: "node", verified: true, help: "Copies a canned answer. For trying the sandbox without AI tokens." },
  { id: "stand-in", label: "Stand-in (no AI, runs here)", binary: "node", verified: true, help: "Writes placeholder files into the files it is given. Uses no AI, so nothing turns green; for trying the whole path." },
  { id: "custom", label: "Custom command", binary: null, verified: false, help: "Any tool with a command line. Use {prompt} or {promptFile} where the task text goes." },
];

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "use letters, digits, dot, dash or underscore (max 64)").refine((s) => !s.includes(".."), "no '..'");
const FORBIDDEN = /yolo|dangerously|bypass|--full-auto|--yes-always|--no-verify/i;
const SECRET_SHAPE = /ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|sk-[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{8,}/;

const connector = z.object({
  id,
  kind: z.literal("github"),
  repo: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9._-]+$/, "repo must look like owner/name"),
  auth: z.discriminatedUnion("type", [
    z.object({ type: z.literal("gh-cli") }).strict(),
    z.object({ type: z.literal("env"), name: z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/, "give the NAME of an environment variable (capitals and underscores), not the token").refine((s) => !SECRET_SHAPE.test(s), "that looks like a token; give the variable's name instead") }).strict(),
  ]),
  /** read: look and copy only. pull-requests: may also open pull requests on a branch (never merge, never push to main). */
  access: z.enum(["read", "pull-requests"]),
  /** Optional: the email the agent's commits carry (author and committer). Left out, git's own setting is used. */
  gitEmail: z.string().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "that does not look like an email address").max(200).optional(),
  note: z.string().max(200).optional(),
}).strict();

const agent = z.object({
  id,
  harness: z.string().refine((h) => harnessCatalogue.some((x) => x.id === h), "choose a tool from the list"),
  template: z.string().max(500).optional(),
  extraArgs: z.array(z.string().max(200)).max(20).optional(),
  sandbox: z.enum(["local", "docker"]),
  /** Older versions saved a token limit here. It is accepted so old files still load, then dropped: spend only raises alerts now. */
  maxTokens: z.unknown().optional(),
  maxAttempts: z.number().int().min(1).max(10),
  note: z.string().max(200).optional(),
}).strict().superRefine((a, ctx) => {
  if (a.harness === "custom") {
    if (!a.template) ctx.addIssue({ code: "custom", path: ["template"], message: "a custom agent needs a command" });
    else {
      if (!/\{prompt\}|\{promptFile\}/.test(a.template)) ctx.addIssue({ code: "custom", path: ["template"], message: "the command must contain {prompt} or {promptFile}" });
      if (/[;&|`$<>\n]/.test(a.template)) ctx.addIssue({ code: "custom", path: ["template"], message: "the command is run directly, not through a shell: no ; & | ` $ < > or new lines" });
      if (FORBIDDEN.test(a.template)) ctx.addIssue({ code: "custom", path: ["template"], message: "approve-everything modes are not allowed" });
    }
  }
  for (const x of a.extraArgs ?? []) if (FORBIDDEN.test(x)) ctx.addIssue({ code: "custom", path: ["extraArgs"], message: `"${x}": approve-everything modes are not allowed` });
}).transform(({ maxTokens: _old, ...rest }) => rest);

export const configSchema = z.object({
  version: z.literal(1),
  connectors: z.array(connector),
  agents: z.array(agent),
  defaults: z.object({ agent: id.optional(), connector: id.optional() }).strict(),
}).strict().superRefine((c, ctx) => {
  for (const [kind, list] of [["connectors", c.connectors], ["agents", c.agents]] as const) {
    const seen = new Set<string>();
    list.forEach((x, i) => { if (seen.has(x.id)) ctx.addIssue({ code: "custom", path: [kind, i, "id"], message: `two ${kind} are called ${x.id}` }); seen.add(x.id); });
  }
  if (c.defaults.agent && !c.agents.some((a) => a.id === c.defaults.agent)) ctx.addIssue({ code: "custom", path: ["defaults", "agent"], message: "the default agent does not exist" });
  if (c.defaults.connector && !c.connectors.some((x) => x.id === c.defaults.connector)) ctx.addIssue({ code: "custom", path: ["defaults", "connector"], message: "the default connector does not exist" });
});
export type Config = z.infer<typeof configSchema>;
export type AgentConfig = Config["agents"][number];
export type ConnectorConfig = Config["connectors"][number];

export const emptyConfig = (): Config => ({ version: 1, connectors: [], agents: [], defaults: {} });
const file = (home: string) => path.join(path.resolve(home), "config.json");

export function loadConfig(home: string): Config {
  if (!existsSync(file(home))) return emptyConfig();
  const r = configSchema.safeParse(JSON.parse(readFileSync(file(home), "utf8")));
  if (!r.success) throw new Error(`config.json is not valid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

export function saveConfig(home: string, c: Config): void {
  const parsed = configSchema.parse(c);
  mkdirSync(path.resolve(home), { recursive: true });
  const tmp = `${file(home)}.tmp`;
  writeFileSync(tmp, JSON.stringify(parsed, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file(home));
}

export type ResolvedAgent = { adapter: Adapter; sandbox: "local" | "docker"; maxAttempts: number; extraArgs: string[] };
export function resolveAgent(c: Config, agentId: string): ResolvedAgent {
  const a = c.agents.find((x) => x.id === agentId);
  if (!a) throw new Error(`No agent called ${agentId} in the configuration. Known: ${c.agents.map((x) => x.id).join(", ") || "none"}.`);
  const adapter = a.harness === "custom" ? genericAdapter(a.template!) : adapters[a.harness]!;
  return { adapter, sandbox: a.sandbox, maxAttempts: a.maxAttempts, extraArgs: a.extraArgs ?? [] };
}

/** Environment that makes git commits made by the agent carry this email. Empty when none is set. */
export function gitIdentityEnv(email: string | undefined): Record<string, string> {
  return email ? { GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email } : {};
}
