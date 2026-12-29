package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class KaonaPasswordTextTest {

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name").readText(Charsets.UTF_8).replace("\r\n", "\n")

    private fun password(heard: String) = KaonaPasswordText.written(heard, isPassword = true)

    @Test
    fun aPasswordHasNoAddedSpaceCapitalOrStop() {
        assertEquals("soleil42", password("Soleil42."))
        assertEquals("soleil42", password("  soleil42 "))
        assertEquals("cheval pile agrafe", password("Cheval, pile, agrafe."))
        assertEquals("cheval pile", password("Cheval. Pile…"))
        assertEquals("élan bleu", password("Élan bleu\u00A0."))
        assertEquals("你好", password("你好。"))
        assertEquals("", password("."))
    }

    @Test
    fun whatIsInsideAPasswordStays() {
        assertEquals("a.b,c:d", password("a.b,c:d"))
        assertEquals("3.14", password("3.14"))
        assertEquals("soleil!", password("Soleil\u00A0!"))
        assertEquals("qui?", password("Qui ?"))
        for (own in listOf("NASA", "A4B7", "McAdam", "X", "iPhone")) assertEquals(own, password(own))
    }

    @Test
    fun aPasswordAlreadyWrittenAsHeardDoesNotChange() {
        for (heard in listOf("Soleil42.", "Cheval. Pile. Agrafe.", "Soleil !", "a.b,c:d")) {
            assertEquals(password(heard), password(password(heard)))
        }
    }

    @Test
    fun aSentenceIsFollowedByASpace() {
        assertEquals("Bonjour, ça va ? ", KaonaPasswordText.written("Bonjour, ça va ?", isPassword = false))
    }

    @Test
    fun theKeyboardWritesThroughThisRuleOnly() {
        val outcome = source("KaonaSpeechIMEService.kt").substringAfter("private fun showOutcome(").substringBefore("\n    }\n")
        assertTrue(outcome.contains("KaonaPasswordText.written(outcome.text, isPassword)"))
        assertEquals(1, Regex("commitText\\(").findAll(outcome).count())
        assertTrue(outcome.contains("commitText(written, 1)"))
    }

    @Test
    fun aPrivateDictationMeetsNoDictionaryNorSentenceStyle() {
        val engine = source("KaonaSpeechEngine.kt")
        val rules = engine.substringAfter("private fun cleaned(").substringBefore("\n\n")
        assertTrue(rules.contains("if (isPrivate) heard.trim() else applyLocalKaonaRules(context, heard)"))
        // The computer and the phone; no other one hears it (KaonaPasswordRouteTest).
        for (route in listOf("transcribeViaPcGateway", "offlineEnded")) {
            val body = engine.substringAfter("private fun $route(").substringBefore("\n    }\n")
            assertTrue(route, body.contains(Regex("cleaned\\((context|appCtx), \\w+, isPrivate\\)")))
            assertFalse(route, body.contains("applyLocalKaonaRules("))
        }
    }
}
