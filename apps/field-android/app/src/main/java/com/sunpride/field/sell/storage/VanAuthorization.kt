package com.sunpride.field.sell.storage

/** A complete downloaded authorization has no offline time limit. Explicit holds still stop use. */
@Suppress("UNUSED_PARAMETER")
fun SyncMetaRow.authorizes(now: Long): Boolean = !held && (!fullAuthSubject.startsWith("v2|") ||
    cursor != null && scopeFingerprint != null && authorizationEpoch != null)
