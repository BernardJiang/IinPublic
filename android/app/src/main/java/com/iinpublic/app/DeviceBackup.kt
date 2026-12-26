package com.iinpublic.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.util.Log
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * The backup file on the phone (BUG-8, src/web/services/device-backup.ts). The node writes and locks
 * the file; this puts it where the person chose and starts the app again after a restore. The bytes go
 * from the node straight into the chosen document, never through the page.
 */
internal class DeviceBackup(
    private val activity: MainActivity,
    private val webView: WebView,
    private val port: Int,
    private val askWhere: (String) -> Unit,
) {
    @Volatile private var target: Uri? = null

    @JavascriptInterface fun choose(fileName: String) = activity.runOnUiThread { askWhere(SharedFileBridge.safeName(fileName)) }

    /** The document picker came back; null when the person left it. */
    fun chosen(uri: Uri?) {
        target = uri
        answer(JSONObject().put("chosen", uri != null))
    }

    @JavascriptInterface fun save(requestJson: String) {
        val uri = target
        target = null
        Thread {
            keepScreenOn(true)
            val error = if (uri == null) "failed" else write(uri, requestJson)
            keepScreenOn(false)
            answer(if (error == null) JSONObject().put("saved", true) else JSONObject().put("error", error))
        }.start()
    }

    /** The node takes the restored data when it starts, and it lives as long as this process. */
    @JavascriptInterface fun restart() = activity.runOnUiThread {
        val again = Intent.makeRestartActivityTask(ComponentName(activity, MainActivity::class.java))
        // Device testing: the same test hub as before, never the real one.
        if (BuildConfig.DEBUG) activity.intent?.extras?.let(again::putExtras)
        activity.startActivity(again)
        Runtime.getRuntime().exit(0)
    }

    /** Null when the whole file is written, else what went wrong; then no part of a file stays behind. */
    private fun write(uri: Uri, requestJson: String): String? {
        val error = try {
            val node = URL("http://127.0.0.1:$port/api/device-backup").openConnection() as HttpURLConnection
            try {
                node.requestMethod = "POST"
                node.connectTimeout = 10_000
                node.readTimeout = 5 * 60_000
                node.doOutput = true
                node.setRequestProperty("Content-Type", "application/json")
                node.setRequestProperty("Authorization", "Bearer ${NodeForegroundService.localNodeToken()}")
                node.outputStream.use { it.write(requestJson.toByteArray()) }
                if (node.responseCode != 200) {
                    errorCode(node.errorStream?.bufferedReader()?.use { it.readText() })
                } else {
                    val file = activity.contentResolver.openOutputStream(uri, "wt") ?: throw IOException("no output")
                    // A node that failed halfway cuts the connection: reading then throws.
                    file.use { out -> node.inputStream.use { it.copyTo(out, 64 * 1024) } }
                    null
                }
            } finally {
                node.disconnect()
            }
        } catch (failure: Exception) {
            Log.w(TAG, "backup not written: ${failure.javaClass.simpleName} ${failure.message}")
            if (failure.message.orEmpty().contains("ENOSPC")) "full" else "failed"
        }
        if (error != null) runCatching { DocumentsContract.deleteDocument(activity.contentResolver, uri) }
        return error
    }

    private fun answer(detail: JSONObject) = activity.runOnUiThread {
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('iinpublic-backup', { detail: $detail }))", null)
    }

    private fun keepScreenOn(on: Boolean) = activity.runOnUiThread {
        if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    internal companion object {
        private const val TAG = "IinPublicBackup"
        private const val PLAY = "com.android.vending"

        fun errorCode(body: String?): String =
            Regex("\"code\":\"([a-z-]+)\"").find(body.orEmpty())?.groupValues?.get(1) ?: "failed"

        private fun dataDir(context: Context) = File(context.filesDir, "node-data")

        /** This copy's data went into a backup file: it must not act for the person any more. */
        fun hasMoved(context: Context): Boolean = hasMoved(dataDir(context))
        fun hasMoved(dataDir: File): Boolean = File(dataDir, "moved.json").exists() && !File(dataDir, "restore-ready/complete.json").exists()

        /** When this device was restored. Read before the node runs, which moves the first file's mark into the second. */
        fun restoredAt(dataDir: File): Long? = listOf("restore-ready/complete.json", "restored.json").firstNotNullOfOrNull { name ->
            runCatching { Regex("\"at\":(\\d+)").find(File(dataDir, name).readText())?.groupValues?.get(1)?.toLong() }.getOrNull()
        }

        /** For the page's address: what it must know before its node answers. */
        fun pageQuery(context: Context): String = buildString {
            if (hasMoved(context)) append("&moved=1")
            restoredAt(dataDir(context))?.let { append("&restored_at=$it") }
            append("&install_source=").append(if (installer(context) == PLAY) "play" else "other")
            signer(context)?.let { append("&app_signer=$it") }
        }

        private fun installer(context: Context): String? = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
            else @Suppress("DEPRECATION") context.packageManager.getInstallerPackageName(context.packageName)
        }.getOrNull()

        /** SHA-256 of the certificate this app is signed with: only a file with the same one updates it. */
        private fun signer(context: Context): String? = runCatching {
            val manager = context.packageManager
            val certificates = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P)
                manager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo?.apkContentsSigners
            else @Suppress("DEPRECATION", "PackageManagerGetSignatures")
                manager.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES).signatures
            certificates?.firstOrNull()?.let { sha256(it.toByteArray()) }
        }.getOrNull()

        fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }
}
