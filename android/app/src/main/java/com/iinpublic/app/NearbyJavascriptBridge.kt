package com.iinpublic.app

import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject

/**
 * Minimal WebView boundary. Looking for people runs in the node (`NodeRadioLink`), not here; it emits data-only CustomEvents and exposes no identity authority.
 */
class NearbyJavascriptBridge(
    private val activity: MainActivity,
    private val webView: WebView,
) : NearbyConnectivityManager.Listener {
    init {
        NodeForegroundService.nearbyListener = this
    }

    private fun withManager(action: (NearbyConnectivityManager) -> Unit) =
        NodeForegroundService.withNearbyManager(action)

    @JavascriptInterface fun capabilities(): String = NodeForegroundService.nearbyCapabilities().toString()
    @JavascriptInterface fun setNearbyExchangeMode(mode: String, roomId: String) =
        activity.updateNearbyForegroundMode(mode, roomId)
    @JavascriptInterface fun requestPermissions() = activity.requestNearbyPermissions()
    /** OPEN-54: Settings → "Use my location" — ask again, or open the app's settings. */
    @JavascriptInterface fun requestLocationPermission() = activity.requestLocationPermission()
    /** "Allow all the time", asked after the page explained why. */
    @JavascriptInterface fun requestBackgroundLocation() = activity.requestBackgroundLocation()
    /** Platform location fallback (`NativeLocation`): the newest fix as JSON, or "" without one. */
    @JavascriptInterface fun lastLocation(): String {
        NativeLocation.requestFresh(activity.applicationContext)
        return NativeLocation.lastFix(activity.applicationContext)?.toString() ?: ""
    }
    /** Without real GPS the page marks its user as a Traveler, wherever Android places the device. */
    @JavascriptInterface fun hasGps(): Boolean = NativeLocation.hasGps(activity.applicationContext)
    /** The match whose alert opened the app (`opened-match.ts`), once; "" when it was opened otherwise. */
    @JavascriptInterface fun takeOpenedMatch(): String = activity.takeOpenedMatch()
    @JavascriptInterface fun startNsd(port: Int) = withManager { it.startNsd(port.coerceIn(1, 65535)) }
    @JavascriptInterface fun nearbyReadiness(): String = NodeForegroundService.nearbyReadiness().toString()
    /** Content-free provider command timing/counters for physical qualification. */
    @JavascriptInterface fun measurementDiagnostics(): String = NodeForegroundService.nearbyMeasurementDiagnostics().toString()
    /** Active Android path health, including NET_CAPABILITY_NOT_METERED. No SSID/location data. */
    @JavascriptInterface fun networkPathState(): String = NodeForegroundService.networkPathState().toString()
    /** OPEN-38: which local user's mailbox the always-on service should watch while the page sleeps. */
    @JavascriptInterface fun setMailboxWatch(userId: String) = NodeForegroundService.setMailboxRecipient(userId)
    /** OPEN-38: a Talk arrived while the app isn't visible — show the activity notification. */
    @JavascriptInterface fun notifyNewActivity(text: String) = NodeForegroundService.notifyFromPage(text)
    /** The page has drawn its first screen: the launch picture can go. */
    @JavascriptInterface fun firstScreenShown() = activity.firstScreenShown()
    /** The language chosen in the app, for the notifications. */
    @JavascriptInterface fun setAppLanguage(language: String) = AppLanguage.remember(activity.applicationContext, language)
    /** Wi-Fi Direct + BLE permissions for offline nearby, in one system prompt. */
    @JavascriptInterface fun requestOfflineNearbyPermission() = activity.requestOfflineNearbyPermission()
    /** Opens the system screen that fixes a readiness gap: "wifi" or "location". */
    @JavascriptInterface fun openNearbySettings(kind: String) = activity.openNearbySettings(kind)
    @JavascriptInterface fun permissionStatus(): String = activity.permissionStatus()
    @JavascriptInterface fun startWifiDirect() = withManager { it.startWifiDirect() }
    @JavascriptInterface fun connectWifiDirect(deviceAddress: String) = withManager { it.connectWifiDirect(deviceAddress) }
    @JavascriptInterface fun requestWifiDirectPermission() = activity.requestWifiDirectPermission()
    @JavascriptInterface fun createWifiDirectGroup(networkName: String, passphrase: String) = withManager { it.createWifiDirectGroup(networkName, passphrase) }
    @JavascriptInterface fun joinWifiDirectGroup(networkName: String, passphrase: String, ownerDeviceAddress: String, frequencyMhz: Int) = withManager { it.joinWifiDirectGroup(networkName, passphrase, ownerDeviceAddress, frequencyMhz.coerceIn(0, 7125)) }
    @JavascriptInterface fun leaveWifiDirectGroup() = withManager { it.leaveWifiDirectGroup() }
    @JavascriptInterface fun wifiDirectState(): String = NodeForegroundService.wifiDirectState().toString()
    @JavascriptInterface fun startWifiAware() = withManager { manager ->
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.startWifiAware() else onStatus("android-wifi-aware", "unsupported", "api-level")
    }
    @JavascriptInterface fun connectWifiAware(transportId: String, passphrase: String) = withManager { manager ->
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.connectWifiAware(transportId, passphrase) else onStatus("android-wifi-aware-path", "unsupported", "api-level")
    }
    @JavascriptInterface fun startBle(seaPub: String) = withManager { it.startBle(seaPub) }
    @JavascriptInterface fun stop() = withManager { it.stop() }

    fun detach() {
        if (NodeForegroundService.nearbyListener === this) NodeForegroundService.nearbyListener = null
    }

    override fun onCandidate(source: String, transportId: String, endpoint: String?, capabilities: List<String>) = emit("iinpublic-nearby-candidate", JSONObject().apply {
        put("version", 1); put("source", source); put("transportId", transportId); put("endpoint", endpoint ?: JSONObject.NULL); put("capabilities", JSONArray(capabilities)); put("authenticated", false)
    })

    override fun onStatus(provider: String, state: String, reason: String?) = emit("iinpublic-nearby-status", JSONObject().apply {
        put("version", 1); put("provider", provider); put("state", state); put("reason", reason ?: JSONObject.NULL)
    })

    override fun onWifiDirectState(state: JSONObject) = emit("iinpublic-nearby-wifi-direct", state)

    fun permissionResult(grants: Map<String, Boolean>) = emit("iinpublic-nearby-permission", JSONObject().apply {
        put("version", 1); put("granted", grants.values.all { it }); put("results", JSONObject(grants))
    })

    private fun emit(name: String, detail: JSONObject) = activity.runOnUiThread {
        val eventName = JSONObject.quote(name); val json = detail.toString()
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent($eventName,{detail:$json}));", null)
    }
}
