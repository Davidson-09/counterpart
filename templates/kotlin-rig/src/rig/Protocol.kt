package rig

import java.time.ZonedDateTime
import kotlinx.coroutines.Deferred

/** What a screen shows to assistive technology: the same vocabulary the web observer records. */
data class Sem(val role: String, val name: String? = null, val value: String? = null, val children: List<Sem> = emptyList())

/** A node of a screen's UI description. Handlers are what a tap or text entry does. */
class UiNode(
    val role: String,
    val name: String? = null,
    val value: String? = null,
    val children: List<UiNode> = emptyList(),
    val onTap: (suspend () -> Unit)? = null,
    val onFill: (suspend (String) -> Unit)? = null,
)

/**
 * Screen Protocol. A screen is state plus a pure `view()`; the View layer (Compose, later) renders `view()` and forwards
 * taps to the handlers. Nothing here knows about a device.
 */
interface Screen {
    fun view(): List<UiNode>

    /** Fetch whatever the screen needs. Called once when the screen opens. */
    suspend fun load() {}
}

class Coordinates(val latitude: Double, val longitude: Double)

/** Dates and times, formatted by the app. Screens carry no calendar code of their own. A value is an ISO string, epoch milliseconds or a ZonedDateTime. */
interface Intl {
    fun dateTime(value: Any, options: Map<String, Any?> = emptyMap()): String
    fun date(value: Any, options: Map<String, Any?> = emptyMap()): String
}

interface ScreenContext {
    val api: Api
    /** Values from the route pattern, e.g. mapOf("id" to "1") for /appraisals/[id]. */
    val params: Map<String, String>
    fun navigate(route: String)
    /** The only way to read the time. The system clock is banned in screens. */
    fun now(): ZonedDateTime
    /** The only way to read where the device is. null when the person has not allowed it or the device cannot say. */
    suspend fun location(): Coordinates?
    /** The only way to put text on the clipboard. It does nothing where the device cannot. */
    suspend fun copy(text: String)
    /** The only way to format a date or time. */
    val intl: Intl
    /** Register async work so a test (or the View) can wait for the screen to settle. */
    fun <T> track(block: suspend () -> T): Deferred<T>
}

class RouteDef(val pattern: String, val create: (ScreenContext) -> Screen)
