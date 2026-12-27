package com.iinpublic.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Follows where the phone is, also while no window shows the app. The node decides when (`followLocation`,
 * `src/node-app/peer-host-service.ts`) and what a move means; this only listens, as cheaply as it can:
 * Android's network/fused fixes every two minutes, one GPS look when those do not answer, and for the
 * daily track one short look a minute while the phone is moving. Never steady GPS: Huawei counts it as
 * 70 mA, tells the user to stop the app, and stopped it by itself after nine minutes (BUG-20).
 *
 * What wakes a sleeping phone for a look: on battery Android gives an app not opened for a while ten alarms
 * an hour (none are counted on a cable), so the minute alarm alone leaves gaps of up to an hour. The motion
 * sensor has no such limit and is silent while the phone lies still. It only makes [check] run.
 */
internal class LocationFollower(private val context: Context, private val onFix: () -> Unit) {
    companion object {
        const val OFF = ""
        const val PLACES = "places"
        const val TRACK = "track"
        private const val FUSED = "fused"
        private const val TAG = "IinPublicLocation"
        private const val STEP_MS = 120_000L
        private const val PASSIVE_STEP_MS = 10_000L
        private const val TRACK_STEP_M = 25f
        private const val GPS_LOOK_MS = 30_000L
        private const val GOOD_FIX_M = 35f
        private const val CHECK_MS = 60_000L
        /** The minute alarm and the timer both ask; a little under a minute lets either one through once. */
        private const val TRACK_LOOK_MS = 50_000L
        private const val STILL_MS = 5 * 60_000L
        private const val MOVED_M = 50f
        private const val REPEAT_MS = 15 * 60_000L
        private const val MAX_ACCURACY_M = 500f

        /** Tell the node about a fix: the first, a move, and now and then that I am still here. */
        internal fun worthTelling(movedM: Float?, sinceToldMs: Long, track: Boolean): Boolean =
            movedM == null || movedM >= (if (track) TRACK_STEP_M else MOVED_M) || sinceToldMs >= REPEAT_MS

        /** How long without a good fix before GPS looks by itself; longer each time it finds nothing. */
        internal fun gpsLookAfterMs(misses: Int): Long = 5 * 60_000L shl misses.coerceIn(0, 3)

        /**
         * Is it time to look with GPS: once a minute on the way (less often while GPS finds nothing, as in a building),
         * else only when nothing else answers.
         */
        internal fun lookDue(travelling: Boolean, sinceLookMs: Long, sinceHeardMs: Long, misses: Int, gpsMisses: Int = 0): Boolean =
            (travelling && sinceLookMs >= TRACK_LOOK_MS * (1 + gpsMisses.coerceIn(0, 4))) || sinceHeardMs >= gpsLookAfterMs(misses)

        /** When to check again: at the end of a look going on, else a minute after the last one began. */
        internal fun nextCheckMs(lookingForMs: Long?, sinceLookMs: Long): Long =
            if (lookingForMs != null) maxOf(0L, GPS_LOOK_MS - lookingForMs)
            else if (sinceLookMs < CHECK_MS) maxOf(1_000L, CHECK_MS - sinceLookMs) else CHECK_MS

        /** Far enough from where the last move ended, and not only a less exact fix of the same spot. */
        internal fun movedOn(distanceM: Float, accuracyM: Float): Boolean = distanceM >= maxOf(MOVED_M, accuracyM)

        /** "All the time" exists since Android 10; before that the location permission covers it. */
        fun allowedInBackground(context: Context): Boolean = NativeLocation.granted(context) &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || ContextCompat.checkSelfPermission(
                context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED)
    }

    /** What the node asked for (also when Android does not allow it). */
    @Volatile var mode = OFF
        private set
    /** The newest fix, as the node reads it. */
    @Volatile var latest: JSONObject? = null
        private set

