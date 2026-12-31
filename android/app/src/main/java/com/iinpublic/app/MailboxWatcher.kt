package com.iinpublic.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

/**
 * OPEN-38: receive while the phone sleeps. Android 12+ freezes the WebView page while dozing,
 * so the page's mesh can't take delivery — senders then fall back to the encrypted mailbox. This
 * runs inside the always-on foreground service and polls the embedded node's own
 * `GET /api/mailbox/<user>` (which already merges this phone's local envelopes with the hub's).
 * It only reads envelope ids — never ciphertext, sender, or kind — and, while the app is not in
 * the foreground, posts one "new activity" notification for ids it hasn't seen. Opening the app
 * lets the page drain the mailbox exactly as it already does on wake.
 *
 * Scheduling: a Handler delay counts only awake time and network is suspended in Doze, so each
 * poll is an idle-allowed alarm (`setAndAllowWhileIdle`, no exact-alarm permission needed) that
 * Android delivers in Doze maintenance windows together with a brief network grant; the poll holds
 * a short partial wake lock. In Doze that means minutes of latency — the platform's limit without a
 * push service.
 *
 * OPEN-44: some vendor power layers (C10 tablet, Allwinner `powerguru`) withhold even idle-allowed
 * alarms while the screen is off. Incoming network data still wakes such a device, so a second path
 * keeps one long-poll open: `GET /api/mailbox/<user>/wait` on the embedded node, which forwards it
 * to the hub. The response (ids only) arrives the moment a sender posts an envelope — a wake ping
 * included — or at the server timeout, and the loop immediately re-asks. No device timer is needed
 * for the happy path; alarms remain the fallback.
 */
