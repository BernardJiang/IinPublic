package com.iinpublic.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Follows where the phone is, also while no window shows the app. The node decides when (`followLocation`,
 * `src/node-app/peer-host-service.ts`) and what a move means; this only listens, as cheaply as it can:
 * Android's network/fused fixes every two minutes, one GPS look when those do not answer, and steady
 * GPS only for the daily track and only while the phone is moving.
 */
internal class LocationFollower(private val context: Context, private val onFix: () -> Unit) {
    companion object {
        const val OFF = ""
        const val PLACES = "places"
        const val TRACK = "track"
        private const val FUSED = "fused"
        private const val STEP_MS = 120_000L
        private const val TRACK_STEP_MS = 10_000L
        private const val TRACK_STEP_M = 25f
        private const val GPS_LOOK_MS = 30_000L
        private const val CHECK_MS = 60_000L
        private const val STILL_MS = 5 * 60_000L
        private const val MOVED_M = 50f
        private const val REPEAT_MS = 15 * 60_000L
        private const val MAX_ACCURACY_M = 500f

        /** Tell the node about a fix: the first, a move, and now and then that I am still here. */
        internal fun worthTelling(movedM: Float?, sinceToldMs: Long, track: Boolean): Boolean =
            movedM == null || movedM >= (if (track) TRACK_STEP_M else MOVED_M) || sinceToldMs >= REPEAT_MS

        /** How long without a good fix before GPS looks by itself; longer each time it finds nothing. */
        internal fun gpsLookAfterMs(misses: Int): Long = 5 * 60_000L shl misses.coerceIn(0, 3)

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
    private var movedAt = 0L
    private var misses = 0
    private var gpsOn = false
    private var lookingSince = 0L

    private open inner class Listener : LocationListener {
        override fun onLocationChanged(location: Location) = heard(location)
        // Android 10 and older call these on every listener.
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
    }
    private val steady = Listener()
    private val gps = Listener()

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
        misses = 0
        newestKnown()?.let(::heard)
        val providers = manager?.allProviders.orEmpty()
        // Passive costs nothing: it only repeats what other apps asked for.
        for (provider in listOf(FUSED, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)) {
            if (provider in providers) listen(provider, if (provider == LocationManager.PASSIVE_PROVIDER) TRACK_STEP_MS else STEP_MS, 0f, steady)
        }
        handler.post(check)
    }

    private fun stopListening() {
        handler.removeCallbacks(check)
        runCatching { manager?.removeUpdates(steady) }
        stopGps()
    }

    private val check = object : Runnable {
        override fun run() {
            val now = SystemClock.elapsedRealtime()
            val travelling = mode == TRACK && now - movedAt < STILL_MS
            when {
                travelling -> if (!gpsOn || lookingSince != 0L) startGps(TRACK_STEP_MS, TRACK_STEP_M)
                lookingSince != 0L -> if (now - lookingSince >= GPS_LOOK_MS) {
                    stopGps()
                    misses += 1
                    heardAt = now // wait anew before the next look
                }
                gpsOn -> stopGps()
                now - heardAt >= gpsLookAfterMs(misses) -> {
                    startGps(0L, 0f)
                    lookingSince = now
                }
            }
            handler.postDelayed(this, if (lookingSince != 0L) GPS_LOOK_MS else CHECK_MS)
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
        if (lookingSince != 0L) stopGps()
        val moved = previous?.distanceTo(location)
        if (moved != null && moved >= maxOf(MOVED_M, location.accuracy)) movedAt = now
        if (!worthTelling(moved, now - toldAt, mode == TRACK)) return
        told = location
        toldAt = now
        latest = NativeLocation.json(location)
        onFix()
    }

    private fun startGps(everyMs: Long, everyM: Float) {
        stopGps()
        if (LocationManager.GPS_PROVIDER in manager?.allProviders.orEmpty()) {
            listen(LocationManager.GPS_PROVIDER, everyMs, everyM, gps)
            gpsOn = true
        }
    }

    private fun stopGps() {
        lookingSince = 0L
        if (!gpsOn) return
        gpsOn = false
        runCatching { manager?.removeUpdates(gps) }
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
