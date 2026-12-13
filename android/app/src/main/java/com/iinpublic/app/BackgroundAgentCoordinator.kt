package com.iinpublic.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

internal data class SnapshotKey(val userId: String, val publicKey: String, val revision: Long?)

internal data class BackgroundDrainResult(
    val processedIds: Set<String> = emptySet(),
    val unansweredIds: Set<String> = emptySet(),
)

/** Native custody -> loopback embedded-node boundary for unattended Talk processing. */
internal class BackgroundAgentCoordinator(
    context: Context,
    private val port: Int,
    private val token: String,
) {
    private val appContext = context.applicationContext
    private val store = BackgroundAgentStore(appContext)
    private val io = Executors.newSingleThreadExecutor()
    // Keep visibility updates independent of mailbox work and deliver them in order.
    private val lifecycleIo = Executors.newSingleThreadScheduledExecutor()
    @Volatile private var lifecycleRevision = 0L

    /** Called on Android's main thread, including before the embedded listener is ready. */
    fun updatePeerForeground(foreground: Boolean) {
        val revision = ++lifecycleRevision
        val body = JSONObject().put("request", JSONObject()
            .put("name", "peer.nativeForeground").put("foreground", foreground)).toString()
        val deadline = android.os.SystemClock.elapsedRealtime() + 90_000
        fun send() {
            if (revision != lifecycleRevision || lifecycleIo.isShutdown) return
            if (request("POST", "/api/core", body, 1_000) != null) return
            if (revision == lifecycleRevision && android.os.SystemClock.elapsedRealtime() < deadline) {
                runCatching { lifecycleIo.schedule({ send() }, 1L, TimeUnit.SECONDS) }
            }
        }
        runCatching { lifecycleIo.execute { send() } }
    }

    fun stopLifecycleUpdates() {
        lifecycleIo.shutdownNow()
    }

    fun configure(configJson: String) {
        val parsed = JSONObject(configJson)
        require(parsed.optInt("version") == 1) { "unsupported background config" }
        val stored = runCatching { store.read()?.let(::JSONObject) }.getOrNull()
        require(!isStaleSnapshot(snapshotKey(stored), snapshotKey(parsed))) { "stale background config revision" }
        require(store.write(parsed.toString())) { "background config commit failed" }
        io.execute { runCatching { provision() } }
    }

    /**
     * The node was started with no window (Android restarted the service, or the app was opened
     * by a notification and its page is not up yet): hand it the pair from Keystore custody so its
     * peer host resumes what the last window ran. The node accepts it only for that same identity
     * and does nothing when a host already runs. Waits up to [waitMs] for the node to answer.
     */
    fun resumePeerHost(waitMs: Long = 90_000L) {
        // Its own thread: the wait for the node must not hold up the agent's queue.
        Thread {
            val deadline = System.currentTimeMillis() + waitMs
            while (System.currentTimeMillis() < deadline && request("GET", "/health", null) == null) {
                try { Thread.sleep(2_000L) } catch (_: InterruptedException) { return@Thread }
            }
            val pair = runCatching { NativeCustodyBridge(appContext).readPairForBackground() }.getOrNull() ?: return@Thread
            val body = JSONObject().put("request", JSONObject().put("name", "peer.resume").put("pair", pair)).toString()
            val answer = request("POST", "/api/core", body)
            android.util.Log.i("IinPublicNode", "peer.resume: ${answer?.optJSONObject("value")?.toString() ?: "no answer"}")
        }.start()
    }

    fun drainBlocking(): BackgroundDrainResult {
        if (!provision()) return BackgroundDrainResult()
        val response = request("POST", "/api/native/background-agent/drain", "{}") ?: return BackgroundDrainResult()
        val processed = mutableSetOf<String>()
        val unanswered = mutableSetOf<String>()
        val discarded = response.optJSONArray("discardedIds") ?: JSONArray()
        for (index in 0 until discarded.length()) {
            discarded.optString(index).takeIf { it.isNotBlank() }?.let(processed::add)
        }
        val events = response.optJSONArray("events") ?: return BackgroundDrainResult(processed)
        for (index in 0 until events.length()) {
            val event = events.optJSONObject(index) ?: continue
            val envelopeId = event.optString("envelopeId").takeIf { it.isNotBlank() } ?: continue
            val kind = event.optString("kind")
            if (kind != "incoming-talk" && kind != "talk-response") continue
            processed.add(envelopeId)
            if (kind == "incoming-talk" && (event.optJSONArray("answers")?.length() ?: 0) == 0) unanswered.add(envelopeId)
        }
        return BackgroundDrainResult(processed, unanswered)
    }

    fun eventsBlocking(): String {
        if (!provision()) return JSONObject().put("events", JSONArray()).toString()
        return request("GET", "/api/native/background-agent/events", null)?.toString()
            ?: JSONObject().put("events", JSONArray()).toString()
    }

    fun acknowledgeBlocking(idsJson: String): Boolean {
        val ids = runCatching { JSONArray(idsJson) }.getOrNull() ?: return false
        if (!provision()) return false
        return request("POST", "/api/native/background-agent/events/ack", JSONObject().put("ids", ids).toString()) != null
    }

    fun statusBlocking(): String = if (!provision()) {
        JSONObject().put("provisioned", false).put("enabled", false).put("pendingEvents", 0).toString()
    } else {
        request("GET", "/api/native/background-agent/events", null)?.optJSONObject("status")?.toString()
            ?: JSONObject().put("provisioned", true).put("enabled", false).put("pendingEvents", 0).toString()
    }

    internal companion object {
        /**
         * A snapshot for the same user and key with a lower revision than the stored one is a
         * delayed write; storing it would roll back a newer policy, room or Off on next start.
         */
        fun isStaleSnapshot(stored: SnapshotKey?, next: SnapshotKey?): Boolean {
            if (stored?.revision == null || next?.revision == null) return false
            if (stored.userId != next.userId || stored.publicKey != next.publicKey) return false
            return next.revision < stored.revision
        }

        fun snapshotKey(json: JSONObject?): SnapshotKey? = json?.let {
            SnapshotKey(
                it.optString("userId"),
                it.optString("publicKey"),
                if (it.has("revision")) it.optLong("revision", -1L) else null,
            )
        }
    }

    private fun provision(): Boolean {
        val config = runCatching { store.read() }.getOrNull() ?: return false
        val pair = runCatching { NativeCustodyBridge(appContext).readPairForBackground() }.getOrNull() ?: return false
        val body = JSONObject().put("config", JSONObject(config)).put("pair", pair).toString()
        return request("POST", "/api/native/background-agent/provision", body) != null
    }

    private fun request(method: String, path: String, body: String?, timeoutMs: Int? = null): JSONObject? = try {
        val connection = URL("http://127.0.0.1:$port$path").openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = timeoutMs ?: 5_000
        connection.readTimeout = timeoutMs ?: 20_000
        connection.setRequestProperty("Authorization", "Bearer $token")
        try {
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            if (connection.responseCode !in 200..299) null
            else JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
        } finally {
            connection.disconnect()
        }
    } catch (_: Exception) {
        null
    }
}
