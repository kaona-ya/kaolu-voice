package fr.lucasmoreau.kaonaspeech

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The texts of the screens: complete where they must be, and made of words only. */
class KaonaTextsTest {

    private val english = KaonaI18n.texts("en")
    private val languages = KaonaI18n.SUPPORTED_LANGUAGES.map { it.code }

    private fun sources(): List<File> =
        File("src/main/java/fr/lucasmoreau/kaonaspeech").listFiles { f -> f.extension == "kt" }!!.toList()

    @Test
    fun frenchGermanAndArabicHaveEveryText() {
        for (lang in listOf("fr", "de", "ar")) {
            assertEquals(lang, emptySet<String>(), english.keys - KaonaI18n.texts(lang).keys)
        }
    }

    @Test
    fun noLanguageHasATextEnglishDoesNotHave() {
        for (lang in languages) {
            assertEquals(lang, emptySet<String>(), KaonaI18n.texts(lang).keys - english.keys)
        }
    }

    @Test
    fun placeholdersAreTheSameInEveryLanguage() {
        val holders = Regex("%[sd]|%1(?!0)|%2|\\{\\w+\\}")
        for (lang in languages) for ((key, text) in KaonaI18n.texts(lang)) {
            assertEquals(
                "$lang $key",
                holders.findAll(english.getValue(key)).map { it.value }.sorted().toList(),
                holders.findAll(text).map { it.value }.sorted().toList()
            )
        }
    }

    @Test
    fun noSymbolStandsForAnIcon() {
        val symbols = "◉○●◦■□✓✔✕✖↻⌫⌨⚙"
        for (lang in languages) for ((key, text) in KaonaI18n.texts(lang)) {
            assertTrue("$lang $key", text.none { it in symbols || Character.isSurrogate(it) })
        }
        for (file in sources()) {
            val strings = Regex("\"(?:[^\"\\\\\n]|\\\\.)*\"").findAll(file.readText()).map { it.value }
            assertEquals(file.name, emptyList<String>(), strings.filter { s -> s.any { it in symbols } }.toList())
        }
    }

    @Test
    fun frenchSaysTuEverywhere() {
        val formal = Regex("\\b(vous|votre|vos)\\b", RegexOption.IGNORE_CASE)
        assertEquals(emptyList<String>(), KaonaI18n.texts("fr").filterValues { formal.containsMatchIn(it) }.keys.toList())
    }

    @Test
    fun everyTextTheScreensAskForExists() {
        val asked = Regex("KaonaI18n\\.t\\([^\"()]*(?:\\([^()]*\\))?[^\"()]*\"([a-z0-9_]+)\"")
        for (file in sources()) for (m in asked.findAll(file.readText())) {
            assertTrue("${file.name} ${m.groupValues[1]}", m.groupValues[1] in english)
        }
        for (mode in KaonaConfigStore.SURFACE_MODES) assertTrue(mode, "surface_$mode" in english)
        for (accent in KaonaConfigStore.ACCENT_PRESETS) assertTrue(accent.id, "accent_${accent.id}" in english)
    }
}
