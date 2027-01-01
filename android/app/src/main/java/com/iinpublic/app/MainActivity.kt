package com.iinpublic.app

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.content.res.Configuration
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.net.HttpURLConnection
import java.net.URL

/**
 * Hosts the reused web SPA in a system WebView.
 *
 * Flow:
 *   1. Start NodeForegroundService → boots the embedded Gun P2P node on
 *      127.0.0.1:LOCAL_PORT (discovery via hub, on-device persistence).
 *   2. Load http://127.0.0.1:LOCAL_PORT/ — the SAME web UI as the browser. Its files come from
 *      the app package until the node listens (PackagedPage); a launch picture covers the page
 *      until its first screen is drawn.
 *   3. Poll the local port; from then on the node answers everything itself.
 *
 * The node owns storage and graph state. When it advertises peerHost it also runs WebRTC,
 * graph links and eligible unattended exchanges. Older nodes leave peer work to the WebView.
 */
class MainActivity : AppCompatActivity() {

    private val activityLaunchEpochMs = System.currentTimeMillis()
    private lateinit var webView: WebView
    private lateinit var nearbyBridge: NearbyJavascriptBridge
    private lateinit var backgroundAgentBridge: BackgroundAgentJavascriptBridge
    @Volatile private var nodeLoadScheduled = false
    private val packagedPage by lazy {
        PackagedPage(assets, NodeForegroundService.LOCAL_PORT) { if (isNightMode() != nightAtStart) tellPageDayOrNight() }
    }
    /** The launch picture, over the page until its first screen has been drawn. */
    private var launchPicture: View? = null
    private var imeVisible: Boolean? = null
    private lateinit var root: FrameLayout
    private var nightAtStart = false

