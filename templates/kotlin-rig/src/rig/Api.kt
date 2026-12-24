package rig

import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*

class ApiError(val status: Int, val body: JsonElement?) : Exception("API error $status")

/** The HTTP part of the generated client. The calls themselves are generated from the contract (step 5.2). */
open class ApiCore(private val baseUrl: String, private val token: String, private val sessionCookie: String? = null) {
    private val http = HttpClient.newHttpClient()

    /** Reads what the server sends (extra fields are fine) and leaves out what was not given. */
    val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = false }

    /** Like encodeURIComponent. */
    fun enc(v: Any): String = URLEncoder.encode(v.toString(), "UTF-8").replace("+", "%20")

    /** A query string: a key is repeated for each item of a list, and left out when not given. */
    fun qs(vararg pairs: Pair<String, Any?>): String {
        val parts = pairs.flatMap { (k, v) -> (if (v is List<*>) v else listOf(v)).filterNotNull().map { "${enc(k)}=${enc(it)}" } }
        return if (parts.isEmpty()) "" else "?" + parts.joinToString("&")
    }

    suspend fun request(method: String, path: String, body: JsonElement? = null): JsonElement? = withContext(Dispatchers.IO) {
        val b = HttpRequest.newBuilder(URI.create(baseUrl + path))
            .header("authorization", "Bearer $token")
            .header("content-type", "application/json")
            .also { if (sessionCookie != null) it.header("cookie", "$sessionCookie=$token") }
            .method(method, if (body == null) HttpRequest.BodyPublishers.noBody() else HttpRequest.BodyPublishers.ofString(body.toString()))
        val r = http.send(b.build(), HttpResponse.BodyHandlers.ofString())
        val data = if (r.body().isNullOrEmpty()) null else Json.parseToJsonElement(r.body())
        if (r.statusCode() !in 200..299) throw ApiError(r.statusCode(), data)
        data
    }
}
