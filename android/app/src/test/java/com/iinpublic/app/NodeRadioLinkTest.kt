package com.iinpublic.app

import org.junit.Assert.assertEquals
import org.junit.Test

class NodeRadioLinkTest {
    @Test fun runsOnlyNewCommandsInOrder() = assertEquals(listOf(2L, 3L), NodeRadioLink.toRun(listOf(3, 2, 1), true, 1))
    @Test fun aRestartedNodeStartsOver() = assertEquals(listOf(1L, 2L), NodeRadioLink.toRun(listOf(2, 1), false, 9))
}
