---
name: counterpart-build
description: Build one slice of the mobile app (React Native) from specs a person has already approved with the counterpart-specs skill. Makes an agent workspace, runs the slice's task waves with an AI tool, and checks every approved spec against the real web app until they are green. Use after specs are approved, when the user asks to build, convert or generate the mobile screens for a slice.
---

# Counterpart build

This is the second half of Counterpart. The first half (`counterpart-specs`) recorded what the web app does and a named person approved it as specs. This half has an agent write the mobile screens and accepts them only when the phone screen behaves like the web app in every approved spec.

You start it and watch it. Another AI tool does the building inside it (via `counterpart work`), and the factory's own checks, not the agent's word, decide whether it worked.

## Before you start
- Run everything with the `counterpart` command (installed with the package; `counterpart doctor` checks the machine). Use absolute paths.
- `<home>` is the project's Counterpart folder from the specs step (default `<web app>/.counterpart`). It must have `slices/<slice>/specs/` with approved specs. **If there are none, stop and use the counterpart-specs skill first.** Never approve specs yourself to get past this.
- This writes code in a separate git worktree under `<home>/worktrees/<slice>`, on its own branch. It never touches the user's web app or the factory's main checkout.
- It uses AI tokens, possibly a lot, and can take 10 to 60 minutes a slice. The user has said tokens are not a concern, but tell them it is starting and roughly how long it may take.
- Slice and tool: ask the user which slice (suggest the smallest one first, such as `home`) and which tool. Choices for `--harness` are `claude-code`, `gemini`, `codex`, `aider`, or `--agent <id>` for one saved in `<home>/config.json`, or `--command "<template>"`. `stub` is only a test stand-in and will fail on a real slice.
- **Where the app source code goes (the main checkout): always ask.** Before anything else, run `pwd` and note the folder this session is running in (call it `<session>`) *before* you `cd` into the Counterpart folder. Then ask the user where they want the mobile app source code. Offer this default, a subfolder of the session folder named after the web app: `counterpart export suggest --session <session> --app <name of the web app's folder>` (for example `<session>/saas-starter-mobile`). Ask every time, even if you think you know; never pick a folder for them. If `<home>/output.json` exists, mention what they chose last time, but still ask. Then make it the **main checkout**: `counterpart export choose <home> --out <folder>`. That folder becomes a git repository (an empty or new folder is set up for them; an existing git repository is adopted as it is; a folder holding other files that is not a repository is refused, so ask for another). The agents never work in it: they work in their own workspaces, and each finished slice is merged into the main checkout with git. `build.ts` refuses to start until this is chosen.

## The flow

### 1. Start the build in the background
```
counterpart build <home> <slice> --harness claude-code
```
Run it as a tracked background job so you can keep talking to the user; do not use `nohup` or `&`. It prints the workspace, the waves and a watch command, then runs the waves:
1. **Wave 1, the contract:** the agent writes what the phone asks the server for and how it answers, from the app's own code. It is judged on the app starting with that contract, every person signing in through the phone route, and typecheck and lint being clean (no screens exist yet, so no spec can pass).
2. **Wave 2 (and later), the screens:** one task per screen, each checked against the approved specs on the real app: it passes only when the specs are green.

If it refuses ("no approved specs", "no plan", "git worktree"), read the message to the user and fix that one thing.

**Dropped connections and reruns are handled for you:**
- If the connection to the AI service drops, or the service is busy or rate-limited, the task is given back, the build waits (15 seconds, then longer, up to 5 minutes) and tries again. That is **not** counted as a failed try, so a flaky network no longer burns the two tries a task gets. After 20 pauses in a row it stops and says the network is probably down. A bad key, no credit or a refused request is not a pause: it fails and you tell the user.
- Running `build.ts` again after a stop or a failure **resumes**: waves and tasks already finished (committed green in the workspace) are skipped, so a rerun costs only the work that is left. This only happens when the approved specs are unchanged since the earlier run. If a spec changed, or the user wants to redo everything, add `--fresh`.

### 2. Watch it, and tell the user how it is going
```
counterpart build-status <home> <slice>
```
Check every few minutes, not constantly. It shows the state, the wave, how many files the agent has written and how long ago the newest was, and the end of the log. Report plainly: which wave, how long, whether files are still appearing. If the status warns that nothing has changed for 30 minutes, read the log, tell the user, and ask before stopping it (stop by ending the background job; the build stops cleanly and kills its agent).

