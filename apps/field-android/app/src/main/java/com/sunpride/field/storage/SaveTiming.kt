package com.sunpride.field.storage

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import org.json.JSONObject

/** Save-time evidence, separate from immutable business bytes. Wall-clock changes do not
 * move elapsed time; a reboot invalidates the observation instead of guessing an offset.
 * This is evidence for office review, never a new login or recording permission. */
object SaveTiming {
    @Volatile private var context: Context? = null
    fun configure(context: Context) { this.context=context.applicationContext }
    fun started(): Long? = if(context==null)null else SystemClock.elapsedRealtime()
    private fun elapsed(): Long = SystemClock.elapsedRealtime()
    private fun boot(context: Context) = Settings.Global.getInt(context.contentResolver,Settings.Global.BOOT_COUNT,-1)
    fun observed(device: String, response: JSONObject, started: Long?) {
        val ctx=context ?: return
        if(started==null || !response.has("saveAnchor"))return
        runCatching {
            val finished=elapsed();val boot=boot(ctx)
            if(boot<0 || finished<started)return
            val value=JSONObject().put("anchor",response.getString("saveAnchor")).put("serverTime",response.getLong("serverTime"))
                .put("sentElapsed",started).put("receivedElapsed",finished).put("boot",boot)
            ctx.getSharedPreferences("phone_save_timing",Context.MODE_PRIVATE).edit().putString(device,value.toString()).commit()
        } // Optional timing evidence must never prevent an ordinary save or connection.
    }
    fun capture(device: String): String? {
        val ctx=context ?: return null
        return runCatching {
            val raw=ctx.getSharedPreferences("phone_save_timing",Context.MODE_PRIVATE).getString(device,null) ?: return null
            val value=JSONObject(raw);val now=elapsed()
            if(value.getInt("boot")!=boot(ctx) || now<value.getLong("receivedElapsed"))return null
            value.put("savedElapsed",now).toString()
        }.getOrNull()
    }
}
