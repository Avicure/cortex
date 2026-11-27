package app.cortex.agent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject

/**
 * The "hands". Reads the screen as a list of nodes and performs taps/typing when told by the brain.
 *
 * Hard safety rules (enforced here, on the phone, regardless of what the server asks):
 *  - Never read or type into password / PIN fields.
 *  - Never act inside a UPI / payment app (the human finishes payment there).
 *  - Honour the kill switch.
 */
class CortexAccessibilityService : AccessibilityService() {
    companion object {
        @Volatile var instance: CortexAccessibilityService? = null
        /** Apps Cortex must never touch. Payment is completed by the human in these. */
        val BLOCKED_PACKAGES = setOf(
            "com.google.android.apps.nbu.paisa.user", // Google Pay
            "com.phonepe.app", "net.one97.paytm", "in.org.npci.upiapp", // PhonePe, Paytm, BHIM
            "com.dreamplug.androidapp", "com.amazon.mShop.android.shopping",
            "com.whatsapp", "com.sbi.SBIFreedomPlus", "com.csam.icici.bank.imobile", "com.snapwork.hdfc",
        )
        private const val MAX_NODES = 500
    }

    private var nodeRefs: List<AccessibilityNodeInfo?> = emptyList()
    @Volatile private var cancelled = false

    override fun onServiceConnected() { instance = this; CortexService.start(this) }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}
    override fun onUnbind(intent: Intent?): Boolean { instance = null; return super.onUnbind(intent) }
    fun cancelAll() { cancelled = true }

    fun perform(action: String, a: JSONObject): JSONObject {
        cancelled = false
        return when (action) {
            "open_app" -> openApp(a.getString("package"))
            "snapshot" -> snapshot()
            "click" -> click(a.getInt("i"))
            "type" -> typeText(a.getString("text"))
            "submit_search" -> submit()
            "scroll" -> scroll(a.optString("dir", "down"))
            "back" -> { performGlobalAction(GLOBAL_ACTION_BACK); JSONObject() }
            "home" -> { performGlobalAction(GLOBAL_ACTION_HOME); JSONObject() }
            else -> throw IllegalArgumentException("unknown action $action")
        }
    }

    private fun currentPackage(): String? = rootInActiveWindow?.packageName?.toString()

    private fun guard() {
        if (Prefs.killed || cancelled) throw IllegalStateException("stopped")
        val pkg = currentPackage()
        if (pkg != null && pkg in BLOCKED_PACKAGES) throw IllegalStateException("payment app on screen, Cortex does not act here")
    }

    private fun openApp(pkg: String): JSONObject {
        if (pkg in BLOCKED_PACKAGES) throw IllegalArgumentException("package not allowed")
        val intent = packageManager.getLaunchIntentForPackage(pkg) ?: throw IllegalStateException("$pkg is not installed")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        startActivity(intent)
        return JSONObject().put("package", pkg)
    }

    private fun snapshot(): JSONObject {
        val root = rootInActiveWindow ?: throw IllegalStateException("no window (screen off or app secured)")
        val pkg = root.packageName?.toString() ?: ""
        if (pkg in BLOCKED_PACKAGES) throw IllegalStateException("payment app on screen, Cortex does not read here")
        val nodes = JSONArray(); val refs = ArrayList<AccessibilityNodeInfo?>()
        fun walk(n: AccessibilityNodeInfo, parent: Int) {
            if (refs.size >= MAX_NODES) return
            val idx = refs.size; refs.add(n)
            val r = Rect(); n.getBoundsInScreen(r)
            val o = JSONObject().put("i", idx).put("p", parent).put("c", n.isClickable).put("e", n.isEnabled)
                .put("b", JSONArray(listOf(r.left, r.top, r.right, r.bottom)))
            if (!n.isPassword) { // password fields are never read
                n.text?.toString()?.takeIf { it.isNotBlank() }?.let { o.put("t", it.take(200)) }
                n.contentDescription?.toString()?.takeIf { it.isNotBlank() }?.let { o.put("d", it.take(200)) }
            } else o.put("t", "[password field]")
            n.viewIdResourceName?.let { o.put("id", it.substringAfter(":id/")) }
            nodes.put(o)
            for (k in 0 until n.childCount) n.getChild(k)?.let { walk(it, idx) }
        }
        walk(root, -1)
        nodeRefs = refs
        return JSONObject().put("package", pkg).put("nodes", nodes)
    }

    private fun node(i: Int): AccessibilityNodeInfo = nodeRefs.getOrNull(i) ?: throw IllegalStateException("stale node $i, take a new snapshot")

    private fun click(i: Int): JSONObject {
        guard()
        val n = node(i)
        if (n.isPassword) throw IllegalStateException("password fields are off limits")
        var cur: AccessibilityNodeInfo? = n
        while (cur != null) {
            if (cur.isClickable && cur.isEnabled && cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return JSONObject().put("how", "action")
            cur = cur.parent
        }
        // Fallback: tap the centre of the node.
        val r = Rect(); n.getBoundsInScreen(r)
        val p = Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        val g = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, 80)).build()
        if (!dispatchGesture(g, null, null)) throw IllegalStateException("tap failed")
        return JSONObject().put("how", "gesture")
    }

    private fun focused(): AccessibilityNodeInfo? =
        rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)

    private fun typeText(text: String): JSONObject {
        guard()
        val f = focused() ?: throw IllegalStateException("no text field is focused")
        if (f.isPassword) throw IllegalStateException("password fields are off limits")
        val args = Bundle().putCharSequenceArg(text)
        if (!f.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) throw IllegalStateException("could not type")
        return JSONObject()
    }
    private fun Bundle.putCharSequenceArg(t: String) = apply {
        putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, t)
    }

    private fun submit(): JSONObject {
        guard()
        val f = focused() ?: throw IllegalStateException("no text field is focused")
        if (android.os.Build.VERSION.SDK_INT >= 30) f.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        return JSONObject()
    }

    private fun scroll(dir: String): JSONObject {
        guard()
        val root = rootInActiveWindow ?: throw IllegalStateException("no window")
        fun findScrollable(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
            if (n.isScrollable) return n
            for (k in 0 until n.childCount) n.getChild(k)?.let { findScrollable(it)?.let { s -> return s } }
            return null
        }
        val s = findScrollable(root) ?: throw IllegalStateException("nothing to scroll")
        s.performAction(if (dir == "up") AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
        return JSONObject()
    }
}
