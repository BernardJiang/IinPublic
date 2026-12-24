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
    fun `everything the Node has to answer waits for it`() {
        for (path in listOf("/api/core", "/api/device-channel", "/gun", "/gun/x", "/../main.js", "/folder/")) {
            assertEquals(path, emptyList<String>(), PackagedPage.packagedFiles(path))
        }
    }
}
