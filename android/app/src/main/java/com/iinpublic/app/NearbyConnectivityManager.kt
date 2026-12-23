package com.iinpublic.app

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.p2p.WifiP2pDevice
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.Inet4Address
import java.security.MessageDigest
import java.util.UUID

/** API-neutral boundary implemented by the Android 8+ Wi-Fi Aware provider. */
internal interface WifiAwareProvider {
    fun start()
    fun connect(transportId: String, passphrase: String)
    fun stop()
}

/**
 * Open Android implementation of IinPublic's platform-adapter boundary.
 *
 * It uses only documented Android framework APIs. Discovery output is an
 * untrusted transport hint; JavaScript still requires a SEA-signed binding
 * before treating a candidate as a person or authorizing Gun synchronization.
 */
class NearbyConnectivityManager(
    private val context: Context,
    private val listener: Listener,
) {
    interface Listener {
        fun onCandidate(source: String, transportId: String, endpoint: String?, capabilities: List<String>)
        fun onStatus(provider: String, state: String, reason: String? = null)
        fun onWifiDirectState(state: JSONObject) = Unit
        fun onWifiDirectService(deviceAddress: String, txt: Map<String, String>) = Unit
        fun onBlePresence(payload: ByteArray, rssi: Int) = Unit
        /** Wi-Fi P2P peer scan results (address, group-owner flag, primary device type) — no names. */
        fun onWifiDirectPeers(peers: org.json.JSONArray) = Unit
    }

    companion object {
        const val SERVICE_NAME = "iinpublic-v1"
        const val NSD_TYPE = "_iinpublic._tcp."
        /** A resolve of a departed phone's cached record never calls back (OPEN-50). */
        private const val RESOLVE_TIMEOUT_MS = 10_000L
        private const val MAX_RESOLVE_TIMEOUTS = 2
        private const val RESOLVE_TIMEOUT_QUARANTINE_MS = 10 * 60_000L
        /**
         * The presence scan never pauses (owner, 2026-12-23), but Android turns a scan that runs too
         * long (30 min; 10 min on newer versions) into one that finds nobody by itself. Start it over
         * before that.
         */
        private const val BLE_SCAN_RENEW_MS = 8 * 60_000L
        /** A phone nearby is heard several times a second; the same beacon is news this often. */
        private const val BLE_REPEAT_MS = 10_000L
        val BLE_SERVICE_UUID: UUID = UUID.fromString("7db78a2e-30f4-4e86-9fb7-33a318ea7e81")
    }

    private val handler = Handler(Looper.getMainLooper())
    private var wifiAwareProvider: WifiAwareProvider? = null
    private var nsdListener: NsdManager.DiscoveryListener? = null
    private var nsdRegistration: NsdManager.RegistrationListener? = null
    private var nsdRegisteredName: String? = null
    private val resolveQueue = ArrayDeque<NsdServiceInfo>()
    private var resolving = false
    /** Resolves only. Android < 14 allows one resolve per client and cannot cancel it, so a hung
     *  resolve is abandoned with its client and the next resolve goes to a fresh one. */
    private var resolveManager: NsdManager? = null
    private var resolveGeneration = 0
    private var resolveTimeout: Runnable? = null
    private var activeResolve: Pair<NsdManager, NsdManager.ResolveListener>? = null
    /** Service name -> (timeouts, last timeout at); survives NSD restarts so a stale record is not retried forever. */
    private val resolveTimeouts = mutableMapOf<String, Pair<Int, Long>>()
    private val measurementStartedAt = SystemClock.elapsedRealtime()
    private var nsdStartedAt: Long? = null
    private var nsdActiveMs = 0L
    private var nsdStarts = 0
    private var bleAdvertiseStartedAt: Long? = null
    private var bleAdvertiseActiveMs = 0L
    private var bleAdvertiseStarts = 0
    private var bleScanStartedAt: Long? = null
    private var bleScanActiveMs = 0L
    private var bleScanStarts = 0
    private var bleResults = 0
    private var wifiDirectDiscoveryStartedAt: Long? = null
    private var wifiDirectDiscoveryActiveMs = 0L
    private var wifiDirectDiscoveryStarts = 0
    private var wifiDirectServiceResults = 0
    private val wifiDirect = WifiDirectGroupController(
        context,
        emitState = { listener.onWifiDirectState(it) },
        onPeers = { devices ->
            devices.forEach { device: WifiP2pDevice ->
                listener.onCandidate("platform-nearby", "wifi-direct:${device.deviceAddress}", null, listOf("wifi-direct", "ip-upgrade"))
            }
            listener.onWifiDirectPeers(org.json.JSONArray().apply {
                devices.forEach { device ->
                    put(JSONObject().apply {
                        put("address", device.deviceAddress.orEmpty())
                        put("groupOwner", device.isGroupOwner)
                        put("type", device.primaryDeviceType.orEmpty())
                    })
                }
            })
        },
        hasPermission = { hasNearbyWifiPermission() },
        onServiceRecord = { address, txt ->
            wifiDirectServiceResults += 1
            listener.onWifiDirectService(address, txt)
        },
    )
    private var bleScanCallback: ScanCallback? = null
    private var bleAdvertiseCallback: AdvertiseCallback? = null

    fun capabilities(): JSONObject = JSONObject().apply {
        put("version", 1)
        put("vendorIndependent", true)
        put("googleNearbyRequired", false)
        put("wifiAware", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && context.packageManager.hasSystemFeature(PackageManager.FEATURE_WIFI_AWARE))
        put("wifiDirect", wifiDirect.isSupported())
        put("wifiDirectJoinByCredential", wifiDirect.joinByCredentialSupported())
        put("hostScore", hostScore())
        put("nsd", true)
        put("ble", context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE))
        put("bleDataTransport", false)
        put("ipfsOverBle", false)
    }

    /**
     * LAN discovery of other phones' embedded nodes (OPEN-36 offline mode). Each phone registers a
     * unique service name and carries its rotating nearby id in the TXT record; resolves run one at
     * a time (Android < 14 rejects a second concurrent resolve with FAILURE_ALREADY_ACTIVE).
     */
    fun startNsd(port: Int, nearbyId: String = "", roomTokenPrefix: String = "") {
        stopNsd()
        nsdStartedAt = SystemClock.elapsedRealtime()
        nsdStarts += 1
        val manager = context.getSystemService(NsdManager::class.java)
        val suffix = nearbyId.takeIf { it.matches(Regex("^[0-9a-f]{12}$")) } ?: UUID.randomUUID().toString().replace("-", "").take(12)
        val registration = NsdServiceInfo().apply {
            serviceName = "$SERVICE_NAME-$suffix"; serviceType = NSD_TYPE; setPort(port)
            if (nearbyId.isNotEmpty()) setAttribute("id", nearbyId)
            if (roomTokenPrefix.matches(Regex("^[0-9a-f]{8}$"))) setAttribute("r", roomTokenPrefix)
            // Our own LAN address: Android <= 13 phones can share one mDNS hostname (`Android-2.local`
            // answered by two phones), so a resolver cannot trust the hostname's address alone.
            localLanIpv4()?.let { setAttribute("a", it.hostAddress) }
            setAttribute("v", "1")
        }
        nsdRegisteredName = registration.serviceName
        nsdRegistration = object : NsdManager.RegistrationListener {
            // The framework may rename on conflict; remember the final name so we skip ourselves.
            override fun onServiceRegistered(serviceInfo: NsdServiceInfo) { nsdRegisteredName = serviceInfo.serviceName; listener.onStatus("android-nsd", "running") }
            override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = listener.onStatus("android-nsd", "failed", "registration:$errorCode")
            override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) = listener.onStatus("android-nsd", "stopped")
            override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = listener.onStatus("android-nsd", "failed", "unregistration:$errorCode")
        }.also { manager.registerService(registration, NsdManager.PROTOCOL_DNS_SD, it) }
        nsdListener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) = listener.onStatus("android-nsd", "running")
            override fun onServiceFound(service: NsdServiceInfo) {
                if (!service.serviceType.startsWith("_iinpublic._tcp")) return
                if (!service.serviceName.startsWith(SERVICE_NAME) || service.serviceName == nsdRegisteredName) return
                handler.post { enqueueResolve(service) }
            }
            override fun onServiceLost(service: NsdServiceInfo) = Unit
            override fun onDiscoveryStopped(serviceType: String) = listener.onStatus("android-nsd", "stopped")
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) = listener.onStatus("android-nsd", "failed", "start:$errorCode")
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = listener.onStatus("android-nsd", "failed", "stop:$errorCode")
        }.also { manager.discoverServices(NSD_TYPE, NsdManager.PROTOCOL_DNS_SD, it) }
    }

    /** The `a` TXT attribute: the peer's own private IPv4 (numeric only, never a DNS lookup). */
    private fun advertisedAddress(info: NsdServiceInfo): Inet4Address? {
        val text = runCatching { info.attributes["a"]?.decodeToString().orEmpty() }.getOrDefault("")
        if (!text.matches(Regex("^\\d{1,3}(\\.\\d{1,3}){3}$"))) return null
        val address = runCatching { java.net.InetAddress.getByName(text) as? Inet4Address }.getOrNull() ?: return null
        return address.takeIf { it.isSiteLocalAddress }
    }

    /** This phone's Wi-Fi LAN IPv4 (never a Wi-Fi Direct `p2p` group address). */
    private fun localLanIpv4(): Inet4Address? = runCatching {
        java.net.NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            .filter { it.isUp && !it.isLoopback && !it.name.startsWith("p2p") }
            .sortedByDescending { it.name.startsWith("wlan") }
            .flatMap { it.inetAddresses.toList() }
            .firstOrNull { it is Inet4Address && it.isSiteLocalAddress } as? Inet4Address
    }.getOrNull()

    private fun isOwnAddress(address: Inet4Address): Boolean = runCatching {
        java.net.NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            .any { iface -> iface.inetAddresses.toList().any { it == address } }
    }.getOrDefault(false)

    fun stopNsd() {
        val now = SystemClock.elapsedRealtime()
        nsdStartedAt?.let { nsdActiveMs += now - it }
        nsdStartedAt = null
        val manager = context.getSystemService(NsdManager::class.java)
        nsdListener?.let { runCatching { manager.stopServiceDiscovery(it) } }; nsdListener = null
        nsdRegistration?.let { runCatching { manager.unregisterService(it) } }; nsdRegistration = null
        resolveQueue.clear()
        // A resolve still in flight would keep an Android < 14 client busy for the next session.
        if (resolving) abandonActiveResolve()
        resolving = false
    }

    private fun enqueueResolve(service: NsdServiceInfo) {
        val timedOut = resolveTimeouts[service.serviceName]
        if (timedOut != null && timedOut.first >= MAX_RESOLVE_TIMEOUTS &&
            System.currentTimeMillis() - timedOut.second < RESOLVE_TIMEOUT_QUARANTINE_MS) return
        if (resolveQueue.none { it.serviceName == service.serviceName }) resolveQueue.addLast(service)
        resolveNext()
    }

    private fun currentResolveManager(): NsdManager =
        resolveManager ?: context.getSystemService(NsdManager::class.java).also { resolveManager = it }

    /** Stop waiting for the in-flight resolve; late callbacks are ignored by generation. */
    private fun abandonActiveResolve() {
        resolveTimeout?.let { handler.removeCallbacks(it) }; resolveTimeout = null
        resolveGeneration += 1
        val (manager, resolveListener) = activeResolve ?: return
        activeResolve = null
        if (Build.VERSION.SDK_INT >= 34) {
            runCatching { manager.stopServiceResolution(resolveListener) }
        } else {
            // A fresh Context has its own service cache, hence its own NsdManager client.
            resolveManager = context.createConfigurationContext(context.resources.configuration)
                .getSystemService(NsdManager::class.java)
        }
    }

    private fun resolveNext() {
        if (resolving) return
        val next = resolveQueue.removeFirstOrNull() ?: return
        resolving = true
        val generation = ++resolveGeneration
        val manager = currentResolveManager()
        val resolveListener = object : NsdManager.ResolveListener {
            override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {
                handler.post {
                    if (generation != resolveGeneration) return@post
                    finishResolve()
                    listener.onStatus("android-nsd", "degraded", "resolve:$errorCode")
                    resolveNext()
                }
            }
            override fun onServiceResolved(info: NsdServiceInfo) { handler.post {
                if (generation != resolveGeneration) return@post
                finishResolve()
                resolveTimeouts.remove(info.serviceName)
                // The advertised address is authoritative; the hostname's may belong to another phone
                // sharing the name (or to us), so only a non-own hostname address is a fallback.
                val address = advertisedAddress(info)
                    ?: (info.host as? Inet4Address)?.takeUnless { isOwnAddress(it) }
                    ?: if (Build.VERSION.SDK_INT >= 34) info.hostAddresses.firstOrNull { it is Inet4Address && !isOwnAddress(it) } as? Inet4Address else null
                // Never ourselves: a registration from an earlier process of this app (older rotating
                // id, same address) lingers in the mDNS cache after a restart or reinstall.
                if (address != null && !isOwnAddress(address)) {
                    // Android 14 resolves have come back without TXT attributes; the id is also the
                    // service-name suffix (`iinpublic-v1-<id>`).
                    val idPattern = Regex("^[0-9a-f]{12}$")
                    val id = info.attributes["id"]?.decodeToString()?.takeIf { it.matches(idPattern) }
                        ?: info.serviceName.substringAfterLast('-').takeIf { it.matches(idPattern) }
                        ?: info.serviceName
                    val roomPrefix = runCatching { info.attributes["r"]?.decodeToString().orEmpty() }.getOrDefault("")
                    val capabilities = mutableListOf("ip", "gun-websocket")
                    if (roomPrefix.matches(Regex("^[0-9a-f]{8}$"))) capabilities += "room-token:$roomPrefix"
                    listener.onCandidate("mdns", id, "http://${address.hostAddress}:${info.port}/gun", capabilities)
                }
                resolveNext()
            } }
        }
        activeResolve = manager to resolveListener
        val timeout = Runnable {
            if (generation != resolveGeneration) return@Runnable
            abandonActiveResolve()
            resolving = false
            val previous = resolveTimeouts[next.serviceName]?.first ?: 0
            resolveTimeouts[next.serviceName] = (previous + 1) to System.currentTimeMillis()
            // A slow live phone gets one more turn at the back of the queue; a departed one is dropped.
            if (previous + 1 < MAX_RESOLVE_TIMEOUTS) resolveQueue.addLast(next)
            listener.onStatus("android-nsd", "degraded", "resolve-timeout")
            resolveNext()
        }
        resolveTimeout = timeout
        handler.postDelayed(timeout, RESOLVE_TIMEOUT_MS)
        @Suppress("DEPRECATION")
        manager.resolveService(next, resolveListener)
    }

    private fun finishResolve() {
        resolveTimeout?.let { handler.removeCallbacks(it) }; resolveTimeout = null
        activeResolve = null
        resolving = false
    }

    fun startWifiAware() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            listener.onStatus("android-wifi-aware", "unsupported", "api-level")
            return
        }
        loadWifiAwareProvider()?.start()
    }

    fun connectWifiAware(transportId: String, passphrase: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            listener.onStatus("android-wifi-aware-path", "unsupported", "api-level")
            return
        }
        loadWifiAwareProvider()?.connect(transportId, passphrase)
    }

    /** Peer scan; devices are reported from WIFI_P2P_PEERS_CHANGED_ACTION, not right after the request. */
    fun startWifiDirect() {
        wifiDirect.discoverPeers { ok, reason ->
            if (ok) listener.onStatus("android-wifi-direct", "running")
            else listener.onStatus("android-wifi-direct", if (reason == "permission-denied") "permission-denied" else "failed", reason)
        }
    }

    /** Classic negotiation with a scanned device; the outcome arrives as a Wi-Fi Direct state event. */
    fun connectWifiDirect(deviceAddress: String) = wifiDirect.connectLegacy(deviceAddress)

    fun createWifiDirectGroup(networkName: String, passphrase: String) = wifiDirect.createGroup(networkName, passphrase)
    fun joinWifiDirectGroup(networkName: String, passphrase: String, ownerDeviceAddress: String, frequencyMhz: Int) =
        wifiDirect.joinGroup(networkName, passphrase, ownerDeviceAddress, frequencyMhz)
    fun leaveWifiDirectGroup() = wifiDirect.leaveGroup()
    fun advertiseWifiDirectService(txt: Map<String, String>) = wifiDirect.advertiseService(txt)
    fun startWifiDirectServiceDiscovery() {
        if (wifiDirectDiscoveryStartedAt == null) {
            wifiDirectDiscoveryStartedAt = SystemClock.elapsedRealtime()
            wifiDirectDiscoveryStarts += 1
        }
        wifiDirect.startServiceDiscovery()
    }
    fun refreshWifiDirectState() = wifiDirect.refresh()
    fun stopWifiDirectServiceDiscovery() {
        val now = SystemClock.elapsedRealtime()
        wifiDirectDiscoveryStartedAt?.let { wifiDirectDiscoveryActiveMs += now - it }
        wifiDirectDiscoveryStartedAt = null
        wifiDirect.stopServiceDiscovery()
    }

    /** Content-free radio command counters for OPEN-76 physical duty-cycle measurements. */
    fun measurementDiagnostics(): JSONObject {
        val now = SystemClock.elapsedRealtime()
        fun activeMs(accumulated: Long, startedAt: Long?): Long = accumulated + (startedAt?.let { now - it } ?: 0L)
        fun provider(accumulated: Long, startedAt: Long?, starts: Int): JSONObject = JSONObject().apply {
            val elapsed = (now - measurementStartedAt).coerceAtLeast(0L)
            val measured = activeMs(accumulated, startedAt)
            put("active", startedAt != null)
            put("activeMs", measured)
            put("dutyCycle", if (elapsed > 0L) measured.toDouble() / elapsed.toDouble() else 0.0)
            put("starts", starts)
        }
        return JSONObject().apply {
            put("version", 1)
            put("elapsedMs", (now - measurementStartedAt).coerceAtLeast(0L))
            put("nsd", provider(nsdActiveMs, nsdStartedAt, nsdStarts))
            put("bleAdvertise", provider(bleAdvertiseActiveMs, bleAdvertiseStartedAt, bleAdvertiseStarts).put("updates", bleAdvertiseUpdates).put("inPlace", presenceSet != null))
            put("bleScan", provider(bleScanActiveMs, bleScanStartedAt, bleScanStarts).put("results", bleResults))
            put("wifiDirectDiscovery", provider(wifiDirectDiscoveryActiveMs, wifiDirectDiscoveryStartedAt, wifiDirectDiscoveryStarts).put("results", wifiDirectServiceResults))
        }
    }

    /**
     * What offline Wi-Fi Direct still needs from the user: the runtime permission, Wi-Fi switched on
     * (the P2P radio rides on it), and on Android 8–12 Location switched on — without it peer and
     * service discovery silently return nothing.
     */
    fun nearbyReadiness(): JSONObject = JSONObject().apply {
        put("version", 1)
        put("permission", hasNearbyWifiPermission())
        val wifi = context.applicationContext.getSystemService(android.net.wifi.WifiManager::class.java)
        put("wifiEnabled", wifi?.isWifiEnabled == true)
        val needsLocation = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
        val location = context.getSystemService(android.location.LocationManager::class.java)
        val locationOn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) location?.isLocationEnabled == true
            else location?.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER) == true || location?.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) == true
        put("locationRequired", needsLocation)
        put("locationEnabled", !needsLocation || locationOn)
        put("wifiDirect", wifiDirect.isSupported())
        put("joinByCredential", wifiDirect.joinByCredentialSupported())
        put("bluetoothPermission", hasBluetoothPermission())
        put("bluetoothEnabled", context.getSystemService(android.bluetooth.BluetoothManager::class.java)?.adapter?.isEnabled == true)
        put("ble", context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE))
        put("sdk", Build.VERSION.SDK_INT)
    }
    fun wifiDirectState(): JSONObject = wifiDirect.stateJson()

    fun startBle(seaPub: String) {
        if (!hasBluetoothPermission()) { listener.onStatus("android-ble", "permission-denied"); return }
        val adapter = context.getSystemService(android.bluetooth.BluetoothManager::class.java).adapter
        if (adapter?.isEnabled != true) { listener.onStatus("android-ble", "unavailable", "disabled"); return }
        val rotatingId = rotatingDiscoveryId(seaPub)
        val parcelUuid = ParcelUuid(BLE_SERVICE_UUID)
        bleAdvertiseCallback = object : AdvertiseCallback() {
            override fun onStartSuccess(settingsInEffect: AdvertiseSettings) = listener.onStatus("android-ble", "running")
            override fun onStartFailure(errorCode: Int) = listener.onStatus("android-ble", "degraded", "advertise:$errorCode")
        }.also { callback -> adapter.bluetoothLeAdvertiser?.startAdvertising(AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER).setConnectable(false).build(), AdvertiseData.Builder().addServiceUuid(parcelUuid).addServiceData(parcelUuid, rotatingId.toByteArray()).build(), callback) }
        bleScanCallback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val bytes = result.scanRecord?.getServiceData(parcelUuid) ?: return
                listener.onCandidate("platform-nearby", "ble:${bytes.decodeToString()}", null, listOf("ble-discovery", "upgrade-required"))
            }
            override fun onScanFailed(errorCode: Int) = listener.onStatus("android-ble", "degraded", "scan:$errorCode")
        }.also { callback -> adapter.bluetoothLeScanner?.startScan(listOf(ScanFilter.Builder().setServiceUuid(parcelUuid).build()), ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_POWER).build(), callback) }
    }

    // ── OPEN-36 offline presence over BLE ──────────────────────────────────────────────────────
    // Wi-Fi Direct DNS-SD proved unreliable on hardware (queries time out while the peer is off
    // channel serving its access point), so phones announce themselves over BLE instead and use
    // Wi-Fi Direct only as the IP link. Legacy advertising leaves 10 bytes of service data next to
    // a 128-bit UUID; the payload is 8: version, 6-byte rotating id, flags.

    private var presenceAdvertiseCallback: AdvertiseCallback? = null
    private var presenceScanCallback: ScanCallback? = null
    private var presencePayload: ByteArray? = null
    /** Android 8+: one advertising set, its data replaced in place (OPEN-99). Null: the old way. */
    private var presenceSet: BlePresenceAdvertiser? = null
    private var presenceSetLoaded = false
    private var bleAdvertiseUpdates = 0

    /**
     * Battery (measured on PH-1, 2026-10-04): LOW_LATENCY scan + advertise cost ~79 mAh per 20 min
     * (~7.7 %/h). Advertise BALANCED, scan BALANCED only while searching, and not at all once this
     * phone is in a group (`scan = false`) — it still advertises so newcomers find the group.
     * Since 2026-12-23 the app asks for the scan all the time (owner: always look for people).
     */
    fun startBlePresence(payload: ByteArray, scan: Boolean = true) {
        if (!hasBluetoothPermission()) { listener.onStatus("android-ble-presence", "permission-denied"); return }
        val adapter = context.getSystemService(android.bluetooth.BluetoothManager::class.java)?.adapter
        if (adapter?.isEnabled != true) { listener.onStatus("android-ble-presence", "unavailable", "disabled"); return }
        val parcelUuid = ParcelUuid(BLE_SERVICE_UUID)
        // The foreground service replays its checkpoint when Android redelivers/configures it.
        // Do not churn an already-identical advertiser, and do not restart advertising merely
        // because the policy opens or closes a scan window.
        val set = loadPresenceAdvertisingSet()
        if (set != null) {
            if (presencePayload?.contentEquals(payload) != true || !set.active) {
                if (set.active) {
                    // A new rotating id: the same advertisement, new data (no stop/start).
                    set.update(payload)
                    bleAdvertiseUpdates += 1
                } else {
                    bleAdvertiseStartedAt = SystemClock.elapsedRealtime()
                    bleAdvertiseStarts += 1
                    set.start(adapter, parcelUuid, payload)
                }
                presencePayload = payload.copyOf()
            }
        } else if (presencePayload?.contentEquals(payload) != true || presenceAdvertiseCallback == null) {
            val now = SystemClock.elapsedRealtime()
            bleAdvertiseStartedAt?.let { bleAdvertiseActiveMs += now - it }
            presenceAdvertiseCallback?.let { runCatching { adapter.bluetoothLeAdvertiser?.stopAdvertising(it) } }
            presencePayload = payload.copyOf()
            bleAdvertiseStartedAt = now
            bleAdvertiseStarts += 1
            presenceAdvertiseCallback = object : AdvertiseCallback() {
                override fun onStartSuccess(settingsInEffect: AdvertiseSettings) = listener.onStatus("android-ble-presence", "running")
                override fun onStartFailure(errorCode: Int) {
                    val failedAt = SystemClock.elapsedRealtime()
                    if (presenceAdvertiseCallback === this) {
                        bleAdvertiseStartedAt?.let { bleAdvertiseActiveMs += failedAt - it }
                        bleAdvertiseStartedAt = null
                        presenceAdvertiseCallback = null
                        presencePayload = null
                    }
                    listener.onStatus("android-ble-presence", "degraded", "advertise:$errorCode")
                }
            }.also { callback ->
                adapter.bluetoothLeAdvertiser?.startAdvertising(
                    AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED).setConnectable(false).build(),
                    AdvertiseData.Builder().setIncludeDeviceName(false).addServiceData(parcelUuid, payload).build(),
                    callback,
                )
            }
        }
        if (!scan) {
            val stoppedAt = SystemClock.elapsedRealtime()
            bleScanStartedAt?.let { bleScanActiveMs += stoppedAt - it }
            bleScanStartedAt = null
            stopPresenceScan(adapter)
            return
        }
        if (presenceScanCallback != null) return
        presenceScanCallback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val bytes = result.scanRecord?.getServiceData(parcelUuid) ?: return
                bleResults += 1
                val now = SystemClock.elapsedRealtime()
                val beacon = bytes.joinToString("") { "%02x".format(it) }
                if (now - (heardBeacons[beacon] ?: -BLE_REPEAT_MS) < BLE_REPEAT_MS) return
                heardBeacons.values.removeAll { now - it >= BLE_REPEAT_MS }
                heardBeacons[beacon] = now
                listener.onBlePresence(bytes, result.rssi)
            }
            override fun onBatchScanResults(results: MutableList<ScanResult>) = results.forEach { onScanResult(0, it) }
            override fun onScanFailed(errorCode: Int) = listener.onStatus("android-ble-presence", "degraded", "scan:$errorCode")
        }.also { callback ->
            bleScanStartedAt = SystemClock.elapsedRealtime()
            bleScanStarts += 1
            // Android 7 (Honor FRD-L04): the hardware offload filter for 128-bit service data
            // dropped every result while the radio saw dozens per second. Scan unfiltered there —
            // onScanResult already checks the service data — and keep the cheap hardware filter
            // on 8.0+, where it works and is required for scans to continue with the screen off.
            val filters = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) listOf(ScanFilter.Builder().setServiceData(parcelUuid, null).build()) else emptyList()
            adapter.bluetoothLeScanner?.startScan(
                filters,
                ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_BALANCED).build(),
                callback,
            )
        }
        handler.postDelayed(renewPresenceScan, BLE_SCAN_RENEW_MS)
    }

    private val heardBeacons = mutableMapOf<String, Long>()
    private val renewPresenceScan = Runnable {
        val payload = presencePayload ?: return@Runnable
        if (presenceScanCallback == null) return@Runnable
        val adapter = context.getSystemService(android.bluetooth.BluetoothManager::class.java)?.adapter ?: return@Runnable
        bleScanStartedAt?.let { bleScanActiveMs += SystemClock.elapsedRealtime() - it }
        bleScanStartedAt = null
        stopPresenceScan(adapter)
        startBlePresence(payload, true)
    }

    private fun stopPresenceScan(adapter: BluetoothAdapter?) {
        handler.removeCallbacks(renewPresenceScan)
        presenceScanCallback?.let { runCatching { adapter?.bluetoothLeScanner?.stopScan(it) } }
        presenceScanCallback = null
    }

    fun stopBlePresence() {
        val adapter = context.getSystemService(android.bluetooth.BluetoothManager::class.java)?.adapter
        val now = SystemClock.elapsedRealtime()
        bleAdvertiseStartedAt?.let { bleAdvertiseActiveMs += now - it }
        bleAdvertiseStartedAt = null
        bleScanStartedAt?.let { bleScanActiveMs += now - it }
        bleScanStartedAt = null
        presenceAdvertiseCallback?.let { runCatching { adapter?.bluetoothLeAdvertiser?.stopAdvertising(it) } }; presenceAdvertiseCallback = null
        presenceSet?.stop(adapter)
        presencePayload = null
        stopPresenceScan(adapter)
    }

    fun stop() {
        stopBlePresence()
        stopWifiDirectServiceDiscovery(); wifiDirect.leaveGroup(); wifiDirect.stop()
        wifiAwareProvider?.stop(); wifiAwareProvider = null
        stopNsd()
        val adapter: BluetoothAdapter? = context.getSystemService(android.bluetooth.BluetoothManager::class.java).adapter
        bleScanCallback?.let { runCatching { adapter?.bluetoothLeScanner?.stopScan(it) } }; bleScanCallback = null
        bleAdvertiseCallback?.let { runCatching { adapter?.bluetoothLeAdvertiser?.stopAdvertising(it) } }; bleAdvertiseCallback = null
    }

    /**
     * Android 7's verifier resolves framework types mentioned by a loaded class even when every
     * call is guarded by an SDK check. Keep the base manager free of android.net.wifi.aware types
     * and resolve the API-26 implementation by name only after the runtime gate.
     */
    private fun loadWifiAwareProvider(): WifiAwareProvider? {
        wifiAwareProvider?.let { return it }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        return runCatching {
            val providerClass = Class.forName("com.iinpublic.app.WifiAwareConnectivityProvider")
            val constructor = providerClass.getDeclaredConstructor(
                Context::class.java,
                Listener::class.java,
                Handler::class.java,
            )
            constructor.newInstance(context, listener, handler) as WifiAwareProvider
        }.onFailure { error ->
            listener.onStatus("android-wifi-aware", "failed", "provider-load:${error.javaClass.simpleName}")
        }.getOrNull()?.also { wifiAwareProvider = it }
    }

    private fun loadPresenceAdvertisingSet(): BlePresenceAdvertiser? {
        if (presenceSetLoaded) return presenceSet
        presenceSetLoaded = true
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val events = object : BlePresenceAdvertiser.Events {
            override fun running() = listener.onStatus("android-ble-presence", "running")
            override fun failed(reason: String) {
                val failedAt = SystemClock.elapsedRealtime()
                bleAdvertiseStartedAt?.let { bleAdvertiseActiveMs += failedAt - it }
                bleAdvertiseStartedAt = null
                presencePayload = null
                listener.onStatus("android-ble-presence", "degraded", reason)
            }
            override fun restarted(reason: String) {
                bleAdvertiseStarts += 1
                listener.onStatus("android-ble-presence", "running", "restarted:$reason")
            }
        }
        return runCatching {
            Class.forName("com.iinpublic.app.BlePresenceAdvertisingSet")
                .getDeclaredConstructor(BlePresenceAdvertiser.Events::class.java)
                .newInstance(events) as BlePresenceAdvertiser
        }.onFailure { error ->
            listener.onStatus("android-ble-presence", "degraded", "advertising-set-load:${error.javaClass.simpleName}")
        }.getOrNull()?.also { presenceSet = it }
    }

    /** Android 13+: NEARBY_WIFI_DEVICES. Older: Wi-Fi Direct scan/group APIs require fine location. */
    private fun hasNearbyWifiPermission(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) ContextCompat.checkSelfPermission(context, Manifest.permission.NEARBY_WIFI_DEVICES) == PackageManager.PERMISSION_GRANTED
        else ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    /** Host preference for Wi-Fi Direct election: charging +2, battery ≥ 50% +1. */
    private fun hostScore(): Int {
        val battery = context.getSystemService(android.os.BatteryManager::class.java) ?: return 0
        val charging = battery.isCharging
        val capacity = battery.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY)
        return (if (charging) 2 else 0) + (if (capacity >= 50) 1 else 0)
    }
    private fun hasBluetoothPermission(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || (ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED && ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED)
    private fun rotatingDiscoveryId(seaPub: String): String {
        val epoch = System.currentTimeMillis() / (15 * 60_000)
        return MessageDigest.getInstance("SHA-256").digest("$seaPub:$epoch".toByteArray()).take(12).joinToString("") { "%02x".format(it) }
    }
}

/** The presence advertiser on Android 8+ (`BlePresenceAdvertisingSet`); no API-26 types here. */
interface BlePresenceAdvertiser {
    interface Events {
        fun running()
        fun failed(reason: String)
        /** An in-place update was refused, so the advertisement was started over. */
        fun restarted(reason: String)
    }
    val active: Boolean
    fun start(adapter: BluetoothAdapter, uuid: ParcelUuid, payload: ByteArray)
    fun update(payload: ByteArray)
    fun stop(adapter: BluetoothAdapter?)
}