    private val handler = Handler(Looper.getMainLooper())
    private val manager = context.getSystemService(LocationManager::class.java)
    private var told: Location? = null
    private var toldAt = 0L
    private var heardAt = 0L
    /** Where the last move ended. Not `told`: a walker is told every 25 m and would never get 50 m from it. */
    private var restedAt: Location? = null
    private var movedAt = 0L
    private var misses = 0
    /** Looks in a row that GPS did not answer; other fixes do not count here. */
    private var gpsMisses = 0
    /** When the GPS look going on began; 0 = GPS is off. */
    private var lookingSince = 0L
    private var lookedAt = -TRACK_LOOK_MS
    /** The best inexact fix of this look. */
    private var rough: Location? = null
    private val awake = context.getSystemService(PowerManager::class.java)
        ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "IinPublic:location-look")?.apply { setReferenceCounted(false) }

    private val sensors = context.getSystemService(SensorManager::class.java)
    private val motion: Sensor? = sensors?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
    /** Wakes the phone when it is carried, once each time it is armed. */
    private val carried = object : TriggerEventListener() {
        override fun onTrigger(event: TriggerEvent?) {
            if (mode != TRACK) return
            checkNow("motion")
            armMotion()
        }
    }

    private abstract class Listener : LocationListener {
        // Android 10 and older call these on every listener.
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
    }
    private val steady = object : Listener() {
        override fun onLocationChanged(location: Location) {
            // "Passive" repeats my own GPS look too: that one is judged below.
            if (lookingSince == 0L || location.provider != LocationManager.GPS_PROVIDER) heard(location)
            checkNow("fix") // the phone is awake for this fix: a look that is due need not wait for an alarm
        }
    }
    private val gps = object : Listener() {
        override fun onLocationChanged(location: Location) {
            if (lookingSince == 0L) return
            // The first fix after a pause can be a street off; a few seconds later it is good.
            if (location.hasAccuracy() && location.accuracy > GOOD_FIX_M) {
                if (rough.let { it == null || location.accuracy < it.accuracy }) rough = location
                return
            }
            Log.i(TAG, "look answered after ${(SystemClock.elapsedRealtime() - lookingSince) / 1000} s, ${location.accuracy.toInt()} m")
            stopGps()
            gpsMisses = 0
            heard(location)
        }
    }

    fun follow(wanted: String) {
        val next = if (wanted == PLACES || wanted == TRACK) wanted else OFF
        mode = next
        handler.post { apply(next) }
    }

    private fun apply(next: String) {
        if (next != mode) return // a newer request is on its way
        stopListening()
        // With "only while using the app", Android itself answers only while the window is open.
        if (next == OFF || !NativeLocation.granted(context)) return
        val now = SystemClock.elapsedRealtime()
        heardAt = now
        movedAt = now
        lookedAt = now - TRACK_LOOK_MS
        misses = 0
        gpsMisses = 0
        newestKnown()?.let(::heard)
        val providers = manager?.allProviders.orEmpty()
        // Passive costs nothing: it only repeats what other apps asked for.
        for (provider in listOf(FUSED, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)) {
            if (provider in providers) listen(provider, if (provider == LocationManager.PASSIVE_PROVIDER) PASSIVE_STEP_MS else STEP_MS, 0f, steady)
        }
        if (next == TRACK) armMotion()
        handler.post(check)
    }

    private fun armMotion() {
        motion?.let { sensor -> runCatching { sensors?.requestTriggerSensor(carried, sensor) } }
    }

    private fun stopListening() {
        handler.removeCallbacks(check)
        motion?.let { sensor -> runCatching { sensors?.cancelTriggerSensor(carried, sensor) } }
        runCatching { manager?.removeUpdates(steady) }
        stopGps()
    }

    /** The service's minute alarm: a sleeping phone does not run the timer below on time. */
    fun wake() {
        NativeLocation.giveUp(context)
        handler.post { checkNow("alarm") }
    }

    /** What woke the phone for the look that may follow; for the log only. */
    private var wokenBy = "timer"

    private fun checkNow(by: String) {
        if (mode == OFF) return
        wokenBy = by
        check.run()
        wokenBy = "timer"
    }

    private val check = object : Runnable {
        override fun run() {
            handler.removeCallbacks(this)
            val now = SystemClock.elapsedRealtime()
            if (lookingSince != 0L) {
                if (now - lookingSince >= GPS_LOOK_MS) {
                    val best = rough
                    Log.i(TAG, "look ended, ${best?.accuracy?.toInt()?.let { "$it m" } ?: "nothing found"}")
                    stopGps()
                    if (best != null) heard(best) else {
                        misses += 1
                        gpsMisses += 1
                        heardAt = now // wait anew before the next look
                    }
                }
            } else if (lookDue(mode == TRACK && now - movedAt < STILL_MS, now - lookedAt, now - heardAt, misses, gpsMisses)) startGps(now)
            handler.postDelayed(this, nextCheckMs(if (lookingSince != 0L) now - lookingSince else null, now - lookedAt))
        }
    }

    private fun heard(location: Location) {
        // A network fix can be kilometres off. With only "approximate" allowed that is all there is.
        if (NativeLocation.precise(context) && location.hasAccuracy() && location.accuracy > MAX_ACCURACY_M) return
        val previous = told
        if (previous != null && location.time <= previous.time) return
        val now = SystemClock.elapsedRealtime()
        heardAt = now
        misses = 0
        val moved = previous?.distanceTo(location)
        val rested = restedAt
        if (rested == null) restedAt = location
        else if (movedOn(rested.distanceTo(location), location.accuracy)) {
            restedAt = location
            movedAt = now
        }
        if (!worthTelling(moved, now - toldAt, mode == TRACK)) return
        told = location
        toldAt = now
        latest = NativeLocation.json(location)
        onFix()
    }

    private fun startGps(now: Long) {
        if (LocationManager.GPS_PROVIDER !in manager?.allProviders.orEmpty()) return
        awake?.acquire(GPS_LOOK_MS + 2_000L)
        Log.i(TAG, "look by $wokenBy, ${(now - lookedAt) / 1000} s after the last")
        lookingSince = now
        lookedAt = now
        listen(LocationManager.GPS_PROVIDER, 0L, 0f, gps)
    }

    private fun stopGps() {
        rough = null
        if (lookingSince == 0L) return
        lookingSince = 0L
        runCatching { manager?.removeUpdates(gps) }
        if (awake?.isHeld == true) awake.release()
    }

    @SuppressLint("MissingPermission")
    private fun listen(provider: String, everyMs: Long, everyM: Float, listener: LocationListener) {
        runCatching { manager?.requestLocationUpdates(provider, everyMs, everyM, listener, Looper.getMainLooper()) }
    }

    @SuppressLint("MissingPermission")
    private fun newestKnown(): Location? = manager?.getProviders(true).orEmpty()
        .mapNotNull { provider -> runCatching { manager?.getLastKnownLocation(provider) }.getOrNull() }
        .maxByOrNull { it.time }
}
