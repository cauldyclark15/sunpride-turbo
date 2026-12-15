package com.sunpride.field.storage

/** Phone-authored unfinished answers are not downloaded summaries or permission to
 * record a transaction. Keep them in the existing encrypted partition even while a
 * sync refresh holds it; never release that hold or add an outbox operation here. */
object FormCheckpoint {
    fun row(scope: StoreScope, entity: String, key: String, json: String?, at: Long): DeltaRow {
        require(entity == "local.formdraft" || entity == "local.customerdraft" && key == "draft")
        require(key.length in 1..200 && at > 0 && (json == null || json.isNotBlank()))
        return DeltaRow(scope.account, scope.deviceId, scope.fingerprint, entity, key, at,
            json ?: "completed", json == null)
    }
}
