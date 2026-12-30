package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Test

/** BUG-33: a join sent into a running peer search left the PH-1's Wi-Fi stuck until it was restarted. */
class JoinAfterSearchTest {
    private val log = mutableListOf<String>()
    private val timers = mutableListOf<Pair<Runnable, Long>>()
    private val joins = JoinAfterSearch(
        stopSearch = { log += "search stopped" },
        post = { run, delay -> timers += run to delay },
        cancel = { run -> timers.removeAll { it.first === run } },
    )

    private fun timePasses() = timers.toList().also { timers.clear() }.forEach { it.first.run() }

    @Test
    fun theSearchIsStoppedFirstAndTheJoinWaitsForItsLastScan() {
        joins.join { log += "join" }
        assertEquals(listOf("search stopped"), log)
        assertEquals(listOf(JoinAfterSearch.SETTLE_MS), timers.map { it.second })
        timePasses()
        assertEquals(listOf("search stopped", "join"), log)
    }

    @Test
    fun aJoinGivenUpWhileItWaitsNeverGoesOut() {
        joins.join { log += "join" }
        joins.drop()
        timePasses()
        assertEquals(listOf("search stopped"), log)
    }

    @Test
    fun onlyTheNewestJoinGoesOut() {
        joins.join { log += "first" }
        joins.join { log += "second" }
        timePasses()
        assertEquals(listOf("search stopped", "search stopped", "second"), log)
    }
}
