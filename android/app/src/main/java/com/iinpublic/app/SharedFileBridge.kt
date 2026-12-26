package com.iinpublic.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * A file someone shared, opened in the phone's own app for it (src/web/ui/open-file-elsewhere.ts).
 * The page sends the bytes in parts; the copy lives in the cache folder until the next start, and
 * the other app may read that one file only.
 */
internal class SharedFileBridge(private val activity: Activity) {
    private val folder = File(activity.cacheDir, FOLDER)
    private val files = java.util.concurrent.ConcurrentHashMap<String, Pair<File, String>>()

    init { Thread { folder.listFiles()?.forEach { it.deleteRecursively() } }.start() }

    @JavascriptInterface fun begin(name: String, mimeType: String): String {
        val safe = safeName(name)
        val type = openableType(safe, mimeType) ?: return ""
        return try {
            val token = UUID.randomUUID().toString()
            val file = File(File(folder, token).apply { mkdirs() }, safe)
            file.writeBytes(ByteArray(0))
            files[token] = file to type
            token
        } catch (_: java.io.IOException) { "" }
    }

    @JavascriptInterface fun append(token: String, base64: String): Boolean {
        val file = files[token]?.first ?: return false
        return try { file.appendBytes(Base64.decode(base64, Base64.NO_WRAP)); true } catch (_: Exception) { false }
    }

    @JavascriptInterface fun open(token: String): Boolean {
        val (file, type) = files.remove(token) ?: return false
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", file)
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        var opened = false
        val done = CountDownLatch(1)
        activity.runOnUiThread {
            opened = try { activity.startActivity(view); true } catch (_: ActivityNotFoundException) { false } catch (_: SecurityException) { false }
            done.countDown()
        }
        return done.await(5, TimeUnit.SECONDS) && opened
    }

    internal companion object {
        const val FOLDER = "shared-files"
        private const val APP_PACKAGE = "application/vnd.android.package-archive"

        /** The sender chose the name: no folders, nothing hidden, not endless. */
        fun safeName(name: String): String =
            name.substringAfterLast('/').substringAfterLast('\\').filter { it >= ' ' && it !in "<>:\"|?*" }.trimStart('.').takeLast(120).ifBlank { "file" }

        /** What Android is asked to open; null for an app package: a chat must not install apps. */
        fun openableType(name: String, mimeType: String, byExtension: (String) -> String? = { MimeTypeMap.getSingleton().getMimeTypeFromExtension(it) }): String? {
            val extension = name.substringAfterLast('.', "").lowercase()
            val type = mimeType.lowercase().takeIf { Regex("[a-z0-9.+-]+/[a-z0-9.+-]+").matches(it) && it != "application/octet-stream" }
                ?: byExtension(extension) ?: "application/octet-stream"
            return if (extension in listOf("apk", "apks", "xapk", "apkm") || type == APP_PACKAGE) null else type
        }
    }
}
