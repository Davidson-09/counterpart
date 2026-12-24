import { existsSync } from "node:fs";
import path from "node:path";
import type { Manifest } from "../target/manifest";
import type { App } from "./derive";

export type Checked = { ok: boolean; problems: string[]; /** false when the agent cannot fix it (for example the app's packages are not installed) */ fixable: boolean };

const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0]!.trim();
const BROKEN = /application error|internal server error|unhandled runtime error|runtime error|this page could not be found|something went wrong/i;

/** Uses the manifest for real: starts the app, signs in as every person, and looks at what the first page shows. Always closes the app. */
export async function checkManifest(m: Manifest, deps: { boot?: (m: Manifest) => Promise<App>; needsInstall?: boolean; /** Pages to open as the first person: each must load, and the outside calls they make are listed. */ routes?: string[] } = {}): Promise<Checked> {
  const root = path.resolve(m.root);
  const needs = deps.needsInstall ?? !existsSync(path.join(root, "node_modules"));
  if (needs) return { ok: false, fixable: false, problems: [`The app's packages are not installed in ${root}. Run the install command there yourself (for example "pnpm install"), then try again.`] };
  const boot = deps.boot ?? (async (x: Manifest) => (await import("../target/manifest")).bootFromManifest(x, { discover: true }) as unknown as App);
  const problems: string[] = [];
  let app: App | null = null;
  try {
    try { app = await boot(m); } catch (e) { return { ok: false, fixable: true, problems: [`Starting the app failed: ${firstLine(e)}`] }; }
    for (const person of m.people) {
      type Session = { page: { locator(s: string): { innerText(): Promise<string> } }; close(): Promise<void> };
      let session: Session | null = null;
      try {
        session = (await app.target.openAs(person.slug)) as unknown as Session;
        const text = (await session.page.locator("body").innerText()).trim();
        if (text.length < 15) problems.push(`Signed in as ${person.slug}, but there is nothing on the page at ${m.login.landsOn}.`);
        else if (BROKEN.test(text.slice(0, 600))) problems.push(`Signed in as ${person.slug}, but the page at ${m.login.landsOn} shows an error: ${text.slice(0, 120).replace(/\s+/g, " ")}`);
      } catch (e) { problems.push(`Signing in as ${person.slug} failed: ${firstLine(e)}`); }
      finally { await session?.close().catch(() => undefined); }
    }

    // Open the app's own pages as the first person. Each must load, and whatever outside service a page reaches for is recorded.
    const first = m.people[0]!;
    for (const route of deps.routes ?? []) {
      type Page = { goto(u: string, o?: unknown): Promise<{ status(): number } | null>; locator(s: string): { innerText(): Promise<string> } };
      let session: { page: Page; close(): Promise<void> } | null = null;
      try {
        session = (await app.target.openAs(first.slug)) as unknown as { page: Page; close(): Promise<void> };
        const res = await session.page.goto(`${app.target.url}${route}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
        const text = (await session.page.locator("body").innerText().catch(() => "")).trim();
        if ((res?.status() ?? 200) >= 500 || BROKEN.test(text.slice(0, 600))) problems.push(`Opening ${route} as ${first.slug} shows an error page: ${text.slice(0, 120).replace(/\s+/g, " ") || "(blank)"}`);
      } catch (e) { problems.push(`Opening ${route} as ${first.slug} failed: ${firstLine(e)}`); }
      finally { await session?.close().catch(() => undefined); }
    }
    const seen = new Set<string>();
    for (const c of app.services?.discovered() ?? []) {
      const key = `${c.host} ${c.method} ${c.path}`; if (seen.has(key)) continue; seen.add(key);
      problems.push(`The app called ${c.method} https://${c.host}${c.path}, and the manifest has no services entry for ${c.host}. Add one under "services" with hosts ["${c.host}"] and an answer for that call, in the shape the app reads.`);
    }
    for (const c of app.services?.unmatched() ?? []) {
      const key = `${c.service} ${c.method} ${c.path}`; if (seen.has(key)) continue; seen.add(key);
      problems.push(`The services entry "${c.service}" has no answer for ${c.method} ${c.path}. Add an entry to its responses.`);
    }
    for (const h of new Set(app.web?.blocked() ?? [])) problems.push(`The app tried to open a connection to ${h} that is not a web request, which a stand-in cannot answer. Change a setting so the app skips it, or say in your last message why it cannot be avoided.`);
  } finally { await app?.close().catch(() => undefined); }
  return { ok: problems.length === 0, fixable: true, problems };
}
