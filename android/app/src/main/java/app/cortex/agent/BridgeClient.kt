package app.cortex.agent

import android.content.Context
import android.os.Handler
import android.os.Looper
import okhttp3.*
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.math.min

/**
 * WebSocket link to the Cortex cloud brain. Verifies the signature and expiry of every command
 * before running it, reconnects with backoff, and honours the kill switch.
 */
class BridgeClient(private val ctx: Context, private val onStatus: (String) -> Unit) {
    private val http = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build()
    private val main = Handler(Looper.getMainLooper())
    private var ws: WebSocket? = null
    private var attempt = 0
    @Volatile private var stopped = false

    fun start() { stopped = false; connect() }
    fun stop() { stopped = true; ws?.close(1000, "bye"); ws = null }

    private fun connect() {
        val id = Prefs.deviceId(ctx); val secret = Prefs.secret(ctx)
        if (id == null || secret == null) { onStatus("Not paired"); return }
        onStatus("Connecting...")
        val req = Request.Builder().url(Prefs.serverUrl(ctx)).build()
        ws = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(w: WebSocket, r: Response) {
                w.send(JSONObject().put("type", "hello").put("deviceId", id).put("secret", secret).toString())
            }
            override fun onMessage(w: WebSocket, text: String) { handle(w, text, secret) }
            override fun onClosed(w: WebSocket, code: Int, reason: String) { retry(code) }
            override fun onFailure(w: WebSocket, t: Throwable, r: Response?) { retry(-1) }
        })
    }

    private fun retry(code: Int) {
        if (stopped) return
        if (code == 4003) { onStatus("Pairing was rejected. Pair again."); Prefs.clear(ctx); return }
        if (code == 4004) { onStatus("Unpaired from Telegram"); Prefs.clear(ctx); return }
        onStatus("Offline, retrying")
        attempt++
        main.postDelayed({ if (!stopped) connect() }, min(30_000L, 1000L * (1L shl min(attempt, 5))))
    }

    private fun handle(w: WebSocket, text: String, secret: String) {
        val m = try { JSONObject(text) } catch (e: Exception) { return }
        when (m.optString("type")) {
            "ready" -> { attempt = 0; Prefs.killed = m.optBoolean("killed"); onStatus(if (Prefs.killed) "Connected (kill switch ON)" else "Connected") }
            "kill" -> { Prefs.killed = true; onStatus("Stopped by kill switch"); CortexAccessibilityService.instance?.cancelAll() }
            "command" -> Thread { runCommand(w, m, secret) }.start()
        }
    }

    private fun runCommand(w: WebSocket, m: JSONObject, secret: String) {
        val id = m.optString("id"); val action = m.optString("action")
        val argsRaw = m.optString("argsRaw"); val exp = m.optLong("exp")
        fun reply(ok: Boolean, data: JSONObject? = null, err: String? = null) {
            val o = JSONObject().put("type", "result").put("id", id).put("ok", ok)
            if (data != null) o.put("data", data); if (err != null) o.put("error", err)
            w.send(o.toString())
        }
        val expected = Hmac.sha256Hex(secret, "$id|$action|$argsRaw|$exp")
        if (!Hmac.constantTimeEquals(expected, m.optString("sig"))) return reply(false, err = "bad signature")
        if (System.currentTimeMillis() / 1000 > exp) return reply(false, err = "command expired")
        if (Prefs.killed) return reply(false, err = "kill switch is on")
        val svc = CortexAccessibilityService.instance ?: return reply(false, err = "Accessibility is off. Turn Cortex on in Accessibility settings.")
        try {
            val args = JSONObject(if (argsRaw.isEmpty()) "{}" else argsRaw)
            reply(true, svc.perform(action, args))
        } catch (e: Exception) { reply(false, err = e.message ?: e.javaClass.simpleName) }
    }

    fun log(level: String, msg: String) {
        ws?.send(JSONObject().put("type", "log").put("level", level).put("msg", msg).toString())
    }
}
