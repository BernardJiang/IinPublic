package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Test

class PackagedPageTest {
    @Test
    fun `the page and its files come from the package`() {
        assertEquals(listOf("dist/web/index.html"), PackagedPage.packagedFiles("/"))
        assertEquals(listOf("dist/web/bundle.js", "public/bundle.js"), PackagedPage.packagedFiles("/bundle.js"))
        assertEquals("text/javascript", PackagedPage.mimeType("dist/web/maplibre/maplibre-gl-worker.mjs"))
        assertEquals("image/webp", PackagedPage.mimeType("dist/web/assets/world-map.webp"))
    }

    @Test
    fun `only the page of this app stays in this window`() {
        assertEquals(true, PackagedPage.isOwnPage("http", "127.0.0.1", 8765, 8765))
        assertEquals(false, PackagedPage.isOwnPage("https", "example.com", -1, 8765))
        assertEquals(false, PackagedPage.isOwnPage("http", "127.0.0.1", 9000, 8765))
        assertEquals(false, PackagedPage.isOwnPage("http", "127.0.0.1.example.com", 8765, 8765))
        assertEquals(false, PackagedPage.isOwnPage("javascript", null, -1, 8765))
    }

    @Test
    fun `everything the Node has to answer waits for it`() {
        for (path in listOf("/api/core", "/api/device-channel", "/gun", "/gun/x", "/../main.js", "/folder/")) {
            assertEquals(path, emptyList<String>(), PackagedPage.packagedFiles(path))
        }
    }
}
