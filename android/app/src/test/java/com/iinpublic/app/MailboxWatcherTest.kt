package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Test

class MailboxWatcherTest {
    @Test
    fun newIdsAreOnlyThoseNotSeenBefore() {
        assertEquals(setOf("c"), MailboxWatcher.newIds(listOf("a", "b", "c"), setOf("a", "b")))
        assertEquals(emptySet<String>(), MailboxWatcher.newIds(listOf("a"), setOf("a", "z")))
    }

    @Test
    fun drainedEnvelopesFallOutOfTheSeenSet() {
        // "a" was drained by the page; only what still exists is remembered.
        assertEquals(setOf("b"), MailboxWatcher.nextSeen(listOf("b")))
    }

    @Test
    fun aReappearingIdAfterDrainIsNewAgain() {
        val seen = MailboxWatcher.nextSeen(emptyList())
        assertEquals(setOf("a"), MailboxWatcher.newIds(listOf("a"), seen))
    }

    @Test
    fun theAlarmLooksSeldomWhileTheLineToTheHubIsUp() {
        assertEquals(600_000L, MailboxWatcher.nextPoll(lineUp = true))
        assertEquals(60_000L, MailboxWatcher.nextPoll(lineUp = false))
    }

    @Test
    fun waitRetryBacksOffWithinBounds() {
        assertEquals(5_000L, MailboxWatcher.nextWaitRetry(0L))
        assertEquals(10_000L, MailboxWatcher.nextWaitRetry(5_000L))
        assertEquals(300_000L, MailboxWatcher.nextWaitRetry(250_000L))
    }

    @Test
    fun recognizedAutomaticAnswersAndResponsesDoNotNotify() {
        val processed = BackgroundDrainResult(setOf("answered", "response"), emptySet())
        assertEquals(0, MailboxWatcher.notificationCount(setOf("answered", "response"), processed))
    }

    @Test
    fun unansweredAndUnclassifiedEnvelopesRemainNotifiable() {
        val processed = BackgroundDrainResult(setOf("answered", "question"), setOf("question"))
        assertEquals(2, MailboxWatcher.notificationCount(setOf("answered", "question", "unknown"), processed))
        assertEquals(1, MailboxWatcher.notificationCount(emptySet(), processed))
    }

    @Test
    fun aQuestionKeptByTheNodeNotifiesOnceUntilAnotherArrives() {
        // Nothing waits: no notification.
        assertEquals(false, MailboxWatcher.shouldNotifyWaiting(0, 0L, 0L))
        // A question the node kept (its chatbot could not answer): notify.
        assertEquals(true, MailboxWatcher.shouldNotifyWaiting(1, 1_000L, 0L))
        // The same one at the next poll: already notified.
        assertEquals(false, MailboxWatcher.shouldNotifyWaiting(1, 1_000L, 1_000L))
        // Another one later: notify again.
        assertEquals(true, MailboxWatcher.shouldNotifyWaiting(2, 2_000L, 1_000L))
        // Android would not show it: left unannounced, so it is said once notifications are allowed.
        assertEquals(false, MailboxWatcher.shouldNotifyWaiting(1, 1_000L, 0L, allowed = false))
        assertEquals(true, MailboxWatcher.shouldNotifyWaiting(1, 1_000L, 0L, allowed = true))
    }

    @Test
    fun manyMatchesAreOneAlert() {
        assertEquals("New match", MailboxWatcher.matchText(1, false))
        assertEquals("240 new matches", MailboxWatcher.matchText(240, false))
        assertEquals("3 个新匹配", MailboxWatcher.matchText(3, true))
    }
}
