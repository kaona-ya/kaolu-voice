package fr.lucasmoreau.kaonaspeech

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.util.Locale

/**
 * Meetings of the Réunions tab: the record kept on the phone and its Kaolu Account form.
 *
 * The account stores a meeting as one `conference` item of `/v1/me/speech`, the same item the
 * desktop engine and the iPhone app write:
 *   { kind: "conference", id: sha1(lowercased meeting id), at: <ms>, data: { the 15 columns } }
 * `participants_json` and `segments_json` are JSON strings, not arrays. The account keeps the item
 * with the newest `at`; between two versions of a meeting, the one changed last (`updated_at`) stays.
 *
 * Pure Kotlin and org.json only, so the JVM tests can run it.
 */
object KaonaMeetingModel {

    const val KIND = "conference"

    /** The columns the desktop engine reads (engine/sync/kaona_id.py, CONFERENCE_COLS). */
    val CONFERENCE_COLS = listOf(
        "id", "title", "participants_json", "segments_json", "full_transcript", "compacted_summary",
        "compacted_data_json", "human_notes", "granola_summary", "duration_sec", "word_count", "status",
        "created_at", "updated_at", "timestamp_ms"
    )

    /** The account refuses an item whose JSON is longer than 256 KiB: stay under it. */
    const val MAX_ITEM_CHARS = 250_000
    const val MAX_SEGMENTS = 450
    const val MAX_SEGMENTS_JSON_BYTES = 100_000
    const val MAX_TRANSCRIPT_CHARS = 65_000
    const val MAX_NOTES_CHARS = 10_000
    const val MAX_SUMMARY_CHARS = 12_000
    const val DEFAULT_SPEAKER = "Interlocuteur 1"

    data class Segment(
        val id: String,
        val startSec: Double,
        val endSec: Double,
        val clockTime: String,
        val speaker: String,
        val text: String
    )

    data class Meeting(
        val id: String,
        val title: String,
        val createdAt: String,
        val timestampMs: Long,
        val durationSec: Double,
        val participants: List<String>,
        val segments: List<Segment>,
        val humanNotes: String = "",
        /** `compacted_summary` on the account: the summary written by the desktop. */
        val summary: String = "",
        /** `granola_summary` on the account: the enriched notes written by the desktop. */
        val enrichedNotes: String = "",
        /** When it was last changed, here or on another device, in ms. */
        val updatedAtMs: Long,
        /** Changed on this phone and not yet accepted by the account. */
        val dirty: Boolean = false,
        /** "recording" while the phone records it, else "completed". */
        val status: String = "completed",
        /** Where it was recorded: "android" or "cloud" (another device). */
        val origin: String = "android",
        /** The account's `data` object as received, kept whole so a push never loses a desktop field. */
        val remoteData: String = "",
        /** Audio passages recorded but not transcribed yet (kept on the phone). */
        val pendingPassages: Int = 0,
        /** The `at` of the account's copy, 0 when there is none: a change leaves with a later one. */
        val accountAtMs: Long = 0L
    ) {
        val wordCount: Int
            get() = segments.sumOf { s -> s.text.split(Regex("\\s+")).count { it.isNotBlank() } }

        val fullTranscript: String
            get() = segments.joinToString("\n") { "${it.speaker}: ${it.text}" }
    }

    data class Tombstone(val keyId: String, val atMs: Long)

    // ------------------------------------------------------------------ identifiers and dates

