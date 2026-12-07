package com.sunpride.field.census

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver

/** Home/app switching leaves Compose mounted. Flush independently of screen disposal;
 * the caller captures the current eligible form before dispatching the phone write. */
internal class CustomerDraftLifecycle(private val lifecycle: Lifecycle, private val flush: () -> Unit) : AutoCloseable {
    private val observer = LifecycleEventObserver { _, event ->
        if (event == Lifecycle.Event.ON_STOP) flush()
    }

    init { lifecycle.addObserver(observer) }

    override fun close() {
        lifecycle.removeObserver(observer)
        flush()
    }
}
