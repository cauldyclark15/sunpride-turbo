package com.sunpride.van.telemetry

import android.app.ApplicationExitInfo
import com.sunpride.van.auth.AuthFailure
import com.sunpride.van.auth.NativeApiFailure
import com.sunpride.van.auth.PasswordChangeFailure
import com.sunpride.van.auth.PasswordProblem
import com.sunpride.van.sync.VanSyncFailure
import java.io.IOException

/** SP-0278: `ApplicationExitInfo.reason` to the contract's words. */
object ExitReasons {
    fun map(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_CRASH -> "crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "crash_native"
        ApplicationExitInfo.REASON_ANR -> "anr"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory"
        ApplicationExitInfo.REASON_USER_REQUESTED -> "user_requested"
        ApplicationExitInfo.REASON_USER_STOPPED -> "user_stopped"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "excessive_resource"
        ApplicationExitInfo.REASON_SIGNALED -> "signaled"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "initialization_failure"
        ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "permission_change"
        ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "dependency_died"
        else -> "other"
    }
}

/** SP-0278: which `error.kind` a caught exception is, or null when it is normal life and not worth a row (no signal is not an error). */
object ErrorKinds {
    fun of(error: Throwable): String? = when (error) {
        is AuthFailure -> when (error.kind) {
            AuthFailure.Kind.OFFLINE, AuthFailure.Kind.INVALID_CREDENTIALS, AuthFailure.Kind.RATE_LIMITED,
            AuthFailure.Kind.PASSWORD_CHANGE_REQUIRED, AuthFailure.Kind.TEMPORARY_PASSWORD_EXPIRED, AuthFailure.Kind.PASSWORD_CHANGE_ON_WEB -> null
            AuthFailure.Kind.SERVER -> "server"
            else -> "api"
        }
        is VanSyncFailure -> if (error.code == "offline") null else "sync"
        is NativeApiFailure -> "api"
        is IOException -> null
        is PasswordChangeFailure -> if (error.problem == PasswordProblem.SERVER) "server" else null
        // A rule that said no (empty cart, stock short, held carts): the person was told, nothing is broken.
        is IllegalStateException -> if (error.javaClass != IllegalStateException::class.java) null else "kotlin_caught"
        is android.database.sqlite.SQLiteException, is java.io.FileNotFoundException -> "storage"
        else -> "kotlin_caught"
    }

    /** `form_submit.result` for an exception that stopped a submit: a refusal by rule or by the office, or a real error. */
    fun formResult(error: Throwable): String = when (error) {
        is AuthFailure -> when (error.kind) {
            AuthFailure.Kind.OFFLINE, AuthFailure.Kind.SERVER, AuthFailure.Kind.NOT_CONFIGURED -> FormResult.ERROR
            else -> FormResult.SERVER_REJECTED
        }
        is PasswordChangeFailure -> when (error.problem) {
            PasswordProblem.SERVER, PasswordProblem.OFFLINE -> FormResult.ERROR
            PasswordProblem.SESSION, PasswordProblem.RATE_LIMITED -> FormResult.SERVER_REJECTED
            else -> FormResult.VALIDATION_FAILED
        }
        is VanSyncFailure -> if (error.retryable) FormResult.ERROR else FormResult.SERVER_REJECTED
        is NativeApiFailure -> if (error.status in 400..499) FormResult.SERVER_REJECTED else FormResult.ERROR
        is IllegalStateException, is IllegalArgumentException -> FormResult.VALIDATION_FAILED
        else -> FormResult.ERROR
    }

    /** A short code for `process.error_code`: fixed words only, never a message. */
    fun code(error: Throwable): String = when (error) {
        is AuthFailure -> error.kind.name.lowercase()
        is PasswordChangeFailure -> error.problem.name.lowercase()
        is VanSyncFailure -> error.code.take(40)
        is NativeApiFailure -> (error.code ?: "http_${error.status}").take(40)
        else -> error.javaClass.simpleName.take(40).ifEmpty { "error" }
    }
}

/** SP-0278: an API path as a template (ids replaced) so one endpoint is one row, never one per record. */
object ApiPaths {
    private val ids = Regex("(?<=/)(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]{16,}|\\d+)(?=/|$)")
    fun template(method: String, path: String): String = method.uppercase() + " " + path.substringBefore('?').replace(ids, ":id")
}