### 3. Read the result
`build.ts` ends with one of:
- **GREEN:** every approved spec passed on the phone screen. Tell the user where the code is (`<home>/worktrees/<slice>/generated/<project>/<slice>/`) and its branch. Then step 6 happens automatically: the slice is merged into the main checkout. Offer to show them the screens or run it. Do not push anything to GitHub without asking (that is not automated).
  If its NEXT line says some approved specs "need another slice's screen and are NOT checked yet", say so plainly: the slice is green only on its own screens, and those specs wait for step 5.
- **NEEDS-ATTENTION:** the waves finished but some specs are red (the output lists each GREEN/RED spec and the first difference). Go through the red ones with the user. Either run `build.ts` again (it reuses the workspace and the agent continues from what exists), or a spec is wrong, in which case use the counterpart-specs review page and choose **Change**.
- **FAILED:** a wave stopped. Read the end of `<home>/build/<slice>/agent.log`, tell the user what stopped it in plain words, and do not retry in a loop. After two failed tries on the same wave, stop and ask.
- **STOPPED:** it was stopped on purpose.

### 4. Next slice
Slices are independent. Offer the next one. A whole app is built one slice at a time; do them in the order the user wants, one at a time (the machine is small).

### 5. Check the whole app together
When every slice the user wants is built green, run `counterpart check-combined <home>`. It installs all the built slices side by side against the real app and judges every approved spec of all of them together, including the journeys that go from one slice's screen to another's (a button on the dashboard that opens the pricing page). Report its "N of M specs green across the whole app" line and any RED spec with its first difference. A NOTE line means two slices defined the same route or schema differently; tell the user, since the later slice's version was used. Only then is the app checked end to end. It does not build anything: a red spec here means a slice needs another build, or a spec is wrong and goes back through the review page.

### 6. The main checkout (the merge happens by itself)
When `build.ts` ends GREEN it **merges the finished slice into the main checkout** the user chose, with git, and says `MERGED into the main checkout` (or that the main checkout already had exactly this version). Each slice lands as its own commit, next to anything the user has already put there. The user's folder only ever receives finished, green slices; the agents' half-done work stays in the factory's workspaces. To merge again by hand (for example after the user resolved a conflict or you rebuilt): `counterpart export <home>`.

**If the merge does not happen, say so loudly, first.** `build.ts` and `export.ts` print a banner starting `MERGE CONFLICT` or `MERGE BLOCKED` and exit with code 4. When you see it:
- Make it the **very first thing** in your next message to the user, before any other result: which slice, which main checkout folder, and every conflicting file, in plain words. Do not bury it under "green" news, do not summarise it away, and do not start the next slice until the user decides.
- Say what is safe: the main checkout was left exactly as it was (never half-merged), and the agents' finished work is on the branch `counterpart/<slice>` inside that folder.
- **Never resolve a conflict silently, never force the merge, never delete the branch or reset the user's files.** Offer to resolve it together: show both versions of each file, let the user decide, then merge by hand (`cd <main checkout> && git merge counterpart/<slice>`, fix the markers, `git add`, `git commit`), and run `export.ts <home>` to confirm.
- `MERGE BLOCKED` means git refused for a reason that is not a conflict: the user has uncommitted changes in the main checkout (ask them to commit or stash), or it is not on a branch. Tell them and wait.
- `build-status.ts` keeps showing `!!! MERGE CONFLICT` for the slice until it is resolved.

### 7. The app runs: try it with the user
The main checkout is not only screens. After each slice merges, `build.ts` also **assembles the app** (`counterpart assemble` does it by hand) and merges it in as one more commit: an Expo (React Native) project with the phone view layer (sign-in, menu, Back), the router, the API client, the web app's colours, every green slice's screens, and `server/web/`, the server routes the phone talks to. Its own `README.md` says how to run it. Check that each build printed `MERGED the app into the main checkout` (or "already up to date"); if it printed `The app could not be assembled`, read the reason to the user.

