import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NetworkInterfaceInfo } from "node:os";
import { apiUrl, lanIPv4, missingPackages } from "../src/run/addresses";

const nic = (address: string, o: { family?: string; internal?: boolean } = {}) => ({ address, family: o.family ?? "IPv4", internal: o.internal ?? false, netmask: "", mac: "", cidr: null }) as unknown as NetworkInterfaceInfo;

describe("this computer's addresses on the network", () => {
  it("lists the real IPv4 addresses, leaving out localhost, IPv6 and the self-assigned 169.254 ones", () => {
    const ifaces = { lo0: [nic("127.0.0.1", { internal: true })], en0: [nic("fe80::1", { family: "IPv6" }), nic("172.20.10.2")], en5: [nic("169.254.3.4")], utun1: [nic("10.8.0.2")] };
    expect(lanIPv4(ifaces)).toEqual(["172.20.10.2", "10.8.0.2"]);
  });
  it("puts the Wi-Fi interface (en0) first, since that is where a phone on the same Wi-Fi will find this computer", () => {
    expect(lanIPv4({ bridge0: [nic("192.168.64.1")], en0: [nic("192.168.1.20")] })[0]).toBe("192.168.1.20");
  });
  it("is empty when the computer is not on any network", () => { expect(lanIPv4({ lo0: [nic("127.0.0.1", { internal: true })] })).toEqual([]); });
});

describe("the address the phone app must use to reach the server", () => {
  it("the Android emulator reaches this computer as 10.0.2.2", () => { expect(apiUrl("android", 3000, [])).toBe("http://10.0.2.2:3000/api/mobile/v1"); });
  it("the iOS simulator shares this computer's network, so localhost works", () => { expect(apiUrl("ios", 3000, [])).toBe("http://localhost:3000/api/mobile/v1"); });
  it("a real phone needs this computer's address on the Wi-Fi", () => { expect(apiUrl("phone", 3000, ["172.20.10.2", "10.8.0.2"])).toBe("http://172.20.10.2:3000/api/mobile/v1"); });
  it("a real phone with no network address to use is refused with a clear reason, not given localhost (which would be the phone itself)", () => {
    expect(() => apiUrl("phone", 3000, [])).toThrow(/wi-?fi|network/i);
  });
});

describe("which packages the app still needs", () => {
  const make = (deps: Record<string, string>, installed: string[]) => {
    const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), "md-")));
    writeFileSync(path.join(d, "package.json"), JSON.stringify({ dependencies: deps, devDependencies: { typescript: "1" } }));
    for (const n of installed) mkdirSync(path.join(d, "node_modules", n), { recursive: true });
    return d;
  };
  it("lists a package the app asks for that is not installed (a new one added by a rebuild)", () => {
    const d = make({ expo: "1", "react-native-svg": "1", "@expo/metro-runtime": "1" }, ["expo", "typescript", "@expo/metro-runtime"]);
    expect(missingPackages(d)).toEqual(["react-native-svg"]);
    rmSync(d, { recursive: true, force: true });
  });
  it("lists everything when nothing is installed, and nothing when all is", () => {
    const a = make({ expo: "1" }, []);
    expect(missingPackages(a)).toEqual(["expo", "typescript"]);
    const b = make({ expo: "1" }, ["expo", "typescript"]);
    expect(missingPackages(b)).toEqual([]);
    rmSync(a, { recursive: true, force: true }); rmSync(b, { recursive: true, force: true });
  });
});
