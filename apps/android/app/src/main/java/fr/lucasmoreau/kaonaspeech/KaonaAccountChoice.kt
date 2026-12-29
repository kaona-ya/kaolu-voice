package fr.lucasmoreau.kaonaspeech

import org.json.JSONObject

/**
 * What the person agreed to copy to their Kaolu Account, on top of what signing in syncs
 * (dictionary and snippets). The answer belongs to one account: another one starts without an
 * answer, and without an answer nothing of that category is sent or received.
 *
 * Pure Kotlin and org.json: the JVM tests run it.
 */
data class KaonaAccountChoice(
    /** Hash of the account's address, "" when there is none. */
    val account: String,
    /** Meetings and notes: null until the person answers. */
    val meetingsNotes: Boolean? = null,
    /** Dictation history: off until the person turns it on, nothing asks. */
    val history: Boolean = false
) {

    /** Whether items of this kind may go to the account and come from it. */
    fun allows(kind: String): Boolean = when (kind) {
        in WITH_THE_ACCOUNT -> true
        in MEETINGS_NOTES -> account.isNotEmpty() && meetingsNotes == true
        HISTORY -> account.isNotEmpty() && history
        else -> false
    }

    fun toJson(): String = JSONObject()
        .put("account", account)
        .apply { meetingsNotes?.let { put("meetings_notes", it) } }
        .put("history", history)
        .toString()

    companion object {
        private val WITH_THE_ACCOUNT = setOf("dictionary", "snippet")
        private const val HISTORY = "history"
        private val MEETINGS_NOTES = setOf("note", KaonaMeetingModel.KIND)

        /** The saved answer when it was given for this account, else no answer. */
        fun read(raw: String?, email: String): KaonaAccountChoice {
            val account = if (email.isBlank()) "" else KaonaMeetingModel.keyId(email)
            val saved = try {
                JSONObject(raw.orEmpty())
            } catch (_: Exception) {
                JSONObject()
            }
            if (account.isEmpty() || saved.optString("account", "") != account) return KaonaAccountChoice(account)
            return KaonaAccountChoice(account, saved.opt("meetings_notes") as? Boolean, saved.opt("history") == true)
        }
    }
}
