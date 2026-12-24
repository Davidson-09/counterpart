/// A test screen: a counter, a text box and a button that copies. Not part of any real app.
let demoRoute = RouteDef("/demo") { ctx in DemoScreen(ctx) }

final class DemoScreen: Screen {
    private let ctx: ScreenContext
    private var n = 0
    private var typed = ""

    init(_ ctx: ScreenContext) { self.ctx = ctx }

    func view() -> [UiNode] {
        var out: [UiNode] = [
            UiNode(role: "heading", name: "Demo"),
            UiNode(role: "textbox", name: "Note", value: typed, onFill: { [self] v in typed = v }),
            UiNode(role: "button", name: "Add", onTap: { [self] in n += 1 }),
            UiNode(role: "button", name: "Copy code", onTap: { [self] in await ctx.copy("pnpm install\npnpm dev") }),
            UiNode(role: "paragraph", name: "Count: \(n)"),
        ]
        if !typed.isEmpty { out.append(UiNode(role: "paragraph", name: "Note: \(typed)")) }
        return out
    }
}
