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
    /** BUG-20: steady GPS made Huawei stop the app; on the way it is one look a minute now. */
    @Test fun looksOnceAMinuteOnTheWayAndNotWhileLyingStill() {
        assertTrue(LocationFollower.lookDue(true, 60_000, 5_000, 0))
        assertFalse(LocationFollower.lookDue(true, 20_000, 5_000, 0)) // the timer and the alarm both ask
        assertFalse(LocationFollower.lookDue(true, 60_000, 5_000, 0, gpsMisses = 1)) // in a building: every other minute
        assertTrue(LocationFollower.lookDue(true, 5 * 60_000, 5_000, 0, gpsMisses = 9))
        assertFalse(LocationFollower.lookDue(false, 60 * 60_000, 60_000, 0))
        assertTrue(LocationFollower.lookDue(false, 60 * 60_000, 5 * 60_000, 0))
    }
    @Test fun aWalkerIsOnTheWayButAnInexactFixIsNoMove() {
        assertTrue(LocationFollower.movedOn(55f, 10f))
        assertFalse(LocationFollower.movedOn(55f, 200f))
        assertFalse(LocationFollower.movedOn(30f, 10f))
    }
    @Test fun looksAMinuteApartHoweverLongALookTook() {
        assertEquals(30_000L, LocationFollower.nextCheckMs(0, 0))
        assertEquals(10_000L, LocationFollower.nextCheckMs(20_000, 20_000))
        assertEquals(30_000L, LocationFollower.nextCheckMs(null, 30_000)) // was a minute from now: 90 s between looks
        assertEquals(60_000L, LocationFollower.nextCheckMs(null, 3 * 60_000))
    }
    @Test fun aClosedAppAsksAFewTimesAnHour() {
        assertEquals(6L, 60 * 60_000L / LocationFollower.stepMs(LocationFollower.PLACES))
        assertEquals(listOf(15L, 30L, 60L, 60L), (0..3).map { LocationFollower.gpsLookAfterMs(it, closed = true) / 60_000 })
        assertFalse(LocationFollower.lookDue(false, 60 * 60_000, 14 * 60_000, 0, closed = true))
        assertTrue(LocationFollower.lookDue(false, 60 * 60_000, 15 * 60_000, 0, closed = true))
    }
}
