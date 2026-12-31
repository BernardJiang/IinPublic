package com.iinpublic.app

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * The embedded node's hands on the phone's radios (`src/node-app/native-radio-link.ts`). The node
 * decides when to look for people over Wi-Fi and Bluetooth, window or not; only this service can use
 * the radios. One waiting request brings the node's commands, another thread posts what the radios hear.
 */
internal class NodeRadioLink(
    private val port: Int,
    private val token: String,
    /** The radios' state now, without `at`. */
    private val snapshot: () -> JSONObject,
    private val execute: (name: String, args: JSONArray) -> Unit,
) {
    companion object {
        private const val WAIT_MS = 120_000
        private const val RETRY_MS = 1_000L
        private const val BATCH_MS = 250L
        private const val MAX_QUEUED = 500

        /** Which commands to run, in order; a node process that is new to us starts over. */
        internal fun toRun(seqs: List<Long>, sameProcess: Boolean, ack: Long): List<Long> =
            seqs.filter { !sameProcess || it > ack }.sorted()
    }

    private val reportCount = AtomicLong(0)
    private val heard = LinkedBlockingQueue<JSONObject>(MAX_QUEUED)
    @Volatile private var running = false
    @Volatile private var waiting: HttpURLConnection? = null

    fun start() {
        if (running) return
        running = true
        Thread({ takeCommands() }, "node-radio-commands").apply { isDaemon = true }.start()
        Thread({ postHeard() }, "node-radio-events").apply { isDaemon = true }.start()
    }

    fun stop() {
        running = false
        runCatching { waiting?.disconnect() }
        heard.offer(JSONObject())
    }

    /** Something a radio heard. Dropped when the node has not taken the last [MAX_QUEUED]. */
    fun event(name: String, detail: JSONObject) {
        heard.offer(JSONObject().put("name", name).put("detail", detail))
    }

    /** The radios' state changed: tell the node now, or `atOnce` without waiting for what else changes with it. */
    fun changed(atOnce: Boolean = false) { heard.offer(JSONObject().put("atOnce", atOnce)) }

    private fun takeCommands() {
        var epoch = ""
        var ack = 0L
        while (running) {
            val body = report().put("epoch", epoch).put("ack", ack).put("waitMs", WAIT_MS)
            val answer = post(body, WAIT_MS + 15_000, waits = true)
            if (answer == null) { pause(RETRY_MS); continue }
            val list = answer.optJSONArray("commands") ?: JSONArray()
            val commands = (0 until list.length()).mapNotNull { list.optJSONObject(it) }.associateBy { it.optLong("seq") }
            val sameProcess = answer.optString("epoch") == epoch
            for (seq in toRun(commands.keys.toList(), sameProcess, ack)) {
                val command = commands.getValue(seq)
                // A request for a fresh report is answered by the next loop's.
                if (command.optString("name") != "report") {
                    runCatching { execute(command.optString("name"), command.optJSONArray("args") ?: JSONArray()) }
                }
            }
            epoch = answer.optString("epoch")
            ack = maxOf(if (sameProcess) ack else 0L, commands.keys.maxOrNull() ?: 0L)
        }
    }

    private fun postHeard() {
        while (running) {
            val first = heard.poll(30, TimeUnit.SECONDS) ?: continue
            if (!first.optBoolean("atOnce")) pause(BATCH_MS)
            val batch = mutableListOf(first)
            heard.drainTo(batch)
            if (!running) return
            val events = JSONArray().apply { batch.filter { it.has("name") }.forEach { put(it) } }
            // Not retried: a phone nearby is heard again within seconds.
            post(report().put("events", events), 10_000, waits = false)
        }
    }

    private fun report(): JSONObject = synchronized(reportCount) {
        JSONObject().put("snapshot", snapshot().put("at", reportCount.incrementAndGet()))
    }

    private fun post(body: JSONObject, readTimeoutMs: Int, waits: Boolean): JSONObject? = try {
        val connection = URL("http://127.0.0.1:$port/api/native/radio").openConnection() as HttpURLConnection
        if (waits) waiting = connection
        try {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.connectTimeout = 5_000
            connection.readTimeout = readTimeoutMs
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.outputStream.use { it.write(body.toString().toByteArray()) }
            if (connection.responseCode != 200) null
            else JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
        } finally {
            if (waits) waiting = null
            connection.disconnect()
        }
    } catch (_: Exception) {
        null
    }

    private fun pause(ms: Long) { try { Thread.sleep(ms) } catch (_: InterruptedException) { /* stopping */ } }
}
