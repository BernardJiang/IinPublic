package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Test

/** native-app/12: Wi-Fi Direct discovery must not take the radio while Wi-Fi rejoins its network. */
class WifiDirectRejoinGraceTest {
    private val grace = WifiDirectGroupController.STA_REJOIN_GRACE_MS

    @Test
    fun runsAtOnceWhenWifiWasNotSeenTurningOn() {
        assertEquals(0L, WifiDirectGroupController.rejoinGraceRemainingMs(100_000L, 0L))
    }

    @Test
    fun waitsOutTheRestOfTheGraceRightAfterWifiTurnsOn() {
        assertEquals(grace, WifiDirectGroupController.rejoinGraceRemainingMs(50_000L, 50_000L))
        assertEquals(grace - 4_000L, WifiDirectGroupController.rejoinGraceRemainingMs(54_000L, 50_000L))
    }

    @Test
    fun runsOnceTheGraceHasPassed() {
        assertEquals(0L, WifiDirectGroupController.rejoinGraceRemainingMs(50_000L + grace, 50_000L))
        assertEquals(0L, WifiDirectGroupController.rejoinGraceRemainingMs(500_000L, 50_000L))
    }
}
