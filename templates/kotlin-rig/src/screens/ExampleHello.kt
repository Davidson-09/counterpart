package screens

import rig.*

/** Proves the rig end to end: state, a handler, the client. Not part of any real app. */
val helloRoute = RouteDef("/hello") { ctx -> HelloScreen(ctx) }

class HelloScreen(private val ctx: ScreenContext) : Screen {
    private var greeting: String? = null

    override fun view(): List<UiNode> = buildList {
        add(UiNode("heading", "Hello"))
        add(UiNode("button", "Greet", onTap = {
            ctx.track {
                val me = ctx.api.getMyProfile()
                greeting = "Hi, ${me.first_name} ${me.last_name}"
            }.await()
        }))
        greeting?.let { add(UiNode("paragraph", it)) }
    }
}
