# Counterpart

**A multi-agent orchestrator for correctly converting web apps to mobile apps that behave the same way, on the framework you choose.**

Most "convert my web app" tools hand an AI a codebase and hope. Counterpart does not trust the AI's word. It treats the running web app as the source of truth, and it accepts a mobile screen only when that screen behaves like the web app does. Which framework draws the result (React Native, Kotlin, Swift or another) is the user's decision. The recording, the specs and the checks do not depend on it.

<p align="center"><img src="docs/img/pipeline.svg" alt="Pipeline: a running web app is recorded twice into specs, the orchestrator gives waves of tasks to agents, a headless rig and gates judge every screen, and only green slices are merged into the mobile app checkout." width="100%"></p>

## How it works

1. **Record.** Counterpart starts your web app on a throw-away database, explores it, and records each user journey twice from a clean state. Only journeys whose two traces are identical become specs. A spec is what the screen showed, what requests it made, and what it wrote to the database.
2. **Review.** Specs are approved by default. Error pages are held back, and a person can skip a spec or ask for a change on a decision page.
3. **Orchestrate.** A slice of the app is split into waves of small tasks, each with the files it may touch. Each task goes to an AI coding agent (Claude Code, Codex, Gemini, Aider or your own command) in its own git workspace. Counterpart has no AI model of its own.
4. **Verify.** Every screen runs against the same specs on a headless rig, and a task passes only when the specs are green. The agent's own report counts for nothing.
5. **Merge.** Green slices are merged, one commit each, into a main checkout you choose. Conflicts are announced loudly and never forced.

<p align="center"><img src="docs/img/record-twice.svg" alt="The same journey is run twice with a pinned clock, seeded data and stand-in services. Identical traces become a spec; differing traces are dropped." width="86%"></p>

Recording twice is the cheapest way to tell behavior (keep it) from noise such as ids, live times and unstable ordering (drop it).

## A screen is state plus a pure `view()`

A screen never touches the clock, the network, a UI library or a device API. It reaches the world only through one small object, so the same screen behaves identically on a phone and in the headless rig.

<p align="center"><img src="docs/img/screen-protocol.svg" alt="A screen reaches the outside world only through ScreenContext. A platform shell draws it on a phone and the headless rig drives the same screen in tests. A lint rule bans clocks, network calls, UI libraries and device APIs inside screens." width="100%"></p>

## One spec, two executions, three tiers

<p align="center"><img src="docs/img/spec-two-sides.svg" alt="One spec is run by Playwright against the web app and by the rig against the mobile screens. Both produce a trace of the same shape, and the differ compares them." width="86%"></p>

| Tier | Asks | Example differences |
| --- | --- | --- |
| **T0 · data** | Is every value the web page shows present in what the phone fetched? | `data-missing` |
| **T1 · tree** | Does the screen have the same meaningful nodes in the same arrangement? | `node-missing`, `node-extra`, `order`, `containment` |
| **T2 · behavior** | When a person acts, does the same thing happen? | `request-missing`, `request-extra`, `request-body`, `navigation`, `step-count`, `copy-text` |

A red result names the step and the first difference in plain words, so the agent that has to fix it can act on it.

## The build loop

<p align="center"><img src="docs/img/task-loop.svg" alt="A slice builds in two waves, a contract wave and a screens wave. Inside one task the agent edits its own workspace, checks run, green is committed and red retries up to two times. A dropped connection waits and retries without using a try." width="100%"></p>

A dropped connection or a busy service is not the agent's fault: the task is given back, the build waits (15 seconds, then longer, up to five minutes) and tries again without using one of the task's two tries. Running a build again after any stop resumes where it left off.

### What accepts a task

| Check | What it catches |
| --- | --- |
| Files touched | An edit outside the task, including a weakened spec |
| Typecheck | Code that does not compile |
| Rules lint | Clocks, network calls, UI imports and device APIs inside a screen |
| Approved specs | Behavior that differs from the web app (T0, T1, T2) |
| Ratchet | A known-failing spec must stay red until fixed, and must come off the list when it goes green |
| Mutation score (on demand) | Specs too weak to notice a deliberately broken screen |

### Merging

<p align="center"><img src="docs/img/merge.svg" alt="Each green slice is built in its own workspace and merged into the main checkout as its own commit, followed by an assembly commit. A clash stops with a merge conflict banner and exit code 4, leaving the main checkout untouched." width="100%"></p>

## Output targets: what exists today

The output is the user's choice, and a target only needs a rig that runs screens without a device and a shell that draws them on a phone. How far each target has got is uneven, and this chart says exactly where:

<p align="center"><img src="docs/img/targets.svg" alt="TypeScript with an Expo shell has every part. Kotlin has the rig, typed client, rules check, date formatting and mutation score but no phone shell and is not yet an output the build skill offers. Swift has the rig, typed client and rules check only." width="100%"></p>

A Kotlin or Swift screen can pass every check and still have no real phone shell behind it, so a green check there means "matches the web app on the rig", not "runs on a phone".

## Status

Early and honest. Counterpart has converted the home, pricing and dashboard screens of the public [nextjs/saas-starter](https://github.com/nextjs/saas-starter) app end to end with Claude Code, merged them and assembled an Expo app.

- **Works on:** Next.js apps (app router) with their own Postgres database.
- **Not yet:** apps on Supabase, MongoDB or MySQL; a Kotlin or Swift phone shell; choosing Kotlin or Swift as the build skill's output; Codex and Gemini as agents (only Claude Code has been run); phone-only actions such as vibration or fingerprint, which have no web twin to record.

## Quick start

Counterpart is run by your AI coding tool through two skills.

```sh
git clone https://github.com/Davidson-09/counterpart && cd counterpart
npm install
npx playwright install chromium     # one-time browser for recording
npm link                            # puts the `counterpart` command on your path
counterpart doctor                  # says what is missing and how to fix it
counterpart install-skills          # copies the two skills where Claude Code looks
```

Then open your AI tool in your web app's folder and ask:

> Use the counterpart-specs skill to record specs for this app.

When you have approved specs, ask it to use the **counterpart-build** skill. It asks where the mobile app's source code should go (the suggestion is a subfolder of the folder you are in).

## What you need

- Node 22 or newer, and git
- An AI coding tool
- Optional: Docker, Swift, Android Studio (for the Kotlin check)

See [SKILLS.md](SKILLS.md) for the full walk-through.

## Develop

```sh
npx tsc --noEmit
npx vitest run
```

Some integration tests need recordings of real apps and are not in this repository yet.

## Credits

The ideas of checking against a live reference, headless screen logic, sharing the test rather than the code, and a strict known-failure mark come from Shopify Engineering's posts on their [app rebuild](https://shopify.engineering/shopify-app-rebuild), [Reflex](https://shopify.engineering/reflex), [Helix](https://shopify.engineering/helix) and [Rust renderer rewrite](https://shopify.engineering/rust). Counterpart is independent work and is not affiliated with Shopify.

## License

MIT
