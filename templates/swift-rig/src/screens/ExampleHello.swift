/// Proves the rig end to end: state, a handler, the generated client. Not part of any real app.
let helloRoute = RouteDef("/hello") { ctx in HelloScreen(ctx) }

final class HelloScreen: Screen {
    private let ctx: ScreenContext
    private var greeting: String?

    init(_ ctx: ScreenContext) { self.ctx = ctx }

    func view() -> [UiNode] {
        var out: [UiNode] = [
            UiNode(role: "heading", name: "Hello"),
            UiNode(role: "button", name: "Greet", onTap: { [self] in
                try await ctx.track { [self] in
                    let me = try await ctx.api.getMyProfile()
                    greeting = "Hi, \(me.first_name ?? "") \(me.last_name ?? "")"
                }.value
            }),
        ]
        if let g = greeting { out.append(UiNode(role: "paragraph", name: g)) }
        return out
    }
}
