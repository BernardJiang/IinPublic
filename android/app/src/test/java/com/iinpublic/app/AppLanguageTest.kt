package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppLanguageTest {
    @Test
    fun theAppsLanguageCountsNotThePhones() {
        assertTrue(AppLanguage.isChinese("zh", "en"))
        assertFalse(AppLanguage.isChinese("en", "zh"))
    }

    @Test
    fun beforeTheAppSaidItThePhonesLanguageCounts() {
        assertTrue(AppLanguage.isChinese(null, "zh"))
        assertFalse(AppLanguage.isChinese(null, "de"))
    }

    @Test
    fun theLastingNotificationSaysWhatTheAppDoes() {
        assertEquals("Looking for people to talk with", AppLanguage.nodeStatus("while-open", false, false))
        assertEquals("已连接 · 已暂停寻找附近的人", AppLanguage.nodeStatus("always", true, true))
        assertEquals("Connected · not looking for people nearby", AppLanguage.nodeStatus("off", true, false))
    }
}
