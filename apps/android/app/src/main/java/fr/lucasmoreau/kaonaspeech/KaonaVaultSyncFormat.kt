package fr.lucasmoreau.kaonaspeech

import org.json.JSONObject
import java.time.Instant

/**
 * The `data` of each item as the account, the desktop engine (DICT_COLS, SNIPPET_COLS, NOTE_COLS,
 * HISTORY_COLS of engine/sync/kaona_id.py) and the iPhone app write it.
 */
object KaonaVaultSyncFormat {

    fun dictionaryData(word: String, replacement: String): JSONObject = JSONObject()
        .put("word", word)
        .put("replacement", replacement)
        .put("category", if (word.contains('.') || replacement.contains('.')) "url" else "general")
        .put("source", "android")
        .put("is_active", 1)

    fun snippetData(trigger: String, expansion: String): JSONObject = JSONObject()
        .put("trigger_phrase", trigger)
        .put("expansion", expansion)
        .put("category", "general")
        .put("is_active", 1)

    fun noteData(id: String, text: String, createdAtMs: Long): JSONObject {
        val iso = Instant.ofEpochMilli(createdAtMs).toString()
        val firstLine = text.lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
        return JSONObject()
            .put("id", id)
            .put("title", firstLine.take(48))
            .put("content", text)
            .put("created_at", iso)
            .put("updated_at", iso)
            .put("timestamp_ms", createdAtMs)
    }

    fun historyData(id: String, text: String, targetApp: String, routeUsed: String, createdAtMs: Long): JSONObject =
        JSONObject()
            .put("id", id)
            .put("created_at", Instant.ofEpochMilli(createdAtMs).toString())
            .put("timestamp_ms", createdAtMs)
            .put("raw_text", text)
            .put("polished_text", text)
            .put("mode", "hands_free")
            .put("llm_provider", routeUsed)
            .put("llm_model", "android")
            .put("app_name", targetApp)
            .put("window_title", "Android")
            .put("style_id", "default")
            .put("duration_sec", 0.0)
            .put("word_count", text.split(Regex("\\s+")).count { it.isNotBlank() })
            .put("wpm", 0)
            .put("status", "ok")

    /** `is_active` absent, true or non-zero: active (the desktop writes 0/1, iOS sometimes a boolean). */
    fun isActive(data: JSONObject): Boolean = when (val v = data.opt("is_active")) {
        null, JSONObject.NULL -> true
        is Boolean -> v
        is Number -> v.toInt() != 0
        is String -> v != "0" && !v.equals("false", ignoreCase = true)
        else -> true
    }

    /** The item's time in ms: `timestamp_ms`, else `created_at`, else the item's `at`. */
    fun timeMs(data: JSONObject, fallback: Long): Long {
        val ts = data.optLong("timestamp_ms", 0L)
        if (ts > 0) return ts
        return try {
            Instant.parse(data.optString("created_at", "")).toEpochMilli()
        } catch (_: Exception) {
            fallback
        }
    }
}
