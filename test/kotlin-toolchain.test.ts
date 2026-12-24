// Phase 5, step 5.0: the Kotlin toolchain on this machine, local only: compile with the compiler inside Android Studio,
// use the cached coroutines and serialization libraries, run on the JVM, and stay inside the memory budget.
import { describe, it, expect } from "vitest";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { compileKotlin, kotlinTools, runJvm } from "../src/kotlin/toolchain";

const have = existsSync("/Applications/Android Studio.app/Contents/plugins/Kotlin/kotlinc/bin/kotlinc");
const dir = path.resolve(".work/kotlin-hello");

describe.skipIf(!have)("Kotlin toolchain", { timeout: 300_000 }, () => {
  it("finds the compiler, the libraries and a Java, all on this machine", () => {
    const t = kotlinTools();
    for (const f of [t.kotlinc, t.stdlib, t.coroutines, t.serializationCore, t.serializationJson, t.serializationPlugin, t.java]) expect(existsSync(f), f).toBe(true);
  });

  it("compiles a program that uses coroutines and JSON serialization, and runs it", async () => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "Hello.kt"), `
import kotlinx.coroutines.*
import kotlinx.serialization.*
import kotlinx.serialization.json.*

@Serializable data class Node(val role: String, val name: String? = null, val children: List<Node> = emptyList())

fun main() = runBlocking {
    val pending = mutableListOf<Deferred<String>>()
    pending += async { delay(10); "a" }
    pending += async { delay(5); "b" }
    val tree = Node("heading", "Hello", listOf(Node("text", pending.awaitAll().joinToString(""))))
    println(Json { encodeDefaults = false }.encodeToString(tree))
}
`);
    const build = await compileKotlin({ sources: [path.join(dir, "Hello.kt")], out: path.join(dir, "hello.jar"), serialization: true });
    expect(build.errors).toEqual([]);
    const run = await runJvm({ jar: path.join(dir, "hello.jar"), main: "HelloKt" });
    expect(JSON.parse(run.stdout.trim())).toEqual({ role: "heading", name: "Hello", children: [{ role: "text", name: "ab" }] });
    console.log(`kotlin build ${build.ms} ms (peak ${build.peakMb} MB), run ${run.ms} ms (peak ${run.peakMb} MB)`);
    expect(build.peakMb).toBeLessThan(1800);
    expect(run.peakMb).toBeLessThan(600);
  });

  it("reports a type error as an error, with the line, and builds no jar", async () => {
    writeFileSync(path.join(dir, "Bad.kt"), `fun main() { val x: Int = "text"; println(x) }\n`);
    const build = await compileKotlin({ sources: [path.join(dir, "Bad.kt")], out: path.join(dir, "bad.jar") });
    expect(build.errors.length).toBeGreaterThan(0);
    expect(build.errors[0]).toMatch(/Bad\.kt:1/);
    expect(existsSync(path.join(dir, "bad.jar"))).toBe(false);
  });
});
