import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { manifestSchema, type Manifest } from "../target/manifest";
import type { Checked } from "./check-manifest";
import type { DeriveControl } from "./derive";
import { detectStack, type Stack } from "./stack";

export type DraftDeps = {
  /** Runs the chosen AI tool with this prompt in this folder. It may only write manifest.json there. */
  runAgent: (prompt: string, cwd: string) => Promise<{ ok: boolean; message: string }>;
  /** Uses a draft for real (start the app, sign in) and says what is wrong. */
  check: (m: Manifest, routes?: string[]) => Promise<Checked>;
  /** The app\'s own pages (no parameters), which the check opens to find the outside services they reach for. */
  routes?: string[];
  maxRounds?: number;
  onProgress?: (text: string) => void;
  control?: DeriveControl;
};
export type DraftResult =
  | { status: "verified"; path: string; rounds: number }
  | { status: "unverified"; path: string; problems: string[]; rounds: number }
  | { status: "unsupported"; reason: string }
  | { status: "failed"; message: string }
  | { status: "stopped" };

const SKIP = new Set(["node_modules", ".next", ".git", "dist", "build", ".turbo", ".vercel", "coverage", ".pnpm-store"]);
/** A readable copy of the app's source for the agent: no installed packages, no build output, no .env files (only the .env.example kind). */
function copySource(from: string, to: string) {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, {
    recursive: true, dereference: false,
    filter: (src) => {
      const name = path.basename(src);
      if (SKIP.has(name)) return false;
      if (/^\.env/.test(name) && !/\.(example|sample|template)$/.test(name)) return false;
      try { const st = statSync(src); if (st.isFile() && st.size > 300_000) return false; } catch { return false; }
      return true;
    },
  });
}

function exampleManifest(): string {
  try {
    const m = JSON.parse(readFileSync(new URL("../../templates/manifest-example.json", import.meta.url), "utf8"));
    if (Array.isArray(m.database?.seed)) m.database.seed = m.database.seed.slice(0, 3).map((x: string) => (x.length > 220 ? x.slice(0, 220) + " ..." : x));
    if (Array.isArray(m.database?.tables)) m.database.tables = m.database.tables.slice(0, 3);
    return JSON.stringify(m, null, 2);
  } catch { return "(no worked example available)"; }
}

/** The part of a manifest brief that is the same wherever the AI tool works: what to find out, the format of services, the facts found, a worked example. */
function guideLines(stack: Stack, feedback: string[]): string[] {
  const facts = [
    `Database library: ${stack.orm}. Database: ${stack.db}.`,
    `Migration files (relative to the app folder): ${stack.migrations.join(", ")}`,
    `Pages with a password box (the sign-in form is probably one of these): ${stack.loginRoutes.join(", ")}`,
    `Settings the app reads: ${stack.envVars.join(", ") || "(none found)"}`,
    stack.auth.length ? `Sign-in libraries: ${stack.auth.join(", ")}` : "",
  ].filter(Boolean).join("\n");
  return [
    "What to find out from the source, and put in the file:",
    "- database.migrations: the .sql files that build the tables, in order, as paths relative to the app folder.",
    "- database.seed: INSERT statements that give every screen some realistic made-up rows. Make at least two people with different roles if the app has roles. For a password use {{bcrypt:their-password}} when the app stores bcrypt hashes; otherwise insert whatever the app's own sign-in code expects.",
    "- database.tables: the tables a screen can change, with their key column.",
    "- database.clearAfterLogin: (optional) names of tables the app's own sign-in adds rows to that a screen then shows, such as an activity log that says \"You signed in\". Those rows are deleted right after sign-in so a recording shows only the seeded data. Never name a table that holds the sign-in session itself.",
    "- env: the settings the app needs to start, with local placeholder values. Never a real secret. A value may be {{pgUrl}} (the private database address) or {{baseUrl}} (where the app is served).",
    "- login: the sign-in page path, the visible label of the email box, the password box, the button text, and the path you land on after signing in. Read the form code to get the exact words.",
    "- people: the made-up people from the seed, each with slug, email and password.",
    "- fixedNow: a fixed date later than today, such as 2027-06-15T10:00:00.000Z.",
    'Outside services: search the source for the services it calls over the web (payments, email, storage, AI, analytics: look for SDK imports such as stripe or resend, fetch calls to other sites, and env names like *_API_KEY). The tool runs the app with no internet, so each one needs a stand-in under "services", or its pages fail. An entry names the service, its hosts, and answers per call, for example:',
    '  "services": [{ "name": "stripe", "hosts": ["api.stripe.com"], "responses": [',
    '    { "match": "GET /v1/prices", "body": { "object": "list", "data": [{ "id": "price_base", "unit_amount": 800, "currency": "usd", "recurring": { "interval": "month", "trial_period_days": 7 }, "product": "prod_base" }] } },',
    '    { "match": "GET /v1/products", "body": { "object": "list", "data": [{ "id": "prod_base", "name": "Base", "default_price": "price_base" }] } },',
    '    { "match": "POST /v1/customers", "create": "customers" }, { "match": "GET /v1/customers/:id", "from": "customers" }, { "match": "POST /emails", "log": true } ] }]',
    'Answer with only the fields the app reads: read how the app uses each answer (which properties it touches) and give those realistic made-up values; the service\'s own TypeScript types in the app\'s dependencies, if you can find them, show the shape. "body" is a fixed answer; "create"/"from"/"list" remember what the app makes; "log": true just notes the call and answers empty success. For a link the app sends the browser to (a billing portal or checkout page), write {{baseUrl}}/some-page so it leads back into the app. No real keys or real people.',
    "If you have no feedback yet and are unsure what a service is asked, leave it out: the tool will start the app, open its pages, and report every call that has no entry, with its method and path.",
    "Rules: no real secrets or real people. Do not contact the network. Valid JSON only.",
    `What the tool already found out about this app:\n${facts}`,
    `A working manifest for a different app, to show the shape (yours must fit YOUR app):\n${exampleManifest()}`,
    feedback.length ? `Problems found when the tool tried your last manifest:\n${feedback.map((x) => "- " + x).join("\n")}` : "",
  ].filter(Boolean);
}

