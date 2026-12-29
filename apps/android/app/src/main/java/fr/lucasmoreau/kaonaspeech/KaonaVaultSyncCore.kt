package fr.lucasmoreau.kaonaspeech

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.Locale

/**
 * Dictionary, snippets, notes and dictation history ↔ Kaolu Account, through `/v1/me/speech`,
 * the same way as the desktop engine (engine/sync/kaona_id.py) and the iPhone app:
 *
 *  1. Read first: the account's changes since our cursor, page after page (`since` = the `now` of
 *     the previous page, while `more` is true). An item is applied here only when it is newer than
 *     the last version this phone saw of it.
 *  2. Then send what changed here since the last sync: each item is
 *     `{ kind, id: sha1(lowercased natural key), data, at: <ms> }`, in batches of at most 500
 *     items. Deleted dictionary words and snippets go as tombstones.
 *
 * What this phone last saw or sent of each item (a hash of its data and its `at`) is kept in the
 * [State]. An item is recorded only once the account has accepted it or once it has been applied
 * here, so a network error just leaves the rest for the next sync. The account keeps the version with
 * the latest `at`: a change leaves with one after the last version seen, whatever the clocks say.
 * Reading first also means the
 * first sync after an update takes the account's version of an item both sides have, and sends
 * only what the account has never had: no duplicate, nothing newer overwritten.
 *
 * The phone keeps the latest notes and dictations: an older one leaves its lists only once the
 * account has it.
 *
 * Only the kinds the person agreed to sync are read and sent. When a kind is added, the account is
 * read again from the start, since its items were skipped until then.
 *
 * Pure Kotlin and org.json: the JVM tests drive it with a fake account and a fake phone.
 */
object KaonaVaultSyncCore {

    /** Kinds this phone reads and sends here. */
    val KINDS = setOf("dictionary", "snippet", "note", "history")

    /** Kinds whose local removal is sent as a deletion (the others are capped lists on the phone). */
    val KINDS_WITH_DELETIONS = setOf("dictionary", "snippet")

    const val MAX_ITEMS_PER_PUT = 500
    const val MAX_BATCH_CHARS = 3_000_000
    const val MAX_ITEM_CHARS = 250_000
    const val MAX_PAGES = 500

    data class RemoteItem(val kind: String, val id: String, val at: Long, val deleted: Boolean, val data: JSONObject?)

    data class Seen(val hash: String, val at: Long, val deleted: Boolean)

    /** What this phone last saw or sent of each item, where the reading stopped, and the kinds it covered. */
    data class State(val cursor: Long, val seen: Map<String, Seen>, val kinds: Set<String> = KINDS) {
        companion object {
            val EMPTY = State(0L, emptyMap())

            fun fromJson(raw: String?): State {
                if (raw.isNullOrBlank()) return EMPTY
                return try {
                    val o = JSONObject(raw)
                    val seenObj = o.optJSONObject("seen") ?: JSONObject()
                    val seen = HashMap<String, Seen>()
                    val keys = seenObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val s = seenObj.optJSONObject(k) ?: continue
                        seen[k] = Seen(s.optString("h", ""), s.optLong("at", 0L), s.optBoolean("d", false))
                    }
                    // Without the list, the state was written when every kind was read.
                    val kinds = o.optJSONArray("kinds")
                        ?.let { arr -> (0 until arr.length()).map { arr.optString(it) }.toSet() } ?: KINDS
                    State(o.optLong("cursor", 0L), seen, kinds)
                } catch (_: Exception) {
                    EMPTY
                }
            }
        }

