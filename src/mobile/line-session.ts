/** What the Kotlin and Swift rigs share: a program that talks one JSON object per line, and the loop that turns a spec into a Trace. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { describeAction, type Spec } from "../spec";
import type { Step, Trace } from "../trace";
import type { ContractStub } from "../stub/contract-stub";
import { FIXED_LOCATION, FIXED_TIME_ZONE } from "../web/harness";
import { isHarnessMiss, ScreenCrash } from "./crash";

/** A running rig program: JSON lines in, JSON lines out. */
export class LineSession {
  private child: ChildProcessWithoutNullStreams;
  private buf = "";
  private waiting: ((line: string) => void)[] = [];
  private lines: string[] = [];

  constructor(command: string, args: string[], private name = "The app") {
    this.child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    this.child.stdout.on("data", (d: Buffer) => {
      this.buf += d.toString("utf8");
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        const w = this.waiting.shift();
        if (w) w(line);
        else this.lines.push(line);
      }
    });
  }

  send(cmd: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name} did not answer in 60 seconds`)), 60_000);
      const got = (line: string) => {
        clearTimeout(timer);
        resolve(JSON.parse(line));
      };
      const queued = this.lines.shift();
      if (queued !== undefined) got(queued);
      else this.waiting.push(got);
      this.child.stdin.write(JSON.stringify(cmd) + "\n");
    });
  }

  async close() {
    this.child.stdin.write(JSON.stringify({ cmd: "end" }) + "\n");
    this.child.stdin.end();
    await new Promise<void>((r) => this.child.once("exit", () => r()));
  }
}

/** Run a spec's actions on a rig program and observe each step, in the same Trace format as the web. */
export async function observeWithSession(session: LineSession, spec: Spec, stub: ContractStub): Promise<Trace> {
  try {
    await session.send({ cmd: "start", baseUrl: stub.url + "/mobile/v1", token: spec.given.as, now: spec.given.now, timeZone: FIXED_TIME_ZONE, location: FIXED_LOCATION });
    let route = "";
    let written = stub.writes.length;
    const steps: Step[] = [];
    for (const [i, s] of spec.when.entries()) {
      const before = route;
      const r = await session.send({ cmd: "do", action: s.do });
      if (typeof r.error === "string" && !isHarnessMiss(r.error)) throw new ScreenCrash(i, describeAction(s.do), r.error);
      route = r.route;
      const navigation = s.do.kind === "open" ? (route === s.do.route ? "stay" : route) : route === before ? "stay" : route;
      const writes = stub.writes.slice(written);
      written = stub.writes.length;
      const copied: string[] = Array.isArray(r.copied) ? r.copied : [];
      steps.push({ action: describeAction(s.do), navigation, requests: writes.map((w) => ({ op: w.op, body: w.body })), semantic: r.semantic, ...(copied.length ? { copied } : {}) });
    }
    return { version: 1, id: spec.id, steps };
  } finally {
    await session.close();
  }
}
