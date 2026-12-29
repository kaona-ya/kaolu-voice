package fr.lucasmoreau.kaonaspeech

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Kaolu Account Cloud Client ([KaonaServices.apiBase], set at build time) for Kaolu Voice Android.
 * Handles passwordless Magic Link authentication and incremental vault sync
 * (dictionary, snippets, notes, history, and automatic ContinuityMic PC pairing).
 * The keys of the AI services are typed on the phone: they neither go to the account nor come from it.
 *
 * Strictly disabled whenever KaonaConfigStore.isStrictLocalOnly(context) is true, and when the
 * build has no account server (every call answers "not configured", nothing is sent).
 */
object KaonaIdClient {

    /** Account server of the build, or "" (then every call answers [NOT_CONFIGURED]). */
    val BASE_URL: String get() = KaonaServices.apiBase
    const val NOT_CONFIGURED = "Kaolu Account is not configured in this build"
    private val executor = Executors.newCachedThreadPool()
    private val mainHandler = Handler(Looper.getMainLooper())

    data class ApiResult(
        val ok: Boolean,
        val message: String,
        val payload: JSONObject? = null,
        /** HTTP status of the answer, 0 when the server could not be reached. */
        val status: Int = 0
    )

    /** What to tell the person when [res] failed, in the app's language. */
    private fun failure(context: Context, res: ApiResult, refusedKey: String): ApiResult = when {
        res.ok -> res
        res.message == NOT_CONFIGURED -> res.copy(message = KaonaI18n.t(context, "meeting_sync_unavailable"))
        res.status in setOf(400, 401, 403, 404, 410, 422) -> res.copy(message = KaonaI18n.t(context, refusedKey))
        else -> res.copy(message = KaonaSpeechEngine.serviceError(context, KaonaBrand.accountName(context), res.status))
    }

    fun requestMagicLink(context: Context, email: String, onComplete: (ApiResult) -> Unit) {
        val appCtx = context.applicationContext
        if (KaonaConfigStore.isStrictLocalOnly(appCtx)) {
            mainHandler.post {
                onComplete(ApiResult(false, KaonaI18n.t(appCtx, "strict_local_on")))
            }
            return
        }
        val cleanEmail = email.trim()
        if (!cleanEmail.contains("@")) {
            mainHandler.post { onComplete(ApiResult(false, KaonaI18n.t(appCtx, "account_bad_email"))) }
            return
        }
        executor.execute {
            val body = JSONObject().put("email", cleanEmail)
            val res = httpJson("POST", "$BASE_URL/v1/auth/magic-link", null, body)
            mainHandler.post { onComplete(failure(appCtx, res, "account_bad_email")) }
        }
    }

    fun verifyMagicCode(
        context: Context,
        email: String,
        code: String,
        onComplete: (ApiResult) -> Unit
    ) {
        val appCtx = context.applicationContext
        if (KaonaConfigStore.isStrictLocalOnly(appCtx)) {
            mainHandler.post {
                onComplete(ApiResult(false, KaonaI18n.t(appCtx, "strict_local_on")))
            }
            return
        }
        val cleanEmail = email.trim()
        val cleanCode = code.trim()
        if (cleanEmail.isEmpty() || cleanCode.isEmpty()) {
            mainHandler.post { onComplete(ApiResult(false, KaonaI18n.t(appCtx, "account_need_code"))) }
            return
        }
        executor.execute {
            val body = JSONObject()
                .put("email", cleanEmail)
                .put("code", cleanCode)
                .put("device", "Kaolu Voice · Android")
            val res = httpJson("POST", "$BASE_URL/v1/auth/magic-link/verify", null, body)
            if (res.ok && res.payload != null) {
                val tok = res.payload.optString("token", "")
                    .ifBlank { res.payload.optString("access_token", "") }
                    .ifBlank { res.payload.optString("session_token", "") }
                if (tok.isNotBlank()) {
                    KaonaConfigStore.saveKaonaIdSession(appCtx, cleanEmail, tok)
                    // Immediately pull vault + ContinuityMic pairing
                    val pullVault = pullAndPushVaultBlocking(appCtx, tok)
                    mainHandler.post {
                        onComplete(
                            ApiResult(
                                true,
                                if (pullVault.ok) KaonaI18n.t(appCtx, "account_synced") else pullVault.message,
                                res.payload
                            )
                        )
                    }
                    return@execute
                }
            }
            // An answer without a session is not a sign-in.
            mainHandler.post { onComplete(failure(appCtx, res.copy(ok = false), "account_bad_code")) }
        }
    }

