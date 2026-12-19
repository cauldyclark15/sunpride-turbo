package com.sunpride.field.auth

/**
 * User-facing failure. Messages are fixed strings: no server text, URL, token, password or proof
 * ever enters them, and no cause is attached (an IOException message could echo request details).
 */
class AuthFailure(val kind: Kind, val retryAfterMs: Long? = null, val removed: Boolean = false) :
    Exception(if (removed) PHONE_REMOVED else text(kind, retryAfterMs), null) {
    /**
     * What the person sees. FLD-004: a throttle names the real wait from the server's `retryAfterMs`.
     * FLD-014: an ended session whose phone the office revoked/paused says so plainly (kind stays SESSION_EXPIRED).
     */
    val text: String get() = if (removed) PHONE_REMOVED else text(kind, retryAfterMs)
    enum class Kind(val message: String) {
        INVALID_CREDENTIALS("Wrong email or password. Check them, then tap Sign in."),
        REFUSED("Account unavailable. Ask the office for help."),
        // Keep the actual server retry policy; only its wording changes.
        RATE_LIMITED("Too many tries. Wait 5 minutes, then tap Sign in."),
        OFFLINE("No signal. Connect, then tap Sign in."),
        SESSION_EXPIRED("Sign-in ended. Tap Sign in again."),
        SERVER("Couldn't connect. Tap Sign in to retry."),
        NOT_CONFIGURED("Setup missing. Ask the office for help."),
        TEMPORARY_PASSWORD_EXPIRED("Temporary password expired. Ask the office for another."),
        PASSWORD_CHANGE_REQUIRED("Password reset. Tap Set new password.")
    }
    override fun toString(): String = "AuthFailure($kind)"
    companion object {
        /** FLD-014: unsent work is never deleted; it stays encrypted on the phone for the office's recovery/handover. */
        const val PHONE_REMOVED = "Phone removed. Give it to the office; work stays here."
        /** Server codes on a refused refresh that mean the office removed or paused this phone. */
        val REMOVED_CODES = setOf("device_revoked", "device_suspended")
        fun text(kind: Kind, retryAfterMs: Long?): String {
            if (kind != Kind.RATE_LIMITED || retryAfterMs == null || retryAfterMs <= 0) return kind.message
            val minutes = (retryAfterMs + 59_999) / 60_000
            return if (minutes <= 1) "Too many attempts. Try again in 1 minute."
            else "Too many attempts. Try again in $minutes minutes."
        }
        /** Reads `retryAfterMs` from a v2 (`error.retryAfterMs`) or flat 429 body; null when absent or invalid. */
        fun retryAfter(body: String?): Long? = runCatching {
            val o = org.json.JSONObject(body.orEmpty())
            val v = (o.optJSONObject("error") ?: o).opt("retryAfterMs")
            (v as? Number)?.toLong()?.takeIf { it in 1..86_400_000L }
        }.getOrNull()
    }
}

/**
 * The Sunpride server refused a request with a closed error `code` (for example `scope_withdrawn`);
 * it is kept for branching, never shown verbatim to the user.
 */
class ServerError(val code: String?) : Exception("Server error", null) {
    override fun toString(): String = "ServerError"
}
