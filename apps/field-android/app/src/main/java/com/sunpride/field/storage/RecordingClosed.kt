package com.sunpride.field.storage

/**
 * FLD-146: the phone's recording window is shut (day closed at the offline-lease end, or the partition is held).
 * Its message is the REAL reason a Start/End/photo was refused; never the generic "check required fields".
 */
class RecordingClosed(val held: Boolean) : IllegalStateException(if (held) HELD else DAY_CLOSED) {
    companion object {
        const val DAY_CLOSED = "Day ended. Connect, then tap Send now to continue."
        const val HELD = "Earlier work waiting. Connect, then tap Send now."
    }
}

/** The visit screen's message for a Start/End/activity the phone could not queue. */
object QueueFailureText {
    const val GENERIC = "Couldn't save visit. Tap Send now, then retry."
    fun of(e: Throwable): String = generateSequence(e) { it.cause }.firstNotNullOfOrNull {
        when (it) {
            is RecordingClosed -> it.message
            is RetailChecklistUnsaved -> it.message
            else -> null
        }
    } ?: GENERIC
}

/** The camera screen's message for a photo the phone could not keep. */
object PhotoFailureText {
    const val GENERIC = "Couldn't save photo. Tap Take photo again."
    fun of(e: Throwable): String = generateSequence(e) { it.cause }.firstNotNullOfOrNull {
        when (it) {
            is com.sunpride.integrity.EvidenceLocationUnavailable -> it.message
            is RecordingClosed -> it.message
            else -> null
        }
    } ?: GENERIC
}
