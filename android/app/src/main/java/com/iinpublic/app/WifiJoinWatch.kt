package com.iinpublic.app

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest

/**
 * Counts the Wi-Fi networks this phone joins, also one without internet, which Android does not use for it: the
 * node then moves its links from mobile data to it (FEAT-15). Android calls; nothing is asked for in between. The
 * node must hear of it at once: a P30 ends mobile data 0.6 s later. And counts the ones it leaves (BUG-52).
 */
internal class WifiJoinWatch(private val connectivity: ConnectivityManager, private val onChange: () -> Unit) {
    @Volatile var joined = 0
        private set
    @Volatile var left = 0
        private set
    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            joined += 1
            if (BuildConfig.DEBUG) android.util.Log.i("IinPublicNetwork", "joined a Wi-Fi network ($joined)")
            onChange()
        }
        override fun onLost(network: Network) {
            left += 1
            if (BuildConfig.DEBUG) android.util.Log.i("IinPublicNetwork", "left a Wi-Fi network")
            onChange()
        }
    }

    fun start() {
        val wifi = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
        runCatching { connectivity.registerNetworkCallback(wifi, callback) }
    }

    fun stop() { runCatching { connectivity.unregisterNetworkCallback(callback) } }
}
