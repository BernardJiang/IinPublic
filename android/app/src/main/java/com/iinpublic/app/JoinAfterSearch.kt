package com.iinpublic.app

/**
 * Joins a Wi-Fi Direct group only after this phone's own peer search has ended (BUG-33).
 *
 * A join looks for the group with a scan of its own. Started 1–2 ms after the search was cut off in
 * the middle of a scan, it left the PH-1 (Android 10) with a scan "already pending" that never ended:
 * every later search and join failed until Wi-Fi was restarted, which an app may not do. So the
 * search is stopped first, and the join waits until its last scan (0.2 to 0.7 s) is over.
 */
class JoinAfterSearch(
    private val stopSearch: () -> Unit,
    private val post: (Runnable, Long) -> Unit,
    private val cancel: (Runnable) -> Unit,
) {
    companion object {
        const val SETTLE_MS = 1_200L
    }

    private var waiting: Runnable? = null

    /** Runs [connect] after the search has ended; a newer join takes the place of a waiting one. */
    fun join(connect: () -> Unit) {
        drop()
        val next = Runnable { waiting = null; connect() }
        waiting = next
        stopSearch()
        post(next, SETTLE_MS)
    }

    /** The join was given up before it went out. */
    fun drop() {
        waiting?.let(cancel)
        waiting = null
    }
}
