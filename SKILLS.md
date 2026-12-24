# Counterpart as skills

There are two skills: `counterpart-specs` (record the web app and get specs approved) and `counterpart-build` (have an agent write the mobile screens from the approved specs and hand you the code). The first half of Counterpart (reading a web app, recording what it does, and turning that into specs a person can review) is a skill that your own AI tool runs. There is no web page to open. You talk to Claude Code, Codex or a similar tool; it runs the Counterpart scripts, shows you what they found, and asks you before anything that needs your say-so.

## Set it up
1. Install Counterpart (clone the repository, `npm install`, `npm link`; see the README) and check the machine with `counterpart doctor` (it says what is missing and how to fix it).
2. Install the skills: `counterpart install-skills` (into `~/.claude/skills`), or `counterpart install-skills --project` for just the current folder.
   - **Claude Code:** done; the skills show up on the next start.
   - **Codex and other tools:** point the tool at `skills/counterpart-specs/SKILL.md` (`counterpart where` prints the folder), for example with a line in the project's `AGENTS.md`. This has not been tried with Codex yet.
3. In the web app's own folder, ask: "Use the counterpart-specs skill to record specs for this app."

## What happens
1. **Plan:** it reads the screens and groups them into slices (``counterpart derive``).
2. **Manifest:** the app needs a small file telling Counterpart how to start it on a throw-away database, who to sign in as, and which outside services (Stripe, mail) need a stand-in. Your tool writes it from `counterpart manifest-brief` and checks it with `counterpart check-manifest` until it says "The manifest works."
3. **Install:** if the app's packages are missing, your tool asks you first, then installs them.
4. **Record:** each journey is recorded twice; only the ones that agree become proposed specs.
5. **Review on a decision page:** `counterpart review-page` writes one HTML page and your tool opens it with Lavish (`npx -y lavish-axi <page>`). Each spec is shown as the steps a person would take and what the screen shows, with warnings for error pages and for data that came from a made-up outside service. You choose **Build**, **Skip** or **Change** for each one and can write a note for your agent (a note on an undecided spec marks it Change). Nothing starts on Build. Keys: `j`/`k` move, `b`/`s`/`c` choose. Type your full name, press **Queue decisions**, then **Send to Agent**. Without Lavish, open the file in a browser and press **Copy decisions**, then paste into your chat. Or just review in the conversation (`counterpart review list`).
6. **Apply:** your tool runs `counterpart apply-decisions <home> <answers.json>`. **Build** approves the spec under your name (specs are also approved automatically as soon as they are recorded, unless `derive.ts --review` holds them; the record then says "automatic") (written to `journeys.json` and `approvals.log`), **Skip** keeps it out, **Change** leaves it waiting and your note becomes the agent's to-do. Every decision, with name, time and note, is kept in `slices/<slice>/decisions.log`. You can also approve from the command line: `counterpart approve-slice <home> <slice | --all> "<your name>" [--id <journey id>]`.

Everything it writes goes in `<web app>/.counterpart/` unless you pass `--home`.

## Where the app source code goes: the main checkout
Both skills **always ask you** where you want the mobile app source code. The suggestion is a subfolder of the folder your session is running in, named after the web app (`./saas-starter-mobile`). That folder becomes the **main checkout**, a git repository: a new or empty folder is set up for you, an existing repository is adopted as it is, and a folder holding other files that is not a repository is refused. The build will not start until you have chosen one (`counterpart export choose <home> --out <folder>`; remembered in `<home>/output.json`).

The agents never work in it. They work in their own git workspaces under `<home>/worktrees/`, and when a slice is green it is **merged into the main checkout with git** (each slice is its own commit; your own edits next to it are kept). If your own edits clash with a rebuilt slice, or the main checkout has uncommitted changes, the merge is **not forced**: a loud `MERGE CONFLICT` or `MERGE BLOCKED` banner is printed, the exit code is 4, the main checkout is left exactly as it was, the agents' work is kept on the branch `counterpart/<slice>` in your folder, and your tool tells you first. `counterpart build-status` keeps flagging it until it is resolved. `counterpart export <home>` merges again by hand. Pushing to GitHub is not automated.

## What lands in the main checkout: an app that runs
The main checkout is an **Expo (React Native) app**, not a pile of folders: `src/screens/` (what each screen shows and does, from the agents), `src/view/` (the phone view layer: sign-in, menu, Back; drawn with React Native), `src/api.ts` (the server client built from the contract), `src/tokens.ts` (the web app's colours), `server/web/` (the server routes for your web app) and `specs/` (the approved behaviour). `build.ts` re-assembles it after every slice (`counterpart assemble` does it by hand). To try it: `counterpart run-app <home> --phone` (or `--android`, `--ios`) starts the web app on a private database with the phone routes (`counterpart serve-web` does that part alone and prints the made-up accounts), installs the app's packages in the main checkout the first time, and starts Expo pointed at that server. For a real phone you need Expo Go from the store (it must support the Expo release the app is pinned to) and the same Wi-Fi as the computer. Checked so far in a browser against the real server, and the Android build was fetched over the Wi-Fi address; not yet seen on a phone or a simulator.

## Building, and what survives a bad night
`counterpart build <home> <slice> --harness <tool>` runs the build. If the connection to the AI service drops, or the service is busy, the build waits (15 seconds, growing to 5 minutes) and tries again without counting a failed try; after 20 pauses in a row it stops and tells you. Running it again after any stop **resumes**: finished waves and tasks are skipped, as long as the approved specs have not changed. `--fresh` starts over.

## What is not here
- The web page (portal) has been removed. Starting a mobile conversion from a page, the project cards, and approving from a page are gone. The older agent runner (`counterpart work`, with `--monitor` for a live page) is still there.
- Apps that are not Next.js with Postgres and a password sign-in cannot be started from a manifest yet.
