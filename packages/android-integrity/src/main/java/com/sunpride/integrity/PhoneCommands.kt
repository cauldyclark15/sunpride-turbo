package com.sunpride.integrity

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import org.json.JSONArray
import org.json.JSONObject

class PhoneCheckRejected : java.io.IOException("Phone check not authorized")

/** SP-0249: an at-least-once, session-bound control channel, separate from business access.
 * Effects must be repeatable. A refused/failed effect is never acknowledged as done.
 * A terminal effect can wipe the vault: its acknowledgement uses only the captured old session.
 */
object PhoneCommands {
    const val PATH = "/api/auth/phone-check"
    const val POLL_MS = 60_000L
    val kinds = setOf("sign_out", "remove", "refresh", "resend", "update")
    private val receiptLock = Any()
    private fun receipts(raw: String?): List<JSONObject> {
        if (raw == null) return emptyList()
        val list = if (raw.startsWith("[")) JSONArray(raw) else JSONArray().put(JSONObject(raw))
        require(list.length() <= 20)
        return (0 until list.length()).map { list.getJSONObject(it) }
    }
    private fun save(list: List<JSONObject>, write: (String?) -> Unit) {
        check(list.size <= 20) { "Phone receipts are still waiting" }
        write(if (list.isEmpty()) null else JSONArray(list).toString())
    }
    /** A business/chat request can see revocation before the control poll. Keep only a restricted
     * terminal lookup in the encrypted receipt vault, never a usable sign-in or biometric bypass.
     * Disk updates have their own short lock: never hold it during network calls or auth teardown.
     */
    fun rememberEndedSession(session: String?, read: () -> String?, write: (String?) -> Unit) {
        if (session == null) return
        synchronized(receiptLock) {
            val current = receipts(read())
            if (current.none { it.getString("session") == session })
                save(current + JSONObject().put("session", session), write)
        }
    }
    @Synchronized fun runSession(exchange: (String, JSONArray) -> JSONObject, readSession: () -> String?,
        readReceipt: () -> String?, saveReceipt: (String?) -> Unit, apply: (String) -> Unit): Boolean {
        fun pending() = synchronized(receiptLock) { receipts(readReceipt()) }
        fun update(change: (List<JSONObject>) -> List<JSONObject>) = synchronized(receiptLock) {
            save(change(receipts(readReceipt())), saveReceipt)
        }
        fun forget(id: String) = update { list -> list.filter { it.optString("id") != id } }
        fun finish(receipt: JSONObject): Boolean {
            val old = receipt.getString("session")
            val same = readSession() == old
            if (same) apply(receipt.getString("kind"))
            check(readSession() != old) { "Phone is still signed in" }
            runCatching {
                exchange(old, JSONArray().put(receipt.getString("id")))
                forget(receipt.getString("id"))
            }
            return same
        }
        // An old lost reply must neither sign out a newer session nor overwrite its receipts.
        for (receipt in pending()) {
            val old = receipt.getString("session")
            if (!receipt.has("id")) {
                // Another auth client may still be finishing its local wipe. The regular poll below
                // owns a current session; a lookup may only confirm one already detached locally.
                if (readSession() == old) continue
                try {
                    val response = exchange(old, JSONArray())
                    require(response.getInt("version") == 2)
                    val commands = response.getJSONArray("commands")
                    require(commands.length() <= 20)
                    val terminal = (0 until commands.length()).map { commands.getJSONObject(it) }
                        .filter { it.getString("kind") in setOf("sign_out", "remove") }
                    terminal.forEach { command ->
                        val id = command.getString("id")
                        require(java.util.UUID.fromString(id).toString() == id)
                    }
                    update { list ->
                        val kept = list.filter { it.has("id") || it.getString("session") != old }
                        kept + terminal.filter { command -> kept.none { it.optString("id") == command.getString("id") } }
                            .map { JSONObject(it.toString()).put("session", old) }
                    }
                } catch (_: PhoneCheckRejected) {
                    // Password expiry/ordinary sign-out has no assigned terminal request.
                    update { list -> list.filter { it.has("id") || it.getString("session") != old } }
                    continue
                } catch (_: Exception) { continue } // Keep the lookup through lost replies/storage failure.
                for (found in pending().filter { it.has("id") && it.getString("session") == old })
                    if (finish(found)) return true
            } else if (finish(receipt)) return true
        }
        val session = readSession() ?: return false
        var terminalId: String? = null
        return run({ acks -> exchange(session, acks) }, { readSession() == session }, apply,
            { id, kind ->
                update { list -> list.filter { it.has("id") || it.getString("session") != session } +
                    JSONObject().put("session",session).put("id",id).put("kind",kind) }
                terminalId = id
            },
            { forget(checkNotNull(terminalId)) })
    }
    fun run(exchange: (JSONArray) -> JSONObject, current: () -> Boolean, apply: (String) -> Unit,
        beforeTerminal: (String, String) -> Unit = { _, _ -> }, terminalDone: () -> Unit = {}): Boolean {
        val response = exchange(JSONArray())
        require(response.getInt("version") == 2)
        val commands = response.getJSONArray("commands")
        require(commands.length() <= 20)
        for (i in 0 until commands.length()) {
            check(current()) { "Sign-in changed" }
            val command = commands.getJSONObject(i)
            val id = command.getString("id")
            require(runCatching { java.util.UUID.fromString(id).toString() == id }.getOrDefault(false))
            val kind = command.getString("kind")
            if (kind !in kinds) continue // A newer command waits for an app that understands it.
            val terminal = kind in setOf("sign_out", "remove")
            if (terminal) beforeTerminal(id, kind)
            check(current()) { "Sign-in changed" }
            apply(kind)
            if (terminal) {
                check(!current()) { "Phone is still signed in" }
                // Local lockout already happened. A lost reply remains in the encrypted receipt vault.
                runCatching { exchange(JSONArray().put(id)); terminalDone() }
                return true
            }
            check(current()) { "Sign-in changed" }
            exchange(JSONArray().put(id))
        }
        return false
    }

    fun check(http: OkHttpClient, origin: String, session: String, app: String, keyId: String,
        version: String, unsent: Int?, acks: JSONArray, headers: Map<String,String>): JSONObject {
        val body = JSONObject().put("version",2).put("app",app).put("keyId",keyId)
            .put("appVersion",version).put("unsentCount",unsent?.coerceIn(0,1_000_000) ?: 0)
            .put("reportStatus",unsent != null).put("acks",acks)
        val request = Request.Builder().url(origin.trimEnd('/')+PATH)
            .header("Authorization","Bearer $session")
            .apply { headers.forEach { (k,v) -> header(k,v) } }
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        return http.newCall(request).execute().use { response ->
            if (response.code == 401) throw PhoneCheckRejected()
            check(response.isSuccessful) { "Phone check unavailable" }
            val source = checkNotNull(response.body).source()
            source.request(64_001); require(source.buffer.size <= 64_000)
            JSONObject(source.readUtf8())
        }
    }
}
