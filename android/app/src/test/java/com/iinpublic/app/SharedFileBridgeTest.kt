package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Test

class SharedFileBridgeTest {
    @Test
    fun `the sender's name cannot leave the folder`() {
        assertEquals("passwd", SharedFileBridge.safeName("../../etc/passwd"))
        assertEquals("menu.pdf", SharedFileBridge.safeName("C:\\docs\\menu.pdf"))
        assertEquals("file", SharedFileBridge.safeName(".."))
    }

    @Test
    fun `a wrong or missing type comes from the name, and an app package is refused`() {
        val known = { extension: String -> mapOf("pdf" to "application/pdf", "apk" to "application/vnd.android.package-archive")[extension] }
        assertEquals("video/mp4", SharedFileBridge.openableType("a.mp4", "video/mp4", known))
        assertEquals("application/pdf", SharedFileBridge.openableType("menu.pdf", "", known))
        assertEquals("application/octet-stream", SharedFileBridge.openableType("thing", "not a type", known))
        assertEquals(null, SharedFileBridge.openableType("game.apk", "application/pdf", known))
        assertEquals(null, SharedFileBridge.openableType("game", "application/vnd.android.package-archive", known))
    }
}
