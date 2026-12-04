package com.sunpride.field.telemetry

import com.sunpride.field.diagnostics.Redactor
import org.json.JSONObject
import java.security.MessageDigest

/**
 * SP-0277: what an error or crash may say about itself. Messages and frames go through [Redactor.mask] (the same
 * masking as the support log), messages are cut to 300 characters and stacks to 30 frames. The signature groups the
 * same bug across phones and days: sha256(app + error type + the first 5 in-app frames as class.method, no line numbers).
 */
object ErrorReport {
    const val MAX_MESSAGE = 300
    const val MAX_FRAMES = 30
    private const val SIGNATURE_FRAMES = 5
    private const val IN_APP = "com.sunpride."

    fun errorType(error: Throwable): String = error.javaClass.name

    /** The throwable's message and up to two causes (type and masked message), never more than 300 characters. */
    fun message(error: Throwable): String = generateSequence(error) { it.cause }.take(3)
        .joinToString(" <- ") { e -> listOfNotNull(e.javaClass.simpleName, e.message?.let { Redactor.mask(it) }).joinToString(": ") }
        .take(MAX_MESSAGE)

    /** The stack the signature and frames describe: the outermost one with app code in it (else the outermost). */
    fun stack(error: Throwable): List<StackTraceElement> = generateSequence(error) { it.cause }.take(5)
        .map { it.stackTrace.toList() }.firstOrNull { s -> s.any { it.className.startsWith(IN_APP) } } ?: error.stackTrace.toList()

    fun frames(stack: List<StackTraceElement>): List<String> = stack.take(MAX_FRAMES).map { f ->
        Redactor.mask("${f.className}.${f.methodName}(${f.fileName ?: "Unknown"}:${f.lineNumber})")
    }

    fun signature(app: String, errorType: String, stack: List<StackTraceElement>): String {
        val inApp = stack.filter { it.className.startsWith(IN_APP) }.ifEmpty { stack }
        return hash(app + "|" + errorType + "|" + inApp.take(SIGNATURE_FRAMES).joinToString("|") { "${it.className}.${it.methodName}" })
    }

    /** A handled failure that only has a fixed code (no throwable): grouped by its code. */
    fun codeSignature(app: String, kind: String, code: String): String = hash("$app|$kind|$code")

    /** The props of an `error` event (kind/fatal are the caller's). */
    fun errorProps(app: String, kind: String, error: Throwable?, code: String?, fatal: Boolean): JSONObject {
        if (error == null) {
            val fixed = Redactor.mask(code ?: "unknown").take(MAX_MESSAGE)
            return props("kind" to kind, "message" to fixed, "error_type" to fixed, "signature" to codeSignature(app, kind, fixed),
                "frames" to emptyList<String>(), "fatal" to fatal)
        }
        val type = errorType(error)
        val stack = stack(error)
        val message = (if (code != null) "$code ${message(error)}" else message(error)).take(MAX_MESSAGE)
        return props("kind" to kind, "message" to message, "error_type" to type, "signature" to signature(app, type, stack),
            "frames" to frames(stack), "fatal" to fatal)
    }

    /** The props of a `crash` event. */
    fun crashProps(app: String, error: Throwable, thread: String, uptimeMs: Long, screen: String?): JSONObject {
        val type = errorType(error)
        val stack = stack(error)
        return props("signature" to signature(app, type, stack), "error_type" to type, "message" to message(error),
            "frames" to frames(stack), "thread" to Redactor.mask(thread).take(80), "uptime_ms" to uptimeMs, "screen" to screen)
    }

    /** First 16 hex characters of sha256 (also used for `ref`: never a raw local id). */
    fun hash(text: String): String = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }.take(16)
}

/**
 * SP-0277: Android's record of why the app's earlier processes ended (ApplicationExitInfo, API 30+), mapped to the
 * contract's reasons. The REASON_* values are Android's published constants, written out so this stays JVM-testable.
 */
object ExitReasons {
    data class Exit(val reason: Int, val description: String?, val importance: Int, val timestamp: Long,
        val pssKb: Long, val rssKb: Long)

    fun name(reason: Int): String = when (reason) {
        4 -> "crash"                     // REASON_CRASH
        5 -> "crash_native"              // REASON_CRASH_NATIVE
        6 -> "anr"                       // REASON_ANR
        3 -> "low_memory"                // REASON_LOW_MEMORY
        10 -> "user_requested"           // REASON_USER_REQUESTED
        11 -> "user_stopped"             // REASON_USER_STOPPED
        9 -> "excessive_resource"        // REASON_EXCESSIVE_RESOURCE_USAGE
        2 -> "signaled"                  // REASON_SIGNALED
        7 -> "initialization_failure"    // REASON_INITIALIZATION_FAILURE
        8 -> "permission_change"         // REASON_PERMISSION_CHANGE
        12 -> "dependency_died"          // REASON_DEPENDENCY_DIED
        else -> "other"                  // EXIT_SELF, OTHER, FREEZER, PACKAGE_*, UNKNOWN
    }

    /** Exits after the last one already reported, oldest first. */
    fun since(exits: List<Exit>, lastReported: Long): List<Exit> = exits.filter { it.timestamp > lastReported }.sortedBy { it.timestamp }

    fun props(exit: Exit): JSONObject = props("reason" to name(exit.reason),
        "description" to exit.description?.let { Redactor.mask(it).take(ErrorReport.MAX_MESSAGE) },
        "importance" to exit.importance, "exit_ts" to TelemetryEvent.iso(exit.timestamp), "pss_kb" to exit.pssKb, "rss_kb" to exit.rssKb)

    private val crashes = setOf("crash", "crash_native", "anr")
    private val kills = setOf("low_memory", "excessive_resource", "signaled", "dependency_died", "permission_change", "user_stopped")

    /**
     * Why this launch's session starts: a new version first, then a crash the app itself recorded or Android reports
     * (ANR included), then a process the system killed while the last session was still running; otherwise a launch.
     */
    fun sessionReason(versionChanged: Boolean, crashRecorded: Boolean, latestExit: String?, previousSessionOpen: Boolean): String = when {
        versionChanged -> "update"
        crashRecorded || latestExit in crashes -> "after_crash"
        previousSessionOpen && latestExit in kills -> "after_kill"
        else -> "launch"
    }
}
