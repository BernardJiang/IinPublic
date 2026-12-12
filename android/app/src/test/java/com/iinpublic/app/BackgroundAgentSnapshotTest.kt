package com.iinpublic.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundAgentSnapshotTest {
    private fun key(rev: Long?, user: String = "u1", pub: String = "pub1") = SnapshotKey(user, pub, rev)

    @Test fun lowerRevisionForSameIdentityIsStale() {
        assertTrue(BackgroundAgentCoordinator.isStaleSnapshot(key(200), key(100)))
    }

    @Test fun equalOrHigherRevisionIsAccepted() {
        assertFalse(BackgroundAgentCoordinator.isStaleSnapshot(key(200), key(200)))
        assertFalse(BackgroundAgentCoordinator.isStaleSnapshot(key(200), key(300)))
    }

    @Test fun anotherIdentityIsNeverStale() {
        assertFalse(BackgroundAgentCoordinator.isStaleSnapshot(key(200), key(100, user = "u2")))
        assertFalse(BackgroundAgentCoordinator.isStaleSnapshot(key(200), key(100, pub = "pub2")))
    }

    @Test fun snapshotsWithoutRevisionKeepTheOldBehaviour() {
        assertFalse(BackgroundAgentCoordinator.isStaleSnapshot(null, key(1)))
        assertFalse(BackgroundAgentCoordinator.isStaleSnapshot(key(null), key(1)))
        assertFalse(BackgroundAgentCoordinator.isStaleSnapshot(key(200), key(null)))
    }
}
