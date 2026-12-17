package com.sunpride.field.telemetry

import com.sunpride.integrity.PhoneCommands
import okhttp3.Response
import org.json.JSONObject
import org.json.JSONTokener

/** SP-0364: an ended background control session is not a refused business save.
 * Keep the refusal until the real command handler returns and that exact credential is no longer usable.
 * Only the synchronous phone-check exchange owns this window; other requests report normally.
 */
internal class PhoneCheckRecovery private constructor(private val handled: () -> Unit) {
    private data class Check(val recovery: PhoneCheckRecovery, val retired: () -> Boolean)
    private data class Deferred(val retired: () -> Boolean, val report: () -> Unit)
    private val deferred = mutableListOf<Deferred>()

    fun <T> check(retired: () -> Boolean, block: () -> T): T {
        val previous = current.get()
        current.set(Check(this, retired))
        try { return block() }
        finally { if (previous == null) current.remove() else current.set(previous) }
    }

    private fun finish(returned: Boolean) {
        deferred.forEach { pending ->
            val resolved = returned && runCatching { pending.retired() }.getOrDefault(false)
            if (resolved) {
                // Retain a fixed lifecycle outcome, not the credential, body, or a fictitious saved form.
                if (runCatching { handled() }.isFailure) runCatching { pending.report() }
            } else runCatching { pending.report() }
        }
        deferred.clear()
    }

    companion object {
        private const val MAX_ERROR_BYTES = 4096L
        // At most 20 old receipts and one current poll; overflow reports immediately rather than disappearing.
        private const val MAX_DEFERRED = 21
        private val current = ThreadLocal<Check?>()

        fun <T> track(handled: () -> Unit = {
            Telemetry.process("phone_check", "session_ended", "completed", errorCode = "unauthenticated")
        }, block: (PhoneCheckRecovery) -> T): T {
            val recovery = PhoneCheckRecovery(handled)
            var returned = false
            try { return block(recovery).also { returned = true } }
            finally { recovery.finish(returned) }
        }

        /** Bounded, non-consuming inspection. Status alone never certifies a handled session end. */
        fun defer(response: Response, report: () -> Unit): Boolean {
            val check = current.get() ?: return false
            if (response.request.method != "POST" || response.request.url.encodedPath != PhoneCommands.PATH ||
                response.code != 401 || check.recovery.deferred.size >= MAX_DEFERRED) return false
            val expected = runCatching {
                val copy = response.peekBody(MAX_ERROR_BYTES + 1)
                if (copy.contentLength() > MAX_ERROR_BYTES) return false
                val json = JSONTokener(copy.string())
                val body = JSONObject(json)
                val error = body.optJSONObject("error")
                json.nextClean() == '\u0000' && body.opt("version") == 2 &&
                    error?.opt("code") == "unauthenticated" && error.opt("action") == "reauthenticate"
            }.getOrDefault(false)
            if (!expected) return false
            check.recovery.deferred += Deferred(check.retired, report)
            return true
        }
    }
}
