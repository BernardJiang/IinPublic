package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationFollowerTest {
    @Test fun tellsTheNodeOfTheFirstFixAndOfAMove() {
        assertTrue(LocationFollower.worthTelling(null, 0, false))
        assertTrue(LocationFollower.worthTelling(60f, 1_000, false))
        assertFalse(LocationFollower.worthTelling(30f, 60_000, false))
    }
    @Test fun aDailyTrackNeedsSmallerSteps() = assertTrue(LocationFollower.worthTelling(30f, 60_000, true))
    @Test fun saysNowAndThenThatThePhoneIsStillThere() = assertTrue(LocationFollower.worthTelling(0f, 15 * 60_000, false))
    @Test fun looksWithGpsLessOftenWhereItFindsNothing() =
        assertEquals(listOf(5L, 10L, 20L, 40L, 40L), (0..4).map { LocationFollower.gpsLookAfterMs(it) / 60_000 })
}
