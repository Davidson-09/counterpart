import { describe, it, expect } from "vitest";
import { applyMutant } from "../src/mutate/mutators";
import { generateKotlinMutants } from "../src/mutate/mutators-kt";

const SRC = `package screens
import rig.*
// if (ignored == 1) in a comment
val xRoute = RouteDef("/x") { ctx -> XScreen(ctx) }
class XScreen(private val ctx: ScreenContext) : Screen {
    private var count = 3
    override fun view(): List<UiNode> = buildList {
        add(UiNode("heading", "Title"))
        if (count > 2 && count != 9) {
            add(UiNode("button", "Go", onTap = {
                ctx.api.doThing()
                ctx.navigate("/y")
            }))
        }
        val s = "a $" + "{count}" // not a template here
    }
}
`;
const ms = generateKotlinMutants(SRC);
const has = (op: string, fragment: string) => ms.some((m) => m.operator === op && m.description.includes(fragment));
const apply = (op: string, fragment: string) => applyMutant(SRC, ms.find((m) => m.operator === op && m.description.includes(fragment))!);

describe("Kotlin mutators", () => {
  it("changes text and route literals", () => {
    expect(has("string-literal", "Title")).toBe(true);
    expect(apply("string-literal", "Title")).toContain('"Title~"');
    expect(has("route-literal", "/y")).toBe(true);
  });
  it("negates an if condition", () => {
    expect(apply("negate-condition", "count > 2")).toContain("if (!(count > 2 && count != 9))");
  });
  it("flips comparisons and logic, and leaves arrows alone", () => {
    expect(apply("flip-comparison", "!= →")).toContain("count == 9");
    expect(apply("swap-logical", "&& →")).toContain("count > 2 || count != 9");
    expect(ms.some((m) => SRC.slice(m.start, m.end) === "->")).toBe(false);
  });
  it("changes a number and drops a call statement or a node", () => {
    expect(apply("number-literal", "3 → 4")).toContain("count = 4");
    expect(apply("drop-statement", "ctx.api.doThing")).not.toContain("doThing");
    expect(apply("drop-element", "Title")).not.toContain('"Title"');
  });
  it("ignores code inside comments and does not mutate imports or the package line", () => {
    expect(ms.some((m) => m.line === 3)).toBe(false);
    expect(ms.some((m) => m.line <= 2)).toBe(false);
  });
  it("is deterministic and sorted by position", () => {
    expect(generateKotlinMutants(SRC)).toEqual(ms);
    expect(ms.map((m) => m.start)).toEqual([...ms.map((m) => m.start)].sort((a, b) => a - b));
  });
});
