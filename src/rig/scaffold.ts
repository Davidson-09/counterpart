import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateClient } from "../gen/openapi-ts";
import { generateRegistry } from "./registry";
import { extractTokens, tokensToTs } from "../gen/tokens";

const TEMPLATES = fileURLToPath(new URL("../../templates/rn-rig", import.meta.url));

export type ScaffoldOptions = { contractPath: string; tokensCssPath: string; name: string };

/** Write a new React Native rig into `outDir` (which should be empty). */
export function scaffoldRig(outDir: string, opts: ScaffoldOptions): void {
  mkdirSync(path.join(outDir, "src"), { recursive: true });
  cpSync(TEMPLATES, outDir, { recursive: true });
  writeFileSync(path.join(outDir, "src/api.ts"), generateClient(JSON.parse(readFileSync(opts.contractPath, "utf8"))));
  writeFileSync(path.join(outDir, "src/tokens.ts"), tokensToTs(extractTokens(readFileSync(opts.tokensCssPath, "utf8"))));
  // The example screen calls getMyProfile; an app with no such operation would not compile with it.
  const operations = Object.values<any>(JSON.parse(readFileSync(opts.contractPath, "utf8")).paths).flatMap((p) => Object.values<any>(p).map((o) => o.operationId));
  if (!operations.includes("getMyProfile")) rmSync(path.join(outDir, "src/screens/example-hello.ts"), { force: true });
  generateRegistry(outDir);
  writeFileSync(
    path.join(outDir, "package.json"),
    JSON.stringify(
      {
        name: opts.name,
        private: true,
        version: "0.0.0",
        type: "module",
        "//": "Dependencies are declared for the View tier. Phase 0 runs headless in Node and installs none of them; pin versions on first install.",
        scripts: { typecheck: "tsc --noEmit" },
        dependencies: { expo: "*", "expo-router": "*", react: "*", "react-native": "*" },
        devDependencies: { typescript: "*" },
      },
      null,
      2,
    ) + "\n",
  );
}