To see it work, offer to run it with one command, as a tracked background job. **Ask first and say what it does:** it runs `npm install` in the main checkout the first time (the packages' install scripts run; `node_modules` is git-ignored), starts the web app on a private throw-away database with the phone routes (it writes them into the web app folder named by the manifest, so that must be a copy, never the user's own checkout), and starts Expo with the app pointed at that server.
```
counterpart run-app <home> --phone      # a real phone on the same Wi-Fi (the default)
counterpart run-app <home> --android    # the Android emulator, which must already be running
counterpart run-app <home> --ios        # the iOS simulator
```
It prints the made-up accounts to sign in with (email and password) and the address the app will use, which differs by target: the Android emulator reaches the computer as `10.0.2.2`, a real phone needs the computer's Wi-Fi address (never `localhost`, which would be the phone itself), the iOS simulator uses `localhost`. For a real phone: Expo Go from the store (the factory pins the Expo release the store's Expo Go supports; check `expoGoSdkVersion` at https://api.expo.dev/v2/versions/latest), the same Wi-Fi as the computer, and macOS may ask to allow incoming connections for node (choose Allow). The user scans the QR code Expo prints in a terminal, or in Expo Go chooses "Enter URL manually" and types `exp://<computer's Wi-Fi address>:8081`. Without a terminal (as a background job) there is no QR code, so give them that URL. Stop it by ending the job; it stops both the web app and Expo. Do not suggest the browser (`w`): a browser blocks calls to another address and cannot send the cookie the server reads, so it only works through a test shim. A phone has neither problem.

Be honest about what has been shown. The saas-starter app was checked in a browser against the real server: sign-in, every screen, Back, one write, sign-out, a wrong password; and its Android build was fetched from Metro over the Wi-Fi address (735 modules). It has **not** been seen running on a phone, the Android emulator or the iOS simulator. The Android emulator needs an installed system image (check `~/Library/Android/sdk/system-images/...` has files in it, not just an `.installer` folder) and a created device. Links to outside web pages are drawn but open nothing yet, and the styling is plain.

## Rules
- Never weaken, delete or edit an approved spec to make a build pass. Specs change only through the review page and a person's say-so.
- Never edit the generated screens yourself to get green; the agent in the build does that, under the checks. If you think it needs a nudge, tell the user and run the build again.
- Never merge by force, resolve a conflict without the user, or edit the main checkout yourself: it is the user's.
- Never put credentials in the agent's reach. The local build runs on the user's machine in the worktree with after-the-fact checks only (it may only change the files its task names).
- Report faithfully: if specs are red, say how many and which, not "mostly working".

## When something goes wrong
| What you see | What it means | What to do |
|---|---|---|
| "no approved specs" | nothing was approved | counterpart-specs skill, review page |
| "no plan for <slice>" | `derive.ts` has not planned it | run the counterpart-specs flow first |
| "Could not make a git worktree" | the factory folder is not a git repo, or the branch exists | read the git message; do not delete anything without asking |
| Wave fails twice, "stopping so it does not loop" | the agent's result was rejected twice (changed files outside its task, or gates red) | read `agent.log` and the audit lines; tell the user |
| "could not run the gate command" | the manifest or app cannot start | run `check-manifest.ts` from the specs skill |
| "could not be brought up to the factory's current code" | a reused workspace conflicted with newer factory code | delete the worktree and its branch (ask first) and run again |
| "paused (connection dropped or service busy)" | the network or the AI service hiccuped; nothing was judged | nothing: it waits and retries by itself. If it says it stopped after 20 pauses, tell the user the network looks down and run the same command again when it is back |
| "There is no main checkout yet" | the user has not been asked where the app source code goes | ask them (step "Before you start"), then `export.ts choose` |
| `export.ts choose` says the folder "is not empty and is not a git repository" | the folder holds other files | ask for an empty or new folder, or an existing git repository |
| "The app could not be assembled" | no screens, or the contract has no `signIn` (the phone could not sign in) | read the reason to the user; the contract wave must include `POST /auth/token` |
| `MERGE CONFLICT` / `MERGE BLOCKED`, exit code 4 | the user's own edits clash with the rebuilt slice, or the checkout is dirty | step 6: tell the user first, never force |
| Many `FAILED` with the stand-in agent | `stub` is not a real agent | use a real tool |
