package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class DeviceBackupTest {
    @get:Rule val folder = TemporaryFolder()
    private fun put(name: String, text: String) = File(folder.root, name).apply { parentFile?.mkdirs() }.writeText(text)

    @Test
    fun `a copy whose data moved on stays quiet until a restore brings data back`() {
        assertFalse(DeviceBackup.hasMoved(folder.root))
        put("moved.json", """{"at":1}""")
        assertTrue(DeviceBackup.hasMoved(folder.root))
        put("restore-ready/complete.json", """{"at":2}""")
        assertFalse(DeviceBackup.hasMoved(folder.root))
    }

    @Test
    fun `a restore waiting for the node counts before an earlier one`() {
        assertNull(DeviceBackup.restoredAt(folder.root))
        put("restored.json", """{"at":1}""")
        assertEquals(1L, DeviceBackup.restoredAt(folder.root))
        put("restore-ready/complete.json", """{"at":2}""")
        assertEquals(2L, DeviceBackup.restoredAt(folder.root))
    }

    @Test
    fun `the node's reason reaches the page, anything else is just a failure`() {
        assertEquals("full", DeviceBackup.errorCode("""{"ok":false,"code":"full"}"""))
        assertEquals("failed", DeviceBackup.errorCode("""{"ok":false}"""))
        assertEquals("failed", DeviceBackup.errorCode("<html>"))
        assertEquals("failed", DeviceBackup.errorCode(null))
    }

    @Test
    fun `the signer is written like the website's list writes it`() {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", DeviceBackup.sha256("abc".toByteArray()))
    }
}
