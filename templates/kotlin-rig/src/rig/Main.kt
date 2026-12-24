package rig

import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*

private fun semJson(s: Sem): JsonObject = buildJsonObject {
    put("role", s.role)
    s.name?.let { put("name", it) }
    s.value?.let { put("value", it) }
    if (s.children.isNotEmpty()) put("children", JsonArray(s.children.map(::semJson)))
}

private fun str(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.contentOrNull
private fun action(o: JsonObject): RigAction = when (val k = str(o, "kind")) {
    "open" -> RigAction.Open(str(o, "route")!!)
    "tap" -> RigAction.Tap(str(o, "role")!!, str(o, "name")!!, str(o, "within"), o["nth"]?.jsonPrimitive?.intOrNull)
    "fill" -> RigAction.Fill(str(o, "role")!!, str(o, "name")!!, str(o, "value")!!, o["nth"]?.jsonPrimitive?.intOrNull)
    "select" -> RigAction.Select(str(o, "role")!!, str(o, "name")!!, str(o, "value")!!, o["nth"]?.jsonPrimitive?.intOrNull)
    else -> throw IllegalArgumentException("unknown action kind $k")
}

/**
 * A session over standard input and output, one JSON object per line. The factory (TypeScript) starts it, sends
 * {"cmd":"start",...}, then {"cmd":"do","action":{...}} for each step, and reads back the route and the semantic tree.
 */
fun main() {
    var app: App? = null
    // Text the screens put on the clipboard since the last reply, in order.
    val copied = CopyOnWriteArrayList<String>()
    val out = System.out
    while (true) {
        val line = readLine() ?: break
        val cmd = Json.parseToJsonElement(line).jsonObject
        val reply = buildJsonObject {
            try {
                when (str(cmd, "cmd")) {
                    "start" -> {
                        val zone = ZoneId.of(str(cmd, "timeZone") ?: "UTC")
                        val now = ZonedDateTime.ofInstant(Instant.parse(str(cmd, "now")!!), zone)
                        val loc = cmd["location"]?.takeIf { it is JsonObject }?.jsonObject?.let { Coordinates(it["latitude"]!!.jsonPrimitive.double, it["longitude"]!!.jsonPrimitive.double) }
                        app = App(Api(str(cmd, "baseUrl")!!, str(cmd, "token")!!), routes, { now }, { loc }, JvmIntl(str(cmd, "locale") ?: "en-US", zone), { copied.add(it) })
                        put("ok", true)
                        put("route", "")
                        put("semantic", JsonArray(emptyList()))
                    }
                    "do" -> {
                        val a = app!!
                        var error: String? = null
                        try {
                            runBlocking(a.dispatcher) { perform(a, action(cmd["action"]!!.jsonObject)) }
                        } catch (e: Throwable) {
                            error = e.message ?: e.toString()
                        }
                        put("ok", true)
                        put("route", a.route)
                        copied.toList().also { copied.clear() }.takeIf { it.isNotEmpty() }?.let { put("copied", JsonArray(it.map(::JsonPrimitive))) }
                        put("semantic", JsonArray(runBlocking(a.dispatcher) { a.snapshot() }.map(::semJson)))
                        error?.let { put("error", it) }
                    }
                    "end" -> return
                    else -> put("ok", false)
                }
            } catch (e: Throwable) {
                put("ok", false)
                put("error", e.message ?: e.toString())
            }
        }
        out.println(reply.toString())
        out.flush()
    }
}
