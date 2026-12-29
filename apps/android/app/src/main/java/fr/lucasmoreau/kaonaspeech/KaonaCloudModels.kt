package fr.lucasmoreau.kaonaspeech

/**
 * The model asked of each online service, and what its request takes.
 *
 * Pure Kotlin: the JVM tests run it.
 */
object KaonaCloudModels {

    const val GEMINI = "gemini-3.5-flash-lite"
    const val OPENAI_SPEECH = "gpt-transcribe"
    /** Asked again when an account has no access to [OPENAI_SPEECH]. */
    const val OPENAI_SPEECH_BEFORE = "whisper-1"
    const val GROQ_SPEECH = "whisper-large-v3-turbo"

    /** The name kept in the settings, unless its service has retired it. */
    fun gemini(stored: String?): String {
        val name = stored.orEmpty().trim()
        val retired = name.isEmpty() || name.startsWith("gemini-1") || name.startsWith("gemini-2")
        return if (retired) GEMINI else name
    }

    /** Gemini 3 thinks before it answers unless told not to, and a dictation waits for it. */
    fun geminiThinks(model: String): Boolean = model.startsWith("gemini-3")

    /** The text fields sent with the audio. [OPENAI_SPEECH] takes a list of languages. */
    fun speechFields(model: String, lang: String, hints: String): List<Pair<String, String>> = buildList {
        add("model" to model)
        add("response_format" to "json")
        if (hints.isNotBlank()) add("prompt" to hints)
        if (lang.length == 2) add((if (model == OPENAI_SPEECH) "languages[]" else "language") to lang)
    }

    /** The model to ask when [model] is refused by its name, or null. */
    fun speechFallback(model: String, code: Int): String? =
        if (model == OPENAI_SPEECH && (code == 400 || code == 403 || code == 404)) OPENAI_SPEECH_BEFORE else null
}
