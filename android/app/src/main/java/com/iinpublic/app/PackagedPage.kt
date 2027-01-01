package com.iinpublic.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.AssetManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Opens the page while its Node is still starting (2 s on a phone, 7 s on a tablet, longer after an
 * update, which used to be a blank window). Until the Node answers, the page's own files come from
 * the app package, the same files the Node serves, with the same security headers
 * (page-headers.json; a unit test compares it with the server). Any other request to the Node
 * waits for it. Once the Node is up this does nothing.
 */
internal class PackagedPage(private val assets: AssetManager, private val port: Int, private val onLoaded: () -> Unit) : WebViewClient() {
    private val nodeUp = CountDownLatch(1)

    private val headers: Map<String, String> by lazy {
        val json = JSONObject(assets.open("$ROOT/page-headers.json").bufferedReader().use { it.readText() })
        json.keys().asSequence().associateWith { json.getString(it) }
    }

    fun nodeIsUp() = nodeUp.countDown()

    /** Also when the page loads itself again in the same window. */
    override fun onPageFinished(view: WebView, url: String) = onLoaded()

    /**
     * Only the app's own page may load in this window: it can reach the identity key through its
     * JavaScript bridges. A link from a chat or the map's credits opens in the phone's browser.
     */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url
        if (isOwnPage(url.scheme, url.host, url.port, port)) return false
        if (request.isForMainFrame && url.scheme in OUTSIDE_SCHEMES) {
            try {
                view.context.startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE))
            } catch (_: ActivityNotFoundException) { /* no browser: stay */ }
        }
        return true
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (nodeUp.count == 0L || url.scheme != "http" || url.host != "127.0.0.1" || url.port != port) return null
        if (request.method == "GET") packaged(url.path ?: "/")?.let { return it }
        // Called on a background thread. The page asks again if this was not long enough.
        try { nodeUp.await(MAX_WAIT_S, TimeUnit.SECONDS) } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
        return null
    }

    private fun packaged(path: String): WebResourceResponse? {
        for (candidate in packagedFiles(path)) {
            val stream = try { assets.open("$ROOT/$candidate") } catch (_: IOException) { continue }
            val type = mimeType(candidate)
            return WebResourceResponse(type, if (isText(type)) "utf-8" else null, 200, "OK", headers, stream)
        }
        return null
    }

    internal companion object {
        private const val ROOT = "nodejs-project"
        private const val MAX_WAIT_S = 15L
        private val OUTSIDE_SCHEMES = setOf("http", "https", "mailto", "tel")

        fun isOwnPage(scheme: String?, host: String?, urlPort: Int, port: Int): Boolean =
            scheme == "http" && host == "127.0.0.1" && urlPort == port

        /** Where the Node would find this path: the web app first, then the public files. */
        fun packagedFiles(path: String): List<String> {
            if (path == "/") return listOf("dist/web/index.html")
            val name = path.trimStart('/')
            if (name.isEmpty() || name.endsWith("/") || ".." in name || name.startsWith("api/") || name == "gun" || name.startsWith("gun/")) return emptyList()
            return listOf("dist/web/$name", "public/$name")
        }

        fun mimeType(file: String): String = when (file.substringAfterLast('.', "").lowercase()) {
            "html" -> "text/html"
            "js", "mjs" -> "text/javascript"
            "css" -> "text/css"
            "json", "map" -> "application/json"
            "webp" -> "image/webp"
            "png" -> "image/png"
            "svg" -> "image/svg+xml"
            "ico" -> "image/x-icon"
            "wasm" -> "application/wasm"
            else -> "application/octet-stream"
        }

        fun isText(type: String): Boolean = type.startsWith("text/") || type == "application/json" || type == "image/svg+xml"
    }
}
