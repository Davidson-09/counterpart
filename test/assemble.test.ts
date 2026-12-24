import { describe, it, expect, afterAll } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { assembleApp, placeApp } from "../src/assemble/assemble";
import { assembleIntoMain } from "../src/assemble/run";
import { ensureMainCheckout, exportApp } from "../src/output/output";
import { registryText } from "../src/rig/registry";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "as-"))); dirs.push(d); return d; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const fx = (n: string) => path.resolve(__dirname, "fixtures", n);
const slices = () => [{ slice: "home", dir: fx("slice-home") }, { slice: "pricing", dir: fx("slice-pricing") }];
const CSS = ":root { --background: #ffffff; --foreground: #111111; --primary: #f97316; --radius: 0.5rem; }";

describe("the screen registry", () => {
  it("lists every screen file's route, and refuses a file with none", () => {
    const t = registryText([{ name: "b.ts", text: "export const BRoute: RouteDef = {}" }, { name: "a.ts", text: "export const ARoute: RouteDef = {}" }]);
    expect(t).toContain('import { ARoute } from "./a";'); expect(t).toContain("export const routes: RouteDef[] = [ARoute, BRoute];");
    expect(() => registryText([{ name: "x.ts", text: "export const x = 1;" }])).toThrow(/x\.ts exports no RouteDef/);
  });
});

