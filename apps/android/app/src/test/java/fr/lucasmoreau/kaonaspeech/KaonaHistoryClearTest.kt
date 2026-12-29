package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The history is only cleared from the button of a confirmation dialog, worded in every language. */
class KaonaHistoryClearTest {

    private fun source(name: String) =
        File("src/main/java/fr/lucasmoreau/kaonaspeech/$name").readText(Charsets.UTF_8)

    @Test
    fun clearingAsksFirst() {
        val calls = source("MainActivity.kt").split("KaonaConfigStore.clearHistory(")
        assertEquals(2, calls.size)
        assertTrue(calls[0].trimEnd().lines().last().contains(".setPositiveButton("))
    }

    @Test
    fun everyLanguageHasTheWording() {
        val strings = source("KaonaI18n.kt")
        val languages = Regex("\"[a-z]{2}\" to mapOf\\(").findAll(strings).count()
        for (key in listOf("history_clear", "history_clear_title", "history_clear_body")) {
            assertEquals(key, languages, Regex("\"$key\" to \"[^\"]+\"").findAll(strings).count())
        }
        assertEquals(languages, Regex("\"history_clear_body\" to \"[^\"]*%d[^\"]*\"").findAll(strings).count())
    }
}
