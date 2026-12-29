package com.iinpublic.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

/**
 * Android's own location, for when the WebView's `navigator.geolocation` never answers. The WebView
 * asks Google Play services' fused provider; on the Huawei P30 that call timed out every time while
 * the platform GPS had a 5 m fix (found 2026-10-20), so the page stayed at a random Traveler point.
 * This reads the platform providers directly: the newest last-known fix, and one fresh GPS/network
 * update so the next read is current. Coordinates go only to the page, which blurs them itself.
 */
internal object NativeLocation {
    fun granted(context: Context): Boolean = listOf(
        Manifest.permission.ACCESS_FINE_LOCATION,
        Manifest.permission.ACCESS_COARSE_LOCATION,
    ).any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

    /** The user allowed the precise location, not only the approximate one. */
    fun precise(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** This device has a GPS receiver and it is switched on (not a tablet that only knows its Wi-Fi, nor Android 7's "battery saving"). */
    fun hasGps(context: Context): Boolean =
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS) && runCatching {
            context.getSystemService(LocationManager::class.java)?.isProviderEnabled(LocationManager.GPS_PROVIDER) == true
        }.getOrDefault(false)

    /** `{latitude, longitude, accuracy, timeMs}` of the newest fix any provider holds, or null. */
    @SuppressLint("MissingPermission")
    fun lastFix(context: Context): JSONObject? {
        if (!granted(context)) return null
        val manager = context.getSystemService(LocationManager::class.java) ?: return null
        val best = manager.getProviders(true).mapNotNull { provider ->
            try { manager.getLastKnownLocation(provider) } catch (_: Exception) { null }
        }.maxByOrNull { it.time } ?: return null
        return json(best)
    }

    fun json(fix: Location): JSONObject = JSONObject()
        .put("latitude", fix.latitude)
        .put("longitude", fix.longitude)
        .put("accuracy", if (fix.hasAccuracy()) fix.accuracy.toDouble() else 1000.0)
        .put("timeMs", fix.time)

    private const val FRESH_MS = 30_000L
    /** Questions no provider has answered yet, and since when (Android 10 and older). */
    private val waiting = ConcurrentHashMap<LocationListener, Long>()

    /**
     * Withdraw what got no answer in time. Before Android 11 such a question has no end of its own: indoors, where GPS
     * finds nothing, it kept the GPS chip on for hours, also with the app closed (BUG-22).
     */
    fun giveUp(context: Context) {
        val manager = context.getSystemService(LocationManager::class.java) ?: return
        val now = SystemClock.elapsedRealtime()
        for ((listener, since) in waiting) if (now - since >= FRESH_MS) {
            waiting.remove(listener)
            runCatching { manager.removeUpdates(listener) }
        }
    }

    /** Ask the enabled GPS and network providers for one fresh fix (answered into lastFix). */
    @SuppressLint("MissingPermission")
    fun requestFresh(context: Context) {
        if (!granted(context)) return
        val manager = context.getSystemService(LocationManager::class.java) ?: return
        for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
            try {
                if (!manager.isProviderEnabled(provider)) continue
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    manager.getCurrentLocation(provider, null, ContextCompat.getMainExecutor(context)) { _: Location? -> }
                } else {
                    val listener = object : LocationListener {
                        override fun onLocationChanged(location: Location) {
                            waiting.remove(this)
                            // Android forgets an answered question; Huawei's Android 7 keeps it on its list for a source of its own.
                            runCatching { manager.removeUpdates(this) }
                        }
                        @Deprecated("Deprecated in Java")
                        override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
                        override fun onProviderEnabled(provider: String) {}
                        override fun onProviderDisabled(provider: String) {}
                    }
                    waiting[listener] = SystemClock.elapsedRealtime()
                    @Suppress("DEPRECATION")
                    manager.requestSingleUpdate(provider, listener, Looper.getMainLooper())
                    Handler(Looper.getMainLooper()).postDelayed({ giveUp(context) }, FRESH_MS)
                }
            } catch (_: Exception) {
                // Provider unavailable: the other one, or the last-known fix, answers.
            }
        }
    }
}