describe("assembling the app", () => {
  const a = () => assembleApp({ name: "SaaS Starter", slices: slices(), tokensCss: CSS });
  it("makes a complete Expo project: entry, config, the phone view, the router, the API client built from the merged contract, the design tokens", () => {
    const { files, problems } = a();
    expect(problems).toEqual([]);
    for (const f of ["package.json", "app.json", "tsconfig.json", "index.ts", "App.tsx", ".gitignore", "README.md", "src/config.ts", "src/api.ts", "src/app.ts", "src/protocol.ts", "src/intl.ts", "src/tokens.ts", "src/screens/index.ts", "src/view/Renderer.tsx", "src/view/Shell.tsx", "src/view/Login.tsx", "src/view/session.ts", "src/view/roles.ts", "src/view/navigator.ts"])
      expect(Object.keys(files), f).toContain(f);
    expect(files["src/api.ts"]).toMatch(/signIn\(/); expect(files["src/api.ts"]).toMatch(/getAccount\(/);
    expect(files["src/tokens.ts"]).toContain("#f97316");
    expect(files["src/screens/index.ts"]).toMatch(/homeRoute/); expect(files["src/screens/index.ts"]).toMatch(/pricingRoute/);
  });
  it("builds the app's hints (outside links, pictures, line breaks) from the approved specs, and pins the drawing library they need", () => {
    const home = tmp();
    cpSync(fx("slice-home"), home, { recursive: true });
    mkdirSync(path.join(home, "specs"), { recursive: true });
    writeFileSync(path.join(home, "specs", "root.open.1.spec.json"), JSON.stringify({
      version: 1, id: "root.open.1", given: { fixture: "f", now: "2027-01-01T00:00:00Z", as: "ada" },
      when: [{ do: { kind: "open", route: "/" } }], then: { version: 1, id: "root.open.1", steps: [{ action: "open /", navigation: "stay", requests: [], semantic: [{ role: "img" }] }] }, dynamic: [],
      presentation: [{ links: [{ name: "View the code", href: "https://github.com/x/y" }], media: [{ svg: "<svg/>", width: 8, height: 8 }] }],
    }));
    const { files, problems } = assembleApp({ name: "SaaS Starter", slices: [{ slice: "home", dir: home }, { slice: "pricing", dir: fx("slice-pricing") }], tokensCss: CSS });
    expect(problems).toEqual([]);
    expect(files["src/hints.ts"]).toContain("https://github.com/x/y");
    expect(files["src/hints.ts"]).toContain('"/":[{"svg":"<svg/>"');
    expect(JSON.parse(files["package.json"]!).dependencies["react-native-svg"]).toBe("15.16.0");
    expect(JSON.parse(files["package.json"]!).dependencies["expo-clipboard"]).toBe("~58.0.4");
  });
  it("still writes an (empty) hints file when no spec has any, so the drawing layer can always import it", () => {
    expect(a().files["src/hints.ts"]).toContain("export const hints");
  });
  it("names the app and puts it in the project files", () => {
    const { files } = a();
    expect(JSON.parse(files["app.json"]!).expo).toMatchObject({ name: "SaaS Starter", slug: "saas-starter", scheme: "saas-starter" });
    const pkg = JSON.parse(files["package.json"]!);
    expect(pkg).toMatchObject({ name: "saas-starter", main: "index.ts", private: true });
    expect(Object.keys(pkg.dependencies)).toEqual(expect.arrayContaining(["expo", "react", "react-native", "react-native-web", "expo-secure-store"]));
    expect(pkg.scripts).toMatchObject({ start: "expo start", typecheck: "tsc --noEmit" });
  });
  it("pins the libraries to one Expo release, so a fresh install gets versions that fit each other (a loose range pulled a React Native newer than the Expo release supports)", () => {
    const pkg = JSON.parse(a().files["package.json"]!);
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [n, v] of Object.entries<string>(all)) expect(v, n).toMatch(/^[~^]?\d+\.\d+\.\d+$/);
    expect(pkg.dependencies.expo).toMatch(/^~58\./);
  });
  it("includes the server routes the phone talks to, ready to copy into the web app, one adapters file per slice", () => {
    const { files } = a();
    const k = Object.keys(files);
    expect(k).toContain("server/web/app/api/mobile/v1/auth/token/route.ts");
    expect(k).toContain("server/web/app/api/mobile/v1/_adapters_home.ts"); expect(k).toContain("server/web/app/api/mobile/v1/_adapters_pricing.ts");
    expect(k.some((f) => f.endsWith("/_adapters.ts"))).toBe(false);
    expect(files["server/README.md"]).toMatch(/copy/i);
  });
  it("the README says how to run it, where the server comes from, and which slices are in; it names no folder on the factory's machine", () => {
    const r = a().files["README.md"]!;
    for (const w of ["npm install", "expo install --fix", "EXPO_PUBLIC_API_BASE_URL", "server/web", "home", "pricing"]) expect(r).toContain(w);
    expect(r).not.toMatch(/\/Users\/|\/private\/|counterpart\/\.counterpart/);
    expect(r).toMatch(/not been run on a phone/i); // says plainly what has and has not been tried
  });
  it("is the same every time", () => { expect(a().files).toEqual(a().files); });
  it("with no design tokens it still makes a tokens file, so the view never breaks", () => {
    const { files } = assembleApp({ name: "X", slices: slices() });
    expect(files["src/tokens.ts"]).toMatch(/export const colors/);
  });
  it("says so when the phone could not sign in (no signIn in the contract), or a screen has no route", () => {
    const d = tmp(); cpSync(fx("slice-home"), path.join(d, "s"), { recursive: true });
    const c = JSON.parse(readFileSync(path.join(d, "s", "contract.openapi.json"), "utf8"));
    for (const p of Object.values<any>(c.paths)) for (const [m, op] of Object.entries<any>(p)) if (op.operationId === "signIn") delete p[m];
    c.paths = Object.fromEntries(Object.entries<any>(c.paths).filter(([, v]) => Object.keys(v).length));
    writeFileSync(path.join(d, "s", "contract.openapi.json"), JSON.stringify(c));
    expect(assembleApp({ name: "X", slices: [{ slice: "home", dir: path.join(d, "s") }] }).problems.join(" ")).toMatch(/signIn/);
    const e = tmp(); cpSync(fx("slice-home"), path.join(e, "s"), { recursive: true });
    writeFileSync(path.join(e, "s", "checkpoints", "home", "src", "screens", "oops.ts"), "export const nothing = 1;");
    expect(assembleApp({ name: "X", slices: [{ slice: "home", dir: path.join(e, "s") }] }).problems.join(" ")).toMatch(/oops\.ts exports no RouteDef/);
  });
});

describe("placing the app in the main checkout's branch", () => {
  it("writes every file, and a later version removes files it no longer has but leaves the person's own", () => {
    const wt = tmp();
    placeApp(wt, { "a.txt": "1", "src/x.ts": "x", "src/y.ts": "y" });
    writeFileSync(path.join(wt, "mine.txt"), "mine");
    placeApp(wt, { "a.txt": "2", "src/x.ts": "x" });
    expect(readFileSync(path.join(wt, "a.txt"), "utf8")).toBe("2");
    expect(existsSync(path.join(wt, "src/y.ts"))).toBe(false);
    expect(existsSync(path.join(wt, "mine.txt"))).toBe(true);
  });
});

describe("assembling into the main checkout as part of the build", () => {
  /** A project home whose slices are built green: each has a build state and a workspace holding its generated folder. */
  function builtHome() {
    const home = tmp();
    for (const slice of ["home", "pricing"]) {
      const wt = path.join(home, "worktrees", slice), gen = path.join(wt, "generated", "stranger2-ref", slice);
      cpSync(fx(`slice-${slice}`), gen, { recursive: true });
      mkdirSync(path.join(home, "build", slice), { recursive: true });
      writeFileSync(path.join(home, "build", slice, "state.json"), JSON.stringify({ slice, project: "stranger2-ref", state: "green", wave: 2, waves: 2, startedAt: "x", worktree: wt, log: "l" }));
    }
    return home;
  }
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=Me", "-c", "user.email=me@example.com", ...a], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

  it("puts a complete, runnable app next to the merged slices in the main checkout, named after the folder", () => {
    const home = builtHome(), main = path.join(tmp(), "saas-starter-mobile");
    ensureMainCheckout(main); exportApp({ home, out: main });
    const r = assembleIntoMain({ home, main });
    expect(r.merge.state).toBe("merged");
    const files = git(main, "ls-files").split("\n");
    expect(files).toEqual(expect.arrayContaining(["package.json", "App.tsx", "src/screens/home.ts", "src/screens/pricing.ts", "src/screens/index.ts", "src/view/Shell.tsx", "server/web/app/api/mobile/v1/auth/token/route.ts", "server/home/contract.openapi.json"]));
    expect(JSON.parse(readFileSync(path.join(main, "app.json"), "utf8")).expo.name).toBe("Saas Starter");
    expect(git(main, "status", "--porcelain")).toBe("");
  });
  it("running it again changes nothing", () => {
    const home = builtHome(), main = path.join(tmp(), "app-mobile");
    ensureMainCheckout(main); exportApp({ home, out: main }); assembleIntoMain({ home, main }); const before = git(main, "rev-parse", "HEAD");
    expect(assembleIntoMain({ home, main }).merge.state).toBe("unchanged");
    expect(git(main, "rev-parse", "HEAD")).toBe(before);
  });
  it("the person's edits to a generated file clash loudly with a regenerated one, and nothing is forced", () => {
    const home = builtHome(), main = path.join(tmp(), "app-mobile");
    ensureMainCheckout(main); exportApp({ home, out: main }); assembleIntoMain({ home, main, name: "First" });
    writeFileSync(path.join(main, "app.json"), readFileSync(path.join(main, "app.json"), "utf8").replace('"First"', '"My own name"')); git(main, "commit", "-qam", "my name");
    const mine = git(main, "rev-parse", "HEAD");
    const r = assembleIntoMain({ home, main, name: "Second" });
    expect(r.merge).toMatchObject({ state: "conflict", files: ["app.json"] });
    expect(git(main, "rev-parse", "HEAD")).toBe(mine); expect(git(main, "status", "--porcelain")).toBe("");
  });
  it("says what is wrong rather than assembling half an app", () => {
    const home = builtHome(), main = path.join(tmp(), "app-mobile");
    rmSync(path.join(home, "worktrees", "home", "generated", "stranger2-ref", "home", "checkpoints"), { recursive: true });
    rmSync(path.join(home, "worktrees", "pricing", "generated", "stranger2-ref", "pricing", "checkpoints"), { recursive: true });
    ensureMainCheckout(main);
    expect(() => assembleIntoMain({ home, main })).toThrow(/no screens/i);
  });
});
