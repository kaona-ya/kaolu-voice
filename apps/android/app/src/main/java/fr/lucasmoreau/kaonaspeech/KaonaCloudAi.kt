package fr.lucasmoreau.kaonaspeech

/**
 * Whether the audio may go to Google Gemini, Groq or OpenAI, with the person's own key: null until
 * they answer, and nothing goes there without a yes.
 *
 * Pure Kotlin: the JVM tests run it.
 */
object KaonaCloudAi {

    val PROVIDERS = listOf("gemini", "groq", "openai")

    fun mustAsk(answer: Boolean?, hasKey: Boolean, strictLocal: Boolean): Boolean =
        answer == null && hasKey && !strictLocal

    /**
     * The answer once keys are saved on this phone. A key typed there is a yes, which the screen
     * says next to the button. Saving the same keys again after a no leaves the no.
     */
    fun answerAfterSaving(answer: Boolean?, before: List<String>, after: List<String>): Boolean? {
        val typed = after.withIndex().any { (i, key) -> key.isNotBlank() && (answer == null || key != before.getOrNull(i)) }
        return if (typed) true else answer
    }
}
