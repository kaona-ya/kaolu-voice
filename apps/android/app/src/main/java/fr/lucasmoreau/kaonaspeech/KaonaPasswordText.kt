package fr.lucasmoreau.kaonaspeech

/**
 * What is written in a field after a dictation. A password is written as it was heard, without what makes a
 * sentence: no space at the end, no full stop or comma, no capital on the first word.
 *
 * Pure Kotlin: the JVM tests run it.
 */
object KaonaPasswordText {

    private const val STOPS = ".,;:…。、،؛।۔"
    private val sentenceStop = Regex("[\\s\\u00A0\\u202F]*[$STOPS]+(?=[\\s\\u00A0\\u202F]|$)")
    private val spaceBeforeMark = Regex("[\\s\\u00A0\\u202F]+(?=[!?])")

    /** A sentence gets a space after it, for the next one. */
    fun written(text: String, isPassword: Boolean): String = if (isPassword) asHeard(text) else "$text "

    /** `!`, `?` and the marks inside a word stay: they may have been asked for. */
    fun asHeard(text: String): String {
        val starts = mutableSetOf(0)
        val out = StringBuilder()
        var from = 0
        val clean = text.trim()
        for (stop in sentenceStop.findAll(clean)) {
            out.append(clean, from, stop.range.first)
            from = stop.range.last + 1
            starts.add(out.length + 1)
        }
        out.append(clean, from, clean.length)
        for (at in starts) lowerFirst(out, at)
        return spaceBeforeMark.replace(out, "").trim()
    }

    /** `Soleil42` starts with the capital of a sentence; `NASA`, `A4B7` and `McAdam` have their own. */
    private fun lowerFirst(text: StringBuilder, at: Int) {
        val word = text.drop(at).takeWhile { !it.isWhitespace() }
        if (word.length < 2 || !word[0].isUpperCase() || word.drop(1).none { it.isLowerCase() } || word.drop(1).any { it.isUpperCase() }) return
        text.setCharAt(at, word[0].lowercaseChar())
    }
}