    fun syncAll(context: Context, onComplete: ((ApiResult) -> Unit)? = null) {
        val appCtx = context.applicationContext
        if (KaonaConfigStore.isStrictLocalOnly(appCtx)) {
            onComplete?.let { cb ->
                mainHandler.post { cb(ApiResult(false, KaonaI18n.t(appCtx, "strict_local_on"))) }
            }
            return
        }
        val tok = KaonaConfigStore.getKaonaIdToken(appCtx)
        if (tok.isBlank()) {
            onComplete?.let { cb ->
                mainHandler.post { cb(ApiResult(false, KaonaI18n.t(appCtx, "account_signed_out"))) }
            }
            return
        }
        // Meetings have their own requests (one per meeting, own read position).
        KaonaMeetingSync.syncAsync(appCtx)
        executor.execute {
            val vaultRes = pullAndPushVaultBlocking(appCtx, tok)
            when {
                onComplete != null -> mainHandler.post { onComplete(vaultRes) }
                // Nobody waits for the answer, but the end of the session is always said.
                vaultRes.status == 401 ->
                    mainHandler.post { Toast.makeText(appCtx, vaultRes.message, Toast.LENGTH_LONG).show() }
            }
        }
    }

    /**
     * Closes the session on the account server, then forgets it here even when the server cannot be reached.
     * In strict local mode nothing is sent.
     */
    fun signOut(context: Context, onComplete: () -> Unit) {
        val appCtx = context.applicationContext
        executor.execute {
            val token = KaonaConfigStore.getKaonaIdToken(appCtx)
            KaonaAccountSession.signOut(
                token,
                mayReachServer = !KaonaConfigStore.isStrictLocalOnly(appCtx),
                closeOnServer = { httpJson("POST", "$BASE_URL/v1/auth/logout", it, JSONObject()) }
            ) {
                // Another session may have been opened while the server was answering.
                if (KaonaConfigStore.getKaonaIdToken(appCtx) == token) KaonaConfigStore.clearKaonaIdSession(appCtx)
            }
            mainHandler.post(onComplete)
        }
    }

    /** A dictionary word learned on the phone: sent with the next sync (same format as every item). */
    fun pushSingleDictionaryEntryAsync(context: Context, orig: String, corr: String) {
        syncAll(context)
    }

    private val vaultSyncLock = Any()

    private fun pullAndPushVaultBlocking(context: Context, token: String): ApiResult {
        if (KaonaConfigStore.isStrictLocalOnly(context)) {
            return ApiResult(false, KaonaI18n.t(context, "strict_local_on"))
        }
        synchronized(vaultSyncLock) {
            val start = KaonaVaultSyncCore.State.fromJson(KaonaConfigStore.getVaultSyncState(context))
            var refusal = 0
            val account = object : KaonaVaultSyncCore.Account {
                override fun page(since: Long): JSONObject? {
                    val res = httpJson("GET", "$BASE_URL/v1/me/speech?since=$since", token, null)
                    if (!res.ok) refusal = res.status
                    return if (res.ok) res.payload else null
                }

                override fun put(items: JSONArray): Int? {
                    val res = httpJson("PUT", "$BASE_URL/v1/me/speech", token, JSONObject().put("items", items))
                    if (!res.ok) refusal = res.status
                    return if (res.ok) res.payload?.optInt("accepted", items.length()) ?: items.length() else null
                }
            }
            val res = KaonaVaultSyncCore.sync(account, KaonaPhoneVault(context), start, System.currentTimeMillis()) {
                val choice = KaonaConfigStore.getAccountChoice(context)
                KaonaVaultSyncCore.KINDS.filter { choice.allows(it) }.toSet()
            }
            if (KaonaAccountSession.hasEnded(refusal, token, KaonaConfigStore.getKaonaIdToken(context))) {
                KaonaConfigStore.endKaonaIdSession(context)
                return ApiResult(false, KaonaI18n.t(context, "account_session_ended"), status = 401)
            }
            // Saved even after an error: what was read or accepted before it is not done again.
            KaonaConfigStore.setVaultSyncState(context, res.state.toJson())
            return if (res.ok) {
                ApiResult(true, KaonaI18n.t(context, "account_synced"))
            } else {
                ApiResult(
                    false,
                    if (res.error == "pull") KaonaSpeechEngine.serviceError(context, KaonaBrand.accountName(context), 0)
                    else KaonaI18n.t(context, "account_refused")
                )
            }
        }
    }

