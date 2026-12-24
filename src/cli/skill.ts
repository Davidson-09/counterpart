import path from "node:path";
import { planInstall } from "../project/install";
import type { DeriveState } from "../derivation/derive";

/** A project's name, taken from its folder, safe in file names. */
export const projectIdOf = (web: string): string => path.basename(path.resolve(web)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";

/** What the tool makes goes inside the app's own repo, so it can be reviewed and committed like any other change. */
export const defaultHome = (web: string): string => path.join(path.resolve(web), ".counterpart");

/** What an AI coding tool should do after a derive run, in plain words. */
export function nextStep(s: DeriveState, o: { web: string; home: string }): string {
  const by = Object.fromEntries(s.steps.map((x) => [x.id, x]));
  const F = `npx tsx scripts/`, tail = `${o.web} --home ${o.home}`;
  const bad = s.steps.find((x) => x.state === "failed");
  if (bad && /packages are not installed/.test(bad.detail)) {
    const plan = planInstall(o.web);
    return `The app's packages are not installed. Ask the user whether you may install them. If they agree, run \`${plan.display}\` in ${o.web}, then run \`${F}derive.ts ${tail}\` again.`;
  }
  if (bad) return `The step "${bad.label}" (${bad.id}) failed: ${bad.detail}\nFix that, then run \`${F}derive.ts ${tail}\` again.`;
  if (by.manifest?.state === "skipped") return `A manifest cannot describe this app, so no specs can be recorded for it yet. Reason: ${by.manifest.detail}`;
  if (by.explore?.state === "skipped") return `There is no manifest yet, so the app cannot be started to record specs. Run \`${F}manifest-brief.ts ${tail}\`, write the manifest it describes, run \`${F}check-manifest.ts ${tail}\` until it says the manifest works, then run \`${F}derive.ts ${tail}\` again.`;
  if (by.record?.state === "done" && s.approval?.mode === "auto") {
    const held = s.approval.heldBack;
    return `${s.approval.approved} specs were approved automatically (approve by default; the record says "automatic"). Nothing needs approving by hand. Next: the build step (counterpart-build). Tell the user plainly that they can still skip a spec by name with \`${F}approve-slice.ts\` or the review page.` + (held.length ? ` ${held.length} were held back for a person: ${held.map((h) => `${h.slice}/${h.id} (${h.reason})`).join("; ")}. A recording of an error page usually means an outside service has no stand-in: fix the manifest and run \`${F}derive.ts ${tail}\` again.` : "");
  }
  if (by.record?.state === "done") return `Specs are recorded as proposals. Run \`${F}review.ts list --home ${o.home}\` and go through them with the user in the conversation. Approving needs the user's name and their say-so; never approve for them. To approve: \`${F}approve-slice.ts ${o.home} <slice> "<name>"\` (add --id <journey id> to pick some), or \`${F}approve-slice.ts ${o.home} --all "<name>"\`.`;
  return `The run is ${s.status}. See ${path.join(o.home, "derive", "state.json")}.`;
}
