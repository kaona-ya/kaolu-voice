package fr.lucasmoreau.kaonaspeech

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CopyOnWriteArraySet

/**
 * The meetings kept on this phone (app's private files, never backed up: data_extraction_rules.xml),
 * the deletions waiting to reach the Kaolu Account, and the audio passages waiting for a
 * transcription. Every change goes through [update], which saves and tells the screen.
 */
object KaonaMeetingStore {

    private const val FILE_NAME = "kaona_meetings.json"
    private const val AUDIO_DIR = "meeting-audio"
    private const val MAX_MEETINGS = 300

    private val lock = Any()
    private var cache: List<KaonaMeetingModel.Meeting>? = null
    private var tombstones: List<KaonaMeetingModel.Tombstone> = emptyList()
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private val mainHandler = Handler(Looper.getMainLooper())

    fun registerListener(l: () -> Unit) {
        listeners.add(l)
    }

    fun unregisterListener(l: () -> Unit) {
        listeners.remove(l)
    }

    private fun notifyListeners() {
        mainHandler.post { for (l in listeners) l() }
    }

    /** Newest first. */
    fun all(context: Context): List<KaonaMeetingModel.Meeting> = synchronized(lock) { load(context) }

    fun get(context: Context, id: String): KaonaMeetingModel.Meeting? = all(context).firstOrNull { it.id == id }

    fun pendingTombstones(context: Context): List<KaonaMeetingModel.Tombstone> =
        synchronized(lock) {
            load(context)
            tombstones
        }

    /**
     * Applies [block] to the whole list, saves, and tells the screen.
     * False when the file on disk does not hold the change.
     */
    fun update(
        context: Context,
        block: (List<KaonaMeetingModel.Meeting>) -> List<KaonaMeetingModel.Meeting>
    ): Boolean {
        val saved = synchronized(lock) {
            val before = load(context)
            val after = block(before)
            if (after === before) return true
            cache = KaonaMeetingModel.keep(after, MAX_MEETINGS)
            save(context)
        }
        notifyListeners()
        return saved
    }

    fun upsert(context: Context, meeting: KaonaMeetingModel.Meeting) {
        update(context) { list ->
            val idx = list.indexOfFirst { it.id == meeting.id }
            if (idx >= 0) list.mapIndexed { i, m -> if (i == idx) meeting else m } else list + meeting
        }
    }

    /** Edits a meeting on this phone: marks it for the account with a fresh modification time. */
    fun edit(context: Context, id: String, change: (KaonaMeetingModel.Meeting) -> KaonaMeetingModel.Meeting) {
        update(context) { list ->
            list.map { m ->
                if (m.id == id) {
                    change(m).copy(updatedAtMs = maxOf(System.currentTimeMillis(), m.updatedAtMs + 1), dirty = true)
                } else {
                    m
                }
            }
        }
    }

    /** Deletes a meeting here, its waiting audio, and on the account when meetings are synced. */
    fun delete(context: Context, id: String) {
        synchronized(lock) {
            load(context)
            if (KaonaConfigStore.getAccountChoice(context).allows(KaonaMeetingModel.KIND)) {
                val gone = KaonaMeetingModel.tombstoneOf(id, cache?.firstOrNull { it.id == id }, System.currentTimeMillis())
                tombstones = tombstones.filter { it.keyId != gone.keyId } + gone
            }
        }
        update(context) { list -> list.filter { it.id != id } }
        audioDir(context, id).deleteRecursively()
    }

    fun forgetTombstones(context: Context) = clearTombstones(context, pendingTombstones(context))

    fun clearTombstones(context: Context, sent: List<KaonaMeetingModel.Tombstone>) {
        synchronized(lock) {
            load(context)
            val sentIds = sent.map { it.keyId }.toSet()
            tombstones = tombstones.filter { it.keyId !in sentIds }
            save(context)
        }
    }

    /** The account accepted a meeting, sent at [atMs]: marks it so, unless it changed again in the meantime. */
    fun markSynced(context: Context, id: String, sentUpdatedAtMs: Long, atMs: Long) {
        update(context) { list ->
            list.map { m ->
                if (m.id != id) {
                    m
                } else {
                    m.copy(
                        dirty = m.dirty && m.updatedAtMs != sentUpdatedAtMs,
                        accountAtMs = maxOf(m.accountAtMs, atMs)
                    )
                }
            }
        }
    }

