package app.cortex.agent

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.*
import okhttp3.*
import org.json.JSONObject

/**
 * PLACEHOLDER screen (plain, unstyled). Does only: pair with a code, open Accessibility settings,
 * show status. The designed UI replaces this later; the logic below is reused.
 */
class MainActivity : Activity() {
    private lateinit var status: TextView

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val pad = (16 * resources.displayMetrics.density).toInt()
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad * 2, pad, pad) }
        status = TextView(this).apply { textSize = 16f; text = "Status: ${CortexService.status}" }
        val code = EditText(this).apply { hint = "Pairing code from Telegram (/pair)"; inputType = android.text.InputType.TYPE_CLASS_NUMBER }
        val server = EditText(this).apply { hint = "Server address"; setText(Prefs.serverUrl(this@MainActivity)); inputType = android.text.InputType.TYPE_TEXT_VARIATION_URI }
        val saveServer = Button(this).apply { text = "Save server address" }
        val pair = Button(this).apply { text = "Pair" }
        val a11y = Button(this).apply { text = "1. Open Accessibility settings" }
        val battery = Button(this).apply { text = "2. Allow background running" }
        col.addView(TextView(this).apply { text = "Cortex"; textSize = 24f })
        col.addView(status); col.addView(server); col.addView(saveServer); col.addView(code); col.addView(pair); col.addView(a11y); col.addView(battery)
        setContentView(ScrollView(this).apply { addView(col) })
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)

        CortexService.listener = { s -> runOnUiThread { status.text = "Status: $s" } }
        if (Prefs.deviceId(this) != null) CortexService.start(this)

        saveServer.setOnClickListener {
            val err = Prefs.setServerUrl(this, server.text.toString())
            status.text = err ?: "Server address saved. If already paired, it reconnects on next start."
            if (err == null && Prefs.deviceId(this) != null) CortexService.start(this)
        }
        pair.setOnClickListener { doPair(code.text.toString().trim()) }
        a11y.setOnClickListener {
            Toast.makeText(this, "Find Cortex, turn it on. On Android 13+ you may first need: App info > ⋮ > Allow restricted settings.", Toast.LENGTH_LONG).show()
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        battery.setOnClickListener {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }
    }

    private fun doPair(code: String) {
        if (code.length != 6) { status.text = "Enter the 6-digit code"; return }
        status.text = "Pairing..."
        val http = OkHttpClient()
        http.newWebSocket(Request.Builder().url(Prefs.serverUrl(this)).build(), object : WebSocketListener() {
            override fun onOpen(w: WebSocket, r: Response) {
                w.send(JSONObject().put("type", "pair").put("code", code).put("label", "${Build.MANUFACTURER} ${Build.MODEL}").toString())
            }
            override fun onMessage(w: WebSocket, text: String) {
                val m = JSONObject(text)
                if (m.optString("type") == "paired") {
                    Prefs.saveCreds(this@MainActivity, m.getString("deviceId"), m.getString("secret"))
                    runOnUiThread { status.text = "Paired. Now do steps 1 and 2 below."; CortexService.start(this@MainActivity) }
                } else if (m.optString("type") == "pair_failed") runOnUiThread { status.text = "Wrong or expired code. Send /pair again." }
            }
            override fun onFailure(w: WebSocket, t: Throwable, r: Response?) { runOnUiThread { status.text = "Could not reach server: ${t.message}" } }
        })
    }
}
