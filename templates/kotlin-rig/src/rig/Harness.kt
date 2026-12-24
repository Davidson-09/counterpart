package rig

/** The shared action vocabulary. Identical on every target. */
sealed interface RigAction {
    data class Open(val route: String) : RigAction
    data class Tap(val role: String, val name: String, val within: String? = null, val nth: Int? = null) : RigAction
    data class Fill(val role: String, val name: String, val value: String, val nth: Int? = null) : RigAction
    data class Select(val role: String, val name: String, val value: String, val nth: Int? = null) : RigAction
}

private class Hit(val node: UiNode, val ancestors: List<UiNode>)

private fun walk(nodes: List<UiNode>, ancestors: List<UiNode> = emptyList(), out: MutableList<Hit> = mutableListOf()): MutableList<Hit> {
    for (node in nodes) {
        out.add(Hit(node, ancestors))
        walk(node.children, ancestors + node, out)
    }
    return out
}

private fun find(app: App, role: String, name: String, within: String? = null): List<Hit> =
    walk(app.view()).filter { h ->
        h.node.role == role && (h.node.name ?: "") == name &&
            (within == null || within.isEmpty() || h.ancestors.any { it.role == "row" && (it.name ?: "").contains(within) })
    }

/** Perform one action on the headless app and wait for it to settle. */
suspend fun perform(app: App, a: RigAction) {
    when (a) {
        is RigAction.Open -> app.openTracked(a.route)
        is RigAction.Tap -> {
            val hits = find(app, a.role, a.name, a.within)
            val hit = if (a.nth != null) hits.getOrNull(a.nth)?.takeIf { it.node.onTap != null } else hits.firstOrNull { it.node.onTap != null }
                ?: throw IllegalStateException("nothing tappable: ${a.role} '${a.name}'${if (a.nth != null) " #${a.nth}" else ""}${if (a.within != null) " in '${a.within}'" else ""}")
            hit!!.node.onTap!!()
        }
        is RigAction.Fill -> fill(app, a.role, a.name, a.value, a.nth, "fill")
        is RigAction.Select -> fill(app, a.role, a.name, a.value, a.nth, "select")
    }
    app.idle()
}

private suspend fun fill(app: App, role: String, name: String, value: String, nth: Int?, kind: String) {
    val hit = find(app, role, name).filter { it.node.onFill != null }.getOrNull(nth ?: 0)
        ?: throw IllegalStateException("nothing to $kind: $role '$name' #${nth ?: 0}")
    hit.node.onFill!!(value)
}
