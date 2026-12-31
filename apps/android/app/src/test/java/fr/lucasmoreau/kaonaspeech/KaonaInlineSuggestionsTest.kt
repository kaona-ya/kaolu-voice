package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The row of the password manager in the keyboard. Gradle runs JVM tests from apps/android/app. */
class KaonaInlineSuggestionsTest {

    private fun read(path: String) = File(path).readText(Charsets.UTF_8)

    @Test
    fun theKeyboardTellsAndroidThatItShowsSuggestions() {
        assertTrue(read("src/main/res/xml/method.xml").contains("android:supportsInlineSuggestions=\"true\""))
    }

    @Test
    fun suggestionsKeepTheOrderOfTheAnswer() {
        var shown: List<String>? = null
        val answers = KaonaInlineSuggestions.InOrder<String>(3) { shown = it }
        answers.put(2, "c")
        answers.put(0, "a")
        assertEquals(null, shown)
        answers.put(1, "b")
        assertEquals(listOf("a", "b", "c"), shown)
    }

    @Test
    fun aSuggestionThatCannotBeDrawnLeavesNoHole() {
        var shown: List<String>? = null
        val answers = KaonaInlineSuggestions.InOrder<String>(2) { shown = it }
        answers.put(0, null)
        answers.put(1, "b")
        assertEquals(listOf("b"), shown)
    }

    @Test
    fun anEmptyAnswerEmptiesTheRow() {
        var shown: List<String>? = null
        KaonaInlineSuggestions.InOrder<String>(0) { shown = it }
        assertEquals(emptyList<String>(), shown)
    }

    @Test
    fun aSuggestionNeverComesOutOfTheRow() {
        assertEquals(0 until 100, KaonaInlineSuggestions.visiblePart(0, 100, 300))
        assertEquals(40 until 100, KaonaInlineSuggestions.visiblePart(-40, 100, 300))
        assertEquals(0 until 50, KaonaInlineSuggestions.visiblePart(250, 100, 300))
        assertTrue(KaonaInlineSuggestions.visiblePart(-150, 100, 300).isEmpty())
        assertTrue(KaonaInlineSuggestions.visiblePart(400, 100, 300).isEmpty())
    }

    @Test
    fun nothingAboutSuggestionsIsWrittenOrSent() {
        val code = read("src/main/java/fr/lucasmoreau/kaonaspeech/KaonaInlineSuggestions.kt")
        for (word in listOf("Log.", "println", "KaonaConfigStore", "SharedPreferences", "Http")) {
            assertFalse(word, code.contains(word))
        }
    }
}
