package com.iinpublic.app

import android.content.Context
import java.util.Locale

/**
 * The language chosen in the app (Settings), for the words Android shows outside it. The page says
 * it on every start and change; until it has, the phone's language counts.
 */
object AppLanguage {
    private const val PREFS = "iinpublic_app_language"
    private const val KEY = "language"

    fun remember(context: Context, language: String) {
        if (language != "zh" && language != "en") return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, language).apply()
    }

    fun isChinese(context: Context): Boolean =
        isChinese(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null), Locale.getDefault().language)

    /** Pure, unit-tested. */
    internal fun isChinese(chosen: String?, phone: String): Boolean = (chosen ?: phone) == "zh"

    /** The line of the lasting notification: what the app does now (pure, unit-tested). */
    internal fun nodeStatus(mode: String, paused: Boolean, zh: Boolean): String = when {
        mode == "off" -> if (zh) "已连接 · 不寻找附近的人" else "Connected · not looking for people nearby"
        paused -> if (zh) "已连接 · 已暂停寻找附近的人" else "Connected · looking nearby is paused"
        else -> if (zh) "正在寻找可以交谈的人" else "Looking for people to talk with"
    }
}
