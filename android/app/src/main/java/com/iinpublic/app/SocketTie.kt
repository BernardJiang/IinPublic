package com.iinpublic.app

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.ParcelFileDescriptor
import android.system.Os
import java.net.InetSocketAddress

/**
 * Android sends everything over the network it uses for the internet, whatever address a socket has (FEAT-15,
 * PH-1, 2026-12-31). On a Wi-Fi network without internet that is mobile data, and what is meant for a phone in the
 * same Wi-Fi never arrives. And when a phone on mobile data joins a Wi-Fi network, a link over mobile data is
 * cut at once, although mobile data stays for about 30 s so that such links can move. A socket tied to the network of
 * its own address stays on it, for as long as Android keeps that network; it does not make it stay longer.
 * The node names one of its own sockets; it runs in this process, so the number means the same here.
 */
internal object SocketTie {
    /** Ports of sockets tied so far: one tied to a network that is gone must be tied to the next, whichever that is. */
    private val tied = java.util.concurrent.ConcurrentHashMap.newKeySet<Int>()

    /** True when the socket `fd` is still the one with this port and is now tied to the network of its address. */
    fun tie(connectivity: ConnectivityManager, fd: Int, port: Int): Boolean = runCatching {
        // A second handle on the same socket: closing it leaves the node's own open.
        ParcelFileDescriptor.fromFd(fd).use { handle ->
            // The node may have closed the socket meanwhile, and the number may belong to another one.
            val mine = Os.getsockname(handle.fileDescriptor) as? InetSocketAddress ?: return@use false
            if (mine.port != port) return@use false
            // Never past the user's VPN. With the internet over Wi-Fi a socket there needs no tie, and none goes to mobile data.
            val now = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
            if (now?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true) return@use false
            val overWifi = now?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
            if (overWifi && port !in tied) return@use false
            @Suppress("DEPRECATION") // the only way to see networks that are not the default without waiting
            val network = connectivity.allNetworks.firstOrNull { network ->
                val can = connectivity.getNetworkCapabilities(network)
                (can?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true || (!overWifi && can?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true)) &&
                    can?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) != true &&
                    connectivity.getLinkProperties(network)?.linkAddresses?.any { it.address == mine.address } == true
            } ?: return@use false
            network.bindSocket(handle.fileDescriptor)
            tied.add(port)
            true
        }
    }.getOrDefault(false)
}
