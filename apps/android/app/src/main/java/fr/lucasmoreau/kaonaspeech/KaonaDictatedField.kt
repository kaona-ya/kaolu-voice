package fr.lucasmoreau.kaonaspeech

/**
 * The field the keyboard has just written a dictation into: the only one it reads afterwards, for
 * 45 seconds, to suggest dictionary words. A password field is never followed.
 *
 * Pure Kotlin: the JVM tests run it.
 */
class KaonaDictatedField {

    /** The dictated text, "" when no field is followed. */
    var text: String = ""
        private set
    private var prefixLength = 0
    private var sinceMs = 0L

    /** [text] was written after the [prefixLength] first characters of the field. */
    fun received(text: String, prefixLength: Int, nowMs: Long, isPassword: Boolean) {
        forget()
        if (isPassword) return
        this.text = text
        this.prefixLength = prefixLength
        sinceMs = nowMs
    }

    /** A suggested word was accepted: the field is compared with the corrected text from now on. */
    fun corrected(original: String, correction: String) {
        text = text.replace(original, correction)
    }

    fun forget() {
        text = ""
        prefixLength = 0
        sinceMs = 0L
    }

    /** Whether the field in front may be read now. [isPassword]: what it is now. */
    fun mayRead(nowMs: Long, isPassword: Boolean): Boolean =
        text.isNotBlank() && !isPassword && nowMs - sinceMs <= FOLLOWED_MS

    /** What the field holds from the dictation on. */
    fun region(fullText: String): String = fullText.substring(prefixLength.coerceIn(0, fullText.length))

    private companion object {
        const val FOLLOWED_MS = 45_000L
    }
}
