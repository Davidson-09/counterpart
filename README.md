# Counterpart

**A multi-agent orchestrator for correctly converting web apps to mobile apps.**

Most "convert my web app" tools hand an AI a codebase and hope. Counterpart does not trust the AI's word. It treats the running web app as the source of truth, and it only accepts a mobile screen when that screen behaves like the web app does.

1. **Record.** It starts your web app on a throw-away database, explores it, and records each user journey twice. Only journeys that agree both times become specs: what the screen showed, what requests it made, what it wrote to the database.
2. **Review.** A person (you, in your AI tool, or on a review page) can approve, skip or ask for a change on each spec. Specs are approved by default, and error pages are held back.
3. **Orchestrate.** Counterpart splits a slice of the app into waves of tasks and hands each task to an AI coding agent (Claude Code, Codex, Gemini, Aider or your own command), each in its own git workspace.
4. **Verify.** Agents are never taken at their word. Every mobile screen runs against the same specs on a headless phone rig, and a task passes only when the specs are green. Mutation checks, accessibility checks, a rule check that bans web-only code in screens, and a stray-edit check keep the agents honest.
5. **Merge.** Green slices are merged, one commit each, into a main checkout you choose, together with an assembled Expo (React Native) app you can run on a phone. Conflicts are announced loudly and never forced.

Rigs for React Native (TypeScript), Kotlin and Swift check screens without a device. The Expo shell is the one that runs on a phone today.

## Status

Early and honest. It has converted the public [nextjs/saas-starter](https://github.com/nextjs/saas-starter) app's home, pricing and dashboard screens end to end with Claude Code, and the Expo build has been fetched over Wi-Fi but not yet confirmed on a real phone. It works on Next.js apps (app router) with their own Postgres database. Supabase, MongoDB and MySQL apps cannot be recorded yet. Kotlin and Swift have test rigs but no phone shell yet. Codex has not been tried.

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

## License

MIT
