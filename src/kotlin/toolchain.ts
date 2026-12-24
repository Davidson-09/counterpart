/**
 * The Kotlin toolchain as it is on this machine: the compiler that ships inside Android Studio, and the libraries Gradle
 * has already cached. Nothing is downloaded. Builds run one at a time (the machine has 8 GB) with a capped heap.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const STUDIO = "/Applications/Android Studio.app/Contents/plugins/Kotlin/kotlinc";
/** Android Studio's own Java. The compiler and the rig run on it, so the date formatting the rig uses (java.time, CLDR locale data) is a current one. */
const JBR = "/Applications/Android Studio.app/Contents/jbr/Contents/Home";
const CACHE = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");

export type KotlinTools = { kotlinc: string; stdlib: string; coroutines: string; serializationCore: string; serializationJson: string; serializationPlugin: string; java: string };

/** One jar from Gradle's cache, by group, artifact and version. */
function cached(group: string, artifact: string, version: string): string {
  const base = path.join(CACHE, group, artifact, version);
  if (!existsSync(base)) throw new Error(`not in the local Gradle cache: ${group}:${artifact}:${version}`);
  for (const hash of readdirSync(base)) {
    const dir = path.join(base, hash);
    if (!statSync(dir).isDirectory()) continue;
    const jar = readdirSync(dir).find((f) => f === `${artifact}-${version}.jar`);
    if (jar) return path.join(dir, jar);
  }
  throw new Error(`no jar for ${group}:${artifact}:${version} in the local Gradle cache`);
}

export function kotlinTools(): KotlinTools {
  return {
    kotlinc: path.join(STUDIO, "bin/kotlinc"),
    stdlib: path.join(STUDIO, "lib/kotlin-stdlib.jar"),
    coroutines: cached("org.jetbrains.kotlinx", "kotlinx-coroutines-core-jvm", "1.9.0"),
    serializationCore: cached("org.jetbrains.kotlinx", "kotlinx-serialization-core-jvm", "1.7.3"),
    serializationJson: cached("org.jetbrains.kotlinx", "kotlinx-serialization-json-jvm", "1.7.3"),
    serializationPlugin: path.join(STUDIO, "lib/kotlin-serialization-compiler-plugin.jar"),
    java: existsSync(path.join(JBR, "bin/java")) ? path.join(JBR, "bin/java") : execFileSync("which", ["java"], { encoding: "utf8" }).trim(),
  };
}

export const classpath = (t = kotlinTools()) => [t.stdlib, t.coroutines, t.serializationCore, t.serializationJson].join(":");

type Ran = { stdout: string; stderr: string; code: number; ms: number; peakMb: number };

/** Run a command under /usr/bin/time so its peak memory is known. One at a time: the caller awaits. */
export function measured(cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<Ran> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    execFile("/usr/bin/time", ["-l", cmd, ...args], { ...opts, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const m = /(\d+)\s+maximum resident set size/.exec(stderr);
      resolve({
        stdout,
        stderr: stderr.replace(/\n\s+[\d.]+\s+real[\s\S]*$/, ""),
        code: err ? (typeof (err as { code?: number }).code === "number" ? (err as { code: number }).code : 1) : 0,
        ms: Date.now() - t0,
        peakMb: m ? Math.round(Number(m[1]) / 1048576) : -1,
      });
    });
  });
}

export type Build = { errors: string[]; warnings: string[]; ms: number; peakMb: number };

/** Compile Kotlin files into a jar. `errors` are the compiler's error lines ("File.kt:LINE:COL: error: ..."), empty when it worked. */
export async function compileKotlin(o: { sources: string[]; out: string; serialization?: boolean; extraClasspath?: string[] }): Promise<Build> {
  const t = kotlinTools();
  const args = ["-J-Xmx1g", "-no-stdlib", "-no-reflect", "-cp", [classpath(t), ...(o.extraClasspath ?? [])].join(":"), ...(o.serialization ? [`-Xplugin=${t.serializationPlugin}`] : []), "-d", o.out, ...o.sources];
  const r = await measured(t.kotlinc, args, { env: { ...process.env, JAVA_HOME: path.dirname(path.dirname(t.java)) } });
  const lines = r.stderr.split("\n");
  const errors = lines.filter((l) => /: error:/.test(l)).map((l) => l.replace(/^.*\//, ""));
  return { errors: errors.length || r.code === 0 ? errors : [`kotlinc failed: ${r.stderr.slice(0, 400)}`], warnings: lines.filter((l) => /: warning:/.test(l)), ms: r.ms, peakMb: r.peakMb };
}

/** Run a compiled program on the JVM with the cached libraries. */
export async function runJvm(o: { jar: string; main: string; args?: string[]; extraClasspath?: string[]; heapMb?: number }): Promise<Ran> {
  const t = kotlinTools();
  return measured(t.java, [`-Xmx${o.heapMb ?? 512}m`, "-cp", [o.jar, classpath(t), ...(o.extraClasspath ?? [])].join(":"), o.main, ...(o.args ?? [])]);
}
