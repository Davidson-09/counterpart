---
name: counterpart-specs
description: Turn a running Next.js web app into reviewable behaviour specs (the first half of converting it to a mobile app). Reads the app's screens, starts the app on a throw-away database, records each user journey twice, keeps the ones that agree as proposed specs, and helps the user review and approve them in the conversation. Use when the user wants to port or convert a web app to mobile, record or derive specs or journeys from a web app, write or fix a Counterpart manifest, or review or approve Counterpart specs.
---

# Counterpart specs

Counterpart watches the real web app and writes down what it does, so a mobile app can later be checked against it. A **spec** is one recorded user journey: what the screen showed, what requests it made, what it wrote to the database. You do the thinking and the editing. The Counterpart scripts do the parts that must be exact: starting the app, recording, comparing.

**Approve by default.** When the recording finishes, every spec is approved automatically (the record names "automatic", not a person) so nothing waits on the user. Only approved specs are ever used to judge a mobile screen. Three things are still held for a person: a recording of an error page, a spec the user already chose to skip or change, and a spec that cannot be read. If the user wants to look at everything before it counts, run `derive.ts` with `--review` and every spec waits until a named person approves it, as before.

## Before you start

- Run every command below with the `counterpart` command (installed with the package). If it is missing, tell the user to install Counterpart from https://github.com/Davidson-09/counterpart (see its README), then run `counterpart doctor`. Use **absolute paths** for the app.
- `<web>` = the absolute path of the user's web app. `<home>` = where Counterpart keeps its files for it. Default: `<web>/.counterpart`. Worth committing: `manifest.json`, `slices/*/specs/`, `slices/*/journeys.json`, `slices/*/approvals.log`. The rest (`derive/`, `slices/*/specs-proposed/`, task files) can be ignored by git.
- Works for a Next.js app (app router) with its own Postgres database (Drizzle or Prisma, `.sql` migrations) and a sign-in form with a password box. An app on Supabase, MongoDB or MySQL cannot be recorded yet; say so plainly and stop.
- Never edit the user's app. Never open or copy `.env` files; the manifest uses placeholder values.
- **Where the app source code goes (the main checkout): always ask.** Before anything else, run `pwd` and note the folder this session is running in (call it `<session>`) *before* you `cd` into the Counterpart folder. Then ask the user where they want the mobile app source code. Offer this default, a subfolder of the session folder named after the web app: `counterpart export suggest --session <session> --app <name of the web app's folder>` (for example `<session>/saas-starter-mobile`). Ask every time, even if you think you know; never pick a folder for them. If `<home>/output.json` exists, mention what they chose last time, but still ask. Then make it the **main checkout**: `counterpart export choose <home> --out <folder>`. That folder becomes a git repository (an empty or new folder is set up for them; an existing git repository is adopted as it is; a folder holding other files that is not a repository is refused, so ask for another). The agents never work in it: they work in their own workspaces, and each finished slice is merged into the main checkout with git. `build.ts` refuses to start until this is chosen.

## The flow

### 1. Read the app and plan
```
counterpart derive <web>
```
It groups screens into slices, plans the work, and goes as far as it can. It ends with a line starting `NEXT:`. **Do what the NEXT line says**, then run the same command again. It is safe to repeat.

### 2. Write the manifest (if there is none)
A manifest tells Counterpart how to start the app on its own database and sign in as made-up people.
```
counterpart manifest-brief <web>
```
It prints what it found in the source (migrations, sign-in pages, settings the app reads), the format, and how to stand in for outside services (payments, email, storage: a `services` list with fixed answers, so pages render without internet). Write `<home>/manifest.json` as it describes, using the app's real source for the details: seed rows that make every screen show something, at least two people with different roles, realistic made-up values, **no real secrets or people**.

Then check it **for real**:
```
counterpart check-manifest <web>
```
It starts the app, signs in as every person, opens every page, and lists what is wrong: a page that errors, an outside call with no stand-in (with its method and path). Fix what it lists, run it again, repeat until it says the manifest works. If it says the packages are not installed, go to step 3.

### 3. Install the app's packages (only with permission)
If `node_modules` is missing, **ask the user first**: installing runs install scripts from the app's dependencies. Show them the exact command from the NEXT line (it follows the app's lockfile, e.g. `npx -y pnpm@10 install --frozen-lockfile`). Run it in `<web>` only after they agree.

