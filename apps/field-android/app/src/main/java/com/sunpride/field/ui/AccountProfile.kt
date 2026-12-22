package com.sunpride.field.ui

import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.auth.SessionVault
import com.sunpride.field.device.RequestSigner
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/** Display facts only; never used to grant access or infer a person's job title. */
data class AccountProfile(val fullName: String?, val email: String?, val role: String?) {
    val roleLabel: String? get() = role?.split('_')?.joinToString(" ") { word ->
        word.replaceFirstChar { it.uppercase() }
    }

    fun json(): JSONObject = JSONObject().put("name", fullName ?: JSONObject.NULL)
        .put("email", email ?: JSONObject.NULL).put("role", role ?: JSONObject.NULL)

    companion object {
        fun from(profile: JSONObject): AccountProfile {
            fun text(key: String): String? = (profile.opt(key) as? String)?.trim()?.takeIf { it.isNotEmpty() }
            return AccountProfile(text("name"), text("email"), text("role"))
        }
    }
}

/** A separate Keystore-encrypted copy, bound to the sign-in, for Account when the phone is offline. */
class AccountProfileRepository(private val session: SessionVault, private val saved: SessionVault,
    private val fetch: () -> JSONObject) {
    // A failed removal of the display copy must not make a refused identity reappear in this process.
    private var denied = false
    private var request = 0L

    /** Display only: bound to the current sign-in, with no network or access decision. */
    fun cached(): AccountProfile? = synchronized(session.sessionLock) {
        val token = session.readSession() ?: return@synchronized null
        if (denied) return@synchronized null
        val binding = RequestSigner.bodyDigest(token.toByteArray(Charsets.UTF_8))
        readCopy(binding)
    }

    private fun readCopy(binding: String): AccountProfile? = runCatching {
        saved.readSession()?.let(::JSONObject)?.takeIf { it.optString("binding") == binding }
            ?.getJSONObject("profile")?.let(AccountProfile::from)
    }.getOrNull()

    fun load(): AccountProfile? {
        val (stamp, attempt) = synchronized(session.sessionLock) {
            val token = session.readSession() ?: return null
            (token to session.epoch) to ++request
        }
        val binding = RequestSigner.bodyDigest(stamp.first.toByteArray(Charsets.UTF_8))
        fun current() = session.readSession() == stamp.first && session.epoch == stamp.second && request == attempt
        try {
            val profile = fetch().getJSONObject("profile")
            check(profile.getBoolean("active"))
            val value = AccountProfile.from(profile)
            return synchronized(session.sessionLock) {
                if (!current()) throw CancellationException("Sign-in changed")
                // Saving a display copy must not hide a successful current answer if storage is unavailable.
                if (runCatching { saved.saveSession(JSONObject().put("binding", binding).put("profile", value.json()).toString()) }.isSuccess)
                    denied = false
                value
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            return synchronized(session.sessionLock) {
                if (!current()) throw CancellationException("Sign-in changed")
                if (e !is AuthFailure || e.kind != AuthFailure.Kind.OFFLINE) {
                    denied = true
                    runCatching { saved.wipe() }
                    throw e // An explicit refusal is never replaced by a previously saved identity.
                }
                if (denied) null else readCopy(binding)
            }
        }
    }
}
