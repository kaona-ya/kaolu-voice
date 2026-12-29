package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Each online service is asked for a model that exists, in the shape it takes. */
class KaonaCloudModelsTest {

    @Test
    fun aNameKeptFromAnOlderVersionIsReplaced() {
        for (old in listOf(null, "", " ", "gemini-2.5-flash", "gemini-1.5-pro")) {
            assertEquals(KaonaCloudModels.GEMINI, KaonaCloudModels.gemini(old))
        }
        assertEquals("gemini-3.8-flash", KaonaCloudModels.gemini(" gemini-3.8-flash "))
        assertEquals("gemini-flash-latest", KaonaCloudModels.gemini("gemini-flash-latest"))
    }

    @Test
    fun onlyGemini3IsToldNotToThink() {
        assertTrue(KaonaCloudModels.geminiThinks(KaonaCloudModels.GEMINI))
        assertFalse(KaonaCloudModels.geminiThinks("gemini-flash-latest"))
    }

    @Test
    fun theLanguageGoesInTheFieldTheModelTakes() {
        assertEquals(
            listOf("model" to "gpt-transcribe", "response_format" to "json", "prompt" to "Kaona", "languages[]" to "fr"),
            KaonaCloudModels.speechFields(KaonaCloudModels.OPENAI_SPEECH, "fr", "Kaona")
        )
        assertEquals(
            listOf("model" to "whisper-1", "response_format" to "json", "language" to "fr"),
            KaonaCloudModels.speechFields(KaonaCloudModels.OPENAI_SPEECH_BEFORE, "fr", "")
        )
        assertEquals(2, KaonaCloudModels.speechFields(KaonaCloudModels.GROQ_SPEECH, "auto", " ").size)
    }

    @Test
    fun theOlderModelIsAskedOnceAndOnlyWhenTheNameIsRefused() {
        assertEquals("whisper-1", KaonaCloudModels.speechFallback(KaonaCloudModels.OPENAI_SPEECH, 404))
        assertNull(KaonaCloudModels.speechFallback(KaonaCloudModels.OPENAI_SPEECH, 401))
        assertNull(KaonaCloudModels.speechFallback(KaonaCloudModels.OPENAI_SPEECH_BEFORE, 404))
        assertNull(KaonaCloudModels.speechFallback(KaonaCloudModels.GROQ_SPEECH, 404))
    }
}
