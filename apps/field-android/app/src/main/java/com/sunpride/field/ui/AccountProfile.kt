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
    fun load(): AccountProfile? {
        val stamp = synchronized(session.sessionLock) {
            session.readSession()?.let { it to session.epoch }
        } ?: return null
        val binding = RequestSigner.bodyDigest(stamp.first.toByteArray(Charsets.UTF_8))
        fun current() = session.readSession() == stamp.first && session.epoch == stamp.second
        try {
            val profile = fetch().getJSONObject("profile")
            check(profile.getBoolean("active"))
            val value = AccountProfile.from(profile)
            return synchronized(session.sessionLock) {
                if (!current()) throw CancellationException("Sign-in changed")
                // Saving a display copy must not hide a successful current answer if storage is unavailable.
                runCatching { saved.saveSession(JSONObject().put("binding", binding).put("profile", value.json()).toString()) }
                value
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            return synchronized(session.sessionLock) {
                if (!current()) throw CancellationException("Sign-in changed")
                if (e !is AuthFailure || e.kind != AuthFailure.Kind.OFFLINE) {
                    runCatching { saved.wipe() }
                    throw e // An explicit refusal is never replaced by a previously saved identity.
                }
                runCatching { saved.readSession()?.let(::JSONObject)?.takeIf { it.optString("binding") == binding }
                    ?.getJSONObject("profile")?.let(AccountProfile::from) }.getOrNull()
            }
        }
    }
}
