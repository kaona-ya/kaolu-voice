package fr.lucasmoreau.kaonaspeech

/**
 * The dictation that waits for « Send again »: no engine received it, its field was left, or there was no
 * field to write in when its words came. Its sound, or its words. One at a time, in memory only,
 * never a private one. It stays until the person sends it again or takes it away.
 *
 * Pure Kotlin: the JVM tests run it.
 */
class KaonaKeptDictation {

    /** [number]: the order of the dictations. [sound]: null when the phone already gave the [words]. */
    class Dictation(
        val number: Int, val sound: ByteArray?, val words: String, val targetApp: String, val toHistory: Boolean
    )

    /** Told each time a dictation begins or stops to wait, whoever changed it. */
    var onChange: () -> Unit = {}

    private var kept: Dictation? = null
        set(value) {
            val changes = (field == null) != (value == null)
            field = value
            if (changes) onChange()
        }

    /** The recognition that was stopped and may still give its last words, and the app it was for. */
    private var ending: Pair<Int, String>? = null

    val waits: Boolean
        @Synchronized get() = kept != null

    /** No ordinary dictation begins while another one waits, or while its last words may still come. */
    @Synchronized
    fun refuses(isPrivate: Boolean): Boolean = !isPrivate && (kept != null || ending != null)

    /** Returns false when a more recent one already waits: it stays. */
    @Synchronized
    fun keepSound(number: Int, sound: ByteArray, targetApp: String, toHistory: Boolean): Boolean {
        if ((kept?.number ?: ending?.first ?: number) > number) return false
        ending = null
        kept = Dictation(number, sound, "", targetApp, toHistory)
        return true
    }

    /** The recognition [number] was stopped with these [words]. [complete]: no [lastWords] come after them. */
    @Synchronized
    fun keepWords(number: Int, words: String, targetApp: String, complete: Boolean) {
        ending = if (complete) null else number to targetApp
        kept = if (words.isBlank()) null else Dictation(number, null, words, targetApp, true)
    }

    /**
     * Already written down and in the history, but its field did not take the [words]. Another one that waits
     * may be nowhere else: it stays.
     */
    @Synchronized
    fun keepWritten(number: Int, words: String, targetApp: String) {
        if (kept != null || ending != null) return
        kept = Dictation(number, null, words, targetApp, false)
    }

    /** What the recognition [number] ended with, maybe nothing. Returns whether it was still awaited. */
    @Synchronized
    fun lastWords(number: Int, words: String): Boolean {
        val (expected, targetApp) = ending ?: return false
        if (expected != number) return false
        ending = null
        if (words.isNotBlank()) kept = Dictation(number, null, words, targetApp, true)
        return true
    }

    @Synchronized
    fun take(): Dictation? = kept.also { forget() }

    @Synchronized
    fun forget() {
        kept = null
        ending = null
    }
}