    /** Item id on the account: sha1 of the trimmed, lowercased natural id (as iOS and the desktop). */
    fun keyId(natural: String): String {
        val normalized = natural.trim().lowercase(Locale.ROOT)
        val digest = MessageDigest.getInstance("SHA-1").digest(normalized.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { String.format(Locale.ROOT, "%02x", it.toInt() and 0xFF) }
    }

    fun isoFromMs(ms: Long): String = Instant.ofEpochMilli(ms).toString()

    /** A date with or without its offset (UTC then), as each device writes it. */
    fun msFromIso(iso: String, fallback: Long): Long {
        val text = iso.trim().replace(' ', 'T')
        return try {
            OffsetDateTime.parse(text).toInstant().toEpochMilli()
        } catch (_: Exception) {
            try {
                LocalDateTime.parse(text).toInstant(ZoneOffset.UTC).toEpochMilli()
            } catch (_: Exception) {
                fallback
            }
        }
    }

    /** When the account's copy was changed: its own date, never after it was sent ([atMs]). */
    private fun changedAt(data: JSONObject?, atMs: Long): Long =
        minOf(msFromIso(data?.optString("updated_at", "").orEmpty(), atMs), atMs)

    // ------------------------------------------------------------------ local storage form

    fun toLocalJson(m: Meeting): JSONObject = JSONObject()
        .put("id", m.id)
        .put("title", m.title)
        .put("created_at", m.createdAt)
        .put("timestamp_ms", m.timestampMs)
        .put("duration_sec", m.durationSec)
        .put("participants", JSONArray(m.participants))
        .put("segments", segmentsToJson(m.segments, m.segments.size))
        .put("human_notes", m.humanNotes)
        .put("summary", m.summary)
        .put("enriched_notes", m.enrichedNotes)
        .put("updated_at_ms", m.updatedAtMs)
        .put("dirty", m.dirty)
        .put("status", m.status)
        .put("origin", m.origin)
        .put("remote_data", m.remoteData)
        .put("pending_passages", m.pendingPassages)
        .put("account_at_ms", m.accountAtMs)

    fun fromLocalJson(o: JSONObject): Meeting? {
        val id = o.optString("id", "").trim()
        if (id.isEmpty()) return null
        val now = System.currentTimeMillis()
        return Meeting(
            id = id,
            title = o.optString("title", ""),
            createdAt = o.optString("created_at", isoFromMs(now)),
            timestampMs = o.optLong("timestamp_ms", now),
            durationSec = o.optDouble("duration_sec", 0.0).let { if (it.isNaN()) 0.0 else it },
            participants = stringList(o.optJSONArray("participants")),
            segments = segmentsFromJson(o.optJSONArray("segments"), id),
            humanNotes = o.optString("human_notes", ""),
            summary = o.optString("summary", ""),
            enrichedNotes = o.optString("enriched_notes", ""),
            updatedAtMs = o.optLong("updated_at_ms", now),
            dirty = o.optBoolean("dirty", false),
            status = o.optString("status", "completed"),
            origin = o.optString("origin", "android"),
            remoteData = o.optString("remote_data", ""),
            pendingPassages = o.optInt("pending_passages", 0),
            accountAtMs = o.optLong("account_at_ms", 0L)
        )
    }

    // ------------------------------------------------------------------ account form

    /**
     * The `data` object sent to the account, or null when it cannot fit in one item.
     * A meeting received from another device keeps every field it came with: only what the
     * phone can change (title, notes, updated_at) is replaced. Voice measurements never go out.
     */
    fun toCloudData(m: Meeting): JSONObject? {
        val updatedIso = isoFromMs(m.updatedAtMs)
        if (m.origin != "android" && m.remoteData.isNotBlank()) {
            val base = try {
                withoutVoice(JSONObject(m.remoteData))
            } catch (_: Exception) {
                null
            }
            if (base != null) {
                base.put("id", m.id)
                    .put("title", m.title)
                    .put("human_notes", m.humanNotes.take(MAX_NOTES_CHARS))
                    .put("updated_at", updatedIso)
                return if (base.toString().length <= MAX_ITEM_CHARS) base else null
            }
        }

        var segCount = minOf(m.segments.size, MAX_SEGMENTS)
        var segmentsJson = "[]"
        while (segCount > 0) {
            val candidate = segmentsToJson(m.segments, segCount).toString()
            if (candidate.toByteArray(Charsets.UTF_8).size <= MAX_SEGMENTS_JSON_BYTES) {
                segmentsJson = candidate
                break
            }
            segCount /= 2
        }

        val participants = m.participants.ifEmpty { listOf(DEFAULT_SPEAKER) }
        var transcript = m.fullTranscript.take(MAX_TRANSCRIPT_CHARS)
        fun build(): JSONObject = JSONObject()
            .put("id", m.id)
            .put("title", m.title)
            .put("participants_json", JSONArray(participants).toString())
            .put("segments_json", segmentsJson)
            .put("full_transcript", transcript)
            .put("compacted_summary", m.summary.take(MAX_SUMMARY_CHARS))
            .put("compacted_data_json", remoteCompactedData(m.remoteData))
            .put("human_notes", m.humanNotes.take(MAX_NOTES_CHARS))
            .put("granola_summary", m.enrichedNotes.take(MAX_SUMMARY_CHARS))
            .put("duration_sec", m.durationSec)
            .put("word_count", m.wordCount)
            .put("status", "completed")
            .put("created_at", m.createdAt)
            .put("updated_at", updatedIso)
            .put("timestamp_ms", m.timestampMs)

        var data = build()
        // Escaped characters can make the JSON longer than its text: shorten the transcript until it fits.
        while (data.toString().length > MAX_ITEM_CHARS && transcript.isNotEmpty()) {
            transcript = transcript.take(transcript.length / 2)
            data = build()
        }
        return if (data.toString().length <= MAX_ITEM_CHARS) data else null
    }

    /** One item of a PUT /v1/me/speech, or null when the meeting cannot fit. */
    fun toCloudItem(m: Meeting): JSONObject? {
        val data = toCloudData(m) ?: return null
        return JSONObject()
            .put("kind", KIND)
            .put("id", keyId(m.id))
            .put("at", maxOf(m.updatedAtMs, m.accountAtMs + 1))
            .put("data", data)
    }

    /** The deletion of a meeting of this phone: after the last version seen, whatever the clocks say. */
    fun tombstoneOf(id: String, meeting: Meeting?, nowMs: Long): Tombstone =
        Tombstone(keyId(id), maxOf(nowMs, (meeting?.accountAtMs ?: 0L) + 1))

    fun tombstoneItem(t: Tombstone): JSONObject = JSONObject()
        .put("kind", KIND)
        .put("id", t.keyId)
        .put("deleted", true)
        .put("at", t.atMs)

    /** A meeting from the account's `data`, or null when there is nothing to show. */
    fun fromCloudData(d: JSONObject, itemId: String, atMs: Long): Meeting? {
        val id = d.optString("id", "").trim().ifEmpty { itemId }
        if (id.isEmpty()) return null
        val now = System.currentTimeMillis()
        val createdAt = d.optString("created_at", "").ifBlank { isoFromMs(atMs.takeIf { it > 0 } ?: now) }
        val timestampMs = d.optLong("timestamp_ms", msFromIso(createdAt, now))

        val participants = mutableListOf<String>()
        when (val p = d.opt("participants_json")) {
            is String -> try {
                participants += stringList(JSONArray(p))
            } catch (_: Exception) {
            }
            is JSONArray -> participants += stringList(p)
        }

        var segments: List<Segment> = when (val s = d.opt("segments_json")) {
            is String -> try {
                segmentsFromJson(JSONArray(s), id)
            } catch (_: Exception) {
                emptyList()
            }
            is JSONArray -> segmentsFromJson(s, id)
            else -> emptyList()
        }
        val fullTranscript = d.optString("full_transcript", "").trim()
        if (segments.isEmpty() && fullTranscript.isNotEmpty()) {
            segments = segmentsFromTranscript(fullTranscript, id, participants.firstOrNull())
        }
        for (seg in segments) {
            if (seg.speaker.isNotBlank() && seg.speaker !in participants) participants += seg.speaker
        }

        val humanNotes = d.optString("human_notes", "").trim()
        val summary = d.optString("compacted_summary", "").trim()
        val enriched = d.optString("granola_summary", "").trim()
        if (segments.isEmpty() && humanNotes.isEmpty() && summary.isEmpty() && enriched.isEmpty()) return null

        val duration = d.optDouble("duration_sec", 0.0).let { if (it.isNaN()) 0.0 else it }
        return Meeting(
            id = id,
            title = d.optString("title", "").trim(),
            createdAt = createdAt,
            timestampMs = timestampMs,
            durationSec = maxOf(duration, segments.lastOrNull()?.endSec ?: 0.0),
            participants = participants,
            segments = segments,
            humanNotes = humanNotes,
            summary = summary,
            enrichedNotes = enriched,
            updatedAtMs = if (atMs > 0) changedAt(d, atMs) else now,
            dirty = false,
            status = "completed",
            origin = "cloud",
            remoteData = withoutVoice(d).toString(),
            accountAtMs = maxOf(atMs, 0L)
        )
    }

    // ------------------------------------------------------------------ merge

    /**
     * Applies one item of a GET /v1/me/speech page to the local list. Returns the new list, or
     * the same instance when nothing changed. A change made here after the account's copy was
     * changed stays, and leaves at the next send. A meeting being recorded is never touched.
     */
    fun applyRemoteItem(
        local: List<Meeting>,
        itemId: String,
        atMs: Long,
        deleted: Boolean,
        data: JSONObject?
    ): List<Meeting> {
        val naturalId = data?.optString("id", "")?.trim().orEmpty()
        val idx = local.indexOfFirst { m ->
            (naturalId.isNotEmpty() && m.id == naturalId) || keyId(m.id) == itemId
        }
        val current = if (idx >= 0) local[idx] else null
        if (current != null && current.status == "recording") return local
        if (current != null && current.dirty && current.updatedAtMs >= changedAt(if (deleted) null else data, atMs)) {
            return local.mapIndexed { i, m -> if (i == idx) m.copy(accountAtMs = maxOf(m.accountAtMs, atMs)) else m }
        }

        if (deleted || data == null) {
            if (current == null) return local
            return local.filterIndexed { i, _ -> i != idx }
        }
        val incoming = fromCloudData(data, itemId, atMs) ?: return local
        if (current == null) return local + incoming
        // Passages still waiting for a transcription stay on this phone.
        // A meeting recorded here and coming back from the account stays this phone's own: its
        // transcript can still grow when passages waiting for a transcription are done.
        val merged = incoming.copy(
            origin = current.origin,
            pendingPassages = current.pendingPassages
        )
        if (merged == current) return local
        return local.mapIndexed { i, m -> if (i == idx) merged else m }
    }

    /** The [room] latest meetings, newest first, and the older ones that have not left this phone yet. */
    fun keep(list: List<Meeting>, room: Int): List<Meeting> =
        KaonaVaultSyncCore.latest(list.sortedByDescending { it.timestampMs }, room) {
            it.dirty || it.status == "recording" || it.pendingPassages > 0
        }

    // ------------------------------------------------------------------ helpers

    /** What a computer measures of a voice in a segment. */
    private val VOICE_SEGMENT_KEYS = listOf("voice_sig", "pitch_hz")

    /** The same `data` with no voice measurement in its segments and no name suggested by a voice. */
    private fun withoutVoice(data: JSONObject): JSONObject {
        val out = JSONObject(data.toString())
        val segments = out.opt("segments_json")
        val list = when (segments) {
            is JSONArray -> segments
            is String -> try {
                JSONArray(segments)
            } catch (_: Exception) {
                null
            }
            else -> null
        }
        if (list != null) {
            for (i in 0 until list.length()) {
                val segment = list.optJSONObject(i) ?: continue
                VOICE_SEGMENT_KEYS.forEach { segment.remove(it) }
            }
            out.put("segments_json", if (segments is String) list.toString() else list)
        }
        val compacted = try {
            JSONObject(out.optString("compacted_data_json", ""))
        } catch (_: Exception) {
            null
        }
        val suggestions = compacted?.optJSONArray("speaker_suggestions")
        if (compacted != null && suggestions != null) {
            val kept = JSONArray()
            for (i in 0 until suggestions.length()) {
                if (suggestions.optJSONObject(i)?.optString("source_type") != "voiceprint") kept.put(suggestions.opt(i))
            }
            out.put("compacted_data_json", compacted.put("speaker_suggestions", kept).toString())
        }
        return out
    }

    /** The desktop's structured summary of a meeting it already received, or "{}". */
    private fun remoteCompactedData(remoteData: String): String {
        if (remoteData.isBlank()) return "{}"
        return try {
            withoutVoice(JSONObject(remoteData)).optString("compacted_data_json", "{}").ifBlank { "{}" }
        } catch (_: Exception) {
            "{}"
        }
    }

    private fun stringList(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "").trim()
            if (s.isNotEmpty()) out += s
        }
        return out
    }

    private fun segmentsToJson(segments: List<Segment>, count: Int): JSONArray {
        val arr = JSONArray()
        for (seg in segments.take(count)) {
            arr.put(
                JSONObject()
                    .put("id", seg.id)
                    .put("start_sec", seg.startSec)
                    .put("end_sec", seg.endSec)
                    .put("clock_time", seg.clockTime)
                    .put("speaker", seg.speaker)
                    .put("speaker_cluster_id", 0)
                    .put("speaker_confirmed", false)
                    .put("text", seg.text)
            )
        }
        return arr
    }

    private fun segmentsFromJson(arr: JSONArray?, meetingId: String): List<Segment> {
        if (arr == null) return emptyList()
        val out = mutableListOf<Segment>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val text = o.optString("text", "").trim()
            if (text.isEmpty()) continue
            val start = o.optDouble("start_sec", o.optDouble("startSec", i * 4.0)).let { if (it.isNaN()) i * 4.0 else it }
            val end = o.optDouble("end_sec", o.optDouble("endSec", start + 2.0)).let { if (it.isNaN()) start + 2.0 else it }
            out += Segment(
                id = o.optString("id", "").ifBlank { "${meetingId}_seg_$i" },
                startSec = start,
                endSec = maxOf(end, start),
                clockTime = o.optString("clock_time", o.optString("clockTime", "")),
                speaker = o.optString("speaker", "").trim().ifEmpty { DEFAULT_SPEAKER },
                text = text
            )
        }
        return out
    }

    private val speakerPrefix = Regex("^(?:\\[[^\\]]+\\]\\s*)?([\\p{L}0-9 _\\-]{2,24})\\s*:\\s*(.+)$")

    private fun segmentsFromTranscript(transcript: String, meetingId: String, firstSpeaker: String?): List<Segment> {
        val out = mutableListOf<Segment>()
        var t = 0.0
        val lines = transcript.lines().map { it.trim() }.filter { it.isNotEmpty() }
        for ((i, line) in lines.withIndex()) {
            val m = speakerPrefix.find(line)
            val speaker = m?.groupValues?.get(1)?.trim() ?: (firstSpeaker ?: DEFAULT_SPEAKER)
            val body = m?.groupValues?.get(2)?.trim() ?: line
            val dur = maxOf(2.2, body.split(Regex("\\s+")).size * 0.42)
            out += Segment("${meetingId}_line_$i", t, t + dur, "", speaker, body)
            t += dur
        }
        return out
    }
}
