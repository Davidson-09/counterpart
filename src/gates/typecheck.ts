import path from "node:path";
import { Project } from "ts-morph";

/** Strict type-check of a rig. Returns one line per error. */
export function typecheckRig(rigDir: string): string[] {
  const p = new Project({
    compilerOptions: { strict: true, noUncheckedIndexedAccess: true, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"], target: 99, module: 99, moduleResolution: 100, noEmit: true, skipLibCheck: true },
    skipAddingFilesFromTsConfig: true,
  });
  p.addSourceFilesAtPaths(path.join(rigDir, "src/**/*.ts"));
  return p.getPreEmitDiagnostics().map((d) => {
    const text = d.getMessageText();
    return `${d.getSourceFile()?.getBaseName()}:${d.getLineNumber() ?? 0}: ${typeof text === "string" ? text : text.getMessageText()}`;
  });
}