### 4. Record
```
counterpart derive <web>
```
With a working manifest this starts the app, explores it as the first person, proposes journeys, and records each twice. It takes about 5 to 25 minutes on a small machine. **Run it in the background and poll** `<home>/derive/state.json` (each step has a state and a detail); tell the user what step it is on. Do not start a second run at the same time. Journeys whose two recordings differ are dropped on purpose.

### 5. Review (optional, and the way to say no): a decision page (Lavish), or the conversation
Specs are already approved by default, so this step is only for when the user wants to look. Tell them plainly what was approved and that they can **Skip** or ask for a **Change** on any of them. Skipping removes the spec from what gets built next time; a spec already built stays built until the slice is rebuilt.
**Preferred: open the review page.** It shows every proposed spec as the steps a person would take and what the screen shows, flags error pages and made-up data, and lets the user choose **Build**, **Skip** or **Change** for each spec and write a note for you. Nothing starts on Build; error pages start on Skip.
```
counterpart review-page <home>
npx -y lavish-axi <home>/review/spec-review.html      # opens it for the user
npx -y lavish-axi poll <home>/review/spec-review.html # wait for their answers (foreground, do not kill it)
```
Tell the user the page is open and that they should type their full name, choose, and press **Queue decisions**, then **Send to Agent**. The poll returns one message whose context data is JSON: `{ by, decisions: [{ slice, id, decision, comment? }], general? }`. Save that JSON to a file and apply it:
```
counterpart apply-decisions <home> answers.json
```
- **build** is approved under the name the user typed (that is their say-so; never add builds they did not choose).
- **skip** is kept out and never built.
- **change** stays waiting. Its comment is an instruction for you: edit the manifest or stand-in, re-record, or explain why you cannot, then run `derive.ts` again.
- Comments on built or skipped specs and the general note are for you to read and act on too.
Then regenerate the page (`review-page.ts` again, then `lavish-axi reload`/reopen as the CLI says) so the user sees what changed, and answer with `npx -y lavish-axi reply <file> --agent-reply "<what you did>"`. If the apply script says "NOT APPLIED", tell the user which spec and why.

**If Lavish is not available** (or the user prefers chat): open the page file directly in a browser and ask them to press **Copy decisions** and paste the text to you, or just go through the specs in the conversation:
```
counterpart review list --home <home>
```
For each spec say what it opens and what its first screen shows. Point out anything that looks wrong:
- `LOOKS LIKE AN ERROR PAGE`: it recorded a crash. Do not suggest approving it. Usually an outside service has no stand-in; fix the manifest and run `derive.ts` again.
- `made-up data from <service>`: the page's content came from a stand-in, not the real service. Read the stand-in's answers in the manifest with the user and check they look like real data.
- A slice with no specs (for example sign-in pages, which redirect a signed-in user): say why and that nothing covers it yet.

### 6. Approve by name from the command line (only with `--review`, or for a spec that was held back)
If the user decided in chat instead of the page, ask for the name that should go on the record. Approving copies the spec into `slices/<slice>/specs/` and writes the name and time to `journeys.json` and `approvals.log`.
```
counterpart approve-slice <home> <slice> "<name>" [--id <journey id> ...]
counterpart approve-slice <home> --all "<name>"
```

When you approve by name yourself (not the automatic default): never invent or reuse a name the user did not give for this purpose, and never use `--all` unless the user asked for everything. A held-back error page needs its cause fixed (usually a stand-in in the manifest) and `derive.ts` run again, not an approval. If the user does not like a spec, do not approve it. To keep a spec out for good, use Skip on the review page, or leave it out with `--id`. Nothing else needs deleting.

## When something goes wrong

| You see | Do |
| --- | --- |
| `NEXT:` says a manifest cannot describe the app | Tell the user the reason (e.g. Supabase). Stop; nothing can be recorded yet. |
| check-manifest: "no services entry for api.x.com" | Add a `services` entry for that host with an answer for that method and path, in the shape the app reads. |
| check-manifest: a page shows an error | Read the app's server log lines the check prints, fix the manifest (env values, seed rows, services) and re-run. |
| derive stuck on one page for a long time | A page that never settles. Tell the user which one; stop the run (kill only the process you started) and fix the cause (often an outside service). |
| Two recordings disagree | Expected for pages with random or time-based content. They are dropped. |

## What you hand over

Approved specs under `<home>/slices/<slice>/specs/`, with who approved them (a name, or "automatic") and when. Converting the screens to mobile code is a separate step that uses those specs as the standard to meet.
