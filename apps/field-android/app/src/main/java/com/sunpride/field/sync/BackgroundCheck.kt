package com.sunpride.field.sync

/** Scheduling only, never an access/recording deadline. One flight per owner, with bounded weak-signal retries. */
internal class BackgroundCheck(private val clock: () -> Long = { System.nanoTime() / 1_000_000 }) {
    private var owner: String? = null
    private var running = false
    private var nextAt = 0L
    private var failures = 0

    fun <T> run(key: String, block: () -> T): T? {
        synchronized(this) {
            if (running) return null
            if (owner != key) { owner = key; nextAt = 0; failures = 0 }
            if (clock() < nextAt) return null
            running = true
        }
        var success = false
        try { return block().also { success = true } }
        finally {
            synchronized(this) {
                failures = if (success) 0 else (failures + 1).coerceAtMost(5)
                nextAt = clock() + if (success) 60_000 else (30_000L shl failures).coerceAtMost(900_000)
                running = false
            }
        }
    }
}
