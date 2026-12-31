package com.iinpublic.app

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.ParcelFileDescriptor
import android.system.Os
import java.net.InetSocketAddress

/**
 * On a Wi-Fi network without internet Android sends everything over mobile data, also what is meant for a
 * phone in the same Wi-Fi: it never arrives (PH-1, 2026-12-31, FEAT-15). A socket tied to the Wi-Fi network
 * stays on it. The node names one of its own sockets; it runs in this process, so the number means the same here.
 */
internal object WifiSocketTie {
    /** True when the socket `fd` is still the one with this port and now goes over the Wi-Fi network of its address. */
    fun tie(connectivity: ConnectivityManager, fd: Int, port: Int): Boolean = runCatching {
        // A second handle on the same socket: closing it leaves the node's own open.
        ParcelFileDescriptor.fromFd(fd).use { handle ->
            // The node may have closed the socket meanwhile, and the number may belong to another one.
            val mine = Os.getsockname(handle.fileDescriptor) as? InetSocketAddress ?: return@use false
            if (mine.port != port) return@use false
            @Suppress("DEPRECATION") // the only way to see networks that are not the default without waiting
            val wifi = connectivity.allNetworks.firstOrNull { network ->
                connectivity.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true &&
                    connectivity.getLinkProperties(network)?.linkAddresses?.any { it.address == mine.address } == true
            } ?: return@use false
            wifi.bindSocket(handle.fileDescriptor)
            true
        }
    }.getOrDefault(false)
}
