package fr.lucasmoreau.kaonaspeech

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Meetings ↔ Kaolu Account, through the existing `/v1/me/speech` route (kind `conference`).
 *
 * Sends the deletions, then reads the account's changes page by page (`since` = the `now` of the
 * previous page, while `more` is true), then sends each meeting changed on this phone in its own
 * request (a meeting the account refuses does not hold back the others). Reading first lets the
 * version changed last stay ([KaonaMeetingModel.applyRemoteItem]). The read position is kept per
 * account, so a new sign-in reads every meeting of that account once.
 *
 * Off until the person agrees to sync meetings and notes ([KaonaAccountChoice]), in Strict Local
 * mode, when signed out, and when the build has no account server.
 */
object KaonaMeetingSync {

    private const val PREFS = "kaona_meetings_sync"
    private const val MAX_PAGES = 200

    data class Status(
        val lastSyncMs: Long,
        val lastError: String,
        val running: Boolean
    )

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var running = false

    fun status(context: Context): Status {
        val p = prefs(context)
        return Status(p.getLong("last_sync_ms", 0L), p.getString("last_error", "") ?: "", running)
    }

    fun canSync(context: Context): Boolean =
        KaonaIdClient.BASE_URL.isNotEmpty() &&
            !KaonaConfigStore.isStrictLocalOnly(context) &&
            KaonaConfigStore.getKaonaIdToken(context).isNotBlank() &&
            KaonaConfigStore.getAccountChoice(context).allows(KaonaMeetingModel.KIND)

    /**
     * The person has just agreed: the account is read from the start, and the meetings deleted
     * from this phone before that stay on the account.
     */
    fun startOver(context: Context) {
        KaonaMeetingStore.forgetTombstones(context)
        prefs(context).edit().putLong("cursor", 0L).apply()
    }

    /** Runs a sync in the background; [onDone] gets (ok, message) on the main thread. */
    fun syncAsync(context: Context, onDone: ((Boolean, String) -> Unit)? = null) {
        val appCtx = context.applicationContext
        if (!canSync(appCtx)) {
            onDone?.let { cb -> mainHandler.post { cb(false, "") } }
            return
        }
        running = true
        notifyStatus()
        executor.execute {
            val res = try {
                syncBlocking(appCtx)
            } catch (e: Exception) {
                Pair(false, e.message ?: "Error")
            }
            running = false
            prefs(appCtx).edit().apply {
                if (res.first) putLong("last_sync_ms", System.currentTimeMillis())
                putString("last_error", if (res.first) "" else res.second)
            }.apply()
            mainHandler.post {
                onDone?.invoke(res.first, res.second)
            }
            notifyStatus()
        }
    }

    private val statusListeners = java.util.concurrent.CopyOnWriteArraySet<() -> Unit>()

    fun registerStatusListener(l: () -> Unit) {
        statusListeners.add(l)
    }

    fun unregisterStatusListener(l: () -> Unit) {
        statusListeners.remove(l)
    }

    private fun notifyStatus() {
        mainHandler.post { for (l in statusListeners) l() }
    }

    private fun syncBlocking(context: Context): Pair<Boolean, String> {
        val token = KaonaConfigStore.getKaonaIdToken(context)
        if (token.isBlank() || !canSync(context)) return Pair(false, "")
        val base = KaonaIdClient.BASE_URL
        val account = KaonaMeetingModel.keyId(KaonaConfigStore.getKaonaIdEmail(context).ifBlank { "account" })
        val p = prefs(context)

        // First sync of this account on this phone: send the meetings recorded before, read everything.
        if (p.getString("account", "") != account) {
            p.edit().putString("account", account).putLong("cursor", 0L).apply()
            KaonaMeetingStore.markAllPhoneMeetingsDirty(context)
        }

        var firstError = ""

        // 1. Deletions.
        val tombs = KaonaMeetingStore.pendingTombstones(context).take(400)
        if (tombs.isNotEmpty()) {
            val items = JSONArray().apply { tombs.forEach { put(KaonaMeetingModel.tombstoneItem(it)) } }
            val res = KaonaIdClient.httpJson("PUT", "$base/v1/me/speech", token, JSONObject().put("items", items))
            if (res.ok) KaonaMeetingStore.clearTombstones(context, tombs) else firstError = res.message
        }

        // 2. The account's changes.
        var cursor = p.getLong("cursor", 0L)
        var pages = 0
        while (pages < MAX_PAGES) {
            pages++
            if (!canSync(context)) return Pair(false, "")
            val res = KaonaIdClient.httpJson(
                "GET", "$base/v1/me/speech?since=$cursor", token, null
            )
            val page = res.payload
            if (!res.ok || page == null) {
                return Pair(false, firstError.ifEmpty { res.message })
            }
            val items = page.optJSONArray("items") ?: JSONArray()
            if (items.length() > 0) {
                KaonaMeetingStore.update(context) { list ->
                    var out = list
                    for (i in 0 until items.length()) {
                        val it = items.optJSONObject(i) ?: continue
                        if (it.optString("kind", "") != KaonaMeetingModel.KIND) continue
                        out = KaonaMeetingModel.applyRemoteItem(
                            out,
                            itemId = it.optString("id", ""),
                            atMs = it.optLong("at", 0L),
                            deleted = it.optBoolean("deleted", false),
                            data = it.optJSONObject("data")
                        )
                    }
                    out
                }
            }
            val next = page.optLong("now", cursor)
            val more = page.optBoolean("more", false)
            if (next <= cursor) break
            cursor = next
            p.edit().putLong("cursor", cursor).apply()
            if (!more) break
        }

        // 3. Meetings changed here, one request each, after the copies of the account they replace.
        val dirty = KaonaMeetingStore.all(context).filter { it.dirty && it.status == "completed" }
        for (m in dirty) {
            val item = KaonaMeetingModel.toCloudItem(m)
            if (item == null) {
                if (firstError.isEmpty()) firstError = "too_long"
                continue
            }
            if (!canSync(context)) return Pair(false, "")
            val res = KaonaIdClient.httpJson(
                "PUT", "$base/v1/me/speech", token, JSONObject().put("items", JSONArray().put(item))
            )
            // Not taken: another device wrote in between, and its version is read at the next sync.
            if (res.ok && res.payload?.optInt("accepted", 1) == 0) continue
            if (res.ok) {
                KaonaMeetingStore.markSynced(context, m.id, m.updatedAtMs, item.getLong("at"))
            } else if (firstError.isEmpty()) {
                firstError = res.message
            }
        }

        return if (firstError.isEmpty()) Pair(true, "") else Pair(false, firstError)
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
