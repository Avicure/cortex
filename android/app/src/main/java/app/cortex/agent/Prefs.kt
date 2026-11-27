package app.cortex.agent

import android.content.Context

/** Device credentials. Stored in app-private storage (not readable by other apps). */
object Prefs {
    private fun sp(c: Context) = c.getSharedPreferences("cortex", Context.MODE_PRIVATE)
    fun serverUrl(c: Context): String = sp(c).getString("server", null) ?: BuildConfig.SERVER_URL
    fun setServerUrl(c: Context, v: String) = sp(c).edit().putString("server", v).apply()
    fun deviceId(c: Context): String? = sp(c).getString("deviceId", null)
    fun secret(c: Context): String? = sp(c).getString("secret", null)
    fun saveCreds(c: Context, id: String, secret: String) = sp(c).edit().putString("deviceId", id).putString("secret", secret).apply()
    fun clear(c: Context) = sp(c).edit().remove("deviceId").remove("secret").apply()
    var killed: Boolean = false
}