        fun toJson(): String {
            val seenObj = JSONObject()
            for ((k, s) in seen) seenObj.put(k, JSONObject().put("h", s.hash).put("at", s.at).put("d", s.deleted))
            return JSONObject().put("cursor", cursor).put("seen", seenObj)
                .put("kinds", JSONArray(kinds.sorted())).toString()
        }
    }

    /** The account. */
    interface Account {
        /** One page of GET /v1/me/speech?since=…, or null on any error. */
        fun page(since: Long): JSONObject?

        /** PUT /v1/me/speech with these items: how many the account took, or null when it refused the request. */
        fun put(items: JSONArray): Int?
    }

    /** The phone's own lists. */
    interface Phone {
        /** Every item this phone can send, by [key], as the account's `data`. */
        fun items(): Map<String, JSONObject>

        /**
         * Applies items of the account (already filtered: not seen yet), and returns [items] as they
         * read back, in one step: a change made here just after is still a change to send.
         */
        fun apply(items: List<RemoteItem>): Map<String, JSONObject>

        /**
         * Cuts the notes and the history to the latest ones. [waiting]: what must stay whatever its age,
         * from the [items] read in the same step.
         */
        fun keepLatest(waiting: (Map<String, JSONObject>) -> Set<String>) {}
    }

    /** What stays of a list sorted newest first: the [room] latest, and every one still [waiting]. */
    fun <T> latest(sorted: List<T>, room: Int, waiting: (T) -> Boolean): List<T> =
        sorted.filterIndexed { i, item -> i < room || waiting(item) }

    /**
     * What must stay on the phone whatever its age: everything the account does not have, and every
     * note while notes are not synced. Dictations that are not synced keep to the latest ones.
     */
    private fun waiting(local: Map<String, JSONObject>, seen: Map<String, Seen>, open: Set<String>): Set<String> =
        local.filter { (k, data) ->
            val kind = split(k).first
            val sent = seen[k]
            if (kind in open) sent == null || sent.deleted || sent.hash != hash(data) else kind == "note"
        }.keys

    /**
     * The version this phone last sent or received. The account may have dated it earlier than this phone
     * did: never more than a minute after its own clock.
     */
    private fun alreadySeen(seen: Seen, at: Long, deleted: Boolean, data: JSONObject?): Boolean = when {
        seen.at == at -> true
        deleted -> seen.deleted
        else -> !seen.deleted && data != null && seen.hash == hash(data)
    }

    data class Result(val ok: Boolean, val pulled: Int, val pushed: Int, val error: String, val state: State)

    // ------------------------------------------------------------------ keys and hashes

    fun keyId(natural: String): String = sha1Hex(natural.trim().lowercase(Locale.ROOT))

    fun key(kind: String, id: String) = "$kind|$id"

    /** Hash of an item's data, independent of key order. */
    fun hash(data: JSONObject): String = sha1Hex(canonical(data))

    private fun sha1Hex(s: String): String {
        val digest = MessageDigest.getInstance("SHA-1").digest(s.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { String.format(Locale.ROOT, "%02x", it.toInt() and 0xFF) }
    }

    private fun canonical(v: Any?): String = when (v) {
        null, JSONObject.NULL -> "null"
        is JSONObject -> {
            val keys = mutableListOf<String>()
            val it = v.keys()
            while (it.hasNext()) keys += it.next()
            keys.sort()
            keys.joinToString(",", "{", "}") { k -> JSONObject.quote(k) + ":" + canonical(v.opt(k)) }
        }
        is JSONArray -> (0 until v.length()).joinToString(",", "[", "]") { canonical(v.opt(it)) }
        is String -> JSONObject.quote(v)
        is Boolean -> v.toString()
        is Number -> {
            val d = v.toDouble()
            if (d == Math.floor(d) && !d.isInfinite() && kotlin.math.abs(d) < 1e15) d.toLong().toString() else d.toString()
        }
        else -> JSONObject.quote(v.toString())
    }

    private fun split(k: String): Pair<String, String> {
        val i = k.indexOf('|')
        return k.substring(0, i) to k.substring(i + 1)
    }

    // ------------------------------------------------------------------ sync

    /** [kinds]: what the person agrees to sync, asked again before each page and each send. */
    fun sync(account: Account, phone: Phone, start: State, nowMs: Long, kinds: () -> Set<String>): Result {
        val open = KINDS intersect kinds()
        val seen = HashMap(start.seen)
        var cursor = if (start.kinds.containsAll(open)) start.cursor else 0L
        var pulled = 0
        fun state() = State(cursor, seen, open intersect kinds())

        // 1. Read. The cursor only moves past a page once that page is applied.
        var pages = 0
        while (pages < MAX_PAGES) {
            pages++
            val page = account.page(cursor)
                ?: return Result(false, pulled, 0, "pull", state())
            val now = open intersect kinds()
            val arr = page.optJSONArray("items") ?: JSONArray()
            val toApply = mutableListOf<RemoteItem>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val kind = o.optString("kind", "")
                if (kind !in now) continue
                val id = o.optString("id", "")
                if (id.isEmpty()) continue
                val at = o.optLong("at", 0L)
                val item = RemoteItem(kind, id, at, o.optBoolean("deleted", false), o.optJSONObject("data"))
                val prev = seen[key(kind, id)]
                if (prev != null && alreadySeen(prev, at, item.deleted, item.data)) {
                    seen[key(kind, id)] = prev.copy(at = at)
                    continue
                }
                toApply += item
            }
            if (toApply.isNotEmpty()) {
                // Recorded as it reads back here, so it is not taken for a change made on the phone.
                val local = phone.apply(toApply)
                for (it in toApply) {
                    val k = key(it.kind, it.id)
                    val back = local[k]
                    seen[k] = when {
                        it.deleted -> Seen("", it.at, true)
                        back != null -> Seen(hash(back), it.at, false)
                        // Received but not kept here (empty, or beyond what the phone keeps):
                        // remembered as seen so it is neither applied again nor taken for a deletion.
                        else -> Seen("", it.at, true)
                    }
                }
                pulled += toApply.size
                phone.keepLatest { waiting(it, seen, now) }
            }
            val next = page.optLong("now", cursor)
            val more = page.optBoolean("more", false)
            if (next <= cursor) break
            cursor = next
            if (!more) break
        }

        // 2. Send, with the time of this sync as `at`, or just after the last version seen.
        fun after(prev: Seen?): Long = if (prev == null) nowMs else maxOf(nowMs, prev.at + 1)
        val local = phone.items()
        val outgoing = mutableListOf<Pair<JSONObject, Seen>>()
        for ((k, data) in local) {
            val h = hash(data)
            val prev = seen[k]
            if (prev != null && !prev.deleted && prev.hash == h) continue
            val (kind, id) = split(k)
            if (kind !in open) continue
            val at = after(prev)
            val item = JSONObject().put("kind", kind).put("id", id).put("data", data).put("at", at)
            if (item.toString().length > MAX_ITEM_CHARS) continue
            outgoing += item to Seen(h, at, false)
        }
        for ((k, prev) in seen) {
            if (prev.deleted || k in local) continue
            val (kind, id) = split(k)
            if (kind !in KINDS_WITH_DELETIONS || kind !in open) continue
            val at = after(prev)
            outgoing += JSONObject().put("kind", kind).put("id", id).put("deleted", true).put("at", at) to
                Seen("", at, true)
        }

        var pushed = 0
        var batch = mutableListOf<Pair<JSONObject, Seen>>()
        var size = 0
        fun flush(): Boolean {
            val now = kinds()
            batch.removeAll { it.first.getString("kind") !in now }
            if (batch.isEmpty()) return true
            val arr = JSONArray()
            batch.forEach { arr.put(it.first) }
            val taken = account.put(arr) ?: return false
            // Another device wrote in between: what the account kept is read at the next sync.
            val before = if (taken < batch.size) 1L else 0L
            for ((item, s) in batch) seen[key(item.getString("kind"), item.getString("id"))] = s.copy(at = s.at - before)
            pushed += batch.size
            batch = mutableListOf()
            size = 0
            return true
        }
        for (entry in outgoing) {
            val n = entry.first.toString().length
            if (batch.isNotEmpty() && (batch.size >= MAX_ITEMS_PER_PUT || size + n > MAX_BATCH_CHARS)) {
                if (!flush()) return Result(false, pulled, pushed, "push", state())
            }
            batch += entry
            size += n
        }
        if (!flush()) return Result(false, pulled, pushed, "push", state())
        // 3. Now that they are on the account, the older ones can leave the phone.
        phone.keepLatest { waiting(it, seen, open intersect kinds()) }
        return Result(true, pulled, pushed, "", state())
    }
}
