package app.cortex.agent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/** Foreground service: keeps the link to the cloud brain alive. Shows one quiet notification. */
class CortexService : Service() {
    companion object {
        var status: String = "Starting"
        var listener: ((String) -> Unit)? = null
        fun start(c: Context) = ContextCompat.startForegroundService(c, Intent(c, CortexService::class.java))
    }
    private var client: BridgeClient? = null

    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("cortex", "Cortex connection", NotificationManager.IMPORTANCE_LOW))
        startForeground(1, notif("Starting"), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        client?.stop()
        client = BridgeClient(this) { s ->
            status = s; listener?.invoke(s)
            nm.notify(1, notif(s))
        }.also { it.start() }
        return START_STICKY
    }

    private fun notif(text: String): Notification =
        NotificationCompat.Builder(this, "cortex").setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Cortex").setContentText(text).setOngoing(true).build()

    override fun onDestroy() { client?.stop(); super.onDestroy() }
}
