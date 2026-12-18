package com.sunpride.field.ui.truckstock

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.sunpride.field.MainActivity
import com.sunpride.field.storage.RoomFieldStore
import org.json.JSONArray
import org.json.JSONObject

/** No network/push provider: called after a verified stock projection in every sync. */
object StockRequestNotifications {
    const val OPEN = "open-stock-request"
    private const val CHANNEL = "stock-requests"
    private const val SEEN = "local.stock-request-seen"
    private const val NOTIFIED = "local.stock-request-notified"
    suspend fun seen(store: RoomFieldStore): Set<String> = StockRequests.objects(store.localCache(SEEN,"all")?.json?.let(::JSONArray)).map { it.getString("key") }.toSet()
    suspend fun markSeen(store: RoomFieldStore, key: String) {
        val keys = seen(store) + key
        store.putLocalCache(SEEN,"all",JSONArray().apply { keys.toList().takeLast(1000).forEach { put(JSONObject().put("key",it)) } }.toString(),System.currentTimeMillis(),"")
    }
    suspend fun update(context: Context, store: RoomFieldStore, rows: List<JSONObject>, current: () -> Boolean) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL,"Stock requests",NotificationManager.IMPORTANCE_DEFAULT))
        val read = seen(store)
        for (r in rows) {
            val key = StockRequests.decisionKey(r) ?: continue
            val id = r.getString("id")
            if (key in read || store.localCache(NOTIFIED,key) != null) continue
            if (!current()) return
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context,Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) continue
            val intent = Intent(context, MainActivity::class.java).putExtra(OPEN,id).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val open = PendingIntent.getActivity(context,id.hashCode(),intent,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            manager.notify(id,373,NotificationCompat.Builder(context,CHANNEL).setSmallIcon(android.R.drawable.ic_menu_agenda)
                .setContentTitle("Stock request ${StockRequests.label(r.getString("status")).lowercase()}")
                .setContentText("Open Truck stock to view the decision.").setContentIntent(open).setAutoCancel(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build())
            if (current()) store.putLocalCache(NOTIFIED,key,"{}",System.currentTimeMillis(),"")
        }
    }
    fun clear(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.activeNotifications.filter { it.id == 373 }.forEach { manager.cancel(it.tag,it.id) }
    }
}