internal class MailboxWatcher(
    private val context: Context,
    private val port: Int,
    private val nodeToken: String,
    private val processBackground: () -> BackgroundDrainResult = { BackgroundDrainResult() },
) {
    companion object {
        private const val PREFS = "iinpublic_mailbox_watch"
        private const val RECIPIENT_PREF = "recipient"
        private const val SEEN_PREF = "seen_ids"
        private const val CHANNEL_ID = "iinpublic_activity"
        private const val NOTIF_ID = 2
        internal const val POLL_INTERVAL_MS = 60_000L
        internal const val ACTION_POLL = "com.iinpublic.app.MAILBOX_POLL"
        private const val TAG = "IinPublicMailbox"
        private const val WAKE_LOCK_MS = 20_000L
        private const val MAX_SEEN = 500
        private const val LATEST_PREF = "latest"
        /** While the node has an open line to the hub, mail comes over it: the alarm only makes sure. */
        private const val LINE_POLL_INTERVAL_MS = 10 * 60_000L
        private const val LINE_HEADER = "X-IinPublic-Hub-Line"
        private const val WAIT_TIMEOUT_MS = 4 * 60_000L
        /** For mail the node keeps the time at the hub itself (`hub-line.ts`); this is only between the two of us. */
        private const val MAIL_WAIT_TIMEOUT_MS = 60 * 60_000L
        private const val WAIT_RETRY_MIN_MS = 5_000L
        private const val WAIT_RETRY_MAX_MS = 5 * 60_000L
        private const val WAITING_NOTIFIED_PREF = "waiting_notified_at"
        private const val WAITING_NOTIF_ID = 5
        private const val MATCHED_NOTIFIED_PREF = "matched_notified_at"
        private const val MATCH_NOTIF_ID = 6

        /** What the node kept for the user while no window was open: questions, and matches made. */
        internal data class Waiting(
            val count: Int, val latestAt: Long, val matches: Int, val matchedAt: Long,
            /** JSON for the page: who matched last, on which Talk, how many people. */
            val lastMatch: String? = null,
        )

        /** The node's `GET /api/peer/waiting`; null for a malformed body. */
        private fun parseWaiting(body: String): Waiting? = try {
            val json = JSONObject(body)
            Waiting(
                json.optInt("count", 0), json.optLong("latestAt", 0L), json.optInt("matches", 0), json.optLong("matchedAt", 0L),
                json.optJSONObject("lastMatch")?.toString(),
            )
        } catch (_: Exception) {
            null
        }

        /** The match alert's title, its only words: one alert however many people matched (pure, unit-tested). */
        internal fun matchText(matches: Int, zh: Boolean): String =
            if (zh) "$matches 个新匹配"
            else if (matches == 1) "New match"
            else "$matches new matches"

        /**
         * A question the node kept for the user arrived since the last notification (pure, unit-tested).
         * While Android would not show it (`allowed`), it stays unannounced: said once it is allowed.
         */
        internal fun shouldNotifyWaiting(count: Int, latestAt: Long, notifiedAt: Long, allowed: Boolean = true): Boolean =
            allowed && count > 0 && latestAt > notifiedAt

        /** Notifications are on for the app, and for this channel once it exists. */
        internal fun canNotify(context: Context): Boolean {
            val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (!mgr.areNotificationsEnabled()) return false
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                mgr.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
        }

        /** `{ changed, ids, latest }` from the long-poll; null for a malformed body. */
        internal fun parseWaitResponse(body: String): Triple<Boolean, List<String>, String>? = try {
            val json = JSONObject(body)
            val ids = json.optJSONArray("ids")
            Triple(
                json.optBoolean("changed", false),
                if (ids == null) emptyList() else (0 until ids.length()).mapNotNull { ids.optString(it).takeIf { id -> id.isNotBlank() } },
                json.optString("latest", ""),
            )
        } catch (_: Exception) {
            null
        }

        /** When the next alarm is due (pure, unit-tested). */
        internal fun nextPoll(lineUp: Boolean): Long = if (lineUp) LINE_POLL_INTERVAL_MS else POLL_INTERVAL_MS

        /** Failure backoff for the long-poll loop (pure, unit-tested). */
        internal fun nextWaitRetry(previousMs: Long): Long =
            (previousMs * 2).coerceIn(WAIT_RETRY_MIN_MS, WAIT_RETRY_MAX_MS)

        /** Envelope ids present now that were not present at the last poll (pure, unit-tested). */
        internal fun newIds(current: Collection<String>, seen: Collection<String>): Set<String> =
            current.toSet() - seen.toSet()

        /** Ids worth remembering: what still exists now (drained ones fall away), bounded. */
        internal fun nextSeen(current: Collection<String>): Set<String> = current.toSet().take(MAX_SEEN).toSet()

        /** Recognized automatic answers and responses are not unanswered-question alerts. */
        internal fun notificationCount(fresh: Set<String>, processed: BackgroundDrainResult): Int =
            ((fresh - processed.processedIds) + processed.unansweredIds).size

        /**
         * Posts (or replaces) the single "new activity" notification. Shared by the mailbox poll
         * (page frozen) and the page itself (alive but hidden) so the user sees one entry.
         */
        internal fun postActivityNotification(context: Context, text: String, id: Int = NOTIF_ID, openMatch: String? = null) {
            val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val zh = AppLanguage.isChinese(context)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                mgr.createNotificationChannel(
                    NotificationChannel(CHANNEL_ID, if (zh) "新动态" else "New activity", NotificationManager.IMPORTANCE_DEFAULT)
                )
            }
            val open = PendingIntent.getActivity(
                context,
                id, // one per alert: a shared one would give them all the last match
                Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
                    .putExtra(MainActivity.OPEN_MATCH_EXTRA, openMatch),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                Notification.Builder(context, CHANNEL_ID) else Notification.Builder(context)
            val notification = builder
                .setContentTitle(if (id == MATCH_NOTIF_ID) text else "IinPublic")
                .setContentText(if (id == MATCH_NOTIF_ID) null else text.take(200))
                .setSmallIcon(R.drawable.ic_notification)
                .setContentIntent(open)
                // A group of its own: Android puts ungrouped notifications of one app together (from
                // two on), and a tap on that group just starts the app, without the match.
                .setGroup("iinpublic_alert_$id")
                .setAutoCancel(true)
                // Many matches in a row: the first makes a sound, the rest only raise the number shown.
                .setOnlyAlertOnce(id == MATCH_NOTIF_ID)
                .build()
            try {
                mgr.notify(id, notification)
            } catch (_: SecurityException) {
                // POST_NOTIFICATIONS not granted (Android 13+): the page still shows it on open.
            }
        }

        /** An alert goes: the app is open, or nothing waits for the user any more. */
        internal fun clearWaitingNotification(context: Context, questions: Boolean = true, matches: Boolean = true) {
            val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (questions) mgr.cancel(WAITING_NOTIF_ID)
            if (matches) mgr.cancel(MATCH_NOTIF_ID)
        }

        /** Envelope ids from a `GET /api/mailbox/<id>` body; malformed input yields none. */
        internal fun parseEnvelopeIds(body: String): List<String> = try {
            val envelopes = JSONObject(body).optJSONArray("envelopes")
            if (envelopes == null) emptyList() else (0 until envelopes.length())
                .mapNotNull { envelopes.optJSONObject(it)?.optString("id")?.takeIf { id -> id.isNotBlank() } }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val io = Executors.newSingleThreadExecutor()
    private val waiter = Executors.newSingleThreadExecutor()
    private val questionWaiter = Executors.newSingleThreadExecutor()
    @Volatile private var questionConnection: HttpURLConnection? = null
    @Volatile private var mailConnection: HttpURLConnection? = null
    @Volatile private var lineUp = false
    @Volatile private var running = false
    @Volatile private var waitLoopStarted = false

    fun setRecipient(userId: String) {
        val clean = userId.trim().take(128)
        if (clean == prefs.getString(RECIPIENT_PREF, "")) return
        // A different identity on this install: forget the old one's seen ids.
        prefs.edit().putString(RECIPIENT_PREF, clean).remove(SEEN_PREF).remove(LATEST_PREF).apply()
        mailConnection?.disconnect() // the wait was for the other identity
    }

    fun start() {
        if (running) return
        running = true
        scheduleNext()
        questionWaiter.execute { waitForQuestions() }
        if (!waitLoopStarted) {
            waitLoopStarted = true
            waiter.execute { waitLoop() }
        }
    }

    fun stop() {
        running = false
        alarmManager().cancel(pollIntent())
        questionConnection?.disconnect()
        mailConnection?.disconnect()
        questionWaiter.shutdownNow()
    }

    /** One alarm-driven poll: keep the CPU up while it runs, then schedule the next one. */
    fun pollFromAlarm(onDone: () -> Unit) {
        val wakeLock = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "IinPublic:mailbox-poll")
        wakeLock.acquire(WAKE_LOCK_MS)
        io.execute {
            try {
                pollOnce()
            } finally {
                if (wakeLock.isHeld) wakeLock.release()
                if (running) scheduleNext()
                onDone()
            }
        }
    }

    private fun alarmManager() = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

    private fun pollIntent(): PendingIntent = PendingIntent.getBroadcast(
        context,
        4,
        Intent(context, MailboxPollReceiver::class.java).setAction(ACTION_POLL),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun scheduleNext() {
        alarmManager().setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + nextPoll(lineUp),
            pollIntent(),
        )
    }

    private fun pollOnce() {
        if (DeviceBackup.hasMoved(context)) return
        // Graph Talks reach the node over the mesh, not the mailbox: ask it what waits for the user.
        if (!MainActivity.isInForeground) checkWaitingQuestions()
        val recipient = prefs.getString(RECIPIENT_PREF, "").orEmpty()
        if (recipient.isBlank()) return
        lineUp = false
        val ids = fetchEnvelopeIds(recipient)
        if (ids == null) {
            Log.i(TAG, "poll: mailbox unreachable")
            return
        }
        val seen = prefs.getStringSet(SEEN_PREF, emptySet()).orEmpty()
        val fresh = newIds(ids, seen)
        val processed = if (ids.isNotEmpty() && !MainActivity.isInForeground) processBackground() else BackgroundDrainResult()
        prefs.edit().putStringSet(SEEN_PREF, nextSeen(ids)).apply()
        Log.i(TAG, "poll: ${ids.size} envelope(s), ${fresh.size} new, foreground=${MainActivity.isInForeground}")
        // In the foreground the page is live and handles everything itself.
        if (MainActivity.isInForeground) return
        val count = notificationCount(fresh, processed)
        if (count > 0) notifyNewActivity(count)
    }

    /** OPEN-44: network-driven wake path; see the class comment. */
    private fun waitLoop() {
        var retryMs = 0L
        while (running) {
            val recipient = if (DeviceBackup.hasMoved(context)) "" else prefs.getString(RECIPIENT_PREF, "").orEmpty()
            val result = if (recipient.isBlank()) null else waitOnce(recipient, prefs.getString(LATEST_PREF, "").orEmpty())
            if (result == null) {
                retryMs = nextWaitRetry(retryMs)
                try { Thread.sleep(retryMs) } catch (_: InterruptedException) { return }
                continue
            }
            retryMs = 0L
            val (changed, _, latest) = result
            if (latest.isNotBlank()) prefs.edit().putString(LATEST_PREF, latest).apply()
            if (changed) {
                // A live page drains now; its own timer only polls slowly (OPEN-73).
                MainActivity.notifyMailboxChanged()
                // The network interrupt woke the CPU; keep it up while the poll posts the notification.
                val wakeLock = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "IinPublic:mailbox-wait")
                wakeLock.acquire(WAKE_LOCK_MS)
                io.execute {
                    try { pollOnce() } finally { if (wakeLock.isHeld) wakeLock.release() }
                }
            }
        }
        waitLoopStarted = false
    }

    private fun waitOnce(recipient: String, since: String): Triple<Boolean, List<String>, String>? = try {
        val path = URLEncoder.encode(recipient, "UTF-8").replace("+", "%20")
        val query = "since=" + URLEncoder.encode(since, "UTF-8") + "&timeoutMs=$MAIL_WAIT_TIMEOUT_MS"
        val conn = URL("http://127.0.0.1:$port/api/mailbox/$path/wait?$query").openConnection() as HttpURLConnection
        conn.setRequestProperty("Authorization", "Bearer $nodeToken")
        conn.connectTimeout = 5_000
        conn.readTimeout = (MAIL_WAIT_TIMEOUT_MS + 30_000L).toInt()
        mailConnection = conn
        try {
            if (conn.responseCode != 200) null
            else parseWaitResponse(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            mailConnection = null
            conn.disconnect()
        }
    } catch (_: Exception) {
        null
    }

    private fun fetchEnvelopeIds(recipient: String): List<String>? = try {
        val path = URLEncoder.encode(recipient, "UTF-8").replace("+", "%20")
        val conn = URL("http://127.0.0.1:$port/api/mailbox/$path").openConnection() as HttpURLConnection
        conn.setRequestProperty("Authorization", "Bearer $nodeToken")
        conn.connectTimeout = 5_000
        conn.readTimeout = 10_000
        try {
            if (conn.responseCode != 200) null
            else {
                lineUp = conn.getHeaderField(LINE_HEADER) == "up"
                parseEnvelopeIds(conn.inputStream.bufferedReader().use { it.readText() })
            }
        } finally {
            conn.disconnect()
        }
    } catch (_: Exception) {
        null
    }

    /** Talks the node kept for the user (its chatbot could not answer) while no window was open. */
    private fun checkWaitingQuestions() {
        val waiting = try {
            val conn = URL("http://127.0.0.1:$port/api/peer/waiting").openConnection() as HttpURLConnection
            conn.setRequestProperty("Authorization", "Bearer $nodeToken")
            conn.connectTimeout = 5_000
            conn.readTimeout = 10_000
            try {
                if (conn.responseCode != 200) return
                parseWaiting(conn.inputStream.bufferedReader().use { it.readText() }) ?: return
            } finally {
                conn.disconnect()
            }
        } catch (_: Exception) {
            return
        }
        notifyWaiting(waiting)
    }

    private fun waitForQuestions() {
        while (running) {
            val since = prefs.getLong(WAITING_NOTIFIED_PREF, 0L)
            val matchedSince = prefs.getLong(MATCHED_NOTIFIED_PREF, 0L)
            val answer = try {
                val conn = URL("http://127.0.0.1:$port/api/peer/waiting?since=$since&matchedSince=$matchedSince&waitMs=$WAIT_TIMEOUT_MS")
                    .openConnection() as HttpURLConnection
                questionConnection = conn
                conn.connectTimeout = 5_000
                conn.readTimeout = (WAIT_TIMEOUT_MS + 15_000L).toInt()
                conn.setRequestProperty("Authorization", "Bearer $nodeToken")
                try {
                    if (!running || conn.responseCode != 200) null
                    else parseWaiting(conn.inputStream.bufferedReader().use { it.readText() })
                } finally {
                    questionConnection = null
                    conn.disconnect()
                }
            } catch (_: Exception) { null }
            if (!running) break
            if (answer != null) notifyWaiting(answer)
            // Still unannounced (the app is open, or notifications are off): the node would answer
            // the next wait at once, so pause; with notifications off, for as long as the poll does.
            val unannounced = answer != null && (answer.latestAt > prefs.getLong(WAITING_NOTIFIED_PREF, 0L)
                || answer.matchedAt > prefs.getLong(MATCHED_NOTIFIED_PREF, 0L))
            if (answer == null || unannounced) {
                val pauseMs = if (unannounced && !MainActivity.isInForeground) POLL_INTERVAL_MS else WAIT_RETRY_MIN_MS
                try { Thread.sleep(pauseMs) } catch (_: InterruptedException) { break }
            }
        }
    }

    @Synchronized private fun notifyWaiting(waiting: Waiting) {
        clearWaitingNotification(context, questions = waiting.count == 0, matches = waiting.matches == 0)
        notifyWaitingQuestion(waiting.count, waiting.latestAt)
        if (MainActivity.isInForeground
            || !shouldNotifyWaiting(waiting.matches, waiting.matchedAt, prefs.getLong(MATCHED_NOTIFIED_PREF, 0L), canNotify(context))) return
        prefs.edit().putLong(MATCHED_NOTIFIED_PREF, waiting.matchedAt).apply()
        Log.i(TAG, "matched: ${waiting.matches} match(es) while closed")
        postActivityNotification(context, matchText(waiting.matches, AppLanguage.isChinese(context)), MATCH_NOTIF_ID, waiting.lastMatch)
    }

    private fun notifyWaitingQuestion(count: Int, latestAt: Long) {
        if (MainActivity.isInForeground || !shouldNotifyWaiting(count, latestAt, prefs.getLong(WAITING_NOTIFIED_PREF, 0L), canNotify(context))) return
        prefs.edit().putLong(WAITING_NOTIFIED_PREF, latestAt).apply()
        Log.i(TAG, "waiting: $count question(s) need the user")
        val zh = AppLanguage.isChinese(context)
        postActivityNotification(
            context,
            if (zh) "有 $count 个问题等你回答 — 打开 IinPublic"
            else if (count == 1) "A question needs your answer — open IinPublic"
            else "$count questions need your answer — open IinPublic",
            WAITING_NOTIF_ID,
        )
    }

    private fun notifyNewActivity(count: Int) {
        val zh = AppLanguage.isChinese(context)
        postActivityNotification(
            context,
            if (zh) "你有 $count 条新动态 — 打开 IinPublic 查看"
            else if (count == 1) "You have new activity — open IinPublic to see it"
            else "You have $count new items — open IinPublic to see them",
        )
    }
}

/** Receives the idle-allowed poll alarm and runs it on the live service's watcher. */
class MailboxPollReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != MailboxWatcher.ACTION_POLL) return
        NodeForegroundService.locationFollowerOrNull()?.wake()
        val watcher = NodeForegroundService.mailboxWatcherOrNull() ?: return
        val pending = goAsync()
        watcher.pollFromAlarm { pending.finish() }
    }
}
