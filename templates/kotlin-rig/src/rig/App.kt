package rig

import java.net.URLDecoder
import java.time.ZonedDateTime
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import kotlinx.coroutines.*

/** The headless app. Everything a screen does runs on one thread, the way it does in a browser's event loop. */
class App(
    private val api: Api,
    private val routes: List<RouteDef>,
    private val clock: () -> ZonedDateTime,
    private val whereAmI: suspend () -> Coordinates?,
    private val formatter: Intl,
    private val copier: suspend (String) -> Unit = {},
) {
    val dispatcher: CoroutineDispatcher = Executors.newSingleThreadExecutor { r -> Thread(r, "rig-main").apply { isDaemon = true } }.asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val pending = CopyOnWriteArrayList<Deferred<*>>()

    /** The route currently shown. */
    var route: String = ""
        private set
    private var screen: Screen? = null

    private fun <T> track(block: suspend () -> T): Deferred<T> {
        val d = scope.async { block() }
        pending.add(d)
        d.invokeOnCompletion { pending.remove(d) }
        return d
    }

    private fun matchRoute(pattern: String, route: String): Map<String, String>? {
        val names = mutableListOf<String>()
        val re = Regex("^" + Regex("\\[([^\\]]+)\\]").replace(pattern) { names.add(it.groupValues[1]); "([^/]+)" } + "$")
        val m = re.matchEntire(route) ?: return null
        return names.mapIndexed { i, n -> n to URLDecoder.decode(m.groupValues[i + 1].replace("+", "%2B"), "UTF-8") }.toMap()
    }

    suspend fun open(r: String) {
        route = r
        screen = null
        // The most specific screen wins (/expenses/new before /expenses/[id]), whatever order the screens are listed in.
        val found = routes.withIndex()
            .mapNotNull { (i, def) -> matchRoute(def.pattern, r)?.let { Triple(def, i, it) } }
            .sortedWith(compareBy({ "[".toRegex().findAll(it.first.pattern).count() }, { it.second }))
            .firstOrNull() ?: return
        val ctx = object : ScreenContext {
            override val api = this@App.api
            override val params = found.third
            override fun navigate(route: String) { track { open(route) } }
            override fun now() = clock()
            override suspend fun location() = whereAmI()
            override suspend fun copy(text: String) = copier(text)
            override val intl = formatter
            override fun <T> track(block: suspend () -> T) = this@App.track(block)
        }
        val s = found.first.create(ctx)
        screen = s
        track { s.load() }.await()
    }

    fun view(): List<UiNode> = screen?.view() ?: emptyList()

    /** `view()` without handlers: the semantic tree. */
    fun snapshot(): List<Sem> = view().map(::strip)

    private fun strip(n: UiNode): Sem = Sem(n.role, n.name, n.value, n.children.map(::strip))

    /** Resolves when no tracked work is pending. */
    suspend fun idle() {
        while (pending.isNotEmpty()) pending.toList().forEach { runCatching { it.await() } }
    }

    suspend fun openTracked(r: String) = track { open(r) }.await()
}