function promptFor(web: string, stack: Stack, feedback: string[], round: number): string {
  const head = round === 1
    ? "You are writing a manifest.json that lets a tool start a web app on its own throw-away Postgres database, sign in as a few made-up people, and watch the screens."
    : "Your last manifest.json did not work. Fix it. Change only what the problems below point at; keep the rest.";
  return [
    head,
    `The app's source is a read-only copy in the folder ./app (do not edit anything in it). Read it, then write ONE file, ./manifest.json, in the current folder. Write nothing else.`,
    `The app lives at ${path.basename(web)}. Set "root" to "." (the tool replaces it).`,
    ...guideLines(stack, feedback),
  ].join("\n\n");
}

/**
 * The same brief for an AI tool that is already working in the app's own repo (a coding assistant): it writes the manifest itself and
 * checks it with check-manifest.ts, so no second tool is started. `supported: false` says why a manifest cannot describe this app.
 */
export function manifestBrief(web: string, o: { home: string }): { supported: true; text: string } | { supported: false; reason: string } {
  web = path.resolve(web);
  const stack = detectStack(web);
  if (!stack.supported) return { supported: false, reason: stack.reason ?? "A manifest cannot describe this app yet." };
  const file = path.join(path.resolve(o.home), "manifest.json");
  return { supported: true, text: [
    "You are writing a manifest.json that lets the Counterpart tool start this web app on its own throw-away Postgres database, sign in as a few made-up people, and watch the screens.",
    `The app is at ${web}. Read its source there (do not edit the app). Write ONE file: ${file}. Set "root" to "${web}".`,
    ...guideLines(stack, []),
    `When it is written, run: npx tsx scripts/check-manifest.ts ${web} --home ${path.resolve(o.home)}   (from the Counterpart folder). It starts the app, signs in as every person, opens every page, and lists what is wrong: a page that errors, an outside call with no stand-in. Fix what it lists and run it again until it says the manifest works.`,
  ].join("\n\n") };
}

/**
 * Writes a manifest for an app that has none: an AI tool drafts it from the source, then the draft is used for real (start the app,
 * sign in as each person). A draft that fails goes back to the tool with the exact problems, a few times. Only a draft that
 * passes becomes the project's manifest.json; one that does not is kept as manifest.draft.json and never used.
 */
export async function draftManifest(home: string, web: string, deps: DraftDeps): Promise<DraftResult> {
  home = path.resolve(home); web = path.resolve(web);
  const say = (t: string) => deps.onProgress?.(t);
  if (deps.control?.stopped) return { status: "stopped" };
  const stack = detectStack(web);
  if (!stack.supported) return { status: "unsupported", reason: stack.reason ?? "A manifest cannot describe this app yet." };

  const work = path.join(home, "manifest-draft"), mfile = path.join(work, "manifest.json");
  mkdirSync(work, { recursive: true });
  say("Copying the app's source for the agent to read");
  copySource(web, path.join(work, "app"));
  rmSync(mfile, { force: true });

  const max = deps.maxRounds ?? 3; let feedback: string[] = []; let last: Manifest | null = null;
  for (let round = 1; round <= max; round++) {
    if (deps.control?.stopped) return { status: "stopped" };
    say(round === 1 ? "The agent is reading the app and writing a manifest" : `Round ${round} of ${max}: the agent is fixing the manifest`);
    const ran = await deps.runAgent(promptFor(web, stack, feedback, round), work);
    if (deps.control?.stopped) return { status: "stopped" };
    if (!ran.ok) return { status: "failed", message: `The agent could not run: ${ran.message}` };

    if (!existsSync(mfile)) { feedback = ["The agent did not write manifest.json."]; say(feedback[0]!); continue; }
    let raw: Record<string, unknown>;
    try { raw = JSON.parse(readFileSync(mfile, "utf8")); } catch (e) { feedback = [`manifest.json is not valid JSON: ${(e as Error).message}`]; say(feedback[0]!); continue; }
    const parsed = manifestSchema.safeParse({ ...raw, root: web });
    if (!parsed.success) { feedback = parsed.error.issues.slice(0, 8).map((i) => `manifest.json: ${i.path.join(".") || "(top)"}: ${i.message}`); say(`The manifest is not in the right shape (${feedback.length} problems)`); continue; }
    last = parsed.data;

    say("Using the manifest for real: starting the app and signing in");
    const c = await deps.check(last, deps.routes);
    if (deps.control?.stopped) return { status: "stopped" };
    if (c.ok) {
      const out = path.join(home, "manifest.json"), tmp = out + ".tmp";
      writeFileSync(tmp, JSON.stringify(last, null, 2) + "\n"); renameSync(tmp, out);
      rmSync(path.join(home, "manifest.draft.json"), { force: true });
      say("The manifest works. Saved.");
      return { status: "verified", path: out, rounds: round };
    }
    if (!c.fixable) return { status: "failed", message: c.problems[0] ?? "The manifest could not be checked." };
    feedback = c.problems; say(`The check found ${c.problems.length} problem${c.problems.length === 1 ? "" : "s"}: ${c.problems[0]}`);
  }
  const draft = path.join(home, "manifest.draft.json");
  if (last) writeFileSync(draft, JSON.stringify(last, null, 2) + "\n");
  return { status: "unverified", path: draft, problems: feedback, rounds: max };
}
