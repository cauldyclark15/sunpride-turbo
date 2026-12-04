package com.sunpride.van.telemetry

import com.sunpride.van.diagnostics.Redactor
import java.security.MessageDigest

/** SP-0278: what an error looks like on the wire: redacted, bounded, and with a signature that is the same for the same bug. */
object ErrorInfo {
    const val APP = "van_android"
    const val MAX_MESSAGE = 300
    const val MAX_FRAMES = 30
    private const val SIGNATURE_FRAMES = 5
    private const val IN_APP = "com.sunpride."

    /** The reported text of an error: masked by the app's [Redactor] (no tokens, emails, phones, coordinates, bodies), then cut to 300 chars. */
    fun message(raw: String?): String = Redactor.mask(raw.orEmpty()).take(MAX_MESSAGE)

    /** `Class.method(File.kt:123)`, at most 30 of them, each masked. Library frames are kept: they say where the app called into. */
    fun frames(error: Throwable): List<String> = error.stackTrace.take(MAX_FRAMES).map { Redactor.mask(it.toString()) }

    /** Class and method with no line number (lines move between builds) and no anonymous or lambda counters. */
    fun normalize(frame: StackTraceElement): String =
        frame.className.replace(Regex("\\$\\d+"), "").replace(Regex("\\$\\\$ExternalSyntheticLambda\\d*"), "") + "." +
            frame.methodName.replace(Regex("\\$\\d+"), "")

    /**
     * `sha256(app + error_type + first 5 in-app frames normalized)`, first 16 hex. The same bug gives the same signature across
     * users, days and builds. When no frame belongs to the app, the first five frames of any kind stand in.
     */
    fun signature(errorType: String, frames: List<StackTraceElement>, app: String = APP): String {
        val inApp = frames.filter { it.className.startsWith(IN_APP) }.ifEmpty { frames }
        val basis = app + errorType + inApp.take(SIGNATURE_FRAMES).joinToString("|", prefix = "|") { normalize(it) }
        return sha256Hex(basis).take(16)
    }

    fun sha256Hex(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

    /** `ref` for a process: the first 16 hex of the sha256 of a local record id. Never the id itself. */
    fun ref(localId: String): String = sha256Hex(localId).take(16)
}
