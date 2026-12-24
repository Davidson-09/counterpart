package screens

import rig.*

/** A test screen: a counter, a text box and a button that copies. Not part of any real app. */
val demoRoute = RouteDef("/demo") { ctx -> DemoScreen(ctx) }

class DemoScreen(private val ctx: ScreenContext) : Screen {
    private var n = 0
    private var typed = ""

    override fun view(): List<UiNode> = buildList {
        add(UiNode("heading", "Demo"))
        add(UiNode("textbox", "Note", typed, onFill = { typed = it }))
        add(UiNode("button", "Add", onTap = { n++ }))
        add(UiNode("button", "Copy code", onTap = { ctx.copy("pnpm install\npnpm dev") }))
        add(UiNode("paragraph", "Count: $n"))
        if (typed.isNotEmpty()) add(UiNode("paragraph", "Note: $typed"))
    }
}