    /** The phone's dictionary, snippets, notes and history, in the account's (and the desktop's) format. */
    private class KaonaPhoneVault(private val context: Context) : KaonaVaultSyncCore.Phone {

        private val FROM_ACCOUNT = "kaona-id"

        override fun items(): Map<String, JSONObject> = KaonaConfigStore.editLists { readItems() }

        private fun readItems(): Map<String, JSONObject> {
            val out = LinkedHashMap<String, JSONObject>()
            for ((word, replacement) in KaonaConfigStore.getDictionary(context)) {
                val k = KaonaVaultSyncCore.key("dictionary", KaonaVaultSyncCore.keyId(word))
                if (k in out) continue
                out[k] = KaonaVaultSyncFormat.dictionaryData(word, replacement)
            }
            for (snip in KaonaConfigStore.getSnippets(context)) {
                val k = KaonaVaultSyncCore.key("snippet", KaonaVaultSyncCore.keyId(snip.trigger))
                if (k in out) continue
                out[k] = KaonaVaultSyncFormat.snippetData(snip.trigger, snip.expansion)
            }
            for (note in KaonaConfigStore.getNotes(context)) {
                out[KaonaVaultSyncCore.key("note", KaonaVaultSyncCore.keyId(note.id))] =
                    KaonaVaultSyncFormat.noteData(note.id, note.text, note.createdAt)
            }
            // The dictations of this phone. Those that came from the account stay as the account has them.
            for (h in KaonaConfigStore.getHistory(context)) {
                if (h.routeUsed == FROM_ACCOUNT) continue
                out[KaonaVaultSyncCore.key("history", KaonaVaultSyncCore.keyId(h.id))] =
                    KaonaVaultSyncFormat.historyData(h.id, h.text, h.targetApp, h.routeUsed, h.createdAt)
            }
            return out
        }

        override fun apply(items: List<KaonaVaultSyncCore.RemoteItem>): Map<String, JSONObject> =
            KaonaConfigStore.editLists {
                write(items)
                readItems()
            }

        private fun write(items: List<KaonaVaultSyncCore.RemoteItem>) {
            val dict = KaonaConfigStore.getDictionary(context)
            val snippets = KaonaConfigStore.getSnippets(context).toMutableList()
            val notes = KaonaConfigStore.getNotes(context).toMutableList()
            val history = KaonaConfigStore.getHistory(context).toMutableList()
            val keyId = KaonaVaultSyncCore::keyId

            for (it in items) {
                val d = it.data
                when (it.kind) {
                    "dictionary" -> {
                        val word = d?.optString("word", "")?.trim().orEmpty()
                        val existing = dict.keys.filter { w -> keyId(w) == it.id || (word.isNotEmpty() && w.equals(word, true)) }
                        if (it.deleted || d == null || !KaonaVaultSyncFormat.isActive(d) || word.isEmpty()) {
                            existing.forEach { w -> dict.remove(w) }
                        } else {
                            val repl = d.optString("replacement", "").trim().ifEmpty { word }
                            existing.forEach { w -> dict.remove(w) }
                            dict[word] = repl
                        }
                    }
                    "snippet" -> {
                        val trig = d?.optString("trigger_phrase", "")?.trim().orEmpty()
                            .ifEmpty { d?.optString("trigger", "")?.trim().orEmpty() }
                        val exp = d?.optString("expansion", "")?.trim().orEmpty()
                        val idx = snippets.indexOfFirst { s -> keyId(s.trigger) == it.id || (trig.isNotEmpty() && s.trigger.equals(trig, true)) }
                        if (it.deleted || d == null || !KaonaVaultSyncFormat.isActive(d) || trig.isEmpty() || exp.isEmpty()) {
                            snippets.removeAll { s -> keyId(s.trigger) == it.id || (trig.isNotEmpty() && s.trigger.equals(trig, true)) }
                        } else {
                            val item = KaonaConfigStore.SnippetItem(
                                id = if (idx >= 0) snippets[idx].id else UUID.randomUUID().toString(),
                                trigger = trig,
                                expansion = exp,
                                updatedAt = it.at
                            )
                            if (idx >= 0) snippets[idx] = item else snippets.add(item)
                        }
                    }
                    "note" -> {
                        val nid = d?.optString("id", "")?.trim().orEmpty()
                        val idx = notes.indexOfFirst { n -> keyId(n.id) == it.id || (nid.isNotEmpty() && n.id == nid) }
                        val text = d?.optString("content", "")?.trim().orEmpty()
                            .ifEmpty { d?.optString("text", "")?.trim().orEmpty() }
                        if (it.deleted || d == null || nid.isEmpty() || text.isEmpty()) {
                            if (it.deleted && idx >= 0) notes.removeAt(idx)
                        } else {
                            val item = KaonaConfigStore.VoiceNoteItem(
                                id = nid,
                                text = text,
                                source = if (idx >= 0) notes[idx].source else "cloud",
                                createdAt = KaonaVaultSyncFormat.timeMs(d, it.at)
                            )
                            if (idx >= 0) notes[idx] = item else notes.add(item)
                        }
                    }
                    "history" -> {
                        val hid = d?.optString("id", "")?.trim().orEmpty()
                        val idx = history.indexOfFirst { h -> keyId(h.id) == it.id || (hid.isNotEmpty() && h.id == hid) }
                        val text = d?.optString("polished_text", "")?.trim().orEmpty()
                            .ifEmpty { d?.optString("raw_text", "")?.trim().orEmpty() }
                            .ifEmpty { d?.optString("text", "")?.trim().orEmpty() }
                        if (it.deleted || d == null || hid.isEmpty() || text.isEmpty()) {
                            if (it.deleted && idx >= 0) history.removeAt(idx)
                        } else if (idx >= 0) {
                            history[idx] = history[idx].copy(text = text)
                        } else {
                            history.add(
                                KaonaConfigStore.DictationHistoryItem(
                                    id = hid,
                                    text = text,
                                    targetApp = d.optString("app_name", "").ifBlank { "PC / Cloud" },
                                    routeUsed = FROM_ACCOUNT,
                                    latencyMs = 0,
                                    createdAt = KaonaVaultSyncFormat.timeMs(d, it.at)
                                )
                            )
                        }
                    }
                }
            }

            KaonaConfigStore.saveDictionaryMap(context, dict)
            KaonaConfigStore.saveSnippets(context, snippets)
            KaonaConfigStore.saveNotes(context, notes.sortedByDescending { it.createdAt })
            KaonaConfigStore.saveHistory(context, history.sortedByDescending { it.createdAt })
        }

