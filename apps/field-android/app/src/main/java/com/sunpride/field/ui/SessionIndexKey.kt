package com.sunpride.field.ui

import java.security.MessageDigest

/** Read the protected vault once for one coherent display-settings snapshot, never cache its token. */
internal fun signedSessionIndexKey(readSession: () -> String?): String? =
    readSession()?.takeIf { it.startsWith("sps_") }?.let(::sessionIndexKey)

/** Same persisted namespace, without allocating a locale Formatter for every digest byte.
 * The caller still reads the vault each time: this does not cache or bypass a session credential. */
internal fun sessionIndexKey(session: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(session.toByteArray(Charsets.UTF_8))
    val digits = "0123456789abcdef"
    val result = CharArray(digest.size * 2)
    digest.forEachIndexed { index, byte ->
        val value = byte.toInt() and 255
        result[index * 2] = digits[value ushr 4]
        result[index * 2 + 1] = digits[value and 15]
    }
    return String(result)
}
