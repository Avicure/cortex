package app.cortex.agent

import android.content.Context

/** Device credentials. Stored in app-private storage (not readable by other apps). */
object Prefs {
    private fun sp(c: Context) = c.getSharedPreferences("cortex", Context.MODE_PRIVATE)
    fun serverUrl(c: Context): String = sp(c).getString("server", null) ?: BuildConfig.SERVER_URL
    /** Returns an error message, or null when the address is acceptable and was saved. */
    fun setServerUrl(c: Context, raw: String): String? {
        val v = raw.trim()
        val local = v.startsWith("ws://127.0.0.1") || v.startsWith("ws://localhost")
        if (!(v.startsWith("wss://") || local)) return "Address must start with wss:// (or ws://127.0.0.1 for this phone)"
        if (!v.endsWith("/ws")) return "Address must end with /ws"
        sp(c).edit().putString("server", v).apply()
        return null
    }
    fun deviceId(c: Context): String? = sp(c).getString("deviceId", null)
    fun secret(c: Context): String? = sp(c).getString("secret", null)
    fun saveCreds(c: Context, id: String, secret: String) = sp(c).edit().putString("deviceId", id).putString("secret", secret).apply()
    fun clear(c: Context) = sp(c).edit().remove("deviceId").remove("secret").apply()
    var killed: Boolean = false
}