    // Android 13+ (API 33, TIRAMISU) requires POST_NOTIFICATIONS to be granted
    // at runtime — declaring it in the manifest alone is not enough. Without
    // it, NodeForegroundService.startForeground() still runs the service (the
    // peer node keeps working), but the "peer node running" notification is
    // silently suppressed, which makes the long-running service look like it
    // could be killed by the OS sooner since the user has no visible cue it's
    // active. We ask before starting the service, and proceed either way
    // (the foreground service must start regardless of the answer).
    //
    // Location is asked in the same sheet, ONCE per install (first launch only): Nearby rooms and
    // the map need a position, but the WebView's own geolocation callback never prompts (see
    // onGeolocationPermissionsShowPrompt), so without this a fresh Android 13+ install never got
    // a location and sat in Contacts only with the map on (0, 0).
    private val startupPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
            if (grants.any { (permission, granted) -> granted && permission in LOCATION_PERMISSIONS }) {
                notifyPageLocationGranted()
            }
            // Granted or denied — either way, start the node now so the app
            // doesn't block its core function on a permission preference.
            startNodeService()
            waitForNodeThenLoad()
        }
    /** OPEN-54: asked again from Settings. A denial Android no longer shows a dialog for (denied
     *  twice, or "Don't ask again") opens the app's settings page instead; onResume then notices a
     *  grant made there. */
    private val locationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
            if (grants.any { (permission, granted) -> granted && permission in LOCATION_PERMISSIONS }) {
                notifyPageLocationGranted()
            } else if (LOCATION_PERMISSIONS.none { shouldShowRequestPermissionRationale(it) }) {
                awaitingLocationFromSettings = true
                openNearbySettings("app")
            }
        }
    private var awaitingLocationFromSettings = false
    private var backgroundLocationAskedAt = 0L
    /** Android answers at once, without showing anything, when it was refused before. */
    private val backgroundLocationLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) tellPage("iinpublic-background-location-granted")
            else if (android.os.SystemClock.elapsedRealtime() - backgroundLocationAskedAt < 500) openNearbySettings("app")
        }

    // ── WebView → Android permission / picker bridge ────────────────────────────────────────────
    // A bare WebViewClient handles none of these: getUserMedia is silently denied ("Camera access
    // was denied" in the web UI), <input type=file> never opens a picker, and navigator.geolocation
    // is denied without a prompt. Each request is answered from the WebChromeClient below.

    // getUserMedia (camera) — one outstanding request at a time; a newer one denies the older.
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val request = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (request != null) {
                if (granted) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else request.deny()
            }
        }

    // <input type="file"> (headshot "Choose photo", talk media attachment, conversation attach)
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = fileChooserCallback
            fileChooserCallback = null
            callback?.onReceiveValue(
                WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            )
        }

    // Settings → Save a backup file: where it goes.
    private lateinit var deviceBackup: DeviceBackup
    private val backupTargetLauncher =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { deviceBackup.chosen(it) }

    /** Only the app's own embedded node origin may use device capabilities. */
    private fun isTrustedOrigin(origin: Uri?): Boolean =
        origin != null && (origin.host == "127.0.0.1" || origin.host == "localhost")

    private val appChromeClient = object : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            runOnUiThread {
                // Video only. The web app never records audio, and RECORD_AUDIO is deliberately not
                // declared — an audio request is denied rather than silently widened.
                val wantsVideoOnly = request.resources.isNotEmpty() &&
                    request.resources.all { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }
                if (!isTrustedOrigin(request.origin) || !wantsVideoOnly) {
                    request.deny()
                    return@runOnUiThread
                }
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) ==
                    PackageManager.PERMISSION_GRANTED
                ) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    pendingWebPermissionRequest?.deny()
                    pendingWebPermissionRequest = request
                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                }
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pendingWebPermissionRequest === request) pendingWebPermissionRequest = null
        }

        // web/index.ts's location bootstrap calls navigator.geolocation automatically on every
        // boot, deliberately unprompted by any user gesture ("Cache-first UI: never block first
        // paint on geolocation... resolves the real fix in the background"). A bare WebViewClient
        // (before this WebChromeClient existed) silently denied this with no dialog, which is
        // exactly the fallback-gracefully behavior that bootstrap is designed around. Raising a
        // REAL native permission dialog here — as onPermissionRequest correctly does for the
        // user-gesture-triggered camera case — instead surfaced a blocking, unscriptable system
        // dialog on every fresh install/data-clear, found via real-device E2E (18-android-
        // keystore-custody, 06-seven-client-real-device-matrix both hung on it). Only grant
        // silently when a permission already exists from some other flow; never prompt.
        override fun onGeolocationPermissionsShowPrompt(
            origin: String,
            callback: GeolocationPermissions.Callback,
        ) {
            runOnUiThread {
                val granted = isTrustedOrigin(Uri.parse(origin)) && listOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION,
                ).any { ContextCompat.checkSelfPermission(this@MainActivity, it) == PackageManager.PERMISSION_GRANTED }
                callback.invoke(origin, granted, false)
            }
        }

        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            // A page can re-trigger before the previous chooser returns; the WebView requires the
            // old callback to be completed (with null) or the input stays wedged.
            fileChooserCallback?.onReceiveValue(null)
            fileChooserCallback = filePathCallback
            return try {
                // System document picker (ACTION_GET_CONTENT / OpenDocument): needs no storage permission.
                fileChooserLauncher.launch(fileChooserParams.createIntent())
                true
            } catch (_: ActivityNotFoundException) {
                fileChooserCallback = null
                filePathCallback.onReceiveValue(null)
                false
            }
        }
    }

    /** From the match alert the user tapped, until the page asks for it. */
    private val openedMatch = java.util.concurrent.atomic.AtomicReference("")
    fun takeOpenedMatch(): String = openedMatch.getAndSet("")
    private fun keepOpenedMatch(opened: Intent?) {
        // Reopened from the recent apps, Android hands over the old intent again: not a new tap.
        if (opened == null || opened.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        opened.getStringExtra(OPEN_MATCH_EXTRA)?.let { openedMatch.set(it.take(2_000)) }
    }

    /** The alert was tapped while this window still existed; onResume tells the page. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        keepOpenedMatch(intent)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        showBackgroundBehindBars()
        if (savedInstanceState == null) keepOpenedMatch(intent)

        // Debug builds only: lets Playwright's _android module (or chrome://inspect)
        // attach to this WebView over adb via Chrome DevTools Protocol. Without this
        // call the WebView is opaque to any external automation regardless of the
        // build's own debuggable flag — see docs/testing/manual-platform-test-plan.md's
        // Android e2e section.
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            // Android's system "Font size" accessibility setting inflates WebView text via
            // font-boosting independent of layout — icons/badges/card widths stay put while
            // text balloons and wraps, breaking fixed-width UI like the chatroom list (seen on
            // a real device with a larger-than-default system font size, 2026-09-29). Pin
            // textZoom to 100 so our own CSS font sizes are always what actually render; users
            // who need larger text should use the in-app UI (none currently exposed) rather
            // than the OS setting silently reflowing a layout that wasn't designed for it.
            settings.textZoom = 100
            webViewClient = packagedPage
            webChromeClient = appChromeClient
        }
        nearbyBridge = NearbyJavascriptBridge(this, webView)
        webView.addJavascriptInterface(nearbyBridge, "IinPublicNearby")
        webView.addJavascriptInterface(NativeCustodyBridge(this), "IinPublicCustody")
        backgroundAgentBridge = BackgroundAgentJavascriptBridge(webView)
        webView.addJavascriptInterface(backgroundAgentBridge, "IinPublicBackground")
        webView.addJavascriptInterface(NativeAttestationBridge(this, webView), "IinPublicAttestation")
        webView.addJavascriptInterface(SharedFileBridge(this), "IinPublicFiles")
        deviceBackup = DeviceBackup(this, webView, NodeForegroundService.LOCAL_PORT) { name ->
            try { backupTargetLauncher.launch(name) } catch (_: ActivityNotFoundException) { deviceBackup.chosen(null) }
        }
        webView.addJavascriptInterface(deviceBackup, "IinPublicBackup")
        // The WebView receives the area inside the system bars, cutout and keyboard on every
        // supported Android version. It also gets the IME state for rotations and floating IMEs.
        root = FrameLayout(this).apply {
            addView(webView, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        val picture = View(this).apply { setBackgroundResource(R.drawable.launch_screen) }
        launchPicture = picture
        root.addView(picture, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val imeType = WindowInsetsCompat.Type.ime()
            val ime = insets.getInsets(imeType)
            view.setPadding(maxOf(bars.left, ime.left), maxOf(bars.top, ime.top), maxOf(bars.right, ime.right), maxOf(bars.bottom, ime.bottom))
            val visible = insets.isVisible(imeType)
            if (imeVisible != visible) {
                imeVisible = visible
                webView.evaluateJavascript(
                    "window.__iinpublicImeVisible = $visible; window.dispatchEvent(new Event('iinpublic-ime-change'));",
                    null,
                )
            }
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        nightAtStart = isNightMode()
        colorWindow()

        // Back does what the page's ‹ does (src/web/ui/back-key.ts). Only with nothing left to step
        // out of does it leave the app, and then the page stays as it is.
        onBackPressedDispatcher.addCallback(this) {
            webView.evaluateJavascript("!!(window.__iinpublic_goBack && window.__iinpublic_goBack())") { wentBack ->
                if (wentBack != "true") moveTaskToBack(true)
            }
        }

        ensureNotificationPermissionThenStart()
    }

    /**
     * The page's background shows behind Android's bars. Android 15 and newer always draw it so; before, the window has to
     * ask, and the theme makes the bars see-through. `enableEdgeToEdge()` does the same with calls that Google Play reports
     * as outdated (PLAY-2; scripts/check-android-outdated-calls.sh keeps them out).
     */
    private fun showBackgroundBehindBars() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) WindowCompat.setDecorFitsSystemWindows(window, false)
    }

    /** The colour around the page, and Android's own icons on it. */
    private fun colorWindow() {
        val night = isNightMode()
        root.setBackgroundColor(if (night) 0xFF15100E.toInt() else 0xFFFFFFFF.toInt())
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    /** Day turns to night with the app open: the page stays, and what is being typed with it (UI-48). */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!::root.isInitialized) return
        colorWindow()
        tellPageDayOrNight()
    }

    /** The WebView itself keeps saying what it was when this window opened (src/web/ui/day-and-night.ts). */
    private fun tellPageDayOrNight() {
        webView.evaluateJavascript("window.__iinpublicNight = ${isNightMode()}; window.dispatchEvent(new Event('iinpublic-night-change'));", null)
    }

    private fun isNightMode(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun hasLocationPermission(): Boolean = LOCATION_PERMISSIONS.any {
        ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
    }

    fun requestLocationPermission() = runOnUiThread {
        if (hasLocationPermission()) notifyPageLocationGranted()
        else locationPermissionLauncher.launch(LOCATION_PERMISSIONS.toTypedArray())
    }

    fun requestBackgroundLocation() = runOnUiThread {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || !hasLocationPermission()) requestLocationPermission()
        else if (!LocationFollower.allowedInBackground(this)) {
            backgroundLocationAskedAt = android.os.SystemClock.elapsedRealtime()
            backgroundLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }

    // Nearby features never open a permission dialog by themselves: the first-launch batch asked
    // once, and Settings → App permissions leads to the system page after that. These report the
    // current grants so the feature turns itself on or stays off.
    fun requestNearbyPermissions() = runOnUiThread { reportNearbyGrants(NEARBY_PERMISSIONS) }

    private fun reportNearbyGrants(permissions: List<String>) {
        nearbyBridge.permissionResult(permissions.associateWith { isGranted(it) })
    }

    private fun isGranted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    /** Settings → App permissions: what Android currently allows, per group. */
    fun permissionStatus(): String {
        val notifications = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || isGranted(Manifest.permission.POST_NOTIFICATIONS)
        return org.json.JSONObject()
            .put("notifications", notifications)
            .put("location", hasLocationPermission())
            // Left out where this build does not offer it: the page then shows neither the switch nor this row.
            .apply { if (LocationFollower.offeredInBackground(this@MainActivity)) put("backgroundLocation", LocationFollower.allowedInBackground(this@MainActivity)) }
            .put("nearby", NEARBY_PERMISSIONS.all { isGranted(it) })
            .put("camera", isGranted(Manifest.permission.CAMERA))
            .toString()
    }

    fun updateNearbyForegroundMode(mode: String, roomId: String) {
        val safeMode = if (mode in listOf("off", "while-open", "always")) mode else "while-open"
        val serviceIntent = Intent(this, NodeForegroundService::class.java).apply {
            action = NodeForegroundService.ACTION_CONFIGURE_NEARBY
            putExtra(NodeForegroundService.NEARBY_MODE_EXTRA, safeMode)
            putExtra(NodeForegroundService.ACTIVE_ROOM_EXTRA, roomId.take(128))
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(serviceIntent)
        else startService(serviceIntent)
    }

    /** Only what Wi-Fi Direct needs. Reports the grant; never prompts (see requestNearbyPermissions). */
    fun requestWifiDirectPermission() = runOnUiThread {
        reportNearbyGrants(listOf(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) Manifest.permission.NEARBY_WIFI_DEVICES else Manifest.permission.ACCESS_FINE_LOCATION))
    }

    fun openNearbySettings(kind: String) = runOnUiThread {
        val intent = when (kind) {
            "wifi" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) Intent(android.provider.Settings.Panel.ACTION_WIFI)
                else Intent(android.provider.Settings.ACTION_WIFI_SETTINGS)
            "location" -> Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            "bluetooth" -> Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS)
            "app" -> Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
            else -> return@runOnUiThread
        }
        try { startActivity(intent) } catch (_: ActivityNotFoundException) { /* no settings screen */ }
    }

    /** OPEN-36 offline nearby: Wi-Fi Direct + BLE presence. Android 12+ shows these as one
     *  "Nearby devices" prompt; Android 10–11 need only Location (BLE there is install-time). */
    fun requestOfflineNearbyPermission() = runOnUiThread {
        reportNearbyGrants(NEARBY_PERMISSIONS.filter { it != Manifest.permission.BLUETOOTH_CONNECT })
    }

    private fun ensureNotificationPermissionThenStart() {
        val missing = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            // Pre-Android 13 POST_NOTIFICATIONS is install-time; nothing to ask.
            missing += Manifest.permission.POST_NOTIFICATIONS
        }
        val prefs = getSharedPreferences(FIRST_LAUNCH_PREFS, MODE_PRIVATE)
        if (!prefs.getBoolean(PERMISSION_BATCH_ASKED_PREF, false)) {
            // Every runtime permission the app needs, asked together ONCE per install, whatever the
            // answers (camera excepted: asked on the first QR scan). Android shows one dialog per
            // group, back to back; nothing prompts by itself after this — Settings → App
            // permissions opens the system page. Installs that already answered the older
            // location-only sheet are not asked for location again. Automation (no human to answer)
            // passes skip_first_launch_location and is treated as already asked — in debug builds
            // only: a release build always asks (AndroidLaunchNetworkPolicy.skipFirstLaunchPrompts).
            val locationAsked = prefs.getBoolean(LOCATION_ASKED_PREF, false)
            prefs.edit().putBoolean(PERMISSION_BATCH_ASKED_PREF, true).putBoolean(LOCATION_ASKED_PREF, true).apply()
            val skip = AndroidLaunchNetworkPolicy.skipFirstLaunchPrompts(
                BuildConfig.DEBUG,
                intent?.getBooleanExtra(SKIP_FIRST_LAUNCH_LOCATION_EXTRA, false) == true,
            )
            if (!skip) {
                if (!locationAsked) missing += LOCATION_PERMISSIONS.filter { !isGranted(it) }
                missing += NEARBY_PERMISSIONS.filter {
                    !isGranted(it) && it !in missing && !(locationAsked && it in LOCATION_PERMISSIONS)
                }
            }
        }
        if (missing.isEmpty()) {
            startNodeService()
            waitForNodeThenLoad()
        } else {
            startupPermissionLauncher.launch(missing.toTypedArray())
        }
    }

    /** The page may have booted while the sheet was open; its background fix was denied then. */
    private fun notifyPageLocationGranted() = tellPage("iinpublic-location-granted")

    private fun tellPage(event: String) {
        if (!::webView.isInitialized) return
        webView.post { webView.evaluateJavascript("window.dispatchEvent(new Event('$event'))", null) }
    }

    private fun startNodeService() {
        val intent = Intent(this, NodeForegroundService::class.java)
        // e2e/manual multi-device testing: `adb shell am start -n com.iinpublic.app/.MainActivity
        // --es hub_gun_url "http://<host>:<port>/gun"` overrides the production default so this
        // device dials a local/test hub instead — see docs/testing/manual-platform-test-plan.md.
        // Absent in normal (Play Store / sideloaded) launches, so production behavior is unchanged.
        // Test-only network isolation must never alter a production launch. MainActivity is the
        // exported launcher, so merely documenting these Intent extras as "debug only" is not a
        // security boundary: another app could otherwise redirect the relay or suppress LAN.
        AndroidLaunchNetworkPolicy.hubOverride(
            BuildConfig.DEBUG,
            this.intent?.getStringExtra(NodeForegroundService.HUB_GUN_URL_EXTRA),
        )?.let { override ->
            intent.putExtra(NodeForegroundService.HUB_GUN_URL_EXTRA, override)
        }
        if (AndroidLaunchNetworkPolicy.disableLanDiscovery(
                BuildConfig.DEBUG,
                this.intent?.getBooleanExtra(NodeForegroundService.DISABLE_LAN_DISCOVERY_EXTRA, false) == true,
            )) {
            intent.putExtra(NodeForegroundService.DISABLE_LAN_DISCOVERY_EXTRA, true)
        }
        if (BuildConfig.DEBUG
            && this.intent?.getBooleanExtra(NodeForegroundService.WIFI_DIRECT_ONLY_EXTRA, false) == true) {
            intent.putExtra(NodeForegroundService.WIFI_DIRECT_ONLY_EXTRA, true)
        }
        if (BuildConfig.DEBUG
            && this.intent?.getBooleanExtra(NodeForegroundService.PORTABLE_CORE_TESTS_EXTRA, false) == true) {
            intent.putExtra(NodeForegroundService.PORTABLE_CORE_TESTS_EXTRA, true)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            startService(intent)
        }
    }

    private fun waitForNodeThenLoad() {
        // Permission callbacks and activity lifecycle delivery can both reach this method. Only
        // one poller may own the eventual loadUrl, otherwise the SPA boots and joins Global twice.
        synchronized(this) {
            if (nodeLoadScheduled) return
            nodeLoadScheduled = true
        }
        val port = NodeForegroundService.LOCAL_PORT
        // Before the Node is up: started before the WebView instead, it made a slow tablet's first
        // screen 2 s later and nothing sooner (2026-12-24).
        webView.loadUrl(
            "http://127.0.0.1:$port/?native_platform=android" +
                "&app_version=${BuildConfig.VERSION_NAME}" +
                // Debug APKs use the small debug Place-creation threshold (CONFIG).
                (if (BuildConfig.DEBUG) "&app_debug=1" else "") +
                "&perf_process_launch_ms=$activityLaunchEpochMs" +
                DeviceBackup.pageQuery(this) +
                wifiDirectLinkQuery()
        )
        // The page says when its first screen is drawn; a page that cannot must not stay covered.
        webView.postDelayed({ firstScreenShown() }, LAUNCH_PICTURE_MAX_MS)
        Thread {
            // First launch on older phones can spend 30–45 seconds unpacking the embedded Node
            // project. The page is open meanwhile and waits for its node (PackagedPage).
            val deadline = System.currentTimeMillis() + 10 * 60_000
            while (System.currentTimeMillis() < deadline) {
                if (portOpen(port)) {
                    val nodeHealthReadyEpochMs = System.currentTimeMillis()
                    packagedPage.nodeIsUp()
                    runOnUiThread {
                        webView.evaluateJavascript(
                            "if (window.__iinpublicStartupMetrics) window.__iinpublicStartupMetrics.host.nodeHealthReadyEpochMs = $nodeHealthReadyEpochMs",
                            null,
                        )
                    }
                    return@Thread
                }
                Thread.sleep(100)
            }
            packagedPage.nodeIsUp()
            runOnUiThread {
                firstScreenShown()
                webView.loadData(
                    "<h2>IinPublic node did not start</h2><p>Close the app and open it again.</p>",
                    "text/html", "utf-8"
                )
            }
        }.start()
    }

    fun firstScreenShown() = runOnUiThread {
        val picture = launchPicture ?: return@runOnUiThread
        launchPicture = null
        picture.animate().alpha(0f).setDuration(150).withEndAction { (picture.parent as? ViewGroup)?.removeView(picture) }
    }

    /** Device testing: `adb shell am start ... --ez wifi_direct_link true|false` toggles the
     *  OPEN-36 Wi-Fi Direct link flag (the web side persists it in localStorage). */
    internal companion object {
        private const val LAUNCH_PICTURE_MAX_MS = 12_000L
        private const val FIRST_LAUNCH_PREFS = "iinpublic_first_launch_v1"
        private const val LOCATION_ASKED_PREF = "location_asked"
        private const val PERMISSION_BATCH_ASKED_PREF = "permission_batch_asked"
        /** Wi-Fi Direct + Bluetooth: one "Nearby devices" group on Android 12+; Location before that
         *  (Bluetooth is install-time there). */
        private val NEARBY_PERMISSIONS: List<String> = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.NEARBY_WIFI_DEVICES)
            else add(Manifest.permission.ACCESS_FINE_LOCATION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(Manifest.permission.BLUETOOTH_SCAN)
                add(Manifest.permission.BLUETOOTH_ADVERTISE)
                add(Manifest.permission.BLUETOOTH_CONNECT)
            }
        }
        /** Test harness: no human can answer the first-launch location sheet. */
        const val SKIP_FIRST_LAUNCH_LOCATION_EXTRA = "skip_first_launch_location"
        const val SKIP_FIRST_RUN_TOUR_EXTRA = "skip_first_run_tour"
        const val OPEN_MATCH_EXTRA = "open_match"
        // Precise and approximate together on every version: the dialog still lets the user pick
        // "Approximate". COARSE only (Android 13+, until 2026-12-14) put my own map 1-3 km off;
        // others only ever get the public grid square (owner 2026-12-14).
        private val LOCATION_PERMISSIONS =
            listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        private const val WIFI_DIRECT_LINK_EXTRA = "wifi_direct_link"
        private const val DROP_REMOTE_CANDIDATES_EXTRA = "p2p_drop_remote_candidates"

        /** OPEN-38: true while the UI is visible — MailboxWatcher stays quiet then. */
        @Volatile
        internal var isInForeground = false

        /** Runs JavaScript in the live page, if there is one (any thread). */
        @Volatile
        private var pageScript: ((String) -> Unit)? = null

        /**
         * OPEN-73: MailboxWatcher's long-poll saw a new envelope; the page drains at once instead of
         * polling every 3 s through the embedded node.
         */
        internal fun notifyMailboxChanged() {
            pageScript?.invoke("window.dispatchEvent(new Event('iinpublic-mailbox-changed'));")
        }
    }

    private fun wifiDirectLinkQuery(): String {
        // Every query override below exists only to isolate physical E2E paths. A release always
        // boots with the production defaults: internet relay, LAN, Wi-Fi Direct, and BLE enabled;
        // the user's persisted Settings choices are then applied by the web app.
        if (!AndroidLaunchNetworkPolicy.allowsTestOverrides(BuildConfig.DEBUG)) return ""
        val launch = intent ?: return ""
        var query = ""
        if (launch.hasExtra(WIFI_DIRECT_LINK_EXTRA)) {
            query += "&wifi_direct_link=" + (if (launch.getBooleanExtra(WIFI_DIRECT_LINK_EXTRA, false)) "1" else "0")
        }
        // Debug only (`--es p2p_drop_remote_candidates 192.168.10.`): simulate different networks
        // on a shared LAN so the Wi-Fi Direct upgrade can be exercised on a desk.
        launch.getStringExtra(DROP_REMOTE_CANDIDATES_EXTRA)?.takeIf { it.matches(Regex("^[0-9a-fA-F.:]{2,40}$")) }?.let {
            query += "&p2p_drop_remote_candidates=" + Uri.encode(it)
        }
        // Debug only (`--ez disable_lan_discovery true`): also skip the page's NSD LAN discovery,
        // so phones on one LAN exercise the offline Wi-Fi Direct path.
        if (launch.getBooleanExtra(NodeForegroundService.DISABLE_LAN_DISCOVERY_EXTRA, false)) query += "&nearby_lan=0"
        // Debug only (`--ez disable_ble_presence true`): exercise the Wi-Fi-only discovery paths.
        if (launch.getBooleanExtra("disable_ble_presence", false)) query += "&nearby_ble=0"
        // Debug only (`--ez skip_first_run_tour true`): no first-run tour (test automation).
        if (launch.getBooleanExtra(SKIP_FIRST_RUN_TOUR_EXTRA, false)) query += "&skip_tour=1"
        // Debug only (`--ez stay_out_of_nearby true`): a test phone on the public hub meets nobody.
        if (launch.getBooleanExtra("stay_out_of_nearby", false)) query += "&nearby=off"
        return query
    }

    private fun portOpen(port: Int): Boolean = try {
        val conn = URL("http://127.0.0.1:$port/health").openConnection() as HttpURLConnection
        conn.connectTimeout = 500
        conn.readTimeout = 500
        conn.requestMethod = "GET"
        val code = conn.responseCode
        conn.disconnect()
        code in 200..499
    } catch (_: Exception) {
        false
    }

    override fun onResume() {
        super.onResume()
        isInForeground = true
        NodeForegroundService.updatePeerForeground(true)
        // Opened from the launcher too, not only by tapping the alert (which removes itself).
        MailboxWatcher.clearWaitingNotification(this)
        if (awaitingLocationFromSettings && hasLocationPermission()) {
            awaitingLocationFromSettings = false
            notifyPageLocationGranted()
        }
        // Android WebView does not consistently emit the browser visibilitychange event when an
        // Activity returns from HOME (observed on Android 14 hardware). Tell the SPA explicitly so
        // it can rebuild stale WebRTC room links and drain pending encrypted mailbox work.
        if (::webView.isInitialized) {
            val page = webView
            pageScript = { script -> page.post { page.evaluateJavascript(script, null) } }
            webView.post {
                webView.evaluateJavascript("window.__iinpublicNativePaused = false; window.dispatchEvent(new Event('iinpublic-native-resume'));", null)
            }
        }
    }

    override fun onPause() {
        isInForeground = false
        NodeForegroundService.updatePeerForeground(false)
        // The page's visibilityState stays "visible" when the screen turns off or the app goes to
        // the background (this Activity never pauses the WebView). Tell the SPA, so background
        // polls can slow down (OPEN-73); JavaScript keeps running for mesh delivery.
        if (::webView.isInitialized) {
            webView.evaluateJavascript("window.__iinpublicNativePaused = true; window.dispatchEvent(new Event('iinpublic-native-pause'));", null)
        }
        super.onPause()
    }

    override fun onDestroy() {
        // The connected-device foreground service, not this Activity, owns nearby discovery.
        // Detach only the UI event sink; "Always" mode continues across Activity recreation.
        pageScript = null
        nearbyBridge.detach()
        backgroundAgentBridge.close()
        webView.destroy()
        super.onDestroy()
    }
}
