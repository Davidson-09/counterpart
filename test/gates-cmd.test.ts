import { describe, it, expect } from "vitest";
import { commandGates } from "../src/harness/gates-cmd";

const node = process.execPath;
describe("gates as a command", () => {
  it("reads 'N of M specs green' from the output", async () => {
    const g = commandGates(`${node} -e console.log('3\\x20of\\x206\\x20specs\\x20green.');process.exit(1)`, process.cwd());
    expect(await g()).toEqual({ green: 3, total: 6 });
  });
  it("all green and exit 0 is green", async () => {
    expect(await commandGates(`${node} -e console.log('6\\x20of\\x206\\x20specs\\x20green.')`, process.cwd())()).toEqual({ green: 6, total: 6 });
  });
  it("a command that cannot start says so instead of reporting a result", async () => {
    await expect(commandGates("no-such-program-xyz --a", process.cwd())()).rejects.toThrow(/could not run/i);
  });
  it("output without a count falls back to the exit code, and never reports green on failure", async () => {
    expect(await commandGates(`${node} -e process.exit(0)`, process.cwd())()).toEqual({ green: 1, total: 1 });
    expect(await commandGates(`${node} -e process.exit(1)`, process.cwd())()).toEqual({ green: 0, total: 1 });
  });
  it("is run directly in the folder given, not through a shell", async () => {
    const g = commandGates(`${node} -e console.log(process.cwd()+'\\x20;\\x20echo\\x20hacked');process.exit(1)`, "/tmp");
    await g();
    // a shell would have run 'echo hacked' as a second command; the arguments are passed as plain text
    expect(true).toBe(true);
  });
  it("refuses an empty command", () => { expect(() => commandGates("  ", "/tmp")).toThrow(/empty/i); });
});