        override fun keepLatest(waiting: (Map<String, JSONObject>) -> Set<String>) =
            KaonaConfigStore.editLists { cut(waiting(readItems())) }

        private fun cut(waiting: Set<String>) {
            val notes = KaonaConfigStore.getNotes(context)
            val keptNotes = KaonaVaultSyncCore.latest(notes, KaonaConfigStore.MAX_NOTES) {
                KaonaVaultSyncCore.key("note", KaonaVaultSyncCore.keyId(it.id)) in waiting
            }
            if (keptNotes.size < notes.size) KaonaConfigStore.saveNotes(context, keptNotes)
            val history = KaonaConfigStore.getHistory(context)
            val keptHistory = KaonaVaultSyncCore.latest(history, KaonaConfigStore.MAX_HISTORY) {
                KaonaVaultSyncCore.key("history", KaonaVaultSyncCore.keyId(it.id)) in waiting
            }
            if (keptHistory.size < history.size) KaonaConfigStore.saveHistory(context, keptHistory)
        }
    }

    /** One JSON request to the account server; refuses any other origin. Also used by [KaonaMeetingSync]. */
    internal fun httpJson(
        method: String,
        urlStr: String,
        bearerToken: String?,
        body: JSONObject?
    ): ApiResult {
        val base = BASE_URL
        if (base.isEmpty() || !urlStr.startsWith("$base/")) return ApiResult(false, NOT_CONFIGURED)
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 8000
                readTimeout = 15000
                setRequestProperty("Accept", "application/json")
                if (!bearerToken.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
            }
            if (body != null) {
                conn.outputStream.use { os ->
                    os.write(body.toString().toByteArray(Charsets.UTF_8))
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
            val json = if (text.trim().startsWith("{")) JSONObject(text) else JSONObject()
            if (code in 200..299) {
                ApiResult(true, json.optString("message", "OK"), json, code)
            } else {
                val errMsg = json.optString("error", json.optString("message", "HTTP $code"))
                ApiResult(false, errMsg, json, code)
            }
        } catch (e: Exception) {
            ApiResult(false, e.message ?: "Network error")
        } finally {
            conn?.disconnect()
        }
    }
}
