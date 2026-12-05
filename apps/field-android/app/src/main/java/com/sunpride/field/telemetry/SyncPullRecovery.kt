package com.sunpride.field.telemetry

import kotlinx.coroutines.asContextElement
import kotlinx.coroutines.withContext
import okhttp3.Response
import org.json.JSONObject

/** SP-0282: a cursor refresh is not a refused save when the enclosing sync actually completes.
 * Keep the original failed-call report until that outcome is known; failure/cancellation flushes it.
 * The coroutine context carries this window across VisitSync's IO dispatcher, never across sync runs.
 */
internal class SyncPullRecovery {
    private val deferred = mutableListOf<Pair<String, () -> Unit>>()
    private var completed = false

    fun recovered() { completed = true }

    @Synchronized private fun defer(code: String, report: () -> Unit): Boolean {
        if (deferred.size >= MAX_DEFERRED) return false
        deferred += code to report
        return true
    }

    @Synchronized private fun finish(returned: Boolean) {
        deferred.forEach { (code, report) ->
            runCatching {
                if (returned && completed) Telemetry.process("sync", "cursor_refresh", "completed", errorCode = code)
                else report()
            }
        }
        deferred.clear()
    }

    companion object {
        private const val MAX_DEFERRED = 4
        private const val MAX_ERROR_BYTES = 4096L
        private val current = ThreadLocal<SyncPullRecovery?>()
        private val refreshCodes = setOf("cursor_invalid", "cursor_expired", "scope_changed", "snapshot_changed", "rebootstrap_required")

        suspend fun <T> track(block: suspend (SyncPullRecovery) -> T): T {
            val recovery = SyncPullRecovery()
            return withContext(current.asContextElement(recovery)) {
                var returned = false
                try { block(recovery).also { returned = true } }
                finally { recovery.finish(returned) }
            }
        }

        /** Read only the bounded control envelope, never consume or record its body/message.
         * Unrelated pulls (e.g. Team), unknown conflicts, malformed bodies and all other statuses report normally.
         */
        fun defer(response: Response, report: () -> Unit): Boolean {
            val recovery = current.get() ?: return false
            val request = response.request
            if (request.method != "POST" || request.url.encodedPath != "/api/sync/pull" || response.code != 409) return false
            val code = runCatching {
                val body = JSONObject(response.peekBody(MAX_ERROR_BYTES).string())
                if (body.optInt("version") != 2) return false
                val error = body.getJSONObject("error")
                if (error.optString("action") != "rebootstrap") return false
                error.getString("code").takeIf { it in refreshCodes }
            }.getOrNull() ?: return false
            return recovery.defer(code, report)
        }
    }
}
