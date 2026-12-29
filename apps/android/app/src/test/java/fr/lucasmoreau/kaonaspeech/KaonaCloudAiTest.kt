package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Audio goes to Gemini, Groq or OpenAI only after a yes. */
class KaonaCloudAiTest {

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name").readText(Charsets.UTF_8)

    @Test
    fun theQuestionIsAskedOnceAKeyIsHere() {
        assertTrue(KaonaCloudAi.mustAsk(null, hasKey = true, strictLocal = false))
        assertFalse(KaonaCloudAi.mustAsk(null, hasKey = false, strictLocal = false))
        assertFalse(KaonaCloudAi.mustAsk(null, hasKey = true, strictLocal = true))
        assertFalse(KaonaCloudAi.mustAsk(true, hasKey = true, strictLocal = false))
        assertFalse("a refusal is an answer", KaonaCloudAi.mustAsk(false, hasKey = true, strictLocal = false))
    }

    @Test
    fun aKeyTypedHereIsAYes() {
        val none = listOf("", "", "")
        assertEquals(true, KaonaCloudAi.answerAfterSaving(null, none, listOf("", "k1", "")))
        assertEquals(true, KaonaCloudAi.answerAfterSaving(false, none, listOf("k1", "", "")))
        assertEquals(true, KaonaCloudAi.answerAfterSaving(null, listOf("k1", "", ""), listOf("k1", "", "")))
        assertNull(KaonaCloudAi.answerAfterSaving(null, none, none))
        assertEquals("the same keys saved again after a no", false,
            KaonaCloudAi.answerAfterSaving(false, listOf("k1", "", ""), listOf("k1", "", "")))
        assertEquals("a key removed after a no", false,
            KaonaCloudAi.answerAfterSaving(false, listOf("k1", "k2", ""), listOf("k1", "", "")))
    }

    @Test
    fun nothingLeavesWithoutAYes() {
        val engine = source("KaonaSpeechEngine.kt")
        val cloud = engine.substringAfter("private fun transcribeViaAutonomousCloudAi(").substringBefore("private fun buildVocabularyHintString(")
        val gate = cloud.indexOf("cloudRefusal(context)?.let")
        assertTrue(gate >= 0)
        for (send in listOf("transcribeWithGemini(", "transcribeWithMultipartWhisper(")) assertTrue(send, cloud.indexOf(send) > gate)
        for (service in listOf("transcribeWithGemini(", "transcribeWithMultipartWhisper(")) {
            val calls = engine.split(service).size - 1
            val inCloud = cloud.split(service).size - 1
            assertEquals("only from there: $service", calls - 1, inCloud)
        }
        val refusal = engine.substringAfter("fun cloudRefusal(").substringBefore("\n    }")
        assertTrue(refusal.contains("getCloudAiAnswer(context) == true"))
        // Refused before the recording when nothing else could write it down.
        val start = engine.substringAfter("fun startRecording(").substringBefore("AudioRecord.getMinBufferSize(")
        assertTrue(start.contains("KaonaDictationPlan.engine(") && start.contains("cloudReady(appCtx)"))
        val nothing = start.substringAfter("engine == KaonaDictationPlan.Engine.NONE")
        assertTrue(nothing.contains("else noEngine(appCtx") && nothing.contains("return false"))
        val reason = engine.substringAfter("fun noEngine(").substringBefore("\n    }")
        assertTrue(reason.contains("cloudRefusal(context)"))
        val ready = engine.substringAfter("fun cloudReady(").substringBefore("\n\n")
        assertTrue(ready.contains("hasCloudKey(context) && KaonaConfigStore.getCloudAiAnswer(context) == true"))
        val route = engine.substringAfter("fun hasMeetingTranscriptionRoute(").substringBefore("private fun buildPcCandidateUrls(")
        assertTrue(route.contains("return cloudReady(appCtx)"))
    }

    @Test
    fun theScreensSayIt() {
        val main = source("MainActivity.kt")
        val card = main.substringAfter("t(this, \"keys_title\")").substringBefore("t(this, \"backup_title\")")
        assertTrue(card.contains("cloud_ai_key_note"))
        assertTrue(card.contains("cloud_ai_switch"))
        assertTrue(card.contains("KaonaCloudAi.answerAfterSaving("))
        assertTrue(main.contains("KaonaConfigStore.mustAskCloudAi(this)"))
        val languages = listOf("en", "fr", "de", "ar").associateWith { KaonaI18n.texts(it) }
        for ((lang, texts) in languages) for (key in listOf("cloud_ai_title", "cloud_ai_body", "cloud_ai_allow", "cloud_ai_deny", "cloud_ai_switch",
            "cloud_ai_key_note", "cloud_ai_ask", "cloud_ai_off", "pc_private_update")) {
            assertTrue("$lang $key", texts[key].orEmpty().isNotBlank())
        }
        val dictionary = mapOf("en" to "dictionary", "fr" to "dictionnaire", "de" to "Wörterbuch", "ar" to "قاموسك")
        for ((lang, texts) in languages) for (key in listOf("cloud_ai_body", "cloud_ai_key_note")) {
            val text = texts.getValue(key)
            for (name in listOf("Gemini", "Groq", "OpenAI")) assertTrue("$lang $key $name", text.contains(name))
            assertTrue(text, text.contains(dictionary.getValue(lang)))
        }
    }

    @Test
    fun theAccountTextSaysWhatThisPhoneGets() {
        for (lang in listOf("en", "fr", "de", "ar")) {
            val texts = KaonaI18n.texts(lang)
            for (key in listOf("kaona_id_desc", "kaona_id_title", "sync_now_btn")) {
                val text = texts.getValue(key)
                for (word in listOf("API", "key", "Key", "clé", "pairing", "jumelage", "chlüssel", "opplung", "مفتاح", "اقتران")) {
                    assertFalse(text, text.contains(word))
                }
            }
            assertFalse(lang, texts.getValue("opt_history_note").contains("40"))
        }
    }
}