    /** Marks every meeting recorded on this phone for the account (the past ones too). */
    fun markAllPhoneMeetingsDirty(context: Context) {
        update(context) { list ->
            if (list.none { it.origin == "android" && !it.dirty && it.status == "completed" }) {
                list
            } else {
                list.map { m ->
                    if (m.origin == "android" && m.status == "completed" && m.segments.isNotEmpty()) m.copy(dirty = true) else m
                }
            }
        }
    }

    /**
     * A meeting left "recording" while no recording runs (the app was stopped): closes it so it
     * shows as a past meeting and can reach the account.
     */
    fun closeInterrupted(context: Context, activeId: String?) {
        update(context) { list ->
            if (list.none { it.status == "recording" && it.id != activeId }) {
                list
            } else {
                list.map { m ->
                    if (m.status == "recording" && m.id != activeId) {
                        m.copy(status = "completed", dirty = true, updatedAtMs = System.currentTimeMillis())
                    } else {
                        m
                    }
                }
            }
        }
    }

    // ------------------------------------------------------------------ waiting audio passages

    fun audioDir(context: Context, meetingId: String): File {
        val safe = meetingId.replace(Regex("[^A-Za-z0-9_-]"), "_")
        return File(File(context.applicationContext.filesDir, AUDIO_DIR), safe)
    }

    /** The waiting passages of a meeting, oldest first; the file name is the start in ms. */
    fun pendingPassageFiles(context: Context, meetingId: String): List<File> =
        audioDir(context, meetingId).listFiles { f -> f.isFile && f.name.endsWith(".wav") }
            ?.sortedBy { it.name.removeSuffix(".wav").toLongOrNull() ?: 0L }
            .orEmpty()

    // ------------------------------------------------------------------ file

    private fun file(context: Context) = AtomicFile(File(context.applicationContext.filesDir, FILE_NAME))

    private fun load(context: Context): List<KaonaMeetingModel.Meeting> {
        cache?.let { return it }
        val out = mutableListOf<KaonaMeetingModel.Meeting>()
        val tombs = mutableListOf<KaonaMeetingModel.Tombstone>()
        try {
            val f = file(context)
            if (f.baseFile.exists()) {
                val root = JSONObject(String(f.readFully(), Charsets.UTF_8))
                val arr = root.optJSONArray("meetings") ?: JSONArray()
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { KaonaMeetingModel.fromLocalJson(it) }?.let { out += it }
                }
                val tArr = root.optJSONArray("tombstones") ?: JSONArray()
                for (i in 0 until tArr.length()) {
                    val t = tArr.optJSONObject(i) ?: continue
                    val k = t.optString("id", "")
                    if (k.isNotEmpty()) tombs += KaonaMeetingModel.Tombstone(k, t.optLong("at", System.currentTimeMillis()))
                }
            }
        } catch (_: Exception) {
            // An unreadable file starts an empty list. A copy is kept: the next save replaces the file.
            try {
                val base = file(context).baseFile
                base.copyTo(File(base.path + ".unreadable-" + System.currentTimeMillis()))
            } catch (_: Exception) {
            }
        }
        val sorted = out.sortedByDescending { it.timestampMs }
        cache = sorted
        tombstones = tombs
        return sorted
    }

    /** True once the file has been written and reads back identical. */
    private fun save(context: Context): Boolean {
        val list = cache ?: return false
        val root = JSONObject()
            .put("version", 1)
            .put("meetings", JSONArray().apply { list.forEach { put(KaonaMeetingModel.toLocalJson(it)) } })
            .put(
                "tombstones",
                JSONArray().apply { tombstones.forEach { put(JSONObject().put("id", it.keyId).put("at", it.atMs)) } }
            )
        val f = file(context)
        val out = try {
            f.startWrite()
        } catch (_: Exception) {
            return false
        }
        val bytes = root.toString().toByteArray(Charsets.UTF_8)
        try {
            out.write(bytes)
            f.finishWrite(out)
            return f.readFully().contentEquals(bytes)
        } catch (_: Exception) {
            f.failWrite(out)
            return false
        }
    }
}
