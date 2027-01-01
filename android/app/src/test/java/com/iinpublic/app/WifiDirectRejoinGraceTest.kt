package com.iinpublic.app

import android.net.wifi.SupplicantState
import org.junit.Assert.assertEquals
import org.junit.Test

/** native-app/12: Wi-Fi Direct discovery must not take the radio while Wi-Fi rejoins its network. */
class WifiDirectRejoinGraceTest {
    private val max = WifiDirectGroupController.STA_REJOIN_MAX_MS
    private val recheck = WifiDirectGroupController.STA_REJOIN_RECHECK_MS

    private fun remaining(now: Long, enabledAt: Long, connected: Boolean = false) =
        WifiDirectGroupController.rejoinGraceRemainingMs(now, enabledAt, connected)

    @Test
    fun runsAtOnceWhenWifiWasNotSeenTurningOn() {
        assertEquals(0L, remaining(100_000L, 0L))
    }

    @Test
    fun waitsAndLooksAgainWhileWifiHasNotRejoined() {
        assertEquals(recheck, remaining(50_000L, 50_000L))
        // 19 s after Wi-Fi came back, still not rejoined (the PH-1 under load): keep waiting.
        assertEquals(recheck, remaining(69_000L, 50_000L))
        assertEquals(1_000L, remaining(50_000L + max - 1_000L, 50_000L))
    }

    @Test
    fun runsAsSoonAsWifiHasRejoined() {
        assertEquals(0L, remaining(52_000L, 50_000L, connected = true))
    }

    @Test
    fun runsAfterTheCapWithNoNetworkToRejoin() {
        assertEquals(0L, remaining(50_000L + max, 50_000L))
        assertEquals(0L, remaining(500_000L, 50_000L))
    }

    @Test
    fun aNetworkIsBeingJoinedFromTheFirstStepUntilThePhoneHasItsAddress() {
        val joining = { state: SupplicantState?, connected: Boolean -> WifiDirectGroupController.isJoining(state, connected) }
        assertEquals(true, joining(SupplicantState.ASSOCIATING, false))
        assertEquals(true, joining(SupplicantState.FOUR_WAY_HANDSHAKE, false))
        assertEquals(true, joining(SupplicantState.COMPLETED, false))
        assertEquals(false, joining(SupplicantState.COMPLETED, true))
        // No network in range: looking for one goes on all day and must not keep groups from forming.
        assertEquals(false, joining(SupplicantState.SCANNING, false))
        assertEquals(false, joining(SupplicantState.DISCONNECTED, false))
        assertEquals(false, joining(null, false))
    }
}
